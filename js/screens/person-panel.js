// Who is that? A side panel over the player: a cast member's details and their films and shows, on a
// see-through gradient while the video plays on. The data: js/person-data.js, as on a person's page.
'use strict';

(function () {
  var screens = PL.screens = PL.screens || {};
  var K = PL.KEY;
  var ROW = 140;
  var HEADING = 64;

  // person: {id, tagKey, name, role, thumb} (L.castList). player: takes the media keys, and stops when
  // a title is opened. onClose(): the panel is gone.
  screens.personPanel = function (person, player, onClose) {
    var el = PL.el('div', 'person-panel-host');
    var panel = PL.el('div', 'person-panel');
    var column = PL.el('div', 'pp-column');
    var photo = PL.el('div', 'person-portrait pp-photo');
    if (person.thumb) {
      var img = PL.el('img', 'card-img');
      img.onerror = function () { img.style.visibility = 'hidden'; };
      img.src = PL.plex.image(person.thumb, 200, 200);
      photo.appendChild(img);
    }
    column.appendChild(photo);
    var who = PL.el('div', 'pp-who');
    who.appendChild(PL.el('div', 'pp-name', person.name || ''));
    if (person.role) who.appendChild(PL.el('div', 'pp-role', person.role));
    column.appendChild(who);
    var facts = PL.el('div', 'pp-facts');
    column.appendChild(facts);
    var bio = PL.el('div', 'person-bio');
    bio.style.display = 'none';
    column.appendChild(bio);
    var list = PL.el('div', 'pp-list');
    column.appendChild(list);
    panel.appendChild(column);
    el.appendChild(panel);

    var alive = true;
    var summary = '';
    var rows = []; // {item, gone, top, node}
    var index = 0; // -1: the biography
    var height = 0;
    var loading = true;
    list.appendChild(PL.el('div', 'pp-heading', 'Loading…'));

    function build(r, i) {
      var n = r.node = PL.el('div', 'pp-row' + (r.gone ? ' gone' : ''));
      var art = PL.el('div', 'pp-art');
      if (r.item.thumb) {
        var im = PL.el('img');
        im.onerror = function () { im.style.visibility = 'hidden'; };
        im.src = PL.plex.image(r.item.thumb, 80, 120);
        art.appendChild(im);
      }
      n.appendChild(art);
      n.appendChild(PL.el('div', 'pp-title', r.item.title));
      n.appendChild(PL.el('div', 'pp-sub', String(r.item.year || '')));
      if (r.item.role) n.appendChild(PL.el('div', 'pp-as', r.item.role));
      n.style.top = r.top + 'px';
      n.addEventListener('mouseenter', function () { if (document.body.classList.contains('pointer')) { index = i; paint(true); } });
      n.addEventListener('click', function () { index = i; select(); });
      list.appendChild(n);
    }

    // still: the pointer moved the focus, so the column stays under it
    function paint(still) {
      bio.classList.toggle('focused', index < 0);
      rows.forEach(function (r, i) {
        // rows are made as they come near (a career can run to hundreds)
        if (!r.node && Math.abs(i - index) < 10) build(r, i);
        if (r.node) r.node.classList.toggle('focused', i === index);
      });
      if (still) return;
      var at = index < 0 || !rows[index] ? 0 : list.offsetTop + rows[index].top;
      PL.translate(column, 0, -PL.clamp(at - 640, 0, Math.max(0, list.offsetTop + height - 1020)));
    }

    function render(work) {
      if (!alive) return;
      loading = false;
      var was = index > 0 && rows[index] ? rows[index].item.guid : null;
      var mine = [];
      work.results.forEach(function (r) { mine = mine.concat(r.items); });
      mine.sort(PL.person.newestFirst);
      PL.clear(list);
      rows = [];
      height = 0;
      var add = function (title, items, gone) {
        if (!items.length) return;
        var h = PL.el('div', 'pp-heading', title);
        h.style.top = height + 'px';
        list.appendChild(h);
        height += HEADING;
        items.forEach(function (item) {
          rows.push({ item: item, gone: gone, top: height });
          if (was && item.guid === was) index = rows.length - 1;
          height += ROW;
        });
      };
      add('In your library', mine, false);
      add('Not in your library', work.missing, true);
      if (!rows.length) {
        var err = work.results.filter(function (r) { return r.err; })[0];
        list.appendChild(PL.el('div', 'pp-heading', err ? PL.errorMessage(err.err) : 'Nothing in your libraries'));
        if (summary) index = -1;
      }
      paint();
    }

    function select() {
      if (index < 0) {
        if (summary) PL.app.push(screens.textSheet(person.name || '', summary));
        return;
      }
      var r = rows[index];
      if (!r) return;
      if (r.gone) return PL.toast(r.item.title + ' isn\'t in your library');
      PL.app.push(screens.sheet([{ heading: 'Stop watching?', rows: [
        { label: 'Open ' + r.item.title, action: function () { player.exit(); PL.app.push(screens.details(r.item)); } },
        { label: 'Keep watching' },
      ] }]));
    }

    var data = PL.person(person, 'actor');
    data.about().then(function (a) {
      if (!alive || !a) return;
      facts.textContent = a.facts;
      if (!a.summary) return;
      summary = a.summary;
      bio.appendChild(PL.el('div', 'person-bio-text', summary));
      bio.style.display = '';
      if (!rows.length && !loading) index = -1; // nothing else to focus
      paint();
    });
    data.titles().then(function (results) {
      if (results.some(function (r) { return r.items.length; })) render({ results: results, missing: [] });
      return data.career(results).then(render);
    });

    bio.addEventListener('mouseenter', function () { if (document.body.classList.contains('pointer')) { index = -1; paint(true); } });
    bio.addEventListener('click', function () { index = -1; select(); });
    el.addEventListener('click', function (e) { if (e.target === el) PL.app.pop(); }); // the picture beside it

    return {
      el: el,
      overlay: true,
      vertical: true,
      destroy: function () { alive = false; onClose(); },
      // the key that opened the panel is released here: the player keeps count of held keys
      keyUp: function (code) { player.keyUp(code); },
      key: function (code, e) {
        if (code === K.UP || code === K.DOWN) {
          index = PL.clamp(index + (code === K.DOWN ? 1 : -1), summary ? -1 : 0, Math.max(summary ? -1 : 0, rows.length - 1));
          paint();
        } else if (code === K.ENTER) {
          if (!(e && e.repeat)) select();
        } else if (PL.isBack(code)) PL.app.pop();
        else if (code !== K.LEFT && code !== K.RIGHT && code !== K.OK_LONG) return player.key(code, e); // play, pause…
        return true;
      },
    };
  };
})();
