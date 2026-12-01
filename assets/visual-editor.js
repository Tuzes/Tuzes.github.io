// Keep Markdown as the source of truth. Only replace the source range being edited.
export function renderSourceBlocks(md, body, offset, sanitize) {
  const env = {};
  const tokens = md.parse(body, env);
  const lineStarts = [0];
  for (let i = 0; i < body.length; i++) if (body[i] === '\n') lineStarts.push(i + 1);

  const marker = 'wiki-' + (crypto.randomUUID?.() || Math.random().toString(36).slice(2)) + ':';
  const embeddedMarker = new RegExp('(?:<!--|&lt;!--)' + marker + '\\d+--(?:>|&gt;)', 'g');
  const groups = [];
  const html = [];
  for (let first = 0; first < tokens.length;) {
    const token = tokens[first];
    let next = first + 1;
    let depth = token.nesting;
    while (depth > 0 && next < tokens.length) depth += tokens[next++].nesting;
    html.push('<!--' + marker + groups.length + '-->', md.renderer.render(tokens.slice(first, next), md.options, env));
    const range = token.map;
    const start = range ? lineStarts[range[0]] : null;
    const lineEnd = range ? (lineStarts[range[1]] ?? body.length) : null;
    const end = range ? start + body.slice(start, lineEnd).replace(/\n+$/, '').length : null;
    groups.push({
      start: range ? offset + start : null,
      end: range ? offset + end : null,
      kind: token.type === 'heading_open' ? token.tag : token.type === 'paragraph_open' ? 'p' : 'source'
    });
    first = next;
  }

  // HTML such as <details> can span multiple tokens. Only root markers divide
  // blocks, so editing an HTML container preserves its embedded Markdown.
  const parsed = document.createElement('template');
  parsed.innerHTML = html.join('');
  const boundaries = Array.from(parsed.content.childNodes).filter(node =>
    node.nodeType === Node.COMMENT_NODE && node.data.startsWith(marker)
  );
  return boundaries.map((boundary, index) => {
    const following = boundaries[index + 1] || null;
    const first = Number(boundary.data.slice(marker.length));
    const next = following ? Number(following.data.slice(marker.length)) : groups.length;
    const fragment = document.createElement('template');
    for (let node = boundary.nextSibling; node && node !== following;) {
      const sibling = node.nextSibling;
      fragment.content.append(node);
      node = sibling;
    }
    const group = groups[first];
    const end = groups.slice(first, next).reduce((last, part) => part.end ?? last, group.end);
    return {
      start: group.start, end,
      kind: next === first + 1 ? group.kind : 'source',
      content: sanitize(fragment.innerHTML.replace(embeddedMarker, ''))
    };
  });
}

const separatorAfter = text => text.endsWith('\n\n') || !text ? '' : text.endsWith('\n') ? '\n' : '\n\n';
const separatorBefore = text => text.startsWith('\n\n') || !text ? '' : text.startsWith('\n') ? '\n' : '\n\n';

function pointInSource(event, node, markdown) {
  if (!event?.detail) return markdown.length;
  const caret = document.caretPositionFromPoint?.(event.clientX, event.clientY);
  const range = caret ? null : document.caretRangeFromPoint?.(event.clientX, event.clientY);
  const text = caret?.offsetNode ?? range?.startContainer;
  if (text?.nodeType !== Node.TEXT_NODE || !node.contains(text)) return markdown.length;
  // Inline markup can make a rendered text run differ from its Markdown.
  const index = markdown.indexOf(text.data);
  return index >= 0 ? index + (caret?.offset ?? range.startOffset) : markdown.length;
}

export function bindVisualEditor({ article, scroll, done, readText, writeText, renderBlocks, isBusy }) {
  let blocks = [];
  let active = null;
  const undo = [];
  const redo = [];

  function makeInsertion(position, next = null) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'visual-add';
    node.textContent = blocks.some(block => block.start !== null) ? '＋ 添加段落' : '开始写笔记…';
    const block = { start: position, end: position, kind: 'p', add: true, node };
    article.insertBefore(node, next);
    return block;
  }

  function render() {
    const top = scroll.scrollTop;
    const markdown = readText();
    article.replaceChildren();
    blocks = renderBlocks(markdown).map((block, index) => {
      const node = document.createElement('div');
      node.className = 'visual-block';
      if (block.start !== null) {
        node.tabIndex = 0;
        node.setAttribute('role', 'group');
        node.setAttribute('aria-label', '编辑第 ' + (index + 1) + ' 段');
        node.dataset.editable = '';
      }
      node.append(block.content);
      article.append(node);
      return { ...block, node };
    });
    const generated = blocks.find(block => block.start === null);
    blocks.push(makeInsertion(markdown.length, generated?.node));
    scroll.scrollTop = top;
  }

  function resize(input) {
    if (CSS.supports('field-sizing', 'content')) return;
    input.style.height = '0px';
    input.style.height = input.scrollHeight + 'px';
  }

  function onInput() {
    const { initial, block, input, prefix, suffix } = active;
    const text = block.add && !input.value ? '' : prefix + input.value + suffix;
    writeText(initial.slice(0, block.start) + text + initial.slice(block.end));
    resize(input);
  }

  function start(block, caret = 0) {
    const initial = readText();
    const input = document.createElement('textarea');
    const node = document.createElement('div');
    node.className = 'visual-block visual-active';
    input.className = 'visual-input';
    input.dataset.kind = block.kind;
    input.rows = 1;
    input.spellcheck = false;
    input.readOnly = isBusy();
    input.setAttribute('aria-label', '编辑当前段落的 Markdown');
    input.placeholder = block.add ? '写下正文…' : '';
    input.value = initial.slice(block.start, block.end);
    node.append(input);
    block.node.replaceWith(node);
    active = {
      block, input, initial,
      prefix: block.add ? separatorAfter(initial.slice(0, block.start)) : '',
      suffix: block.add ? separatorBefore(initial.slice(block.start)) : ''
    };
    done.hidden = false;
    input.addEventListener('input', onInput);
    input.setSelectionRange(caret, caret);
    input.focus({ preventScroll: true });
    node.scrollIntoView({ block: 'nearest' });
    resize(input);
    return input;
  }

  function recordEdit() {
    if (!active) return;
    if (active.initial !== readText()) {
      undo.push(active.initial);
      if (undo.length > 30) undo.shift();
      redo.length = 0;
    }
    active = null;
    done.hidden = true;
  }

  function insertionAt(position) {
    position = Math.min(position, readText().length);
    const next = blocks.find(block => !block.add && (block.start === null || block.start >= position));
    const end = blocks.at(-1);
    return position === readText().length ? end : makeInsertion(position, next?.node || end.node);
  }

  function finish(focus = false) {
    if (!active) return;
    const position = active.block.start;
    recordEdit();
    render();
    if (focus) {
      const block = blocks.find(item => item.start !== null && item.start <= position && position <= item.end);
      (block || blocks.at(-1)).node.focus({ preventScroll: true });
    }
  }

  function activate(target, event) {
    if (isBusy()) return;
    const current = readText();
    const renderedText = active?.initial ?? current;
    const caret = target.add ? 0 : pointInSource(event, target.node, renderedText.slice(target.start, target.end));
    const shift = active && target.start >= active.block.end ? current.length - renderedText.length : 0;
    const position = target.start + shift;
    finish();
    const block = target.add ? blocks.at(-1) : blocks.find(item => !item.add && item.start !== null &&
      item.start <= position && position <= item.end);
    if (block) start(block, caret);
  }

  function breakParagraph() {
    const { block, input, prefix } = active;
    const at = input.selectionStart;
    const after = input.value.slice(input.selectionEnd);
    const position = block.start + prefix.length + at;
    if (after.trim()) {
      input.setRangeText('\n\n', at, input.selectionEnd, 'end');
      onInput();
      finish();
      const next = blocks.find(item => !item.add && item.start === position + 2);
      start(next || insertionAt(position + 2));
    } else {
      input.setRangeText('', at, input.value.length, 'end');
      onInput();
      finish();
      start(insertionAt(position));
    }
  }

  function blockAt(target) {
    let node = target;
    while (node && node.parentElement !== article) node = node.parentElement;
    return blocks.find(block => block.node === node && block.start !== null);
  }

  article.addEventListener('click', event => {
    if (event.target.closest('a, summary')) event.preventDefault();
    const block = blockAt(event.target);
    if (block && (block.add || window.getSelection()?.isCollapsed !== false)) activate(block, event);
    else if (!block && !event.target.closest('.visual-active')) finish();
  });
  done.addEventListener('click', () => finish(true));

  article.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || isBusy()) return;
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (mod && (key === 'z' || key === 'y')) {
      const redoing = key === 'y' || event.shiftKey;
      if (active && !redoing && active.initial !== readText()) return; // Native undo within the open block.
      const from = redoing ? redo : undo;
      if (!from.length || (redoing && active && active.initial !== readText())) return;
      event.preventDefault();
      const to = redoing ? undo : redo;
      to.push(readText());
      active = null;
      done.hidden = true;
      writeText(from.pop());
      render();
      article.focus({ preventScroll: true });
      return;
    }
    if (event.key !== 'Enter') return;
    if (active && event.target === active.input) {
      if (mod) {
        event.preventDefault();
        finish(true);
      } else if (!event.shiftKey && active.block.kind !== 'source' && active.input.value.trim() &&
        !/^\s*(?:[-+*>]\s|\d+[.)]\s|`{3}|~{3}|\|)/.test(active.input.value)) {
        event.preventDefault();
        breakParagraph();
      }
      return;
    }
    const block = blockAt(event.target);
    if (block) {
      event.preventDefault();
      activate(block);
    }
  });

  return {
    editing: () => active?.input,
    finish,
    render,
    reset() {
      active = null;
      done.hidden = true;
      undo.length = redo.length = 0;
      scroll.scrollTop = 0;
    },
    setBusy(value) {
      done.disabled = value;
      article.setAttribute('aria-disabled', String(value));
      if (active) active.input.readOnly = value;
    },
    startWriting() { return active?.input || start(blocks.at(-1)); }
  };
}
