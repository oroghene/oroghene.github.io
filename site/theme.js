// Loaded in <head> so the saved theme applies before first paint.
(function () {
  var root = document.documentElement;
  var media = window.matchMedia('(prefers-color-scheme: dark)');
  try {
    var saved = localStorage.getItem('theme');
    if (saved === 'light' || saved === 'dark') root.setAttribute('data-theme', saved);
  } catch (e) {}
  function isDark() {
    var t = root.getAttribute('data-theme');
    return t ? t === 'dark' : media.matches;
  }
  document.addEventListener('DOMContentLoaded', function () {
    var btn = document.getElementById('theme');
    function label() { btn.textContent = isDark() ? 'Light' : 'Dark'; }
    label();
    function changed() { label(); window.dispatchEvent(new Event('themechange')); }
    media.addEventListener('change', changed);
    btn.addEventListener('click', function () {
      var next = isDark() ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('theme', next); } catch (e) {}
      changed();
    });
  });
})();
