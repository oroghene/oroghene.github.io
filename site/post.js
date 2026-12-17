// Post extras: an "On this page" side navigation and a text-to-speech player.
//
// Neither touches the post body's markup (the in-browser editor publishes the
// body's DOM), except the transient class .tts-current on the block being read,
// which the editor strips before saving. Headings get no ids: section links
// are #slug hashes that this script resolves by heading text.
(function () {
  var article = document.querySelector('.article');
  var body = article && article.querySelector('.body');
  if (!body) return;
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === 'text') el.textContent = attrs[k];
      else if (k === 'class') el.className = attrs[k];
      else el.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c) el.appendChild(c); });
    return el;
  }
  function clean(s) { return s.replace(/\s+/g, ' ').trim(); }
  function slugify(s) {
    return clean(s).toLowerCase().replace(/[`'".,:;!?()[\]{}]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'section';
  }
  function scrollToEl(el) {
    var top = el.getBoundingClientRect().top + window.scrollY - 24;
    window.scrollTo({ top: top, behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  // ---------------------------------------------------------------- contents
  var headings = Array.prototype.slice.call(body.querySelectorAll('h2, h3'));
  var sections = [];
  var used = {};
  headings.forEach(function (el) {
    var slug = slugify(el.textContent), n = 2;
    while (used[slug]) slug = slugify(el.textContent) + '-' + n++;
    used[slug] = true;
    sections.push({ el: el, slug: slug, level: el.tagName === 'H3' ? 3 : 2 });
  });

  var toc = null, links = [];
  if (sections.length >= 3) {
    var list = h('ol', { class: 'toc-list' });
    var sub = null;
    sections.forEach(function (s) {
      var a = h('a', { href: '#' + s.slug, text: clean(s.el.textContent) });
      a.addEventListener('click', function (e) {
        e.preventDefault();
        scrollToEl(s.el);
        history.replaceState(null, '', '#' + s.slug);
        if (player.active()) player.jumpTo(s.el);
        if (!wide.matches) toc.open = false;
      });
      links.push(a);
      var li = h('li', { class: 'toc-' + s.level }, [a]);
      if (s.level === 2 || !list.lastChild) { list.appendChild(li); sub = null; }
      else {
        if (!sub) { sub = h('ol'); list.lastChild.appendChild(sub); }
        sub.appendChild(li);
      }
    });
    var bar = h('span', { class: 'toc-progress-bar' });
    var top = h('a', { href: '#', class: 'toc-top', text: 'Back to top' });
    top.addEventListener('click', function (e) {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
      history.replaceState(null, '', location.pathname + location.search);
    });
    toc = h('details', { class: 'toc' }, [
      h('summary', { text: 'On this page' }),
      h('nav', { 'aria-label': 'On this page' }, [list]),
      h('div', { class: 'toc-progress', 'aria-hidden': 'true' }, [bar]),
      top,
    ]);
    article.insertBefore(toc, body);

    // Wide screens: always open, fixed in the left margin. Narrow: a
    // collapsed box above the post.
    var wide = window.matchMedia('(min-width: 1180px)');
    var sync = function () { toc.open = wide.matches; toc.classList.toggle('toc-wide', wide.matches); };
    sync();
    (wide.addEventListener ? wide.addEventListener('change', sync) : wide.addListener(sync));
    toc.querySelector('summary').addEventListener('click', function (e) { if (wide.matches) e.preventDefault(); });

    // Highlight the section being read, and show how far through the post we are.
    var ticking = false;
    var spy = function () {
      ticking = false;
      var cur = -1;
      for (var i = 0; i < sections.length; i++) {
        if (sections[i].el.getBoundingClientRect().top < 140) cur = i; else break;
      }
      links.forEach(function (a, i) {
        if (i === cur) a.setAttribute('aria-current', 'location'); else a.removeAttribute('aria-current');
      });
      if (cur >= 0 && toc.classList.contains('toc-wide')) {
        var nav = toc.querySelector('nav'), a = links[cur];
        if (a.offsetTop < nav.scrollTop || a.offsetTop > nav.scrollTop + nav.clientHeight - 30) nav.scrollTop = a.offsetTop - nav.clientHeight / 3;
      }
      var foot = document.querySelector('.bottom');
      if (foot && toc.classList.contains('toc-wide')) {
        toc.classList.toggle('toc-hidden', foot.getBoundingClientRect().top < toc.getBoundingClientRect().bottom + 24);
      }
      var r = body.getBoundingClientRect();
      var done = Math.min(1, Math.max(0, (window.innerHeight - r.top) / (r.height + window.innerHeight * 0.2)));
      bar.style.transform = 'scaleX(' + done.toFixed(3) + ')';
    };
    window.addEventListener('scroll', function () { if (!ticking) { ticking = true; requestAnimationFrame(spy); } }, { passive: true });
    window.addEventListener('resize', spy);
    spy();

    // #section links work on load.
    if (location.hash.length > 1) {
      var want = decodeURIComponent(location.hash.slice(1));
      sections.forEach(function (s) { if (s.slug === want) setTimeout(function () { scrollToEl(s.el); }, 50); });
    }
  }

  // ---------------------------------------------------------------- listen
  var player = { active: function () { return false; }, jumpTo: function () {} };
  var synth = window.speechSynthesis;
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return;

  // What gets read, in order: the title, then every block of the body.
  // Diagrams are read by their caption; code is skipped; tables row by row.
  function blocks() {
    var out = [];
    var title = article.querySelector('h1');
    if (title) out.push({ el: title, text: clean(title.textContent) });
    (function walk(node) {
      Array.prototype.forEach.call(node.children, function (el) {
        var tag = el.tagName;
        if (/^(P|H2|H3|H4|BLOCKQUOTE)$/.test(tag)) {
          var t = clean(el.textContent);
          if (t) out.push({ el: el, text: t });
        } else if (tag === 'UL' || tag === 'OL') {
          Array.prototype.forEach.call(el.children, function (li) {
            var t = clean(li.textContent);
            if (t) out.push({ el: li, text: t });
          });
        } else if (tag === 'FIGURE') {
          var cap = el.querySelector('figcaption');
          if (cap) {
            var c = cap.cloneNode(true);
            c.querySelectorAll('.hld-legend').forEach(function (x) { x.remove(); });
            out.push({ el: el, text: 'Diagram. ' + clean(c.textContent) });
          }
        } else if (tag === 'PRE') {
          out.push({ el: el, text: 'Code example, skipped.' });
        } else if (tag === 'TABLE') {
          var head = Array.prototype.map.call(el.querySelectorAll('thead th'), function (th) { return clean(th.textContent); });
          el.querySelectorAll('tbody tr').forEach(function (tr) {
            var cells = Array.prototype.map.call(tr.children, function (td, i) {
              var v = clean(td.textContent);
              return head[i] && v ? head[i] + ': ' + v : v;
            }).filter(Boolean);
            out.push({ el: tr, text: cells.join('. ') + '.' });
          });
        } else if (tag === 'DIV' || tag === 'SECTION') {
          walk(el);
        }
      });
    })(body);
    return out;
  }

  // Speak sentence-sized chunks: long utterances get cut off in some browsers,
  // and short ones make pause, resume and skip precise.
  function chunks(text) {
    text = text.replace(/→/g, ' to ').replace(/×/g, ' times ').replace(/ · /g, ', ').replace(/–/g, ' to ');
    var parts = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [text];
    var out = [], cur = '';
    parts.forEach(function (p) {
      if ((cur + p).length > 220 && cur) { out.push(cur.trim()); cur = ''; }
      cur += p;
    });
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  var store = {
    get: function (k) { try { return localStorage.getItem('tts.' + k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem('tts.' + k, v); } catch (e) {} },
  };

  var btnPlay = h('button', { type: 'button', class: 'listen-play', 'aria-label': 'Listen to this post' });
  var btnStop = h('button', { type: 'button', class: 'listen-stop', text: 'Stop', hidden: '' });
  var btnBack = h('button', { type: 'button', class: 'listen-skip', 'aria-label': 'Previous paragraph', title: 'Previous paragraph', text: '«', hidden: '' });
  var btnNext = h('button', { type: 'button', class: 'listen-skip', 'aria-label': 'Next paragraph', title: 'Next paragraph', text: '»', hidden: '' });
  var rate = h('select', { 'aria-label': 'Reading speed' });
  ['0.8', '1', '1.2', '1.4', '1.6', '1.8', '2'].forEach(function (r) { rate.appendChild(h('option', { value: r, text: r + '×' })); });
  rate.value = store.get('rate') || '1';
  var voice = h('select', { 'aria-label': 'Voice', class: 'listen-voice' });
  var status = h('span', { class: 'listen-status' });
  var ui = h('div', { class: 'listen', role: 'group', 'aria-label': 'Listen to this post' },
    [btnPlay, btnBack, btnNext, btnStop, rate, voice, status]);
  var meta = article.querySelector('.meta') || article.querySelector('time');
  article.insertBefore(ui, meta ? meta.nextSibling : body);

  var voices = [];
  function loadVoices() {
    var all = synth.getVoices();
    var en = all.filter(function (v) { return /^en(-|_|$)/i.test(v.lang); });
    voices = en.length ? en : all;
    voice.innerHTML = '';
    voices.forEach(function (v, i) { voice.appendChild(h('option', { value: String(i), text: v.name.replace(/^(Microsoft|Google) /, '') + ' (' + v.lang + ')' })); });
    var saved = store.get('voice'), pick = -1;
    voices.forEach(function (v, i) { if (v.name === saved) pick = i; });
    if (pick < 0) voices.forEach(function (v, i) { if (pick < 0 && v.default && /^en/i.test(v.lang)) pick = i; });
    if (pick < 0) voices.forEach(function (v, i) { if (pick < 0 && /en-US/i.test(v.lang)) pick = i; });
    voice.value = String(Math.max(0, pick));
    voice.hidden = voices.length < 2;
  }
  loadVoices();
  if (synth.addEventListener) synth.addEventListener('voiceschanged', loadVoices); else synth.onvoiceschanged = loadVoices;

  // Pause is implemented as cancel-and-remember: synth.pause() is unreliable
  // across browsers (some stop for good, some resume mid-word).
  var queue = null, bi = 0, ci = 0, state = 'idle', gen = 0, current = null, userScrolledAt = 0;
  window.addEventListener('wheel', function () { userScrolledAt = Date.now(); }, { passive: true });
  window.addEventListener('touchmove', function () { userScrolledAt = Date.now(); }, { passive: true });

  function mark(el) {
    if (current === el) return;
    if (current) { current.classList.remove('tts-current'); if (!current.className) current.removeAttribute('class'); }
    current = el;
    if (!el) return;
    el.classList.add('tts-current');
    var r = el.getBoundingClientRect();
    if ((r.top < 0 || r.bottom > window.innerHeight) && Date.now() - userScrolledAt > 4000) {
      el.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
    }
  }
  function render() {
    var labels = { idle: 'Listen', playing: 'Pause', paused: 'Resume' };
    btnPlay.textContent = (state === 'playing' ? '❚❚ ' : '▶ ') + labels[state];
    btnPlay.setAttribute('aria-label', state === 'idle' ? 'Listen to this post' : labels[state] + ' reading');
    btnStop.hidden = btnBack.hidden = btnNext.hidden = state === 'idle';
    if (state === 'idle') status.textContent = queue === null ? '' : 'Finished';
    else {
      var total = queue.length, pct = Math.round(100 * bi / total);
      status.textContent = (state === 'paused' ? 'Paused · ' : '') + pct + '%';
    }
  }
  function speak() {
    var my = ++gen;
    if (bi >= queue.length) { stop(true); return; }
    var b = queue[bi];
    if (!b.parts) b.parts = chunks(b.text);
    if (ci >= b.parts.length) { bi++; ci = 0; speak(); return; }
    mark(b.el);
    render();
    var u = new SpeechSynthesisUtterance(b.parts[ci]);
    u.rate = parseFloat(rate.value) || 1;
    var v = voices[parseInt(voice.value, 10)];
    if (v) { u.voice = v; u.lang = v.lang; }
    u.onend = function () { if (my !== gen || state !== 'playing') return; ci++; speak(); };
    u.onerror = function (e) {
      if (my !== gen || state !== 'playing') return;
      if (e.error === 'interrupted' || e.error === 'canceled') return;
      ci++; speak(); // skip a chunk the engine could not say
    };
    synth.speak(u);
  }
  function start(fromEl) {
    synth.cancel();
    queue = blocks();
    bi = 0; ci = 0;
    if (fromEl) jumpIndex(fromEl);
    state = 'playing';
    speak();
  }
  function jumpIndex(el) {
    for (var i = 0; i < queue.length; i++) if (queue[i].el === el) { bi = i; ci = 0; return; }
  }
  function pause() { state = 'paused'; gen++; synth.cancel(); render(); }
  function resume() { state = 'playing'; synth.cancel(); speak(); }
  function stop(finished) {
    gen++; synth.cancel(); state = 'idle'; mark(null);
    if (!finished) queue = null;
    render();
  }
  function skip(d) {
    if (!queue) return;
    bi = Math.max(0, Math.min(queue.length - 1, bi + d)); ci = 0;
    if (state === 'playing') { synth.cancel(); speak(); } else { mark(queue[bi].el); render(); }
  }

  btnPlay.addEventListener('click', function () {
    if (state === 'playing') pause();
    else if (state === 'paused') resume();
    else start();
  });
  btnStop.addEventListener('click', function () { stop(false); });
  btnBack.addEventListener('click', function () { skip(-1); });
  btnNext.addEventListener('click', function () { skip(1); });
  rate.addEventListener('change', function () { store.set('rate', rate.value); if (state === 'playing') { synth.cancel(); speak(); } });
  voice.addEventListener('change', function () {
    var v = voices[parseInt(voice.value, 10)];
    if (v) store.set('voice', v.name);
    if (state === 'playing') { synth.cancel(); speak(); }
  });
  window.addEventListener('pagehide', function () { synth.cancel(); });
  // Escape stops reading.
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state !== 'idle') stop(false);
  });

  player = {
    active: function () { return state !== 'idle'; },
    jumpTo: function (el) {
      if (!queue) return;
      jumpIndex(el);
      if (state === 'playing') { synth.cancel(); speak(); } else { mark(queue[bi].el); render(); }
    },
  };
  render();
})();
