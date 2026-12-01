import { DOMParser as ModelParser, Fragment, Schema } from 'prosemirror-model';
import { defaultMarkdownSerializer, MarkdownSerializer, MarkdownSerializerState, schema as commonMark } from 'prosemirror-markdown';
import { tableNodes } from 'prosemirror-tables';

const tableSpecs = tableNodes({
  tableGroup: 'block',
  cellContent: 'paragraph',
  cellAttributes: {
    align: {
      default: null,
      getFromDOM: node => ['left', 'center', 'right'].includes(node.getAttribute('align')) ? node.getAttribute('align') : null,
      setDOMAttr: (value, attrs) => { if (value) attrs.align = value; }
    }
  }
});

let nodes = commonMark.spec.nodes.append(tableSpecs).addToEnd('raw_block', {
  group: 'block', atom: true, selectable: true,
  attrs: { markdown: { default: '' } },
  parseDOM: [{ tag: 'pre[data-wiki-raw]', priority: 75, getAttrs: node => ({ markdown: node.textContent }) }],
  toDOM: node => ['pre', { 'data-wiki-raw': '' }, node.attrs.markdown]
});

const listItem = nodes.get('list_item');
nodes = nodes.update('list_item', {
  ...listItem,
  attrs: { checked: { default: null } },
  parseDOM: [{ tag: 'li', getAttrs: li => {
    const box = li.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]');
    return { checked: box ? box.checked : null };
  } }],
  toDOM: node => node.attrs.checked === null ? ['li', 0] : ['li', { class: 'document-task' },
    ['input', { type: 'checkbox', checked: node.attrs.checked ? '' : null, contenteditable: 'false', 'aria-label': '待办状态' }],
    ['div', 0]]
});

const codeBlock = nodes.get('code_block');
nodes = nodes.update('code_block', {
  ...codeBlock,
  parseDOM: [{
    tag: 'pre', preserveWhitespace: 'full',
    getAttrs: pre => ({ params: (pre.querySelector('code')?.className || '').match(/(?:^|\s)language-([^\s]+)/)?.[1] || '' }),
    getContent(pre, schema) {
      const text = pre.textContent.replace(/\n$/, '');
      return text ? Fragment.from(schema.text(text)) : Fragment.empty;
    }
  }]
});

for (const [name, tag] of [['ordered_list', 'ol'], ['bullet_list', 'ul']]) {
  const spec = nodes.get(name);
  nodes = nodes.update(name, { ...spec, parseDOM: [{ tag, getAttrs: list => ({
    ...spec.parseDOM[0].getAttrs(list), tight: ![...list.children].some(item => item.firstElementChild?.tagName === 'P')
  }) }] });
}

for (const name of ['paragraph', 'heading', 'blockquote', 'horizontal_rule', 'code_block', 'ordered_list', 'bullet_list', 'table', 'raw_block']) {
  const spec = nodes.get(name);
  nodes = nodes.update(name, { ...spec, attrs: { ...spec.attrs, sourceKey: { default: null } } });
}

export const documentSchema = new Schema({
  nodes,
  marks: commonMark.spec.marks.addBefore('code', 'strike', {
    parseDOM: [{ tag: 's' }, { tag: 'del' }, { tag: 'strike' }],
    toDOM: () => ['del', 0]
  })
});

const parser = ModelParser.fromSchema(documentSchema);
const serializer = new MarkdownSerializer({
  ...defaultMarkdownSerializer.nodes,
  raw_block(state, node) {
    state.text(node.attrs.markdown, false);
    state.closeBlock(node);
  },
  list_item(state, node) {
    if (node.attrs.checked !== null) state.write(node.attrs.checked ? '[x] ' : '[ ] ');
    state.renderContent(node);
  },
  table(state, node) {
    node.forEach((row, _offset, rowIndex) => {
      const values = [];
      const alignment = [];
      row.forEach(cell => {
        const inline = new MarkdownSerializerState(serializer.nodes, serializer.marks, serializer.options);
        inline.renderInline(cell.firstChild);
        values.push(inline.out.replace(/\\\n/g, '<br>').replace(/(?<!\\)\|/g, '\\|'));
        alignment.push({ left: ':---', center: ':---:', right: '---:' }[cell.attrs.align] || '---');
      });
      state.write('| ' + values.join(' | ') + ' |');
      state.ensureNewLine();
      if (rowIndex === 0) {
        state.write('| ' + alignment.join(' | ') + ' |');
        state.ensureNewLine();
      }
    });
    state.closeBlock(node);
  }
}, {
  ...defaultMarkdownSerializer.marks,
  strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true }
});

function rawBlock(markdown, key) {
  return documentSchema.nodes.raw_block.create({ markdown, sourceKey: key });
}

function parseBlock(part, markdown, key) {
  if (part.rawHtml || !part.content) return rawBlock(markdown, key);
  const wrapper = document.createElement('div');
  wrapper.append(part.content.cloneNode(true));
  if (wrapper.querySelector('.footnote-ref, details')) return rawBlock(markdown, key);
  let parsed;
  try { parsed = parser.parse(wrapper); }
  catch { return rawBlock(markdown, key); }
  if (parsed.childCount !== 1 || !parsed.firstChild.type.spec.attrs?.sourceKey) return rawBlock(markdown, key);
  const node = parsed.firstChild;
  return node.type.create({ ...node.attrs, sourceKey: key }, node.content, node.marks);
}

export function importDocument(markdown, { offset, blocks }) {
  const parts = [];
  let cursor = offset;
  const generated = blocks.find(block => block.start === null)?.content;
  function addDefinitions(end, content) {
    const gap = markdown.slice(cursor, end);
    if (!gap.trim()) return;
    const start = cursor + gap.match(/^\n*/)[0].length;
    parts.push({ start, end: cursor + gap.replace(/\n+$/, '').length, content, rawHtml: true });
  }

  for (const block of blocks) {
    if (block.start === null) continue;
    addDefinitions(block.start);
    parts.push(block);
    cursor = block.end;
  }
  addDefinitions(markdown.length, generated);

  const prefix = markdown.slice(0, parts[0]?.start ?? offset);
  const suffix = parts.length ? markdown.slice(parts.at(-1).end) : '';
  const entries = new Map();
  cursor = prefix.length;
  const children = parts.map((part, index) => {
    const key = String(index);
    const raw = markdown.slice(part.start, part.end);
    const node = parseBlock(part, raw, key);
    entries.set(key, { index, node, raw, gap: markdown.slice(cursor, part.start), preview: part.content });
    cursor = part.end;
    return node;
  });
  const doc = documentSchema.topNodeType.createAndFill(null, children);
  return { doc, markdown, prefix, suffix, entries };
}

export function exportDocument(doc, imported) {
  if (doc.eq(imported.doc)) return imported.markdown;
  let text = imported.prefix;
  if (!imported.entries.size && /\n---$/.test(text)) text += '\n\n';
  let previous = null;
  const used = new Set();
  doc.forEach((node, _offset, index) => {
    const key = node.attrs.sourceKey;
    const entry = used.has(key) ? null : imported.entries.get(key);
    used.add(key);
    if (index) text += entry && previous && entry.index === previous.index + 1 ? entry.gap : '\n\n';
    text += entry && node.eq(entry.node) ? entry.raw : serializer.serialize(Fragment.from(node)).replace(/\n$/, '');
    previous = entry;
  });
  return text + imported.suffix;
}
