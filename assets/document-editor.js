import { EditorState, Selection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { baseKeymap, chainCommands, setBlockType, wrapIn, toggleMark } from 'prosemirror-commands';
import { keymap } from 'prosemirror-keymap';
import { history, undo, redo } from 'prosemirror-history';
import { InputRule, inputRules, textblockTypeInputRule, undoInputRule, wrappingInputRule } from 'prosemirror-inputrules';
import { liftListItem, sinkListItem, splitListItemKeepMarks, wrapInList } from 'prosemirror-schema-list';
import { addRowAfter, goToNextCell, tableEditing } from 'prosemirror-tables';
import { documentSchema, importDocument, exportDocument } from './document-markdown.js';

const { nodes, marks } = documentSchema;

function listItemAt($position) {
  for (let depth = $position.depth; depth > 0; depth--) {
    const node = $position.node(depth);
    if (node.type === nodes.list_item) return { node, pos: $position.before(depth) };
  }
  return null;
}

function toggleList(task) {
  return (state, dispatch) => {
    const item = listItemAt(state.selection.$from);
    if (item) {
      if (!task) return liftListItem(nodes.list_item)(state, dispatch);
      if (dispatch) dispatch(state.tr.setNodeMarkup(item.pos, null, { checked: item.node.attrs.checked === null ? false : null }));
      return true;
    }
    return wrapInList(nodes.bullet_list, { tight: true })(state, dispatch && (tr => {
      const inserted = listItemAt(tr.selection.$from);
      if (task && inserted) tr.setNodeMarkup(inserted.pos, null, { checked: false });
      dispatch(tr);
    }));
  };
}

function markRule(pattern, mark) {
  return new InputRule(pattern, (state, match, start, end) => {
    const text = match[1];
    return state.tr.insertText(text, start, end).addMark(start, start + text.length, mark.create()).removeStoredMark(mark);
  });
}

const rules = [
  textblockTypeInputRule(/^(#{1,6})\s$/, nodes.heading, match => ({ level: match[1].length })),
  textblockTypeInputRule(/^(?:`{3}|~{3})\s$/, nodes.code_block),
  wrappingInputRule(/^\s*([-+*])\s$/, nodes.bullet_list, () => ({ tight: true })),
  wrappingInputRule(/^(\d+)\.\s$/, nodes.ordered_list, match => ({ order: Number(match[1]), tight: true })),
  wrappingInputRule(/^>\s$/, nodes.blockquote),
  new InputRule(/^\[([ xX])\]\s$/, (state, match, start, end) => {
    const item = listItemAt(state.doc.resolve(start));
    if (!item) return null;
    return state.tr.delete(start, end).setNodeMarkup(item.pos, null, { checked: match[1] !== ' ' });
  }),
  markRule(/\*\*([^*\n]+)\*\*$/, marks.strong),
  markRule(/~~([^~\n]+)~~$/, marks.strike),
  markRule(/`([^`\n]+)`$/, marks.code)
];

function insertTable(state, dispatch) {
  const row = (cell, values) => nodes.table_row.create(null, values.map(value =>
    cell.create(null, nodes.paragraph.create(null, value ? documentSchema.text(value) : null))
  ));
  const table = nodes.table.create(null, [row(nodes.table_header, ['列一', '列二']), row(nodes.table_cell, ['', ''])]);
  const tr = state.tr.replaceSelectionWith(table);
  tr.doc.descendants((node, pos) => {
    if (node === table) tr.setSelection(Selection.near(tr.doc.resolve(pos + 3)));
    return node !== table;
  });
  dispatch(tr.scrollIntoView());
  return true;
}

const keys = {
  'Mod-z': undo, 'Shift-Mod-z': redo, 'Mod-y': redo,
  'Mod-b': toggleMark(marks.strong), 'Mod-i': toggleMark(marks.em),
  'Backspace': undoInputRule,
  'Enter': (state, dispatch) => {
    const item = listItemAt(state.selection.$from);
    return splitListItemKeepMarks(nodes.list_item, { checked: item?.node.attrs.checked == null ? null : false })(state, dispatch);
  },
  'Shift-Enter': (state, dispatch) => {
    const parent = state.selection.$from.parent;
    if (!parent.isTextblock || parent.type.spec.code) return false;
    if (dispatch) dispatch(state.tr.replaceSelectionWith(nodes.hard_break.create()).scrollIntoView());
    return true;
  },
  'Tab': chainCommands(goToNextCell(1), (state, dispatch) => addRowAfter(state, dispatch && (tr => {
    goToNextCell(1)(state.apply(tr), next => tr.setSelection(next.selection));
    dispatch(tr.scrollIntoView());
  })), sinkListItem(nodes.list_item)),
  'Shift-Tab': chainCommands(goToNextCell(-1), liftListItem(nodes.list_item))
};

const toolbar = {
  heading: (state, dispatch) => {
    const parent = state.selection.$from.parent;
    const command = parent.type === nodes.heading && parent.attrs.level === 2
      ? setBlockType(nodes.paragraph) : setBlockType(nodes.heading, { level: 2 });
    return command(state, dispatch);
  },
  bold: toggleMark(marks.strong),
  list: toggleList(false),
  task: toggleList(true),
  code: (state, dispatch) => setBlockType(state.selection.$from.parent.type === nodes.code_block ? nodes.paragraph : nodes.code_block)(state, dispatch),
  table: insertTable
};

export function bindDocumentEditor({ article, readDocument, writeText, resolveImage, normalizeLink, isBusy }) {
  let view;
  let imported;
  let latestText;
  const resources = new Map();

  function image(node) {
    const dom = document.createElement('img');
    dom.alt = node.attrs.alt || '';
    if (node.attrs.title) dom.title = node.attrs.title;
    const update = () => {
      const url = resolveImage(node.attrs.src);
      if (url) dom.src = url;
      else dom.removeAttribute('src');
    };
    update();
    resources.set(dom, update);
    return { dom, destroy: () => resources.delete(dom) };
  }

  function raw_block(node) {
    const dom = document.createElement('div');
    dom.className = 'document-raw';
    dom.contentEditable = 'false';
    dom.title = '可在「源码」中编辑此处的 Markdown';
    const entry = imported.entries.get(node.attrs.sourceKey);
    if (entry?.preview?.hasChildNodes()) dom.append(entry.preview.cloneNode(true));
    else {
      const text = document.createElement('code');
      text.textContent = node.attrs.markdown;
      dom.append(text);
    }
    const images = [...dom.querySelectorAll('img[src]')].map(node => ({ node, src: node.getAttribute('src') }));
    const update = () => images.forEach(({ node, src }) => {
      const url = resolveImage(src);
      if (url) node.src = url;
      else node.removeAttribute('src');
    });
    update();
    if (images.length) resources.set(dom, update);
    return { dom, destroy: () => resources.delete(dom) };
  }

  function load(text) {
    if (view && latestText === text) return;
    if (view) view.destroy();
    imported = importDocument(text, readDocument(text));
    latestText = text;
    const state = EditorState.create({
      doc: imported.doc,
      plugins: [history(), inputRules({ rules }), keymap(keys), keymap(baseKeymap), tableEditing()]
    });
    view = new EditorView({ mount: article }, {
      state,
      attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': '笔记正文', spellcheck: 'false' },
      editable: () => !isBusy(),
      nodeViews: { image, raw_block },
      transformPastedHTML: html => window.DOMPurify?.isSupported ? window.DOMPurify.sanitize(html, {
        FORBID_TAGS: ['style', 'form'], FORBID_ATTR: ['style']
      }) : '',
      handleDOMEvents: {
        click(_view, event) {
          const link = event.target.closest('a');
          if (!link) return false;
          event.preventDefault();
          return true;
        }
      },
      handleClickOn(editor, _pos, node, nodePos, event) {
        if (node.type !== nodes.list_item || node.attrs.checked === null ||
            !event.target.matches('li.document-task > input[type="checkbox"]')) return false;
        event.preventDefault();
        if (!isBusy()) editor.dispatch(editor.state.tr.setNodeMarkup(nodePos, null, { checked: !node.attrs.checked }));
        return true;
      },
      dispatchTransaction(transaction) {
        const previous = this.state.doc;
        this.updateState(this.state.apply(transaction));
        if (previous.eq(this.state.doc)) return;
        const text = exportDocument(this.state.doc, imported);
        if (latestText !== text) {
          latestText = text;
          writeText(text);
        }
      }
    });
  }

  function applyFormat(name) {
    if (!view || isBusy()) return;
    const { state, dispatch } = view;
    if (name === 'link' || name === 'image') {
      const input = window.prompt(name === 'image' ? '图片地址或相对路径' : '链接地址', 'https://')?.trim();
      const url = input && input !== 'https://' && normalizeLink(input);
      if (url) {
        const { empty, from, to } = state.selection;
        const tr = state.tr;
        if (name === 'image') {
          const alt = state.doc.textBetween(from, to, ' ') || '图片';
          tr.replaceSelectionWith(nodes.image.create({ src: url, alt }));
        } else {
          const link = marks.link.create({ href: url });
          if (empty) tr.replaceSelectionWith(documentSchema.text(url, [link]), false);
          else tr.addMark(from, to, link);
        }
        dispatch(tr.scrollIntoView());
      }
    } else {
      toolbar[name]?.(state, dispatch, view);
    }
    view.focus();
  }

  return {
    load,
    applyFormat,
    focus: () => view?.focus(),
    setBusy: () => view?.setProps({ editable: () => !isBusy() }),
    refreshImages: () => resources.forEach(update => update()),
    reset() {
      view?.destroy();
      view = undefined;
      imported = undefined;
      latestText = undefined;
    }
  };
}
