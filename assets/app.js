/* 运行时 Markdown 笔记站 —— 纯前端渲染。
 * 数据来源：仓库里的 notes/**.md 与构建时生成的 notes/index.json
 */
import { bindEditor, encodeNotePath } from './editor.js';
import { renderSourceBlocks } from './source-blocks.js';

(function () {
  'use strict';

  var cfg = {
    // 清单位置。笔记正文一律按「仓库相对路径」取（清单里的 path 就是仓库路径），
    // 这样站点根目录和仓库根目录是同一个，图片相对路径也好算。
    manifestUrl: 'notes/index.json',
    repo: 'Tuzes/Tuzes.github.io',
    branch: 'main',
    pollMs: 60 * 1000               // 热更新轮询间隔
  };

  var el = {
    nav: document.getElementById('nav'),
    note: document.getElementById('note'),
    home: document.getElementById('home'),
    homeSub: document.getElementById('homeSub'),
    recent: document.getElementById('recentList'),
    status: document.getElementById('status'),
    banner: document.getElementById('banner'),
    bannerText: document.getElementById('bannerText'),
    bannerAction: document.getElementById('bannerAction'),
    bannerClose: document.getElementById('bannerClose'),
    filter: document.getElementById('filterInput'),
    editNote: document.getElementById('editNote'),
    editor: document.getElementById('wikiEditor'),
    repoLink: document.getElementById('repoLink'),
    buildInfo: document.getElementById('buildInfo'),
    menuBtn: document.getElementById('menuBtn'),
    backdrop: document.getElementById('backdrop'),
    sidebar: document.getElementById('sidebar'),
    main: document.getElementById('main')
  };

  var state = {
    manifest: null,
    current: null,     // { path, sha1, source }
    navigation: 0,
    filter: '',
    bannerAction: null
  };

  /* ---------------- markdown ---------------- */
  function createMarkdown(typographer) {
    var parser = window.markdownit({ html: true, linkify: true, typographer: typographer });
    if (window.markdownitFootnote) parser.use(window.markdownitFootnote);
    if (window.markdownitTaskLists) parser.use(window.markdownitTaskLists, { enabled: false });
    ['th_open', 'td_open'].forEach(function (type) {
      parser.renderer.rules[type] = function (tokens, index, options, env, renderer) {
        var token = tokens[index];
        var align = (token.attrGet('style') || '').match(/^text-align:(left|center|right)$/);
        if (align) token.attrSet('align', align[1]);
        return renderer.renderToken(tokens, index, options);
      };
    });
    return parser;
  }
  var md = createMarkdown(true);
  var documentMarkdown = createMarkdown(false);

  /* ---------------- utils ---------------- */
  function $(id) { return document.getElementById(id); }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function basename(p) { return p.split('/').pop().replace(/\.md$/i, ''); }

  function noteDir(path) {
    var parts = path.split('/');
    parts.pop();
    return parts.length ? parts.join('/') + '/' : './';
  }

  function resolveNoteResource(src, path) {
    var raw = md.normalizeLink(src);
    if (!md.validateLink(raw)) return '';
    try { return new URL(raw, new URL(encodeNotePath(noteDir(path)), location.href)).href; }
    catch (e) { return ''; }
  }

  function slugify(text) {
    return String(text)
      .toLowerCase()
      .replace(/<[^>]*>/g, '')
      .trim()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'section';
  }

  function splitFrontmatter(src) {
    var m = src.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
    if (!m) return { data: {}, body: src.replace(/^\uFEFF/, '') };
    var data = {};
    m[1].split(/\r?\n/).forEach(function (line) {
      var kv = line.match(/^([\w-]+)\s*:\s*(.*)$/);
      if (!kv) return;
      var value = kv[2].trim().replace(/^["']|["']$/g, '');
      if (value.charAt(0) === '[' && value.charAt(value.length - 1) === ']') {
        value = value.slice(1, -1).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      }
      data[kv[1]] = value;
    });
    return { data: data, body: src.replace(/^\uFEFF/, '').slice(m[0].length) };
  }

  function fmtDate(v) {
    if (!v) return '';
    var s = String(v);
    return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
  }

  function clearNode(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  /* ---------------- manifest ---------------- */
  function fetchManifest() {
    var url = cfg.manifestUrl + '?v=' + Date.now();
    return fetch(url, { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status + ' — ' + url);
      return res.json();
    });
  }

  /* ---------------- routing ---------------- */
  function routePath() {
    var raw = location.hash.replace(/^#/, '');
    if (!raw || raw === '/') return null;
    try { return decodeURIComponent(raw.replace(/^\//, '')); }
    catch (e) { return raw.replace(/^\//, ''); }
  }

  function goHome() {
    if (location.hash && location.hash !== '#/') location.hash = '#/';
    else showHome();
  }

  /* ---------------- sidebar ---------------- */
  function sortedFiles(files) {
    return files.slice().sort(function (a, b) {
      var da = a.date || '', db = b.date || '';
      if (da !== db) return db.localeCompare(da);
      return a.path.localeCompare(b.path, 'zh');
    });
  }

  function buildTree(files) {
    var root = { name: '', dirs: new Map(), files: [] };
    files.forEach(function (f) {
      var parts = f.path.split('/');
      parts.pop();
      var node = root;
      parts.forEach(function (dir) {
        if (!node.dirs.has(dir)) node.dirs.set(dir, { name: dir, dirs: new Map(), files: [] });
        node = node.dirs.get(dir);
      });
      node.files.push(f);
    });
    return root;
  }

  function matchesFilter(f) {
    if (!state.filter) return true;
    var needle = state.filter.toLowerCase();
    return (f.title || '').toLowerCase().indexOf(needle) >= 0 ||
           f.path.toLowerCase().indexOf(needle) >= 0 ||
           (f.tags || []).join(' ').toLowerCase().indexOf(needle) >= 0;
  }

  function navLink(f) {
    var a = document.createElement('a');
    a.className = 'nav-link';
    a.href = '#/' + encodeNotePath(f.path);
    a.title = f.path;
    a.dataset.path = f.path;
    if (f.date) {
      var d = document.createElement('span');
      d.className = 'nav-date';
      d.textContent = fmtDate(f.date).slice(5) || '';
      a.appendChild(d);
    }
    a.appendChild(document.createTextNode(f.title || basename(f.path)));
    return a;
  }

  function renderTree(node, container, depth) {
    Array.from(node.dirs.values())
      .sort(function (a, b) { return a.name.localeCompare(b.name, 'zh'); })
      .forEach(function (dirNode) {
        var det = document.createElement('details');
        det.className = 'nav-dir';
        det.dataset.depth = String(depth);
        det.open = true;
        var sum = document.createElement('summary');
        sum.textContent = dirNode.name;
        det.appendChild(sum);
        var box = document.createElement('div');
        box.className = 'nav-items';
        renderTree(dirNode, box, depth + 1);
        det.appendChild(box);
        container.appendChild(det);
      });

    sortedFiles(node.files).forEach(function (f) {
      if (matchesFilter(f)) container.appendChild(navLink(f));
    });
  }

  function renderNav() {
    clearNode(el.nav);
    if (!state.manifest) return;

    var visible = state.manifest.files.filter(matchesFilter);
    if (!visible.length) {
      var p = document.createElement('p');
      p.className = 'nav-hint';
      p.textContent = state.filter ? '没有匹配的笔记' : '还没有笔记';
      el.nav.appendChild(p);
      return;
    }

    var tree = buildTree(visible);
    renderTree(tree, el.nav, 0);
    markActive();
  }

  function markActive() {
    var path = state.current && state.current.path;
    var links = el.nav.querySelectorAll('.nav-link');
    for (var i = 0; i < links.length; i++) {
      var isActive = links[i].dataset.path === path;
      links[i].classList.toggle('active', isActive);
      if (isActive) links[i].setAttribute('aria-current', 'page');
      else links[i].removeAttribute('aria-current');
    }
    var active = el.nav.querySelector('.nav-link.active');
    if (active && active.scrollIntoView) {
      try { active.scrollIntoView({ block: 'nearest' }); } catch (e) { /* noop */ }
    }
  }

  /* ---------------- home ---------------- */
  function showHome() {
    state.navigation++;
    state.current = null;
    el.note.hidden = true;
    el.note.innerHTML = '';
    el.status.hidden = true;
    el.home.hidden = false;
    el.editNote.hidden = true;
    document.title = 'Tuzes 的笔记';
    document.body.classList.remove('drawer-open');
    markActive();

    var files = state.manifest ? state.manifest.files : [];
    var recent = sortedFiles(files).slice(0, 12);
    el.homeSub.textContent = files.length
      ? '共 ' + files.length + ' 篇笔记 · 最近更新 ' + fmtDate(recent[0] && recent[0].date || (state.manifest && state.manifest.generatedAt))
      : '仓库里还没有笔记';
    clearNode(el.recent);
    recent.forEach(function (f) {
      var li = document.createElement('li');
      var t = document.createElement('time');
      t.textContent = fmtDate(f.date) || '—';
      var a = document.createElement('a');
      a.href = '#/' + encodeNotePath(f.path);
      a.textContent = f.title || basename(f.path);
      li.appendChild(t);
      li.appendChild(a);
      if (f.excerpt) {
        var e = document.createElement('span');
        e.className = 'excerpt';
        e.textContent = f.excerpt;
        a.appendChild(e);
      }
      el.recent.appendChild(li);
    });
    try { window.scrollTo({ top: 0 }); } catch (e) { /* noop */ }
  }

  /* ---------------- rendering ---------------- */
  function highlightIds(article) {
    var seen = Object.create(null);
    var headings = article.querySelectorAll('h1, h2, h3, h4');
    Array.prototype.forEach.call(headings, function (h) {
      if (h.id) return;
      var base = slugify(h.textContent);
      var id = base, n = 1;
      while (seen[id]) { id = base + '-' + (++n); }
      seen[id] = true;
      h.id = id;
    });
  }

  function buildToc(article) {
    var items = article.querySelectorAll('h2, h3');
    if (items.length < 2) return null;

    var det = document.createElement('details');
    det.className = 'toc';
    det.open = items.length <= 14;
    var sum = document.createElement('summary');
    sum.textContent = '目录';
    det.appendChild(sum);
    var ul = document.createElement('ul');

    Array.prototype.forEach.call(items, function (h) {
      var li = document.createElement('li');
      if (h.tagName === 'H3') li.className = 'lv3';
      var a = document.createElement('a');
      a.href = '#' + h.id;
      a.textContent = h.textContent;
      a.addEventListener('click', function (ev) {
        ev.preventDefault();
        var top = h.getBoundingClientRect().top + window.scrollY - 64;
        try { window.scrollTo({ top: top, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, top); }
        history.replaceState(null, '', '#' + location.hash.split('#')[1] + '');
      });
      li.appendChild(a);
      ul.appendChild(li);
    });
    det.appendChild(ul);
    return det;
  }

  function fixResourceUrls(article, notePath) {
    var siteUrl = new URL('./', location.href);
    var baseUrl = new URL(encodeNotePath(noteDir(notePath)), siteUrl);

    Array.prototype.forEach.call(article.querySelectorAll('img'), function (img) {
      var src = img.getAttribute('src');
      if (!src) return;
      if (!/^(https?:|data:|blob:|\/)/i.test(src)) {
        try { img.src = new URL(src, baseUrl).href; } catch (e) { /* keep */ }
      }
      img.setAttribute('loading', 'lazy');
      img.setAttribute('decoding', 'async');
    });

    Array.prototype.forEach.call(article.querySelectorAll('a'), function (a) {
      var href = a.getAttribute('href');
      if (!href) return;
      if (/^https?:/i.test(href)) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        return;
      }
      if (href.charAt(0) === '#' || /^(mailto:|tel:)/i.test(href)) return;
      var abs;
      try { abs = new URL(href, baseUrl); } catch (e) { return; }
      if (/\.md$/i.test(abs.pathname) && abs.origin === siteUrl.origin && abs.pathname.startsWith(siteUrl.pathname)) {
        a.href = '#/' + abs.pathname.slice(siteUrl.pathname.length);
        a.removeAttribute('target');
      } else {
        a.href = abs.href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
    });
  }

  function addCopyButtons(article) {
    Array.prototype.forEach.call(article.querySelectorAll('pre'), function (pre) {
      var code = pre.querySelector('code');
      if (!code) return;
      var btn = document.createElement('button');
      btn.className = 'copy-btn';
      btn.type = 'button';
      btn.textContent = '复制';
      btn.addEventListener('click', function () {
        var text = code.innerText;
        var done = function () {
          btn.textContent = '已复制';
          setTimeout(function () { btn.textContent = '复制'; }, 1400);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done, function () { btn.textContent = '失败'; });
        } else {
          var ta = document.createElement('textarea');
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          try { document.execCommand('copy'); done(); } catch (e) { btn.textContent = '失败'; }
          document.body.removeChild(ta);
        }
      });
      pre.appendChild(btn);
    });
  }

  function renderMarkdownHtml(html, path, preview, forEditing) {
    var markup = window.DOMPurify.sanitize(html, {
      RETURN_DOM_FRAGMENT: true,
      ADD_ATTR: ['target', 'rel', 'align', 'loading', 'decoding'],
      FORBID_TAGS: ['form', 'style'],
      FORBID_ATTR: ['style'],
      SANITIZE_NAMED_PROPS: preview
    });
    if (forEditing) return markup;
    fixResourceUrls(markup, path);
    Array.prototype.forEach.call(markup.querySelectorAll('pre code'), function (code) {
      if (window.hljs) {
        try { window.hljs.highlightElement(code); } catch (e) { /* noop */ }
      }
    });
    return markup;
  }

  function renderMarkdown(article, body, path, preview) {
    if (window.DOMPurify && window.DOMPurify.isSupported) {
      article.replaceChildren(renderMarkdownHtml(md.render(body), path, preview));
    } else {
      article.textContent = body;
    }
  }

  function renderNote(src, path) {
    var parsed = splitFrontmatter(src);
    var data = parsed.data;
    var article = el.note;
    renderMarkdown(article, parsed.body, path, false);
    article.hidden = false;
    el.home.hidden = true;
    el.status.hidden = true;
    addCopyButtons(article);

    highlightIds(article);
    var toc = buildToc(article);

    var title = data.title || (article.querySelector('h1') && article.querySelector('h1').textContent) || basename(path);

    var meta = document.createElement('div');
    meta.className = 'note-meta';
    if (data.date) {
      var time = document.createElement('span');
      time.textContent = '📅 ' + fmtDate(data.date);
      meta.appendChild(time);
    }
    (Array.isArray(data.tags) ? data.tags : []).forEach(function (tag) {
      var s = document.createElement('span');
      s.className = 'tag';
      s.textContent = '#' + tag;
      meta.appendChild(s);
    });
    var pathSpan = document.createElement('span');
    pathSpan.className = 'path';
    pathSpan.textContent = path;
    meta.appendChild(pathSpan);

    var first = article.firstChild;
    if (first) article.insertBefore(meta, first); else article.appendChild(meta);
    if (toc) article.insertBefore(toc, meta.nextSibling);

    document.title = title + ' · Tuzes 的笔记';
    el.editNote.hidden = false;

    markActive();
    return title;
  }

  /* ---------------- navigation ---------------- */
  function openNote(path, opts) {
    opts = opts || {};
    if (!state.manifest) return Promise.resolve();
    var request = ++state.navigation;
    state.current = null;
    el.editNote.hidden = true;
    hideBanner();
    if (!path.startsWith('notes/') || !/\.md$/i.test(path) || path.split('/').some(function (segment) {
      return !segment || segment === '.' || segment === '..' || segment.includes('\\');
    })) {
      el.note.hidden = true;
      el.home.hidden = true;
      showStatus('找不到这篇笔记。');
      return Promise.resolve();
    }
    var file = null;
    for (var i = 0; i < state.manifest.files.length; i++) {
      if (state.manifest.files[i].path === path) { file = state.manifest.files[i]; break; }
    }

    var bust = file ? file.sha1.slice(0, 8) : String(Date.now());
    var url = encodeNotePath(path) + '?v=' + bust;

    var prevScroll = opts.keepScroll ? window.scrollY : 0;

    return fetch(url, { cache: 'default' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.text();
      })
      .then(function (text) {
        if (request !== state.navigation) return;
        state.current = { path: path, sha1: file ? file.sha1 : null, source: text };
        renderNote(text, path);
        if (!opts.keepScroll) {
          try { window.scrollTo({ top: 0 }); } catch (e) { /* noop */ }
        } else {
          try { window.scrollTo({ top: prevScroll }); } catch (e) { /* noop */ }
        }
        document.body.classList.remove('drawer-open');
        el.menuBtn.setAttribute('aria-expanded', 'false');
        if (el.backdrop) el.backdrop.hidden = true;
      })
      .catch(function (err) {
        if (request !== state.navigation) return;
        state.current = null;
        el.note.hidden = true;
        el.home.hidden = true;
        showStatus('加载笔记失败：' + escapeHtml(path) + '<br>(' + escapeHtml(err.message) + ')');
      });
  }

  function showStatus(html) {
    el.status.hidden = false;
    el.status.innerHTML = html;
  }

  /* ---------------- banner ---------------- */
  function showBanner(text, actionLabel, action) {
    el.bannerText.textContent = text;
    state.bannerAction = action || null;
    if (actionLabel && action) {
      el.bannerAction.hidden = false;
      el.bannerAction.textContent = actionLabel;
    } else {
      el.bannerAction.hidden = true;
    }
    el.banner.hidden = false;
  }

  function hideBanner() {
    el.banner.hidden = true;
    state.bannerAction = null;
  }

  /* ---------------- hot reload ---------------- */
  function poll() {
    if (document.hidden || !state.manifest) return Promise.resolve();
    return fetchManifest().then(function (next) {
      if (!state.manifest || next.buildId === state.manifest.buildId) return;
      state.manifest = next;
      renderNav();
      updateBuildInfo();

      if (!state.current) {
        if (!routePath()) showHome();
        return;
      }

      var file = null;
      for (var i = 0; i < next.files.length; i++) {
        if (next.files[i].path === state.current.path) { file = next.files[i]; break; }
      }
      if (!file) {
        showBanner('这篇笔记在最新版本里已不存在', '回到目录', goHome);
      } else if (file.sha1 !== state.current.sha1) {
        showBanner('内容已更新', '重新加载', function () {
          hideBanner();
          var p = state.current.path;
          openNote(p, { keepScroll: true });
        });
      }
    }).catch(function () { /* 离线或部署中，静默 */ });
  }

  function updateBuildInfo() {
    if (!state.manifest) return;
    var when = state.manifest.generatedAt ? new Date(state.manifest.generatedAt) : null;
    el.buildInfo.textContent = when
      ? '更新于 ' + when.toLocaleString('zh-CN', { hour12: false })
      : '';
    el.buildInfo.title = 'build ' + (state.manifest.buildId || '');
  }

  /* ---------------- events ---------------- */
  function bind() {
    window.addEventListener('hashchange', function () {
      var p = routePath();
      if (p) openNote(p);
      else if (state.manifest) showHome();
    });

    el.filter.addEventListener('input', function (e) {
      state.filter = e.target.value.trim();
      renderNav();
    });
    el.filter.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { el.filter.value = ''; state.filter = ''; renderNav(); el.filter.blur(); }
    });

    el.bannerClose.addEventListener('click', hideBanner);
    el.bannerAction.addEventListener('click', function () {
      var fn = state.bannerAction;
      if (typeof fn === 'function') fn();
    });

    el.menuBtn.addEventListener('click', function () {
      var open = document.body.classList.toggle('drawer-open');
      el.menuBtn.setAttribute('aria-expanded', String(open));
      if (el.backdrop) el.backdrop.hidden = !open;
    });
    if (el.backdrop) {
      el.backdrop.addEventListener('click', function () {
        document.body.classList.remove('drawer-open');
        el.menuBtn.setAttribute('aria-expanded', 'false');
        el.backdrop.hidden = true;
      });
    }

    document.addEventListener('keydown', function (e) {
      if (el.editor.open) return;
      if (e.key === 'Escape') {
        document.body.classList.remove('drawer-open');
        el.menuBtn.setAttribute('aria-expanded', 'false');
        if (el.backdrop) el.backdrop.hidden = true;
      }
      if (e.key === '/' && document.activeElement !== el.filter &&
          !/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '')) {
        e.preventDefault();
        el.filter.focus();
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) poll();
    });

    el.repoLink.href = 'https://github.com/' + cfg.repo;
  }

  /* ---------------- boot ---------------- */
  function readSourceBlocks(source, path, forEditing) {
    var body = splitFrontmatter(source).body;
    var offset = source.length - body.length;
    if (!window.DOMPurify || !window.DOMPurify.isSupported) {
      return { offset: offset, blocks: body ? [{ start: offset, end: source.length, content: document.createTextNode(body) }] : [] };
    }
    return { offset: offset, blocks: renderSourceBlocks(forEditing ? documentMarkdown : md, body, offset, function (html) {
      return renderMarkdownHtml(html, path, true, forEditing);
    }) };
  }

  function boot() {
    bind();
    bindEditor({
      repo: cfg.repo,
      branch: cfg.branch,
      currentNote: function () { return state.current; },
      renderBlocks: function (source, path) {
        return readSourceBlocks(source, path, false).blocks;
      },
      readDocument: function (source) { return readSourceBlocks(source, '', true); },
      resolveImage: resolveNoteResource,
      normalizeLink: function (url) {
        var normalized = md.normalizeLink(url);
        return md.validateLink(normalized) ? normalized : '';
      },
      renderPreview: function (source, path, article) {
        var body = splitFrontmatter(source).body;
        renderMarkdown(article, body, path, true);
        return Boolean(body.trim());
      }
    });
    fetchManifest()
      .then(function (manifest) {
        state.manifest = manifest;
        renderNav();
        updateBuildInfo();
        var p = routePath();
        if (p) return openNote(p);
        showHome();
      })
      .catch(function (err) {
        showStatus(
          '还没拿到笔记目录（<code>notes/index.json</code>）。<br>' +
          '可能是首次部署还没跑完，或者 Pages 源还没切到 GitHub Actions。<br><br>' +
          '<span style="opacity:.7">' + escapeHtml(err.message) + '</span><br><br>' +
          '<button class="banner-btn" onclick="location.reload()">重试</button>'
        );
      });

    setInterval(poll, cfg.pollMs);
  }

  /* 供本地测试 / 调试使用 */
  window.__notes = {
    openNote: openNote,
    poll: poll,
    get manifest() { return state.manifest; },
    get current() { return state.current; },
    goHome: goHome
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
