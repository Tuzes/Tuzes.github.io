import { bindPreviewScroll } from './preview-scroll.js';

export function encodeNotePath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

const normalizeSource = text => text.replace(/\r\n?/g, '\n');
const mobileLayout = matchMedia('(max-width: 740px)');

const formats = {
  heading: { before: '## ', placeholder: '标题', block: true },
  bold: { before: '**', after: '**', placeholder: '加粗文字' },
  list: { before: '- ', placeholder: '列表项', block: true },
  task: { before: '- [ ] ', placeholder: '待办事项', block: true },
  link: { before: '[', after: '](https://example.com)', placeholder: '链接文字', url: true },
  image: { before: '![', after: '](https://example.com/image.png)', placeholder: '图片说明', url: true },
  code: { before: '```\n', after: '\n```', placeholder: '代码', block: true },
  table: { before: '', placeholder: '| 列一 | 列二 |\n| --- | --- |\n| 内容 | 内容 |', block: true, template: true }
};

function validPath(path) {
  return path.startsWith('notes/') && /\.md$/i.test(path) && path.split('/').every(part =>
    part && !/^[.]|[. ]$|[\x00-\x1f<>:"\\|?*]/.test(part) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)
  );
}

function encodeContent(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

function decodeContent(encoded) {
  return new TextDecoder().decode(Uint8Array.from(atob(encoded.replace(/\s/g, '')), char => char.charCodeAt(0)));
}

export function bindEditor({ repo, branch, currentNote, renderPreview, renderBlocks, readDocument, resolveImage, normalizeLink }) {
  const dialog = document.getElementById('wikiEditor');
  const get = name => dialog.querySelector('#editor' + name);
  const pathInput = get('Path');
  const source = get('Source');
  const tools = get('Tools');
  const views = get('Views');
  const panes = get('Panes');
  const preview = get('Preview');
  const previewScroll = get('PreviewScroll') || preview.parentElement;
  const syncScroll = get('SyncScroll');
  const syncEnabled = () => dialog.open && panes.dataset.mode === 'split' && syncScroll?.checked;
  const previewSync = syncScroll && bindPreviewScroll({ source, preview, scroll: previewScroll, enabled: syncEnabled });
  const draftStatus = get('DraftStatus');
  const publish = get('Publish');
  const publishForm = get('PublishForm');
  const token = get('Token');
  const commitLink = get('CommitLink');
  const reload = get('Reload');
  const apiRoot = 'https://api.github.com/repos/' + repo;
  const repoUrl = 'https://github.com/' + repo;
  const [owner, repository] = repo.split('/');
  get('TokenHelp').href = 'https://github.com/settings/personal-access-tokens/new?' + new URLSearchParams({
    name: repository + ' 笔记编辑器', target_name: owner, contents: 'write'
  });

  let note = null;
  let latest = null;
  let previewTimer;
  let busy = false;
  let draftSaved = true;
  let storedDraft = null;
  let visual;
  let opening = false;

  const draftKey = () => 'wiki-draft:' + repo + ':' + branch + ':' + (note.path || 'new');
  const pathValue = () => note.path || 'notes/' + pathInput.value.trim().replace(/^notes\//, '');
  const hasChanges = () => source.value !== normalizeSource(note.source) || (!note.path && Boolean(pathInput.value));
  const previewPath = () => validPath(pathValue()) ? pathValue() : 'notes/draft.md';
  const visualArticle = get('VisualArticle');

  async function loadDocumentEditor() {
    const { bindDocumentEditor } = await import('./document-editor.js');
    visual = bindDocumentEditor({
      article: visualArticle,
      readDocument,
      writeText: value => { source.value = value; updateDraft(); },
      resolveImage: url => resolveImage(url, previewPath()),
      normalizeLink,
      isBusy: () => busy
    });
  }

  function writeDraft(value) {
    try {
      const key = draftKey();
      const saved = localStorage.getItem(key);
      if (saved === value) {
        storedDraft = value;
        return '';
      }
      if (saved !== storedDraft) return '另一标签页已修改草稿，请下载当前内容备份';
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      storedDraft = value;
      return '';
    } catch {
      return '无法自动保存，请下载草稿备份';
    }
  }

  function saveDraft() {
    const changed = hasChanges();
    const value = changed ? JSON.stringify({ source: source.value, base: note.source, path: pathInput.value }) : null;
    const issue = (changed || storedDraft !== null) ? writeDraft(value) : '';
    draftSaved = !issue;
    const label = changed ? (issue || '草稿已保存到本机') : '暂无未发布修改';
    if (draftStatus.textContent !== label) draftStatus.textContent = label;
    draftStatus.classList.toggle('has-draft', changed && draftSaved);
  }

  function readDraft() {
    storedDraft = null;
    try {
      storedDraft = localStorage.getItem(draftKey());
      const draft = JSON.parse(storedDraft);
      if (draft && [draft.source, draft.base, draft.path].every(value => typeof value === 'string')) return draft;
    } catch { /* 无法读取时仍可编辑和下载 */ }
    return null;
  }

  function setResult(message, kind, commit) {
    get('Result').hidden = !message;
    get('Result').dataset.kind = kind || '';
    get('Message').textContent = message;
    reload.hidden = latest === null;
    commitLink.hidden = !commit;
    if (commit) commitLink.href = repoUrl + '/commit/' + encodeURIComponent(commit);
    else commitLink.removeAttribute('href');
  }

  function updatePreview() {
    if (panes.dataset.mode === 'write' || panes.dataset.mode === 'visual') return;
    const top = previewScroll.scrollTop;
    const markdown = source.value;
    const path = previewPath();
    const hasBody = syncEnabled()
      ? previewSync.render(markdown, renderBlocks(markdown, path))
      : renderPreview(markdown, path, preview);
    get('PreviewEmpty').hidden = hasBody;
    preview.hidden = !hasBody;
    previewScroll.scrollTop = top;
    previewSync?.align();
  }

  function setView(mode) {
    panes.dataset.mode = mode;
    if (syncScroll) get('SyncScrollLabel').hidden = mode !== 'split';
    for (const button of views.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    }
    if (mode === 'visual') visual.load(source.value);
    else updatePreview();
  }

  function updateDraft() {
    saveDraft();
    get('Count').textContent = source.value.length.toLocaleString('zh-CN') + ' 字符';
    clearTimeout(previewTimer);
    previewTimer = setTimeout(updatePreview, 120);
  }

  function setNoteLabels() {
    get('Title').textContent = note.path ? '编辑笔记' : '新建笔记';
    pathInput.readOnly = Boolean(note.path) || busy;
  }

  async function open(current) {
    if (dialog.open || opening) return;
    if (visualArticle && !visual) {
      opening = true;
      try { await loadDocumentEditor(); }
      catch { /* Source editing remains available if the editor fails to load. */ }
      finally { opening = false; }
      views.querySelector('[data-mode="visual"]').disabled = !visual;
    }
    note = current ? { path: current.path, source: current.source } : { path: '', source: '' };
    const draft = readDraft();
    const publishedSource = note.source;
    if (draft) note.source = draft.base;
    const alreadyPublished = draft && note.path && normalizeSource(publishedSource) === draft.source;
    if (alreadyPublished) note.source = publishedSource;
    pathInput.value = note.path ? note.path.slice('notes/'.length) : draft?.path || '';
    source.value = draft && !alreadyPublished ? draft.source : publishedSource;
    latest = null;
    setResult(draft && !alreadyPublished ? '已恢复上次的草稿。' : '');
    setNoteLabels();
    updateDraft();
    const mode = visual ? 'visual' : mobileLayout.matches ? 'write' : 'split';
    if (visualArticle && !visual) setResult('文档编辑加载失败，可以继续使用源码或并排模式。', 'error');
    visual?.reset();
    setView(mode);
    dialog.showModal();
    if (visual) {
      get('VisualScroll').scrollTop = 0;
      if (!mobileLayout.matches || !source.value.trim()) visual.focus();
    } else source.focus();
  }

  function close() {
    if (busy) return;
    saveDraft();
    if (hasChanges() && !draftSaved && !window.confirm('草稿无法自动保存，仍要返回阅读吗？')) return;
    clearTimeout(previewTimer);
    visual?.reset();
    hidePublish();
    dialog.close();
  }

  function insertFormat(name) {
    const format = formats[name];
    if (busy || !format) return;
    if (panes.dataset.mode === 'visual') {
      visual.applyFormat(name);
      return;
    }
    if (panes.dataset.mode === 'preview') setView('write');
    const field = source;
    const value = field.value;
    let start = field.selectionStart;
    let end = field.selectionEnd;
    if (format.block) {
      start = start === 0 ? 0 : value.lastIndexOf('\n', start - 1) + 1;
      if (format.template) {
        end = start;
      } else if (end === start || value[end - 1] !== '\n') {
        const lineEnd = value.indexOf('\n', end);
        end = lineEnd < 0 ? value.length : lineEnd;
      } else {
        end--;
      }
    }
    const selected = value.slice(start, end);
    const body = selected || format.placeholder;
    const suffix = format.after || '';
    const trailingLine = format.block && end < value.length && value[end] !== '\n' ? '\n' : '';
    const insertion = format.before + body + suffix + trailingLine;
    const bodyStart = start + format.before.length;
    field.focus();
    field.setSelectionRange(start, end);
    // insertText retains the native undo history where supported.
    if (!document.execCommand('insertText', false, insertion)) {
      field.setRangeText(insertion, start, end, 'end');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (format.url && selected) field.setSelectionRange(bodyStart + body.length + 2, start + insertion.length - 1);
    else field.setSelectionRange(bodyStart, bodyStart + body.length);
  }

  function preparePublish() {
    if (busy) return false;
    if (!validPath(pathValue())) {
      latest = null;
      setResult('请填写有效的 .md 路径，例如「技术/新笔记.md」。', 'error');
      pathInput.focus();
      return false;
    }
    if ((!note.path && !source.value.trim()) || !hasChanges()) {
      latest = null;
      setResult(note.path ? '这篇笔记暂无可发布的修改。' : '写点内容后就可以发布了。', 'error');
      return false;
    }
    publishForm.hidden = false;
    token.focus();
    return true;
  }

  function hidePublish() {
    token.value = '';
    publishForm.hidden = true;
  }

  function setBusy(value) {
    busy = value;
    for (const name of ['Close', 'Publish', 'Commit', 'CancelPublish', 'Reload']) get(name).disabled = value;
    for (const button of tools.querySelectorAll('button')) button.disabled = value;
    source.readOnly = value;
    visual?.setBusy(value);
    token.readOnly = value;
    setNoteLabels();
  }

  async function githubRequest(url, method, credential, body, accept = 'application/vnd.github+json') {
    try {
      return await fetch(url, {
        method,
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(20000),
        headers: {
          Accept: accept,
          Authorization: 'Bearer ' + credential,
          'X-GitHub-Api-Version': '2026-03-10',
          ...(body && { 'Content-Type': 'application/json' })
        },
        body: body ? JSON.stringify(body) : undefined
      });
    } catch {
      throw new Error(method === 'PUT'
        ? '未收到 GitHub 的提交结果。可以重试，编辑器会先检查仓库里的版本。'
        : '无法连接 GitHub，请检查网络后重试。');
    }
  }

  function githubError(response) {
    if (response.status === 401) return '访问令牌无效或已过期。';
    if (response.status === 403 || response.status === 429) {
      return 'GitHub 拒绝了请求。请检查令牌权限、分支规则或 API 限流。';
    }
    if (response.status === 409 || response.status === 422) {
      return 'GitHub 未接受提交。请重试以检查文件版本和路径，或查看仓库的分支规则。';
    }
    return 'GitHub 请求失败（HTTP ' + response.status + '），请重试。';
  }

  function finishPublish(path, content, commit) {
    writeDraft(null);
    storedDraft = null;
    note = { path, source: content };
    pathInput.value = path.slice('notes/'.length);
    hidePublish();
    updateDraft();
    setResult(commit ? '已提交到 GitHub。站点会在 Pages 部署完成后更新。' : 'GitHub 已有这份内容。若刚提交，请等待 Pages 部署。', 'success', commit);
  }

  async function submit(event) {
    event.preventDefault();
    if (!preparePublish()) return;
    const credential = token.value.trim();
    if (!credential) {
      setResult('请输入 GitHub 访问令牌。', 'error');
      return;
    }
    const path = pathValue();
    const content = source.value;
    const url = apiRoot + '/contents/' + encodeNotePath(path);
    latest = null;
    setBusy(true);
    setResult('正在检查 GitHub 上的文件版本…');

    try {
      const response = await githubRequest(url + '?ref=' + encodeURIComponent(branch), 'GET', credential, null, 'application/vnd.github.object+json');
      let sha;
      if (response.ok) {
        const file = await response.json();
        if (file.type !== 'file' || !file.sha || !['base64', 'none'].includes(file.encoding)) {
          throw new Error('该路径在 GitHub 上不是可编辑的 Markdown 文件。');
        }
        sha = file.sha;
        let encoded = file.content;
        if (file.encoding === 'none') {
          const blob = await githubRequest(apiRoot + '/git/blobs/' + encodeURIComponent(sha), 'GET', credential);
          if (!blob.ok) throw new Error(githubError(blob));
          encoded = (await blob.json()).content;
        }
        const remote = normalizeSource(decodeContent(encoded));
        if (remote === content) {
          finishPublish(path, content);
          return;
        }
        if (!note.path) throw new Error('该文件路径已存在，请换一个名字。');
        if (remote !== normalizeSource(note.source)) {
          latest = remote;
          throw new Error('GitHub 上的笔记已有更新。可以先下载草稿，再载入 GitHub 版本合并。');
        }
      } else if (response.status !== 404 || note.path) {
        throw new Error(response.status === 404 ? 'GitHub 上找不到这篇笔记，请检查令牌权限或下载草稿。' : githubError(response));
      }

      setResult('正在提交到 GitHub…');
      const result = await githubRequest(url, 'PUT', credential, {
        message: (note.path ? '更新笔记：' : '新建笔记：') + path.slice('notes/'.length),
        content: encodeContent(content),
        branch,
        ...(sha && { sha })
      });
      if (!result.ok) throw new Error(githubError(result));
      const saved = await result.json();
      finishPublish(path, content, saved.commit?.sha);
    } catch (error) {
      setResult(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  document.getElementById('newNote').addEventListener('click', () => open());
  document.getElementById('editNote').addEventListener('click', () => {
    const current = currentNote();
    if (current && validPath(current.path)) open(current);
  });
  get('Close').addEventListener('click', close);
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (!busy && !publishForm.hidden) {
      hidePublish();
      publish.focus();
    } else close();
  });

  source.addEventListener('input', updateDraft);
  pathInput.addEventListener('input', () => {
    updateDraft();
    visual?.refreshImages();
  });
  tools.addEventListener('mousedown', event => {
    if (panes.dataset.mode === 'visual' && event.target.closest('[data-insert]')) event.preventDefault();
  });
  tools.addEventListener('click', event => {
    const button = event.target.closest('[data-insert]');
    if (button) insertFormat(button.dataset.insert);
  });
  views.addEventListener('click', event => {
    const button = event.target.closest('[data-mode]');
    if (button && button.dataset.mode !== panes.dataset.mode) setView(button.dataset.mode);
  });
  syncScroll?.addEventListener('change', updatePreview);
  preview.addEventListener('click', event => {
    const link = event.target.closest('a');
    if (link?.getAttribute('href')?.startsWith('#')) event.preventDefault();
  });
  mobileLayout.addEventListener('change', event => {
    if (dialog.open && event.matches && panes.dataset.mode === 'split') setView('write');
  });
  dialog.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || !(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key === 'b' && event.target === source) {
      event.preventDefault();
      insertFormat('bold');
    }
    if (key === 's') {
      event.preventDefault();
      saveDraft();
    }
  });

  window.addEventListener('storage', event => {
    if (dialog.open && (event.key === draftKey() || event.key === null)) saveDraft();
  });

  window.addEventListener('beforeunload', event => {
    if (dialog.open && (busy || (hasChanges() && !draftSaved))) {
      event.preventDefault();
      event.returnValue = true;
    }
  });

  get('Download').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([source.value], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    const path = pathValue();
    link.href = url;
    link.download = validPath(path) ? path.split('/').pop() : '笔记草稿.md';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  publish.addEventListener('click', preparePublish);
  publishForm.addEventListener('submit', submit);
  get('CancelPublish').addEventListener('click', () => {
    hidePublish();
    publish.focus();
  });
  reload.addEventListener('click', () => {
    if (busy || latest === null || !window.confirm('载入 GitHub 版本会替换当前草稿。已经下载草稿备份了吗？')) return;
    note.source = source.value = latest;
    visual?.reset();
    latest = null;
    setResult('已载入 GitHub 上的版本。');
    hidePublish();
    updateDraft();
    if (panes.dataset.mode === 'preview') setView('write');
    if (panes.dataset.mode === 'visual') {
      visual.load(source.value);
      visual.focus();
    }
    else source.focus();
  });
}
