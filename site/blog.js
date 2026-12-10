// Level filters for the blog index. Each post's level comes from its .level pill,
// so a new post needs no extra markup. The choice is kept in ?level= so a
// filtered view can be shared. Without JavaScript, the bar stays hidden and
// every post is shown.
(function () {
  var LEVELS = ['Junior', 'Experienced', 'Senior', 'Staff'];

  document.addEventListener('DOMContentLoaded', function () {
    var bar = document.querySelector('.filters');
    var status = document.querySelector('.filter-status');
    var items = Array.prototype.slice.call(document.querySelectorAll('.posts li'));
    if (!bar || !items.length) return;

    function levelOf(li) {
      var pill = li.querySelector('.level');
      return pill ? pill.textContent.trim() : '';
    }

    var counts = { All: items.length };
    items.forEach(function (li) {
      var l = levelOf(li);
      counts[l] = (counts[l] || 0) + 1;
    });

    var buttons = ['All'].concat(LEVELS).map(function (name) {
      var b = document.createElement('button');
      b.type = 'button';
      b.dataset.level = name;
      b.innerHTML = name + ' <span class="count">' + (counts[name] || 0) + '</span>';
      if (!counts[name]) {
        b.disabled = true;
        b.title = 'No ' + name + ' posts yet';
      }
      b.addEventListener('click', function () { apply(name, true); });
      bar.appendChild(b);
      return b;
    });

    function apply(name, push) {
      if (name !== 'All' && !counts[name]) name = 'All';
      var shown = 0;
      items.forEach(function (li) {
        var match = name === 'All' || levelOf(li) === name;
        li.hidden = !match;
        if (match) shown++;
      });
      buttons.forEach(function (b) {
        b.setAttribute('aria-pressed', String(b.dataset.level === name));
      });
      if (status) {
        status.textContent = name === 'All'
          ? ''
          : 'Showing ' + shown + ' ' + name + ' post' + (shown === 1 ? '' : 's') + '.';
      }
      if (push) {
        var url = new URL(window.location.href);
        if (name === 'All') url.searchParams.delete('level');
        else url.searchParams.set('level', name.toLowerCase());
        history.replaceState(null, '', url);
      }
    }

    var wanted = (new URL(window.location.href).searchParams.get('level') || '').toLowerCase();
    var initial = LEVELS.filter(function (l) { return l.toLowerCase() === wanted; })[0] || 'All';
    bar.hidden = false;
    apply(initial, false);
  });
})();
