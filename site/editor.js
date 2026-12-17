// In-page editor and private comments for blog posts. Owner-only.
//
// Readers: this script does nothing unless the browser holds a GitHub token
// (set up once by visiting a post with ?edit). With a token:
//   - Comment: select text, add a private note. Notes live in the private
//     repo oroghene/blog-notes (comments/<post>.json), never in this site.
//   - Edit: the post body becomes editable, with a toolbar for bold, italic,
//     underline, font, size, colour, inline code and code blocks. Publish
//     commits the new body to this repo; GitHub Pages serves it a minute later.
(function () {
  'use strict';

  var CFG = {
    owner: 'oroghene', site: 'oroghene.github.io', siteBranch: 'main',
    notes: 'blog-notes', notesBranch: 'main', tokenKey: 'blogEditorToken'
  };
  var FONTS = [
    ['Default', ''],
    ['Serif', 'Georgia, "Times New Roman", serif'],
    ['Sans', 'system-ui, -apple-system, "Segoe UI", sans-serif'],
    ['Mono', 'ui-monospace, Menlo, Consolas, monospace'],
    ['Typewriter', '"Courier Prime", Courier, monospace']
  ];
  var SIZES = [['Small', '.85em'], ['Default', ''], ['Large', '1.25em'], ['Larger', '1.5em'], ['Huge', '2em']];
  var COLORS = [
    ['Default', ''], ['Accent', 'var(--pass)'], ['Red', 'var(--drop)'], ['Muted', 'var(--soft)'],
    ['Green', '#1f9d55'], ['Orange', '#d97706'], ['Purple', '#7c3aed']
  ];

  var body = document.querySelector('.article .body');
  // GitHub Pages serves a post at /posts/x.html and at /posts/x, so accept both.
  var pathMatch = location.pathname.match(/posts\/([^\/]+?)(?:\.html)?\/?$/);
  if (!body || !pathMatch) return;
  var slug = decodeURIComponent(pathMatch[1]);
  var postPath = 'posts/' + slug + '.html';
  var params = new URLSearchParams(location.search);
  var token = null;
  try { token = localStorage.getItem(CFG.tokenKey); } catch (e) {}

  // An Edit button in the header, next to the theme toggle. Without a token it
  // reloads the post with ?edit, which asks for one; with a token it starts editing.
  var headerBtn = null, themeBtn = document.getElementById('theme');
  if (themeBtn && themeBtn.parentNode.classList.contains('top')) {
    headerBtn = document.createElement('button');
    headerBtn.type = 'button';
    headerBtn.textContent = 'Edit';
    headerBtn.title = 'Edit this post (owner only)';
    var group = document.createElement('div');
    group.className = 'top-actions';
    group.style.cssText = 'display:flex;gap:6px 24px;align-items:center';
    themeBtn.parentNode.insertBefore(group, themeBtn);
    group.appendChild(headerBtn);
    group.appendChild(themeBtn);
    headerBtn.addEventListener('click', function () {
      if (!token) { params.set('edit', ''); location.search = params.toString(); }
    });
  }
  if (!token && !params.has('edit')) return; // readers: nothing more to do

  // ---------- small helpers ----------
  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'text') el.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), attrs[k]);
      else el.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return el;
  }
  function unwrap(el) {
    var p = el.parentNode;
    while (el.firstChild) p.insertBefore(el.firstChild, el);
    p.removeChild(el);
  }
  function rename(el, tag) {
    var n = document.createElement(tag);
    Array.prototype.forEach.call(el.attributes, function (a) { n.setAttribute(a.name, a.value); });
    while (el.firstChild) n.appendChild(el.firstChild);
    el.parentNode.replaceChild(n, el);
    return n;
  }
  function closestIn(node, test) {
    for (var n = node.nodeType === 3 ? node.parentNode : node; n && n !== body; n = n.parentNode) {
      if (n.nodeType === 1 && test(n)) return n;
    }
    return null;
  }
  function b64encode(str) {
    var bytes = new TextEncoder().encode(str), bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64decode(b64) {
    var bin = atob(b64.replace(/\n/g, '')), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  // ---------- GitHub ----------
  function gh(method, url, payload) {
    return fetch('https://api.github.com' + url, {
      method: method,
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      body: payload ? JSON.stringify(payload) : undefined,
      cache: 'no-store'
    }).then(function (r) {
      if (r.status === 404 && method === 'GET') return null;
      if (!r.ok) return r.text().then(function (t) {
        var msg = r.status + ' ' + r.statusText;
        try { msg += ': ' + JSON.parse(t).message; } catch (e) {}
        var err = new Error(msg); err.status = r.status; throw err;
      });
      return r.json();
    });
  }
  function getFile(repo, path, branch) {
    return gh('GET', '/repos/' + CFG.owner + '/' + repo + '/contents/' + path + '?ref=' + branch).then(function (f) {
      return f ? { sha: f.sha, text: b64decode(f.content) } : null;
    });
  }
  function putFile(repo, path, branch, text, sha, message) {
    var payload = { message: message, content: b64encode(text), branch: branch };
    if (sha) payload.sha = sha;
    return gh('PUT', '/repos/' + CFG.owner + '/' + repo + '/contents/' + path, payload);
  }

  // ---------- text offsets (formatting never changes the text, so offsets are stable) ----------
  function textNodes(root) {
    var out = [], w = document.createTreeWalker(root || body, NodeFilter.SHOW_TEXT), n;
    while ((n = w.nextNode())) out.push(n);
    return out;
  }
  function offsetsOf(range) {
    var pre = document.createRange();
    pre.setStart(body, 0);
    pre.setEnd(range.startContainer, range.startOffset);
    var start = pre.toString().length;
    return { start: start, end: start + range.toString().length };
  }
  function rangeAt(start, end) {
    var nodes = textNodes(), pos = 0, r = document.createRange(), s = false;
    for (var i = 0; i < nodes.length; i++) {
      var len = nodes[i].nodeValue.length;
      if (!s && start < pos + len) { r.setStart(nodes[i], start - pos); s = true; }
      if (s && end <= pos + len) { r.setEnd(nodes[i], end - pos); return r; }
      pos += len;
    }
    return null;
  }
  function selectedRange() {
    var sel = window.getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return null;
    var r = sel.getRangeAt(0);
    return body.contains(r.commonAncestorContainer) ? r : null;
  }
  function select(off) {
    var r = rangeAt(off.start, off.end);
    if (!r) return;
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  }

  // Text nodes inside the range, each split so it lies wholly inside.
  function segments(range, skipWhitespace) {
    var out = [];
    textNodes().forEach(function (n) {
      if (!range.intersectsNode(n)) return;
      var s = n === range.startContainer ? range.startOffset : 0;
      var e = n === range.endContainer ? range.endOffset : n.nodeValue.length;
      if (s >= e) return;
      if (skipWhitespace && !/\S/.test(n.nodeValue.slice(s, e))) return;
      out.push({ n: n, s: s, e: e });
    });
    return out.map(function (x) {
      var t = x.n;
      if (x.s > 0) t = t.splitText(x.s);
      if (x.e - x.s < t.nodeValue.length) t.splitText(x.e - x.s);
      return t;
    });
  }
  function wrapEach(nodes, make) {
    return nodes.map(function (t) {
      var el = make();
      t.parentNode.insertBefore(el, t);
      el.appendChild(t);
      return el;
    });
  }
  // Split el so that the piece covering `range` is el itself, with clones before/after.
  function isolate(el, range) {
    var r = document.createRange();
    if (el.contains(range.startContainer)) {
      r.setStart(el, 0); r.setEnd(range.startContainer, range.startOffset);
      if (r.toString().length) { var a = el.cloneNode(false); a.appendChild(r.extractContents()); el.parentNode.insertBefore(a, el); }
    }
    if (el.contains(range.endContainer)) {
      r = document.createRange();
      r.setStart(range.endContainer, range.endOffset); r.setEnd(el, el.childNodes.length);
      if (r.toString().length) { var b = el.cloneNode(false); b.appendChild(r.extractContents()); el.parentNode.insertBefore(b, el.nextSibling); }
    }
    return el;
  }
  // Remove a formatting from the selected text: elements matching `test` are split
  // at the selection's edges and `strip` is applied to the middle piece.
  function removeIn(off, test, strip) {
    var guard = 0, el;
    while (guard++ < 200) {
      var range = rangeAt(off.start, off.end);
      el = null;
      var all = body.querySelectorAll('*');
      for (var i = 0; i < all.length; i++) {
        if (test(all[i]) && range.intersectsNode(all[i]) && all[i].textContent.length) { el = all[i]; break; }
      }
      if (!el) return;
      strip(isolate(el, range));
    }
  }
  function tidy() {
    // merge neighbours that carry identical formatting, drop empty wrappers
    body.querySelectorAll('span, strong, em, u, b, i, code').forEach(function (el) {
      if (!el.textContent.length && !el.querySelector('img')) { el.remove(); return; }
      if (el.tagName === 'SPAN' && !el.getAttribute('style')) { unwrap(el); return; }
      var next = el.nextSibling;
      while (next && next.nodeType === 1 && next.tagName === el.tagName && next.getAttribute('style') === el.getAttribute('style') && !next.classList.contains('bp-cmt')) {
        while (next.firstChild) el.appendChild(next.firstChild);
        next.remove();
        next = el.nextSibling;
      }
    });
    body.normalize();
  }

  // ---------- formatting commands ----------
  var TAGS = { bold: ['STRONG', 'B'], italic: ['EM', 'I'], underline: ['U'] };
  function toggleTag(kind) {
    var off = current(); if (!off) return;
    var names = TAGS[kind];
    var range = rangeAt(off.start, off.end);
    var nodes = textNodes().filter(function (n) { return range.intersectsNode(n) && /\S/.test(n.nodeValue); });
    var all = nodes.length && nodes.every(function (n) { return closestIn(n, function (e) { return names.indexOf(e.tagName) >= 0; }); });
    change(function () {
      if (all) removeIn(off, function (e) { return names.indexOf(e.tagName) >= 0; }, unwrap);
      else wrapEach(segments(rangeAt(off.start, off.end), true).filter(function (t) {
        return !closestIn(t, function (e) { return names.indexOf(e.tagName) >= 0; });
      }), function () { return document.createElement(names[0].toLowerCase()); });
    }, off);
  }
  function setStyle(prop, value) {
    var off = current(); if (!off) return;
    change(function () {
      removeIn(off, function (e) { return e.style && e.style.getPropertyValue(prop) && e.tagName === 'SPAN'; }, function (e) {
        e.style.removeProperty(prop);
        if (!e.getAttribute('style')) unwrap(e);
      });
      if (value) wrapEach(segments(rangeAt(off.start, off.end), true), function () {
        var s = document.createElement('span'); s.style.setProperty(prop, value); return s;
      });
    }, off);
  }
  function clearFormatting() {
    var off = current(); if (!off) return;
    change(function () {
      removeIn(off, function (e) {
        return ['STRONG', 'B', 'EM', 'I', 'U', 'SPAN', 'FONT'].indexOf(e.tagName) >= 0 || (e.tagName === 'CODE' && !closestIn(e, function (x) { return x.tagName === 'PRE'; }));
      }, unwrap);
    }, off);
  }
  function inPre(n) { return closestIn(n, function (e) { return e.tagName === 'PRE'; }); }
  function toggleInlineCode() {
    var off = current(); if (!off) return;
    var range = rangeAt(off.start, off.end);
    var nodes = textNodes().filter(function (n) { return range.intersectsNode(n) && /\S/.test(n.nodeValue); });
    if (nodes.some(inPre)) return say('That text is already in a code block.');
    var all = nodes.length && nodes.every(function (n) { return closestIn(n, function (e) { return e.tagName === 'CODE'; }); });
    var block = function (n) { return closestIn(n, function (e) { return e.parentNode === body; }); };
    var oneBlock = block(range.startContainer) && block(range.startContainer) === block(range.endContainer);
    change(function () {
      if (all) removeIn(off, function (e) { return e.tagName === 'CODE'; }, unwrap);
      else if (oneBlock) {
        // Code is plain text: one <code> holding the selected text, inner formatting dropped.
        var r = rangeAt(off.start, off.end), text = r.toString();
        r.deleteContents();
        r.insertNode(h('code', { text: text }));
      }
      else wrapEach(segments(rangeAt(off.start, off.end), true).filter(function (t) {
        return !closestIn(t, function (e) { return e.tagName === 'CODE'; });
      }), function () { return document.createElement('code'); });
    }, off);
  }
  var BLOCKS = ['P', 'H2', 'H3', 'H4', 'UL', 'OL', 'PRE', 'BLOCKQUOTE'];
  function toggleCodeBlock() {
    var off = current(); if (!off) return;
    var range = rangeAt(off.start, off.end);
    var blocks = Array.prototype.filter.call(body.children, function (c) { return range.intersectsNode(c); });
    if (!blocks.length) return;
    if (blocks.some(function (b) { return BLOCKS.indexOf(b.tagName) < 0; })) return say("Code blocks can't include figures or tables.");
    change(function () {
      if (blocks.every(function (b) { return b.tagName === 'PRE'; })) {
        blocks.forEach(function (pre) {
          pre.textContent.replace(/\n+$/, '').split('\n').forEach(function (line) {
            body.insertBefore(h('p', { text: line }), pre);
          });
          pre.remove();
        });
        return;
      }
      var lines = [];
      blocks.forEach(function (b) {
        if (b.tagName === 'UL' || b.tagName === 'OL') Array.prototype.forEach.call(b.querySelectorAll('li'), function (li) { lines.push(li.textContent.trim()); });
        else lines.push(b.tagName === 'PRE' ? b.textContent.replace(/\n+$/, '') : b.textContent.trim());
      });
      var pre = h('pre', {}, [h('code', { text: lines.join('\n') })]);
      body.insertBefore(pre, blocks[0]);
      blocks.forEach(function (b) { b.remove(); });
    }, null);
  }

  // ---------- undo, edit state ----------
  var editing = false, original = '', undo = [], redo = [], lastSnap = 0, sourceBody = null;
  function plainBody() { var c = body.cloneNode(true); untts(c); c.querySelectorAll('mark.bp-cmt').forEach(unwrap); c.normalize(); return c.innerHTML; }
  function snapshot() { undo.push(plainBody()); if (undo.length > 200) undo.shift(); redo = []; lastSnap = Date.now(); }
  function restore(html) { body.innerHTML = html; anchorAll(); updateBar(); }
  function change(fn, off) {
    if (!editing) return;
    snapshot();
    fn();
    tidy();
    if (off) select(off);
    updateBar();
    placeToolbar();
  }
  function dirty() { return editing && plainBody() !== original; }
  var savedOff = null;
  function current() { var r = selectedRange(); if (r) savedOff = offsetsOf(r); return savedOff; }

  // ---------- comments ----------
  var comments = [], notesSha = null, notesLoaded = false;
  var notesPath = 'comments/' + slug + '.json';
  function loadComments() {
    return getFile(CFG.notes, notesPath, CFG.notesBranch).then(function (f) {
      notesSha = f ? f.sha : null;
      comments = f ? (JSON.parse(f.text).comments || []) : [];
      notesLoaded = true;
      anchorAll(); renderPanel(); updateBar();
    }).catch(function (e) { say('Could not load comments: ' + e.message, true); });
  }
  function saveComments(what) {
    var doc = { post: postPath, title: document.querySelector('.article h1').textContent, comments: comments };
    return putFile(CFG.notes, notesPath, CFG.notesBranch, JSON.stringify(doc, null, 2) + '\n', notesSha, what + ' on ' + slug)
      .then(function (r) { notesSha = r.content.sha; say('Comment saved.'); })
      .catch(function (e) {
        say('Comment not saved: ' + e.message + (e.status === 409 ? ' (changed elsewhere; reload and try again)' : ''), true);
        throw e;
      });
  }
  function anchorAll() {
    body.querySelectorAll('mark.bp-cmt').forEach(unwrap);
    body.normalize();
    var text = body.textContent;
    comments.forEach(function (c) {
      var at = text.indexOf(c.prefix + c.quote + c.suffix);
      var i = at >= 0 ? at + c.prefix.length : text.indexOf(c.quote);
      c._found = i >= 0;
      if (!c._found) return;
      wrapEach(segments(rangeAt(i, i + c.quote.length), true), function () {
        var m = h('mark', { class: 'bp-cmt', 'data-id': c.id, title: c.note });
        return m;
      });
    });
    renderPanel();
  }
  function addComment() {
    var off = current(); if (!off) return;
    var r = rangeAt(off.start, off.end), quote = r.toString();
    if (!quote.trim()) return;
    var text = body.textContent;
    openNote(null, quote, function (note) {
      var c = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        quote: quote, prefix: text.slice(Math.max(0, off.start - 32), off.start), suffix: text.slice(off.end, off.end + 32),
        note: note, created: new Date().toISOString()
      };
      comments.push(c);
      anchorAll(); updateBar();
      saveComments('Comment').catch(function () { comments = comments.filter(function (x) { return x !== c; }); anchorAll(); updateBar(); });
    });
  }

  // ---------- UI ----------
  var css = '\
.bp-ui{font:400 14px/1.4 "Courier Prime",Courier,monospace;color:var(--ink)}\
.bp-ui button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}\
.bp-bar{position:fixed;right:16px;bottom:16px;z-index:50;display:flex;gap:6px;align-items:center;padding:6px;border:1px solid var(--line);border-radius:999px;background:var(--bg);box-shadow:0 6px 24px rgba(0,0,0,.18)}\
.bp-bar button{padding:5px 12px;border-radius:999px}\
.bp-bar button:hover{color:var(--pass)}\
.bp-bar .primary{background:var(--ink);color:var(--bg)}.bp-bar .primary:hover{color:var(--bg);opacity:.85}\
.bp-bar .state{padding:0 8px;color:var(--soft)}\
.bp-tools{position:fixed;z-index:60;display:none;gap:2px;align-items:center;padding:4px;border:1px solid var(--line);border-radius:8px;background:var(--bg);box-shadow:0 6px 24px rgba(0,0,0,.2)}\
.bp-tools.on{display:flex}\
.bp-tools>button,.bp-tools .dd>button{min-width:30px;height:30px;padding:0 8px;border-radius:6px}\
.bp-tools button:hover{background:color-mix(in srgb,var(--ink) 10%,transparent)}\
.bp-tools .sep{width:1px;align-self:stretch;margin:4px 3px;background:var(--line)}\
.bp-tools .dd{position:relative}\
.bp-menu{position:absolute;top:34px;left:0;display:none;min-width:130px;padding:4px;border:1px solid var(--line);border-radius:8px;background:var(--bg);box-shadow:0 6px 24px rgba(0,0,0,.2)}\
.bp-menu.on{display:block}\
.bp-menu button{display:flex;gap:8px;align-items:center;width:100%;padding:6px 8px;border-radius:6px;text-align:left}\
.bp-menu .sw{width:14px;height:14px;border-radius:50%;border:1px solid var(--line)}\
.bp-menu label{display:flex;gap:8px;align-items:center;padding:6px 8px;cursor:pointer}\
.bp-menu input[type=color]{width:22px;height:18px;padding:0;border:0;background:none}\
body.bp-editing .article .body{outline:2px dashed color-mix(in srgb,var(--pass) 55%,transparent);outline-offset:14px;border-radius:2px}\
.article .body:focus{outline-style:solid}\
mark.bp-cmt{background:color-mix(in srgb,#f5c518 38%,transparent);color:inherit;border-bottom:2px solid #e0a800;cursor:pointer}\
mark.bp-cmt.flash{background:color-mix(in srgb,#f5c518 75%,transparent)}\
.bp-pop,.bp-panel,.bp-setup{position:fixed;z-index:70;padding:14px;border:1px solid var(--line);border-radius:10px;background:var(--bg);box-shadow:0 10px 36px rgba(0,0,0,.25)}\
.bp-pop{width:300px}\
.bp-pop blockquote{margin:0 0 8px;padding-left:8px;border-left:3px solid #e0a800;color:var(--soft);max-height:5.5em;overflow:hidden}\
.bp-pop textarea,.bp-setup input{width:100%;box-sizing:border-box;padding:8px;border:1px solid var(--line);border-radius:6px;background:transparent;color:var(--ink);font:inherit}\
.bp-pop textarea{min-height:80px;resize:vertical}\
.bp-row{display:flex;gap:8px;justify-content:flex-end;margin-top:10px}\
.bp-row button{padding:5px 12px;border:1px solid var(--line);border-radius:999px}\
.bp-row .primary{background:var(--ink);color:var(--bg);border-color:var(--ink)}\
.bp-row .danger{color:var(--drop)}\
.bp-panel{top:16px;right:16px;bottom:72px;width:320px;overflow:auto;display:none}\
.bp-panel.on{display:block}\
.bp-panel h2{margin:0 0 10px;font-size:15px}\
.bp-panel .c{padding:10px 0;border-top:1px solid var(--line)}\
.bp-panel .q{color:var(--soft);cursor:pointer}\
.bp-panel .q:hover{color:var(--pass)}\
.bp-panel .lost{color:var(--drop);font-size:12px}\
.bp-panel .meta{color:var(--soft);font-size:12px}\
.bp-setup{left:50%;top:12vh;transform:translateX(-50%);width:min(520px,92vw)}\
.bp-setup ol{padding-left:20px}\
.bp-toast{position:fixed;left:50%;bottom:72px;transform:translateX(-50%);z-index:80;padding:8px 14px;border-radius:8px;background:var(--ink);color:var(--bg);opacity:0;transition:opacity .2s;pointer-events:none}\
.bp-toast.on{opacity:1}.bp-toast.err{background:var(--drop)}';
  document.head.appendChild(h('style', { text: css }));

  var toast = h('div', { class: 'bp-ui bp-toast', role: 'status', 'aria-live': 'polite' });
  var toastTimer;
  function say(msg, err) {
    toast.textContent = msg;
    toast.className = 'bp-ui bp-toast on' + (err ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.className = 'bp-ui bp-toast'; }, err ? 6000 : 2600);
  }
  document.body.appendChild(toast);

  // Setup: connect a GitHub token (first visit with ?edit).
  function setup() {
    var input = h('input', { type: 'password', placeholder: 'github_pat_…', autocomplete: 'off', 'aria-label': 'GitHub token' });
    var box = h('div', { class: 'bp-ui bp-setup', role: 'dialog', 'aria-label': 'Connect GitHub' }, [
      h('strong', { text: 'Connect GitHub to edit and comment' }),
      h('ol', {}, [
        h('li', {}, ['Open ', h('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener', text: 'a new fine-grained token' }), '.']),
        h('li', { text: 'Repository access: Only select repositories → ' + CFG.site + ' and ' + CFG.notes + '.' }),
        h('li', { text: 'Permissions → Repository → Contents: Read and write. Nothing else.' }),
        h('li', { text: 'Generate it and paste it here. It stays in this browser only.' })
      ]),
      input,
      h('div', { class: 'bp-row' }, [
        h('button', { type: 'button', text: 'Cancel', onclick: function () { box.remove(); } }),
        h('button', { type: 'button', class: 'primary', text: 'Connect', onclick: connect })
      ])
    ]);
    function connect() {
      token = input.value.trim();
      if (!token) return;
      Promise.all([
        gh('GET', '/repos/' + CFG.owner + '/' + CFG.site),
        gh('GET', '/repos/' + CFG.owner + '/' + CFG.notes)
      ]).then(function (r) {
        if (!r[0] || !r[1]) throw new Error('the token can\'t see ' + (!r[0] ? CFG.site : CFG.notes));
        localStorage.setItem(CFG.tokenKey, token);
        box.remove();
        params.delete('edit');
        history.replaceState(null, '', location.pathname + (params.toString() ? '?' + params : '') + location.hash);
        say('Connected. Select text to comment, or press Edit.');
        start();
      }).catch(function (e) { token = null; say('That token didn\'t work: ' + e.message, true); });
    }
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') connect(); });
    document.body.appendChild(box);
    input.focus();
  }

  // Owner bar
  var bar = h('div', { class: 'bp-ui bp-bar', role: 'toolbar', 'aria-label': 'Post tools' });
  var stateEl = h('span', { class: 'state' });
  var btnEdit = h('button', { type: 'button', text: 'Edit', onclick: function () { editing ? null : enterEdit(); } });
  var btnPublish = h('button', { type: 'button', class: 'primary', text: 'Publish', onclick: publish });
  var btnDiscard = h('button', { type: 'button', text: 'Discard', onclick: discard });
  var btnComments = h('button', { type: 'button', 'aria-expanded': 'false', onclick: togglePanel });
  var btnSignout = h('button', { type: 'button', title: 'Forget the GitHub token in this browser', text: 'Sign out', onclick: function () {
    if (dirty() && !confirm('Discard your unpublished changes and sign out?')) return;
    localStorage.removeItem(CFG.tokenKey); location.reload();
  } });
  function updateBar() {
    if (headerBtn) {
      headerBtn.textContent = editing ? 'Editing' : 'Edit';
      headerBtn.setAttribute('aria-pressed', String(editing));
    }
    bar.innerHTML = '';
    var n = comments.length;
    btnComments.textContent = 'Comments' + (notesLoaded ? ' ' + n : '');
    if (editing) {
      stateEl.textContent = dirty() ? 'Unpublished changes' : 'Editing';
      [stateEl, btnComments, btnDiscard, btnPublish].forEach(function (b) { bar.appendChild(b); });
      btnPublish.disabled = !dirty();
      btnPublish.style.opacity = dirty() ? '' : '.5';
    } else {
      [btnComments, btnEdit, btnSignout].forEach(function (b) { bar.appendChild(b); });
    }
  }

  // Selection toolbar
  var tools = h('div', { class: 'bp-ui bp-tools', role: 'toolbar', 'aria-label': 'Format' });
  function tb(label, title, fn, style) {
    var b = h('button', { type: 'button', title: title, 'aria-label': title, text: label });
    if (style) b.setAttribute('style', style);
    b.addEventListener('mousedown', function (e) { e.preventDefault(); });
    b.addEventListener('click', function () { closeMenus(); fn(); });
    return b;
  }
  function dropdown(label, title, items, apply) {
    var menu = h('div', { class: 'bp-menu', role: 'menu' });
    items.forEach(function (it) { menu.appendChild(it.nodeType ? it : tb(it[0], it[0], function () { apply(it[1]); }, it[2])); });
    var btn = tb(label + ' ▾', title, function () { var on = !menu.classList.contains('on'); closeMenus(); if (on) menu.classList.add('on'); });
    return h('div', { class: 'dd' }, [btn, menu]);
  }
  function closeMenus() { tools.querySelectorAll('.bp-menu.on').forEach(function (m) { m.classList.remove('on'); }); }
  var custom = h('input', { type: 'color', value: '#1663e6', 'aria-label': 'Custom colour' });
  custom.addEventListener('mousedown', function () { current(); });
  custom.addEventListener('change', function () { if (savedOff) { select(savedOff); setStyle('color', custom.value); } closeMenus(); });
  var colorItems = COLORS.map(function (c) {
    var b = tb('', c[0], function () { setStyle('color', c[1]); });
    b.appendChild(h('span', { class: 'sw', style: 'background:' + (c[1] || 'var(--ink)') }));
    b.appendChild(document.createTextNode(c[0]));
    return b;
  });
  colorItems.push(h('label', {}, [custom, 'Custom…']));
  var editTools = [
    tb('B', 'Bold (⌘B)', function () { toggleTag('bold'); }, 'font-weight:700'),
    tb('I', 'Italic (⌘I)', function () { toggleTag('italic'); }, 'font-style:italic'),
    tb('U', 'Underline (⌘U)', function () { toggleTag('underline'); }, 'text-decoration:underline'),
    h('span', { class: 'sep' }),
    dropdown('Font', 'Font', FONTS.map(function (f) { return [f[0], f[1], f[1] ? 'font-family:' + f[1] : '']; }), function (v) { setStyle('font-family', v); }),
    dropdown('Size', 'Text size', SIZES, function (v) { setStyle('font-size', v); }),
    dropdown('Colour', 'Text colour', colorItems, null),
    h('span', { class: 'sep' }),
    tb('</>', 'Inline code', toggleInlineCode, 'font-family:ui-monospace,monospace'),
    tb('{ }', 'Code block', toggleCodeBlock, 'font-family:ui-monospace,monospace'),
    tb('⌫', 'Clear formatting', clearFormatting),
    h('span', { class: 'sep' })
  ];
  var commentBtn = tb('Comment', 'Add a private comment', addComment);
  function placeToolbar() {
    var r = selectedRange();
    if (!r || document.querySelector('.bp-pop')) { tools.classList.remove('on'); closeMenus(); return; }
    tools.innerHTML = '';
    (editing ? editTools : []).concat([commentBtn]).forEach(function (el) { tools.appendChild(el); });
    tools.classList.add('on');
    var rect = r.getBoundingClientRect(), w = tools.offsetWidth, hgt = tools.offsetHeight;
    var top = rect.top - hgt - 10;
    if (top < 8) top = rect.bottom + 10;
    var left = Math.min(Math.max(8, rect.left + rect.width / 2 - w / 2), window.innerWidth - w - 8);
    tools.style.top = top + 'px';
    tools.style.left = left + 'px';
  }
  var selTimer;
  document.addEventListener('selectionchange', function () {
    clearTimeout(selTimer);
    selTimer = setTimeout(function () { if (selectedRange()) current(); placeToolbar(); }, 120);
  });
  window.addEventListener('scroll', function () { if (tools.classList.contains('on')) placeToolbar(); }, { passive: true });

  // Comment popover: new note, or view/edit an existing one.
  function closePops() { document.querySelectorAll('.bp-pop').forEach(function (p) { p.remove(); }); }
  function openNote(c, quote, onSave, anchorEl) {
    closePops();
    var area = h('textarea', { 'aria-label': 'Comment' });
    area.value = c ? c.note : '';
    var row = h('div', { class: 'bp-row' });
    var pop = h('div', { class: 'bp-ui bp-pop', role: 'dialog', 'aria-label': 'Comment' }, [h('blockquote', { text: quote }), area, row]);
    if (c) row.appendChild(h('button', { type: 'button', class: 'danger', text: 'Delete', onclick: function () {
      var before = comments.slice();
      comments = comments.filter(function (x) { return x.id !== c.id; });
      pop.remove(); anchorAll(); updateBar();
      saveComments('Delete comment').catch(function () { comments = before; anchorAll(); updateBar(); });
    } }));
    row.appendChild(h('button', { type: 'button', text: 'Cancel', onclick: function () { pop.remove(); } }));
    row.appendChild(h('button', { type: 'button', class: 'primary', text: 'Save', onclick: function () {
      var note = area.value.trim();
      if (!note) return area.focus();
      pop.remove();
      onSave(note);
    } }));
    area.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') pop.remove();
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) row.lastChild.click();
    });
    document.body.appendChild(pop);
    var rect = (anchorEl || (selectedRange() || body)).getBoundingClientRect();
    pop.style.top = Math.min(rect.bottom + 10, window.innerHeight - pop.offsetHeight - 8) + 'px';
    pop.style.left = Math.min(Math.max(8, rect.left), window.innerWidth - 316) + 'px';
    tools.classList.remove('on');
    area.focus();
  }
  body.addEventListener('click', function (e) {
    var m = e.target.closest && e.target.closest('mark.bp-cmt');
    if (!m || selectedRange()) return;
    var c = comments.filter(function (x) { return x.id === m.dataset.id; })[0];
    if (!c) return;
    openNote(c, c.quote, function (note) {
      var old = c.note;
      c.note = note; c.edited = new Date().toISOString();
      anchorAll();
      saveComments('Edit comment').catch(function () { c.note = old; anchorAll(); });
    }, m);
  });

  // Comments panel
  var panel = h('aside', { class: 'bp-ui bp-panel', 'aria-label': 'Comments' });
  function togglePanel() {
    var on = !panel.classList.contains('on');
    panel.classList.toggle('on', on);
    btnComments.setAttribute('aria-expanded', String(on));
    renderPanel();
  }
  function renderPanel() {
    if (!panel.classList.contains('on')) return;
    panel.innerHTML = '';
    panel.appendChild(h('h2', { text: 'Comments on this post (' + comments.length + ')' }));
    if (!comments.length) panel.appendChild(h('p', { class: 'meta', text: 'None yet. Select text and choose Comment. Only you can see these.' }));
    comments.slice().sort(function (a, b) { return a.created < b.created ? -1 : 1; }).forEach(function (c) {
      var q = h('div', { class: 'q', text: '“' + (c.quote.length > 90 ? c.quote.slice(0, 90) + '…' : c.quote) + '”' });
      q.addEventListener('click', function () {
        var m = body.querySelector('mark.bp-cmt[data-id="' + c.id + '"]');
        if (!m) return;
        m.scrollIntoView({ behavior: 'smooth', block: 'center' });
        body.querySelectorAll('mark.bp-cmt[data-id="' + c.id + '"]').forEach(function (x) { x.classList.add('flash'); setTimeout(function () { x.classList.remove('flash'); }, 1200); });
      });
      panel.appendChild(h('div', { class: 'c' }, [
        q,
        c._found === false ? h('div', { class: 'lost', text: 'This text is no longer in the post.' }) : null,
        h('div', { text: c.note }),
        h('div', { class: 'meta', text: new Date(c.edited || c.created).toLocaleString() + (c.edited ? ' (edited)' : '') })
      ]));
    });
  }

  // ---------- edit mode ----------
  function enterEdit() {
    say('Loading the post from GitHub…');
    getFile(CFG.site, postPath, CFG.siteBranch).then(function (f) {
      if (!f) throw new Error(postPath + ' not found on ' + CFG.siteBranch);
      sourceBody = splitSource(f.text);
      if (!sourceBody) throw new Error('could not find the post body in the source file');
      editing = true;
      original = plainBody();
      undo = []; redo = [];
      body.contentEditable = 'true';
      body.spellcheck = true;
      document.body.classList.add('bp-editing');
      try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch (e) {}
      body.focus({ preventScroll: true });
      updateBar();
      say('Editing. Select text for the toolbar. Publish when you’re done.');
    }).catch(function (e) { say('Can’t edit: ' + e.message, true); });
  }
  function leaveEdit() {
    editing = false;
    body.removeAttribute('contenteditable');
    document.body.classList.remove('bp-editing');
    tools.classList.remove('on');
    updateBar();
  }
  function discard() {
    if (dirty() && !confirm('Discard your unpublished changes?')) return;
    restore(original);
    leaveEdit();
  }
  // The source file around the body: [before, body, after].
  function splitSource(src) {
    var m = src.match(/^([\s\S]*?<div class="body">)([\s\S]*)(<\/div>\s*<\/article>[\s\S]*)$/);
    return m ? { before: m[1], body: m[2], after: m[3] } : null;
  }
  // The listen player (site/post.js) marks the block it is reading.
  function untts(c) { c.querySelectorAll('.tts-current').forEach(function (e) { e.classList.remove('tts-current'); if (!e.className) e.removeAttribute('class'); }); }
  function cleanBody() {
    var c = body.cloneNode(true);
    untts(c);
    c.querySelectorAll('mark.bp-cmt').forEach(unwrap);
    c.querySelectorAll('[contenteditable],[spellcheck]').forEach(function (e) { e.removeAttribute('contenteditable'); e.removeAttribute('spellcheck'); });
    c.querySelectorAll('b').forEach(function (e) { rename(e, 'strong'); });
    c.querySelectorAll('i').forEach(function (e) { rename(e, 'em'); });
    c.querySelectorAll('font').forEach(function (e) { unwrap(e); });
    c.querySelectorAll('[style=""]').forEach(function (e) { e.removeAttribute('style'); });
    c.querySelectorAll('span:not([style]):not([class])').forEach(unwrap);
    c.querySelectorAll('div').forEach(function (d) { rename(d, 'p'); });
    c.normalize();
    return c.innerHTML;
  }
  function publish() {
    if (!dirty()) return;
    var title = document.querySelector('.article h1').textContent.trim();
    btnPublish.disabled = true;
    say('Publishing…');
    getFile(CFG.site, postPath, CFG.siteBranch).then(function (f) {
      var now = splitSource(f.text);
      if (!now) throw new Error('could not find the post body in the source file');
      if (now.body !== sourceBody.body && !confirm('This post changed on GitHub since you started editing. Publishing will replace those changes. Continue?')) {
        throw new Error('cancelled');
      }
      var html = cleanBody();
      if (!/\n\s*$/.test(html)) html += '\n      ';
      return putFile(CFG.site, postPath, CFG.siteBranch, now.before + html + now.after, f.sha, 'Edit "' + title + '" from the browser');
    }).then(function (r) {
      sourceBody = { body: cleanBody() };
      original = plainBody();
      leaveEdit();
      say('Published (' + r.commit.sha.slice(0, 7) + '). Live in about a minute.');
    }).catch(function (e) {
      btnPublish.disabled = false;
      if (e.message !== 'cancelled') say('Not published: ' + e.message, true);
    });
  }

  // Editing keys: our own undo (formatting ops aren't in the browser's history),
  // formatting shortcuts, plain-text paste.
  body.addEventListener('keydown', function (e) {
    if (!editing) return;
    var mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
    if (mod && k === 'z') {
      e.preventDefault();
      if (e.shiftKey) { if (redo.length) { undo.push(plainBody()); restore(redo.pop()); } }
      else if (undo.length) { redo.push(plainBody()); restore(undo.pop()); }
      return;
    }
    if (mod && k === 'y') { e.preventDefault(); if (redo.length) { undo.push(plainBody()); restore(redo.pop()); } return; }
    if (mod && (k === 'b' || k === 'i' || k === 'u')) { e.preventDefault(); toggleTag({ b: 'bold', i: 'italic', u: 'underline' }[k]); return; }
    if (mod && k === 's') { e.preventDefault(); publish(); }
  });
  body.addEventListener('beforeinput', function (e) {
    if (!editing) return;
    if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo' || /^format/.test(e.inputType)) { e.preventDefault(); return; }
    if (Date.now() - lastSnap > 1200) snapshot();
  });
  body.addEventListener('input', function () { if (editing) updateBar(); });
  body.addEventListener('paste', function (e) {
    if (!editing) return;
    e.preventDefault();
    var t = (e.clipboardData || window.clipboardData).getData('text/plain');
    snapshot();
    document.execCommand('insertText', false, t);
  });
  window.addEventListener('beforeunload', function (e) { if (dirty()) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeMenus(); closePops(); } });
  document.addEventListener('mousedown', function (e) { if (!e.target.closest('.bp-tools')) closeMenus(); });

  // ---------- start ----------
  function start() {
    document.body.appendChild(tools);
    document.body.appendChild(panel);
    document.body.appendChild(bar);
    updateBar();
    loadComments();
  }
  if (headerBtn) headerBtn.addEventListener('click', function () {
    if (!token) return;
    if (editing) btnPublish.focus();
    else enterEdit();
  });
  if (token) start(); else setup();
})();
