// Small screens: loading, message, and the glass sheet (pickers and track menu).
'use strict';

(function () {
  var screens = PL.screens = PL.screens || {};
  var K = PL.KEY;

  screens.loading = function (text) {
    var el = PL.el('div', 'loading-screen');
    var box = PL.el('div', 'loading');
    box.appendChild(PL.ui.spinner());
    box.appendChild(PL.el('div', '', text || 'Loading…'));
    el.appendChild(box);
    return {
      el: el,
      show: function () { PL.app.backdrop.set(null, 'none'); },
      key: function (code) { return !PL.isBack(code); },
    };
  };

  // actions: [{label, kind, action}]
  screens.message = function (title, body, actions) {
    var el = PL.el('div', 'message-screen');
    var card = PL.el('div', 'center-card');
    card.appendChild(PL.el('h1', '', title));
    card.appendChild(PL.el('p', '', body));
    var row = new PL.ui.ButtonRow((actions || []).map(function (a) {
      return { label: a.label, kind: 'primary', action: a.action };
    }));
    card.appendChild(row.el);
    el.appendChild(card);
    row.setFocused(true);
    return {
      el: el,
      show: function () { PL.app.backdrop.set(null, 'none'); },
      key: function (code) { return row.key(code); },
    };
  };

  // ---- Quick actions for a card (hold OK) -------------------------------------------------------

  // Returns false for items without actions (people, extras, collections) so a normal select runs.
  // A show's next episode, and a film's watch state when it comes from Search's own index (no
  // duration either), come from the title's metadata: one request, then the menu.
  screens.itemMenu = function (item, onDone) {
    var t = item && item.type;
    if (['movie', 'episode', 'show', 'season'].indexOf(t) === -1) return false;
    if (t !== 'show' && !(t === 'movie' && item.duration == null)) {
      itemSheet(item, item, onDone);
      return true;
    }
    var under = PL.app.top();
    PL.plex.metadata(item.ratingKey).then(function (full) {
      if (PL.app.top() === under) itemSheet(item, full, onDone);
    }, function (err) { PL.toast(PL.errorMessage(err)); });
    return true;
  };

  // full: the item with its watch state (the card's own item takes the change after Mark as ...)
  function itemSheet(item, full, onDone) {
    var t = item.type;
    var rows = [];
    // the screen underneath reloads when it shows again (a details page's Play pill)
    var play = function (target, offset) {
      return function () {
        var top = PL.app.top();
        if (top) top.refreshOnShow = true;
        PL.app.push(screens.player(target, { offset: offset }));
      };
    };
    var open = function (target) {
      return function () { PL.app.push(screens.details(target)); };
    };
    // what: a show's next episode ("S1 · E3"), else the title itself
    var playRows = function (target, what) {
      if (target.viewOffset > 0) {
        rows.push({ label: 'Resume ' + (what ? what + ' ' : '') + 'from ' + PL.fmt.clock(target.viewOffset / 1000), action: play(target, target.viewOffset) });
        if (!what) rows.push({ label: 'Play from beginning', action: play(target, 0) });
      } else {
        rows.push({ label: what ? 'Play ' + what : 'Play', action: play(target, 0) });
      }
    };
    if (t === 'movie' || t === 'episode') playRows(full, '');
    var deck = t === 'show' && PL.plex.onDeck(full);
    if (deck) playRows(deck, PL.fmt.episode(deck));
    var watched = PL.ui.isWatched(full);
    var partial = full.viewOffset > 0 || (full.viewedLeafCount > 0 && !watched);
    var mark = function (on) {
      return function () {
        PL.plex.setWatched(item.ratingKey, on).then(function () {
          if (on) {
            item.viewCount = (item.viewCount || 0) + 1;
            if (item.leafCount) item.viewedLeafCount = item.leafCount;
          } else {
            item.viewCount = 0;
            if (item.leafCount) item.viewedLeafCount = 0;
          }
          delete item.viewOffset;
          PL.toast(on ? 'Marked as watched' : 'Marked as unwatched');
          if (onDone) onDone();
        }, function (err) { PL.toast(PL.errorMessage(err)); });
      };
    };
    if (!watched) rows.push({ label: 'Mark as watched', action: mark(true) });
    if (watched || partial) rows.push({ label: 'Mark as unwatched', action: mark(false) });
    // the title's pages last (after any plugin actions): Go to episode and Go to show, or Details;
    // never the page this is on. A season's page is its show's, at that season.
    var pages = [];
    var here = PL.app.top() && PL.app.top().full;
    var page = function (label, target, key) {
      if (!here || String(here.ratingKey) !== String(key)) pages.push({ label: label, action: open(target) });
    };
    if (t === 'episode') {
      page('Go to episode', item, item.ratingKey);
      if (item.grandparentRatingKey) page('Go to show', { ratingKey: item.grandparentRatingKey, type: 'show', title: item.grandparentTitle }, item.grandparentRatingKey);
    } else if (t === 'season') {
      page(item.parentRatingKey ? 'Go to show' : 'Details', item, item.parentRatingKey);
    } else {
      page('Details', item, item.ratingKey);
    }
    var heading = t === 'episode' ? (item.grandparentTitle || '') + ' · ' + PL.fmt.episode(item) : (item.title || '');
    // plugin actions go between the title's own rows and its pages; the menu opens with what the
    // plugins know at once and a slower plugin's rows join it when they come (the focus stays put)
    var made = [];
    var rowFor = function (a) {
      for (var i = 0; i < made.length; i++) if (made[i].src === a) return made[i].row;
      var row = { label: a.label, action: a.run };
      made.push({ src: a, row: row });
      return row;
    };
    var sectionsWith = function (extra) {
      return [{ heading: heading, rows: rows.concat((extra || []).map(rowFor), pages) }];
    };
    var sheet = null;
    var late = function (all) { if (sheet && sheet.update) sheet.update(sectionsWith(all)); };
    var now = PL.plugins && PL.plugins.actions ? PL.plugins.actions(item, late) : null;
    sheet = screens.sheet(sectionsWith(Array.isArray(now) ? now : null), { focus: 0 });
    PL.app.push(sheet);
  }

  // ---- Text entry (uses the TV's own on-screen keyboard) ---------------------------------------

  // onDone(value) -> true to close, false to keep editing.
  screens.textEntry = function (title, initial, placeholder, onDone) {
    var el = PL.el('div', 'text-entry');
    el.appendChild(PL.el('div', 'page-title', title));
    var input = PL.el('input', { className: 'text-input', attrs: { type: 'url', spellcheck: 'false', autocomplete: 'off', placeholder: placeholder || '' } });
    input.value = initial || '';
    el.appendChild(input);
    el.appendChild(PL.el('div', 'text-hint', 'Press ' + PL.keyLabel('OK') + ' to save · ' + PL.keyLabel('Back') + ' to cancel'));
    var submit = function () {
      if (onDone(input.value) !== false) {
        input.blur();
        PL.app.pop();
      }
    };
    return {
      el: el,
      show: function () { PL.app.backdrop.set(null, 'none'); setTimeout(function () { input.focus(); }, 300); },
      hide: function () { input.blur(); },
      key: function (code) {
        if (code === K.ENTER) { submit(); return true; }
        if (PL.isBack(code)) { input.blur(); PL.app.pop(); return true; }
        if (code === K.DOWN || code === K.UP) { input.focus(); return true; }
        return false;
      },
    };
  };

  // ---- Text sheet: a heading and a long text; Up and Down scroll it ------------------------------

  screens.textSheet = function (heading, text) {
    var el = PL.el('div', 'sheet-host');
    var scrim = PL.el('div', 'sheet-scrim');
    var sheet = PL.el('div', 'sheet text-sheet sheet-enter');
    sheet.appendChild(PL.el('div', 'sheet-heading', heading));
    var view = PL.el('div', 'text-sheet-view');
    var body = PL.el('div', 'text-sheet-body', text);
    view.appendChild(body);
    sheet.appendChild(view);
    el.appendChild(scrim);
    el.appendChild(sheet);
    var y = 0;
    scrim.addEventListener('click', function () { PL.app.pop(); });
    return {
      el: el,
      overlay: true,
      vertical: true,
      show: function () { requestAnimationFrame(function () { sheet.classList.remove('sheet-enter'); }); },
      key: function (code) {
        if (code === K.UP || code === K.DOWN) {
          y = PL.clamp(y + (code === K.DOWN ? 200 : -200), 0, Math.max(0, body.offsetHeight - view.offsetHeight));
          PL.translate(body, 0, -y);
        } else if (code === K.ENTER || PL.isBack(code)) PL.app.pop();
        return true;
      },
    };
  };

  // ---- Glass sheet -----------------------------------------------------------------------------

  // sections: [{heading, rows: [{label, sub, checked, action}]}]. Pushed as an overlay screen.
  // opts: {closeOnSelect (default true), focus: index of the row to focus first}
  // screen.update(sections) redraws it with other rows (e.g. a plugin's late actions), keeping the
  // focus on the row object it was on.
  screens.sheet = function (sections, opts) {
    opts = opts || {};
    var el = PL.el('div', 'sheet-host');
    var scrim = PL.el('div', 'sheet-scrim');
    var sheet = PL.el('div', 'sheet sheet-enter');
    var list = PL.el('div', 'sheet-list');
    sheet.appendChild(list);
    el.appendChild(scrim);
    el.appendChild(sheet);
    var rows = [];
    var y = 0;
    var index = 0;
    var viewH = 888 - 48;

    function fill(secs) {
      PL.clear(list);
      rows = [];
      y = 0;
      secs.forEach(function (sec) {
        if (sec.heading) {
          list.appendChild(PL.el('div', 'sheet-heading', sec.heading));
          y += 52;
        }
        sec.rows.forEach(function (r) {
          var n = PL.el('div', 'sheet-row' + (r.checked ? ' checked' : ''));
          n.appendChild(document.createTextNode(r.label));
          if (r.sub) n.appendChild(PL.el('span', 'sheet-sub', r.sub));
          list.appendChild(n);
          var entry = { node: n, row: r, top: y };
          n.addEventListener('click', function () { index = rows.indexOf(entry); choose(); });
          rows.push(entry);
          y += 64;
        });
      });
    }

    function paint() {
      rows.forEach(function (r, i) { r.node.classList.toggle('focused', i === index); });
      var r = rows[index];
      if (!r) return;
      var shift = Math.max(0, Math.min(r.top - viewH / 2, y - viewH));
      PL.translate(list, 0, -Math.max(0, shift));
    }

    fill(sections);
    index = PL.clamp(opts.focus != null ? opts.focus : Math.max(0, rows.map(function (r) { return !!r.row.checked; }).indexOf(true)), 0, rows.length - 1);
    scrim.addEventListener('click', function () { PL.app.pop(); });

    function choose() {
      var r = rows[index];
      if (!r) return;
      if (opts.closeOnSelect !== false) PL.app.pop();
      if (r.row.action) r.row.action();
    }

    paint();
    return {
      el: el,
      overlay: true,
      vertical: true,
      update: function (secs) {
        var was = rows[index] && rows[index].row;
        fill(secs);
        var at = -1;
        rows.forEach(function (r, i) { if (at < 0 && r.row === was) at = i; });
        index = PL.clamp(at >= 0 ? at : index, 0, rows.length - 1);
        paint();
      },
      show: function () { requestAnimationFrame(function () { sheet.classList.remove('sheet-enter'); }); },
      key: function (code, e) {
        if (code === K.UP || code === K.DOWN) {
          index = PL.clamp(index + (code === K.DOWN ? 1 : -1), 0, rows.length - 1);
          paint();
          return true;
        }
        if (code === K.ENTER) {
          if (!(e && e.repeat)) choose(); // (the OK that opened the sheet may still be held)
          return true;
        }
        if (PL.isBack(code)) {
          PL.app.pop();
          return true;
        }
        return true;
      },
    };
  };

  // Audio and subtitle choice for a playable item (mediaIndex: the version being played); calls
  // onChange() after the server has the choice. only: 'audio' or 'subtitles' shows just that section.
  screens.trackSheet = function (item, onChange, mediaIndex, only) {
    var media = item.Media && (item.Media[mediaIndex || 0] || item.Media[0]);
    var part = media && media.Part && media.Part[0];
    if (!part) {
      PL.toast('No audio or subtitle options for this item');
      return;
    }
    var streams = part.Stream || [];
    var audio = streams.filter(function (s) { return s.streamType === 2; });
    var subs = streams.filter(function (s) { return s.streamType === 3; });
    var pick = function (choice, apply) {
      return function () {
        PL.plex.selectStreams(part.id, choice).then(function () {
          apply();
          if (onChange) onChange();
        }, function (err) { PL.toast(PL.errorMessage(err)); });
      };
    };
    var label = function (s) { return s.displayTitle || s.extendedDisplayTitle || s.language || ('Track ' + s.index); };
    var sections = [];
    if (audio.length && only !== 'subtitles') {
      sections.push({
        heading: 'Audio',
        rows: audio.map(function (s) {
          return {
            label: label(s), checked: !!s.selected,
            action: pick({ audioStreamID: s.id }, function () { audio.forEach(function (a) { a.selected = a === s; }); }),
          };
        }),
      });
    }
    var subRows = [{
      label: 'Off', checked: !subs.some(function (s) { return s.selected; }),
      action: pick({ subtitleStreamID: 0 }, function () { subs.forEach(function (x) { x.selected = false; }); }),
    }];
    subs.forEach(function (s) {
      subRows.push({
        label: label(s), sub: s.forced ? 'Forced' : '', checked: !!s.selected,
        action: pick({ subtitleStreamID: s.id }, function () { subs.forEach(function (x) { x.selected = x === s; }); }),
      });
    });
    if (only !== 'audio') sections.push({ heading: 'Subtitles', rows: subRows });
    PL.app.push(screens.sheet(sections));
  };
})();
