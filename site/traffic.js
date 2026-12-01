// The name is the filter. Packets stream left to right; hostile ones are
// assigned a letter edge to die on, clean ones pass behind the letters.
(function () {
  var canvas = document.querySelector('.traffic');
  var ctx = canvas.getContext('2d');
  var name = document.querySelector('.name');
  var btn = document.getElementById('flood');
  var outD = document.getElementById('dropped');
  var outP = document.getElementById('passed');
  var still = window.matchMedia('(prefers-reduced-motion: reduce)');
  var LANE = 5, MAX = 1600;
  var W, H, lanes = [], packets = [], sparks = [], col = {};
  var flood = false, rate = 0, debt = 0, dropped = 0, passed = 0, last = 0, raf = 0, shown = '';

  function colors() {
    var s = getComputedStyle(document.documentElement);
    ['noise', 'drop', 'pass'].forEach(function (k) { col[k] = s.getPropertyValue('--' + k).trim(); });
  }

  // Rasterize the name from the laid-out glyph boxes (so the mask matches
  // whatever font actually loaded) and record each lane's left-hand edges.
  function measure() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var box = canvas.getBoundingClientRect();
    W = box.width; H = box.height;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    var m = document.createElement('canvas');
    m.width = Math.ceil(W); m.height = Math.ceil(H);
    var c = m.getContext('2d', { willReadFrequently: true });
    var cs = getComputedStyle(name);
    c.font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
    c.textBaseline = 'alphabetic';
    var track = parseFloat(cs.letterSpacing) || 0;
    var walker = document.createTreeWalker(name, NodeFilter.SHOW_TEXT), node;
    while ((node = walker.nextNode())) {
      for (var i = 0; i < node.length; i++) {
        var ch = node.data[i];
        if (!ch.trim()) continue;
        var r = document.createRange();
        r.setStart(node, i); r.setEnd(node, i + 1);
        var b = r.getBoundingClientRect(), t = c.measureText(ch);
        var content = t.fontBoundingBoxAscent + t.fontBoundingBoxDescent;
        c.save();
        c.translate(b.left - box.left, b.top - box.top + t.fontBoundingBoxAscent * (b.height / content));
        c.scale((b.width - track) / t.width, 1);
        c.fillText(ch, 0, 0);
        c.restore();
      }
    }
    var d = c.getImageData(0, 0, m.width, m.height).data;
    lanes = [];
    for (var y = 2; y < m.height; y += LANE) {
      var edges = [], inside = false;
      for (var x = 0; x < m.width; x++) {
        var ink = d[(y * m.width + x) * 4 + 3] > 128;
        if (ink && !inside) edges.push(x);
        inside = ink;
      }
      if (edges.length) lanes.push({ y: y, edges: edges });
    }
  }

  function spawn(anywhere) {
    if (!lanes.length || packets.length >= MAX) return;
    var lane = lanes[Math.random() * lanes.length | 0];
    var bad = Math.random() < (flood ? 0.96 : 0.8);
    // Cubing the roll kills most at the first letters; a few get deeper.
    var roll = Math.pow(Math.random(), 3);
    var p = {
      y: lane.y, x: -30, len: 5 + Math.random() * 16,
      v: (flood ? 420 : 170) * (0.7 + Math.random() * 0.8),
      bad: bad, end: bad ? lane.edges[roll * lane.edges.length | 0] : W + 30
    };
    if (anywhere) p.x = Math.random() * p.end;
    packets.push(p);
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    var i, p;
    ctx.globalAlpha = 1;
    for (i = 0; i < packets.length; i++) {
      p = packets[i];
      ctx.fillStyle = p.bad ? col.noise : col.pass;
      ctx.fillRect(p.x - p.len, p.y, p.len, 1.5);
    }
    ctx.fillStyle = col.drop;
    for (i = 0; i < sparks.length; i++) {
      p = sparks[i];
      ctx.globalAlpha = p.life;
      ctx.fillRect(p.x - 2 - (1 - p.life) * 14, p.y - 0.75, 3, 3);
    }
    ctx.globalAlpha = 1;
  }

  function step(dt) {
    var target = flood ? 1100 : Math.min(90, 30 + W / 20);
    rate += (target - rate) * Math.min(1, dt * 5);
    debt += rate * dt;
    while (debt >= 1) { spawn(); debt--; }
    packets = packets.filter(function (p) {
      p.x += p.v * dt;
      if (p.x < p.end) return true;
      if (p.bad) { dropped++; sparks.push({ x: p.end, y: p.y, life: 1 }); } else passed++;
      return false;
    });
    sparks = sparks.filter(function (s) { return (s.life -= dt * 1.8) > 0; });
    var now = dropped + '/' + passed;
    if (now !== shown) {
      shown = now;
      outD.textContent = dropped.toLocaleString();
      outP.textContent = passed.toLocaleString();
    }
  }

  function frame(t) {
    step(Math.min(0.05, (t - last) / 1000 || 0));
    last = t;
    draw();
    raf = requestAnimationFrame(frame);
  }

  function reset() {
    cancelAnimationFrame(raf);
    packets = []; sparks = []; debt = 0;
    measure();
    for (var i = 0; i < 160; i++) spawn(true);
    document.querySelector('.sim').hidden = still.matches;
    if (still.matches) { setFlood(false); draw(); }
    else { last = performance.now(); raf = requestAnimationFrame(frame); }
  }

  function setFlood(on) {
    flood = on;
    document.body.classList.toggle('flooding', on);
  }
  btn.addEventListener('pointerdown', function (e) {
    if (e.button) return;
    try { btn.setPointerCapture(e.pointerId); } catch (x) {}
    setFlood(true);
  });
  ['pointerup', 'pointercancel', 'lostpointercapture', 'blur'].forEach(function (n) {
    btn.addEventListener(n, function () { setFlood(false); });
  });
  btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  btn.addEventListener('keydown', function (e) {
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setFlood(true); }
  });
  btn.addEventListener('keyup', function () { setFlood(false); });

  var timer;
  window.addEventListener('resize', function () { clearTimeout(timer); timer = setTimeout(reset, 120); });
  window.addEventListener('themechange', function () { colors(); if (still.matches) draw(); });
  still.addEventListener('change', reset);

  colors();
  // Load both weights up front: the mask needs the real glyphs, and bold
  // should be ready before the first attack. Offline falls back to Courier.
  Promise.all([
    document.fonts.load('400 100px "Courier Prime"', 'O'),
    document.fonts.load('700 100px "Courier Prime"', 'O')
  ]).then(reset, reset);
})();
