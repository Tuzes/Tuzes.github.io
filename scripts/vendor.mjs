#!/usr/bin/env node
/* 把 npm 依赖里的浏览器可用文件复制到 assets/vendor/
 * 用法：npm install && node scripts/vendor.mjs
 */
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const NM = path.join(process.cwd(), 'node_modules');
const OUT = path.join(process.cwd(), 'assets', 'vendor');

const FILES = [
  ['markdown-it/dist/markdown-it.min.js', 'markdown-it.min.js'],
  ['markdown-it-footnote/dist/markdown-it-footnote.min.js', 'markdown-it-footnote.min.js'],
  ['markdown-it-task-lists/dist/markdown-it-task-lists.min.js', 'markdown-it-task-lists.min.js'],
  ['@highlightjs/cdn-assets/highlight.min.js', 'highlight.min.js'],
  ['@highlightjs/cdn-assets/styles/github.min.css', 'github.min.css'],
  ['@highlightjs/cdn-assets/styles/github-dark.min.css', 'github-dark.min.css'],
  ['dompurify/dist/purify.min.js', 'purify.min.js'],
  ['github-markdown-css/github-markdown.css', 'github-markdown.css']
];

await mkdir(OUT, { recursive: true });
for (const [from, to] of FILES) {
  await copyFile(path.join(NM, from.split('/').join(path.sep)), path.join(OUT, to));
  console.log(`✓ ${to}`);
}
