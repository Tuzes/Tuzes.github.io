// A textarea doesn't expose the pixel offset of a source line. Match its text
// layout in a hidden mirror so wrapped lines and tabs count toward the offset.
function measureSource(source, starts) {
  if (!starts.length) return [];
  const mirror = document.createElement('div');
  mirror.setAttribute('aria-hidden', 'true');
  Object.assign(mirror.style, {
    position: 'fixed', top: '0', left: '0', visibility: 'hidden', pointerEvents: 'none',
    width: `${source.clientWidth}px`, boxSizing: 'border-box'
  });
  const style = getComputedStyle(source);
  for (const property of ['font', 'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize', 'textIndent',
    'whiteSpace', 'overflowWrap', 'wordBreak', 'paddingLeft', 'paddingRight']) {
    mirror.style[property] = style[property];
  }

  const rows = document.createDocumentFragment();
  const positions = [];
  let start = 0;
  let index = 0;
  for (const line of source.value.split('\n')) {
    const row = document.createElement('div');
    row.textContent = line || '\u200b';
    rows.append(row);
    const end = start + line.length;
    while (index < starts.length && starts[index] <= end) {
      positions.push(row);
      index++;
    }
    if (index === starts.length) break;
    start = end + 1;
  }
  mirror.append(rows);
  source.after(mirror);
  const top = mirror.getBoundingClientRect().top;
  const offsets = positions.map(row => row.getBoundingClientRect().top - top);
  mirror.remove();
  return offsets;
}

export function bindPreviewScroll({ source, preview, scroll, enabled }) {
  let renderedSource = '';
  let anchors = [];
  let sourceLayout;
  let points;
  let frame = 0;

  function align() {
    if (!enabled() || source.value !== renderedSource) return;
    const leftEnd = source.scrollHeight - source.clientHeight;
    if (leftEnd <= 0) return;
    const rightEnd = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
    if (!sourceLayout || sourceLayout.width !== source.clientWidth) {
      sourceLayout = { width: source.clientWidth, offsets: measureSource(source, anchors.map(anchor => anchor.start)) };
      points = null;
    }
    if (!points) {
      points = [{ left: 0, right: 0 }];
      const padding = parseFloat(getComputedStyle(scroll).paddingTop);
      const top = scroll.getBoundingClientRect().top - scroll.scrollTop + padding;
      for (const [index, anchor] of anchors.entries()) {
        const left = sourceLayout.offsets[index];
        if (left <= points.at(-1).left || left >= leftEnd) continue;
        const right = Math.min(rightEnd, anchor.node.getBoundingClientRect().top - top);
        points.push({ left, right: Math.max(points.at(-1).right, right) });
      }
      points.push({ left: leftEnd, right: rightEnd });
    }

    const left = Math.max(0, Math.min(source.scrollTop, leftEnd));
    const index = points.findIndex(point => point.left >= left);
    if (index <= 0) {
      scroll.scrollTop = index === 0 ? 0 : rightEnd;
      return;
    }
    const before = points[index - 1];
    const after = points[index];
    const fraction = (left - before.left) / (after.left - before.left);
    scroll.scrollTop = before.right + fraction * (after.right - before.right);
  }

  function schedule() {
    if (frame || !enabled()) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      align();
    });
  }

  function rightResized() {
    points = null;
    schedule();
  }

  source.addEventListener('scroll', schedule, { passive: true });
  preview.addEventListener('load', rightResized, true); // Images can change layout after the Markdown refresh.
  const observer = new ResizeObserver(entries => {
    if (entries.some(entry => entry.target === source)) sourceLayout = null;
    rightResized();
  });
  for (const node of [source, preview, scroll]) observer.observe(node);

  return {
    render(markdown, blocks) {
      const contents = document.createDocumentFragment();
      anchors = [];
      for (const block of blocks) {
        const node = block.content.firstElementChild;
        if (node && block.start !== null) anchors.push({ start: block.start, node });
        contents.append(block.content);
      }
      renderedSource = markdown;
      sourceLayout = null;
      points = null;
      preview.replaceChildren(contents);
      return blocks.length > 0;
    },
    align
  };
}
