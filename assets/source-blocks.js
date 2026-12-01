// Map the rendered Markdown blocks back to their source ranges.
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
    const segments = tokens.slice(first, next);
    html.push('<!--' + marker + groups.length + '-->', md.renderer.render(segments, md.options, env));
    const range = token.map;
    const start = range ? lineStarts[range[0]] : null;
    const lineEnd = range ? (lineStarts[range[1]] ?? body.length) : null;
    const end = range ? start + body.slice(start, lineEnd).replace(/\n+$/, '').length : null;
    groups.push({
      rawHtml: segments.some(part => part.type === 'html_block' || part.children?.some(child =>
        child.type === 'html_inline' && !/^<(?:br\s*\/?\s*>|input class="task-list-item-checkbox")/i.test(child.content)
      )),
      start: range ? offset + start : null,
      end: range ? offset + end : null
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
    const parts = groups.slice(first, next);
    const end = parts.reduce((last, part) => part.end ?? last, group.end);
    return {
      start: group.start, end, rawHtml: parts.some(part => part.rawHtml),
      content: sanitize(fragment.innerHTML.replace(embeddedMarker, ''))
    };
  });
}
