// A person's page: who they are, their work across every library (one shelf per library) with the
// character they play, then the titles that aren't in the libraries. The data: js/person-data.js.
'use strict';

(function () {
  var screens = PL.screens = PL.screens || {};
  var ui = PL.ui;

  // person: {id, name, thumb, tagKey?}; opts.filter: 'actor' (default) | 'director' | 'writer'
  screens.person = function (person, opts) {
    opts = opts || {};
    var filter = opts.filter || 'actor';
    var el = PL.el('div', 'person-screen');
    var shadow = new ui.FocusShadow();
    var alive = true;
    var visible = false;

    var head = { skip: true, el: PL.el('div', 'person-head'), height: person.tagKey ? 400 : 300 };
    head.el.style.width = '1920px';
    var portrait = PL.el('div', 'person-portrait');
    if (person.thumb) {
      var img = PL.el('img', 'card-img');
      img.width = 200;
      img.height = 200;
      img.onerror = function () { img.style.visibility = 'hidden'; };
      img.src = PL.plex.image(person.thumb, 200, 200);
      portrait.appendChild(img);
    }
    head.el.appendChild(portrait);
    var text = PL.el('div', 'person-text');
    text.appendChild(PL.el('div', 'hero-title', person.name || ''));
    var summary = PL.el('div', 'hero-meta', 'Loading…');
    text.appendChild(summary);
    var facts = PL.el('div', 'hero-meta person-facts');
    text.appendChild(facts);
    // the biography's first lines: Up from the titles reaches it, OK opens all of it
    var bio = PL.el('div', 'person-bio');
    bio.style.display = 'none';
    text.appendChild(bio);
    head.el.appendChild(text);
    head.setFocused = function (on) { bio.classList.toggle('focused', on); };
    head.key = function (code) {
      if (code !== PL.KEY.ENTER) return code === PL.KEY.OK_LONG;
      PL.app.push(screens.textSheet(person.name || '', head.bio));
      return true;
    };
    bio.addEventListener('click', function () { head.key(PL.KEY.ENTER); });

    var status = new ui.Status('grid-empty');
    status.el.style.top = head.height + 120 + 'px';
    var stack = new ui.VStack(el, {
      top: 40,
      keep: 2,
      anchor: function (i, top, zone) { return Math.min(top, 1040 - zone.height); },
    });
    el.appendChild(status.el);

    var ambient = PL.debounce(function (item) {
      if (item && visible) PL.app.backdrop.set(ui.ambient(ui.artPath(item)), 'ambient');
    }, 400);

    var data = PL.person(person, filter);
    data.about().then(function (a) {
      if (!alive || !a) return;
      facts.textContent = a.facts;
      if (!a.summary) return;
      head.bio = a.summary;
      head.skip = false;
      bio.appendChild(PL.el('div', 'person-bio-text', a.summary));
      bio.style.display = '';
      if (stack.zones.length === 1) focusBare();
    });

    // No titles: the focus is on Try again, else on the biography when there is one.
    function bioOnly() { return stack.zones.length === 1 && !head.skip && !status.row; }
    function focusBare() {
      stack.setZones([head], 0);
      if (visible && bioOnly()) stack.focus(true);
    }

    var loadedAt = 0;
    var shelves = {}; // section key (or 'missing') -> its shelf
    // The titles first, then again with characters and the rest of the career. again: coming back to
    // the page (watch marks may have changed), drawn once.
    function load(again) {
      if (!again) summary.textContent = 'Loading…';
      loadedAt = Date.now();
      data.titles().then(function (results) {
        if (again && results.some(function (r) { return r.err; })) return; // a failed re-read keeps the page
        if (!again && results.some(function (r) { return r.items.length; })) render(results, []);
        return data.career(results).then(function (work) {
          if (!(again && work.failed)) render(work.results, work.missing);
        });
      });
    }

    function render(results, missing) {
      if (!alive) return;
      var found = results.filter(function (r) { return r.items.length; });
      var failed = results.filter(function (r) { return r.err; })[0];
      // "15 movies · 1 show"
      summary.textContent = found.map(function (r) {
        var n = r.items.length;
        var noun = r.section.type === 'show' ? (n === 1 ? 'show' : 'shows') : (n === 1 ? 'movie' : 'movies');
        return n + ' ' + noun;
      }).join(' · ');
      if (!found.length && !missing.length) {
        shelves = {};
        // a library that didn't answer may hold their work: that is an error, not "nothing"
        if (failed) status.error(failed.err, load);
        else status.set('Nothing with ' + (person.name || 'this person') + ' in your libraries');
        focusBare();
        return;
      }
      if (!found.length) summary.textContent = 'Nothing in your libraries';
      status.hide();
      // shelves already there keep their cards and focus
      var fresh = !Object.keys(shelves).length;
      var at = stack.current();
      var was = shelves;
      shelves = {};
      function shelf(key, title, items, gone) {
        var s = shelves[key] = was[key];
        if (s) s.replaceItems(items, items.length);
        else {
          s = shelves[key] = new ui.Shelf({
            title: title,
            items: items,
            kind: 'poster',
            shadow: shadow,
            onFocusItem: ambient,
            onSelect: gone ? function (item) { PL.toast(item.title + ' isn\'t in your library'); } :
              function (item) { PL.app.push(screens.details(item)); },
            onLongPress: gone && function () { return true; },
          });
          s.height += 30; // the character's line
        }
        return s;
      }
      var zones = [head].concat(found.map(function (r) { return shelf(r.section.key, r.section.title, r.items); }));
      if (missing.length) zones.push(shelf('missing', 'Not in your library', missing, true));
      stack.setZones(zones, fresh ? 1 : Math.max(zones.indexOf(at), head.skip ? 1 : 0));
      if (fresh) stack.enter();
      if (visible) stack.focus(true);
      if (fresh) ambient(zones[1].items[0]);
    }
    load();

    return {
      el: el,
      longPress: true,
      show: function () {
        visible = true;
        if (loadedAt && Date.now() - loadedAt > 15000) load(true);
        if (stack.zones.length > 1 || bioOnly()) stack.focus(true);
        else status.setFocused(true);
        var z = stack.current();
        ambient(z && z.current && z.current());
      },
      hide: function () { visible = false; ambient.cancel(); stack.focus(false); status.setFocused(false); shadow.hide(); },
      destroy: function () { alive = false; ambient.cancel(); },
      key: function (code) { return stack.zones.length > 1 || bioOnly() ? stack.key(code) : status.key(code); },
    };
  };
})();
