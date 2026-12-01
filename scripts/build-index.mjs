#!/usr/bin/env node
/* 构建脚本：扫描 notes/ 下的 Markdown，生成 notes/index.json，并把静态资源拷贝到 _site/
 * 同时打包浏览器使用的编辑器资源。CI 使用 Node 22。
 */
import { readdir, readFile, writeFile, mkdir, cp, rm, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import path from 'node:path';

const ROOT = process.cwd();
const NOTES = path.join(ROOT, 'notes');
const OUT = path.join(ROOT, '_site');

/** 递归收集 .md 文件，返回相对 notes/ 的 posix 路径 */
async function walk(dir, base = '') {
  const out = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return out;
    throw err;
  }
  for (const entry of entries) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full, rel)));
    else if (/\.md$/i.test(entry.name)) out.push(rel);
  }
  return out;
}

function splitFrontmatter(src) {
  const m = src.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { data: {}, body: src.replace(/^\uFEFF/, '') };
  const data = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([\w-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    let value = kv[2].trim().replace(/^["']|["']$/g, '');
    if (value.startsWith('[') && value.endsWith(']')) {
      value = value.slice(1, -1).split(',').map(s => s.trim()).filter(Boolean);
    }
    data[kv[1]] = value;
  }
  return { data, body: m ? src.replace(/^\uFEFF/, '').slice(m[0].length) : src };
}

function plainText(markdown) {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^[>\s]*#+\s*/gm, ' ')
    .replace(/[`*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function dateFromPath(rel) {
  const m = rel.match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

const warnings = [];
const files = [];

for (const rel of (await walk(NOTES)).sort((a, b) => a.localeCompare(b, 'zh'))) {
  const full = path.join(NOTES, rel.split('/').join(path.sep));
  const buf = await readFile(full);
  const src = buf.toString('utf8');
  const { data, body } = splitFrontmatter(src);

  const h1 = body.match(/^#\s+(.+)$/m);
  const title = (data.title && String(data.title)) ||
    (h1 && h1[1].trim()) ||
    path.basename(rel, path.extname(rel));

  const date = String(data.date || '') || dateFromPath(rel);
  const tags = Array.isArray(data.tags) ? data.tags.map(String) : (data.tags ? [String(data.tags)] : []);
  const text = plainText(body);

  if (buf.length > 2 * 1024 * 1024) warnings.push(`${rel} 体积 ${(buf.length / 1048576).toFixed(1)} MB，考虑拆分`);

  files.push({
    path: `notes/${rel}`,
    title,
    date,
    tags,
    size: buf.length,
    sha1: createHash('sha1').update(buf).digest('hex'),
    excerpt: text.slice(0, 140)
  });
}

const buildId = createHash('sha1')
  .update(files.map(f => `${f.path}:${f.sha1}`).join('|'))
  .digest('hex')
  .slice(0, 12);

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

for (const entry of ['README.md', '404.html']) {
  try {
    await stat(path.join(ROOT, entry));
    await cp(path.join(ROOT, entry), path.join(OUT, entry));
  } catch { /* 可选文件 */ }
}
const assets = path.join(ROOT, 'assets');
await cp(assets, path.join(OUT, 'assets'), { recursive: true });

// Keep the HTML, stylesheet and JavaScript modules on the same release under Pages caching.
const uiFiles = (await readdir(assets)).filter(name => /\.(js|css)$/.test(name)).sort();
const uiHash = createHash('sha256');
uiHash.update(await readFile(path.join(ROOT, 'package-lock.json')));
uiHash.update(await readFile(new URL(import.meta.url)));
for (const name of uiFiles) uiHash.update(name).update(await readFile(path.join(assets, name)));
const uiDir = `assets/ui-${uiHash.digest('hex').slice(0, 12)}`;
const uiOutput = path.join(OUT, uiDir);
const { metafile } = await build({
  entryPoints: [path.join(assets, 'app.js')], outdir: uiOutput,
  bundle: true, splitting: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true, metafile: true,
  banner: { js: '/* Third-party notices: ./third-party-licenses.txt */' }, legalComments: 'eof'
});
const packages = new Set(Object.keys(metafile.inputs).flatMap(file => {
  const match = file.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)/);
  return match ? [match[1]] : [];
}));
const notices = await Promise.all([...packages].sort().map(async name => {
  const dir = path.join(ROOT, 'node_modules', name);
  const files = (await readdir(dir)).filter(file => /^license(?:[._-].*)?$/i.test(file));
  const contents = await Promise.all(files.map(file => readFile(path.join(dir, file), 'utf8')));
  return contents.length ? `${name}\n\n${contents.join('\n\n')}` : '';
}));
await writeFile(path.join(uiOutput, 'third-party-licenses.txt'), notices.filter(Boolean).join('\n\n-----\n\n'));
const styles = await Promise.all([
  'node_modules/prosemirror-view/style/prosemirror.css',
  'node_modules/prosemirror-tables/style/tables.css',
  'assets/styles.css'
].map(file => readFile(path.join(ROOT, file), 'utf8')));
await writeFile(path.join(uiOutput, 'styles.css'), styles.join('\n'));
for (const name of await readdir(uiOutput)) await cp(path.join(uiOutput, name), path.join(OUT, 'assets', name));
const index = await readFile(path.join(ROOT, 'index.html'), 'utf8');
await writeFile(path.join(OUT, 'index.html'), index.replace(/(src|href)="assets\/(app\.js|styles\.css)"/g, `$1="${uiDir}/$2"`));

await cp(NOTES, path.join(OUT, 'notes'), { recursive: true });
await writeFile(path.join(OUT, '.nojekyll'), '');

await writeFile(
  path.join(OUT, 'notes', 'index.json'),
  JSON.stringify({ buildId, generatedAt: new Date().toISOString(), count: files.length, files }, null, 2)
);

const total = files.reduce((sum, f) => sum + f.size, 0);
console.log(`✓ ${files.length} 篇笔记，${(total / 1024).toFixed(1)} KB 文本，buildId=${buildId}`);
for (const w of warnings) console.warn(`  ! ${w}`);
