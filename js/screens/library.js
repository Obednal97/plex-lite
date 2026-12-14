// A library tab (Movies / TV Shows): sub-nav of Recommended, Library (sort + filters) and Collections.
'use strict';

(function () {
  var screens = PL.screens = PL.screens || {};
  var ui = PL.ui;
  var K = PL.KEY;

  var SORTS = {
    movie: [
      { key: 'titleSort', label: 'Title', dir: 'asc' },
      { key: 'addedAt', label: 'Date added', dir: 'desc' },
      { key: 'originallyAvailableAt', label: 'Release date', dir: 'desc' },
      { key: 'audienceRating', label: 'Audience rating', dir: 'desc' },
      { key: 'rating', label: 'Critic rating', dir: 'desc' },
      { key: 'lastViewedAt', label: 'Last watched', dir: 'desc' },
      { key: 'duration', label: 'Duration', dir: 'desc' },
      { key: 'random', label: 'Random', dir: 'asc' },
    ],
    show: [
      { key: 'titleSort', label: 'Title', dir: 'asc' },
      { key: 'episode.addedAt', label: 'New episodes', dir: 'desc' },
      { key: 'addedAt', label: 'Date added', dir: 'desc' },
      { key: 'originallyAvailableAt', label: 'First aired', dir: 'desc' },
      { key: 'audienceRating', label: 'Audience rating', dir: 'desc' },
      { key: 'lastViewedAt', label: 'Last watched', dir: 'desc' },
      { key: 'random', label: 'Random', dir: 'asc' },
    ],
  };

  // ---- Filter bar: chips that open pickers -------------------------------------------------------

  // Focus travels on the same capsule as the tabs and chip rows (ui.Glider); there is no single
  // choice, so no plate: an active filter keeps its own ground (css/motion.css).
  function FilterBar() {
    this.el = PL.el('div', 'chip-row sliding filter-bar');
    this.track = PL.el('div', 'chip-track');
    this.el.appendChild(this.track);
    this.glider = new ui.Glider(this.track);
    this.height = 88;
    this.index = 0;
    this.focused = false;
    this.items = [];
    this.nodes = [];
  }

  // items: [{label, value, active, action}]
  FilterBar.prototype.set = function (items) {
    var track = this.track;
    this.nodes.forEach(function (n) { track.removeChild(n); });
    this.glider.invalidate();
    this.items = items;
    var self = this;
    this.nodes = items.map(function (it, i) {
      var n = PL.el('div', 'chip' + (it.active ? ' selected' : ''));
      n.appendChild(document.createTextNode(it.label));
      if (it.value) n.appendChild(PL.el('span', 'chip-value', it.value));
      n.addEventListener('click', function () { self.index = i; it.action(); });
      self.track.appendChild(n);
      return n;
    });
    this.index = PL.clamp(this.index, 0, items.length - 1);
    this.paint();
  };

  FilterBar.prototype.paint = function () {
    var self = this;
    this.nodes.forEach(function (n, i) { n.classList.toggle('focused', self.focused && i === self.index); });
    var rects = this.glider.measure(this.nodes, this.paint.bind(this));
    if (rects) this.glider.cap(this.focused ? rects[this.index] : null);
  };

  FilterBar.prototype.setFocused = function (on) {
    this.focused = on;
    this.paint();
  };

  FilterBar.prototype.key = function (code) {
    if (code === K.LEFT || code === K.RIGHT) {
      var next = this.index + (code === K.RIGHT ? 1 : -1);
      if (next < 0 || next >= this.items.length) return false;
      this.index = next;
      this.paint();
      return true;
    }
    if (code === K.ENTER) {
      this.items[this.index].action();
      return true;
    }
    return false;
  };

  // ---- Recommended -------------------------------------------------------------------------------

  function shelfKind(hub) {
    var id = hub.hubIdentifier || '';
    if (hub.type === 'episode' || /inprogress|continue|ondeck/.test(id)) return 'wide';
    return 'poster';
  }

  function Hero(el) {
    this.el = PL.el('div', 'hero');
    this.eyebrow = PL.el('div', 'hero-eyebrow');
    this.title = PL.el('div', 'hero-title-host');
    this.meta = PL.el('div', 'hero-meta');
    this.summary = PL.el('div', 'hero-summary');
    [this.eyebrow, this.title, this.meta, this.summary].forEach(function (n) { this.el.appendChild(n); }, this);
    el.appendChild(this.el);
    this.update = PL.debounce(this.apply.bind(this), 350);
  }

  // The art cross-fades at once; the text goes out (70 ms), swaps at the floor and comes back in,
  // so a new title never pops in over the old one. The show's clearLogo stands in for its name.
  Hero.prototype.apply = function (item) {
    if (!item || (this.isVisible && !this.isVisible())) return;
    var key = item.ratingKey + ':' + (item.viewOffset || 0);
    PL.app.backdrop.set(PL.plex.image(ui.artPath(item), 1280, 720, { quality: 75 }), 'hero');
    if (key === this.shownKey) return;
    this.shownKey = key;
    var self = this;
    var fill = function () {
      self.eyebrow.textContent = item.type === 'episode' ? PL.fmt.episode(item) + (item.title ? ' · ' + item.title : '') : '';
      var title = ui.itemTitle(item) || '';
      PL.clear(self.title);
      var art = ui.titleArt(item, title, { area: 72000, maxH: 118, boxW: 760 });
      if (art) self.title.appendChild(art);
      else self.title.appendChild(PL.el('div', 'hero-title' + (title.length > 26 ? ' long' : ''), title));
      PL.clear(self.meta);
      self.meta.appendChild(document.createTextNode(ui.metaLine(item, { skipEpisode: true })));
      if (item.viewOffset && item.duration) self.meta.appendChild(document.createTextNode(' · ' + PL.fmt.remaining(item)));
      self.summary.textContent = item.summary || '';
      self.el.classList.remove('hero-out');
    };
    clearTimeout(this.swapTimer);
    if (!this.filled) {
      this.filled = true;
      fill();
      return;
    }
    this.el.classList.add('hero-out');
    this.swapTimer = setTimeout(fill, 75);
  };

  function RecommendedMode(screen) {
    this.screen = screen;
    this.el = PL.el('div', 'mode-rec');
    this.hero = new Hero(this.el);
    this.hero.isVisible = function () { return screen.visible; };
    this.status = new ui.Status();
    this.status.set('', true);
    this.el.appendChild(this.status.el);
    this.stackHost = PL.el('div', 'rec-stack');
    this.el.appendChild(this.stackHost);
    var self = this;
    this.stack = new ui.VStack(this.stackHost, {
      top: 640,
      keep: 2,
      anchor: function (i, top) { return i === 0 ? top : 150; },
      onFocusZone: function () { self.screen.updateHeader(); },
    });
    this.loadedAt = 0;
    this.alive = true;
    this.load();
  }

  RecommendedMode.prototype.load = function () {
    var self = this;
    var section = this.screen.section;
    this.loadedAt = Date.now();
    PL.plex.get('/hubs/sections/' + section.key, { count: 20, excludeFields: 'file' }).then(function (mc) {
      if (!self.alive) return;
      var hubs = (mc.Hub || []).filter(PL.plex.isVideoHub);
      if (!hubs.length) {
        self.status.set('Nothing to recommend yet');
        return;
      }
      self.status.hide();
      self.build(hubs);
    }, function (err) {
      if (self.alive) self.status.error(err, function () { self.load(); });
    });
  };

  function hubTotal(hub) { return hub.more ? hub.size + 100 : hub.size; }

  RecommendedMode.prototype.shelf = function (hub) {
    var self = this;
    return new ui.Shelf({
      title: hub.title,
      items: hub.Metadata,
      kind: shelfKind(hub),
      total: hubTotal(hub),
      shadow: this.screen.shadow,
      loadMore: hub.more ? function (start) { return PL.plex.hubPage(hub, start, 20); } : null,
      onFocusItem: function (item) { self.hero.update(item); },
      // hold OK > Mark as watched: the rows are asked for again (the title may leave Continue Watching)
      onLongPress: function (item, repaint) {
        return ui.longPress(item, function () {
          repaint();
          self.loadedAt = 0;
          self.refresh();
        });
      },
      // Continue Watching and Recently Released Episodes play at once (ui.playsOnSelect)
      onSelect: function (item) {
        if (ui.playsOnSelect(hub, item)) PL.app.push(screens.player(item, { offset: item.viewOffset || 0 }));
        else PL.app.push(screens.details(item));
      },
    });
  };

  RecommendedMode.prototype.build = function (hubs) {
    this.hubs = hubs;
    var zones = hubs.map(this.shelf, this);
    this.baseZones = zones; // the Plex rows, one per hub (plugin rows may sit between them)
    this.stack.setZones(zones, 0);
    this.stack.enter();
    if (hubs[0] && hubs[0].Metadata[0] && this.screen.visible) this.hero.apply(hubs[0].Metadata[0]);
    if (this.focused) this.stack.focus(true);
    this.addPluginShelves();
  };

  // Plugins may add shelves among the Plex rows (shelf.at: after that many of them; at the end
  // without it). Each plugin's arrive when it answers (a slow one doesn't hold back the others) and
  // are put in without moving the focus off its row.
  RecommendedMode.prototype.addPluginShelves = function () {
    if (!PL.plugins || !PL.plugins.shelfRows) return;
    var self = this;
    var shadow = this.screen.shadow;
    var made = [];
    var zoneFor = function (sh) {
      for (var i = 0; i < made.length; i++) if (made[i].src === sh) return made[i].row;
      var row = new ui.Shelf({
        title: sh.title,
        items: sh.items,
        kind: sh.kind || 'poster',
        shadow: shadow,
        makeCard: sh.makeCard,
        onFocusItem: function (item) { if (item.art || item.ratingKey) self.hero.update(item); },
        onSelect: sh.onSelect || function (item) { PL.app.push(screens.details(item)); },
      });
      made.push({ src: sh, row: row });
      return row;
    };
    var place = function (shelves) {
      if (!self.alive || !shelves || !shelves.length) return;
      var extra = shelves.filter(function (sh) { return sh && sh.items && sh.items.length; }).map(function (sh) {
        return { at: sh.at, row: zoneFor(sh) };
      });
      if (!extra.length) return;
      self.pluginRows = extra;
      self.setRows();
    };
    PL.plugins.shelfRows(this.screen.section, place).then(null, function () { /* plugin failures never affect the screen */ });
  };

  // Puts the Plex rows and the plugin rows on screen. The focus stays on its row (or its place, if
  // the row went), or on `index`.
  RecommendedMode.prototype.setRows = function (index) {
    var focused = this.focused;
    var current = this.stack.zones[this.stack.index];
    if (focused) this.stack.focus(false);
    var zones = this.pluginRows ? PL.plugins.placeRows(this.baseZones, this.pluginRows) : this.baseZones;
    var at = zones.indexOf(current);
    this.stack.setZones(zones, index != null ? index : at >= 0 ? at : this.stack.index);
    if (focused) this.stack.focus(true);
  };

  // Called when coming back from details or the player: progress may have changed, and rows may
  // have come or gone (Continue Watching after a first watch). Rows that stay keep their cards.
  RecommendedMode.prototype.refresh = function () {
    if (!this.hubs || Date.now() - this.loadedAt < 15000) return;
    var self = this;
    this.loadedAt = Date.now();
    PL.plex.get('/hubs/sections/' + this.screen.section.key, { count: 20, excludeFields: 'file' }).then(function (mc) {
      if (!self.alive) return;
      var hubs = (mc.Hub || []).filter(PL.plex.isVideoHub);
      if (!hubs.length) return;
      var old = {};
      self.hubs.forEach(function (hub, i) { old[hub.hubIdentifier] = self.baseZones[i]; });
      var same = hubs.length === self.hubs.length;
      var base = hubs.map(function (h, i) {
        var shelf = old[h.hubIdentifier];
        if (self.hubs[i] && self.hubs[i].hubIdentifier !== h.hubIdentifier) same = false;
        if (!shelf) return self.shelf(h);
        shelf.replaceItems(h.Metadata, hubTotal(h));
        return shelf;
      });
      self.hubs = hubs;
      if (!same) {
        self.baseZones = base;
        self.setRows();
      }
      // the focused card may be another title now (its show's next episode): the hero follows
      var z = self.stack.current();
      if (z && z.current() && self.screen.visible) self.hero.update(z.current());
    }, function () { /* keep what is on screen */ });
  };

  RecommendedMode.prototype.setFocused = function (on) {
    this.focused = on;
    this.status.setFocused(on);
    if (this.stack.zones.length) this.stack.focus(on);
    if (!on) this.screen.shadow.hide();
  };

  RecommendedMode.prototype.scrolled = function () { return this.focused && this.stack.laidIndex() > 0; };
  RecommendedMode.prototype.toTop = function () { this.stack.moveTo(this.stack.nextFocusable(0, 1)); };

  RecommendedMode.prototype.show = function () {
    var z = this.stack.current();
    if (z && z.current()) this.hero.apply(z.current());
    else PL.app.backdrop.set(null, 'hero');
    this.refresh();
  };

  RecommendedMode.prototype.applyScroll = function (scrolled) {
    this.hero.el.classList.toggle('faded', scrolled);
    PL.app.backdrop.dim(scrolled ? 0.35 : 1);
  };

  RecommendedMode.prototype.key = function (code) {
    if (!this.stack.zones.length) return this.status.key(code);
    var handled = this.stack.key(code);
    return handled;
  };

  RecommendedMode.prototype.hide = function () { this.hero.update.cancel(); };
  RecommendedMode.prototype.destroy = function () { this.alive = false; this.hero.update.cancel(); PL.app.backdrop.dim(1); };

  // ---- Library grid ----------------------------------------------------------------------------

  function filtersKey(section) { return 'filters.' + section.key; }

  function AllMode(screen) {
    this.screen = screen;
    var section = this.section = screen.section;
    this.el = PL.el('div', 'mode-all');
    this.sorts = SORTS[section.type] || SORTS.movie;
    this.filters = PL.storage.get(filtersKey(section), null) || { sort: 'titleSort', dir: 'asc', genre: null, decade: null, unwatched: false };
    this.bar = new FilterBar();
    this.bar.el.style.top = '214px';
    this.bar.el.classList.add('fade');
    this.el.appendChild(this.bar.el);
    this.count = PL.el('div', 'page-count fade');
    this.count.style.top = '228px';
    this.el.appendChild(this.count);
    this.empty = new ui.Status('grid-empty');
    this.empty.el.style.top = '320px';
    this.el.appendChild(this.empty.el);
    var self = this;
    this.grid = new ui.Grid({
      columns: 6,
      shadow: screen.shadow,
      anchor: 90,
      fetchPage: function (start, size) { return self.fetch(start, size); },
      // (again: the count changed on a refresh, so the A–Z offsets did too)
      onLoaded: function (total, again) {
        self.onLoaded(total);
        if (again) self.loadLetters();
      },
      // the first page failed: nothing to show, so Try again; a later page is asked for again when
      // scrolled to, and its error must not cover the grid
      onError: function (err) {
        if (self.grid.loaded) PL.toast(PL.errorMessage(err));
        else self.empty.error(err, function () { self.apply(); });
      },
      onFocusItem: function (item, index) {
        if (self.screen.visible) self.ambient(item);
        self.rail.setCurrent(PL.az.slotAt(self.letters, index));
        self.screen.updateHeader();
      },
      onSelect: function (item) { PL.app.push(screens.details(item)); },
    });
    this.grid.el.style.top = '320px';
    this.el.appendChild(this.grid.el);
    // the pointer on a poster: the grid has the focus (from the filters or the rail)
    this.grid.el.addEventListener('mouseover', function (e) { if (e.plZone && self.area !== 'grid') self.focusArea('grid'); });
    // A–Z rail (js/az.js): title sort only
    this.rail = new PL.az.Rail({ onPick: function (slot) { self.jump(slot, [slot]); } });
    this.el.appendChild(this.rail.el);
    this.flash = new PL.az.Flash();
    this.el.appendChild(this.flash.el);
    this.letters = null;
    this.tap = { digit: -1, slot: null, at: 0 };
    this.area = 'bar';
    this.ambient = PL.debounce(function (item) {
      if (item && self.screen.visible) PL.app.backdrop.set(ui.ambient(ui.artPath(item)), 'ambient');
    }, 400);
    this.paintBar();
    this.grid.reset(0);
    this.loadLetters();
  }

  AllMode.prototype.sortDef = function () {
    var f = this.filters;
    return this.sorts.filter(function (s) { return s.key === f.sort; })[0] || this.sorts[0];
  };

  // the grid's filters, shared by the listing and the A–Z counts so their offsets agree
  AllMode.prototype.filterParams = function () {
    var f = this.filters;
    var params = { type: this.section.type === 'show' ? 2 : 1, includeCollections: 0 };
    if (f.genre) params.genre = f.genre.key;
    if (f.decade) params.decade = f.decade.key;
    if (f.unwatched) params.unwatched = 1;
    return params;
  };

  AllMode.prototype.fetch = function (start, size) {
    var f = this.filters;
    var params = this.filterParams();
    params.sort = f.sort + (f.dir === 'desc' ? ':desc' : '');
    params.excludeFields = 'summary';
    params['X-Plex-Container-Start'] = start;
    params['X-Plex-Container-Size'] = size;
    return PL.plex.get('/library/sections/' + this.section.key + '/all', params).then(function (mc) {
      return { total: mc.totalSize != null ? mc.totalSize : (mc.size || 0), items: mc.Metadata || [] };
    });
  };

  AllMode.prototype.onLoaded = function (total) {
    this.count.textContent = total ? total.toLocaleString() + (total === 1 ? ' title' : ' titles') : '';
    this.empty.set(total ? '' : 'Nothing matches these filters');
    if (!total && (this.area === 'grid' || this.area === 'rail')) this.focusArea('bar');
    this.paintRail();
  };

  // ---- A–Z rail ----

  AllMode.prototype.titleSorted = function () { return this.filters.sort === 'titleSort'; };

  // One small request (about 1 KB) alongside the grid's first page, with the same filters.
  AllMode.prototype.loadLetters = function () {
    var self = this;
    var gen = this.lettersGen = (this.lettersGen || 0) + 1;
    this.letters = null;
    this.rail.show(false);
    if (!this.titleSorted()) return;
    var desc = this.filters.dir === 'desc';
    PL.plex.get('/library/sections/' + this.section.key + '/firstCharacter', this.filterParams()).then(function (mc) {
      if (gen !== self.lettersGen || self.alive === false) return;
      self.letters = PL.az.index(mc.Directory || [], desc);
      self.rail.setModel(self.letters);
      self.rail.setCurrent(PL.az.slotAt(self.letters, self.grid.index));
      self.paintRail();
    }, function (err) { PL.warn('firstCharacter failed', err && err.message); });
  };

  AllMode.prototype.paintRail = function () {
    var on = !!this.letters && this.grid.total > 0;
    if (on && this.grid.loaded && this.letters.total !== this.grid.total) {
      PL.warn('A-Z counts differ from the listing', this.letters.total, this.grid.total);
    }
    this.rail.show(on);
    if (!this.rail.shown && this.area === 'rail') this.focusArea('grid');
  };

  // Jump to a letter's first title and put the focus there (from the rail, a click or a number key).
  // shown: the letters for the flash (a number key's group, or just the letter).
  AllMode.prototype.jump = function (slot, shown) {
    var letters = this.letters;
    var at = slot ? PL.az.target(letters, slot) : -1;
    this.flash.show(shown, slot, function (s) { return PL.az.target(letters, s) < 0; });
    if (at < 0) return;
    this.grid.jumpTo(at);
    this.rail.setCurrent(slot);
    this.focusArea('grid');
    this.screen.updateHeader();
  };

  // Number keys, phone-style: 2 = A, again = B, again = C ...; 1 and 0 = #.
  AllMode.prototype.digit = function (d) {
    if (!this.titleSorted()) {
      PL.toast('Sort by Title to jump to a letter');
      return;
    }
    if (!this.rail.shown) return;
    var slot = PL.az.tap(this.letters, this.tap, d, Date.now());
    this.jump(slot, PL.az.KEYPAD[d].split(''));
  };

  AllMode.prototype.focusArea = function (area) {
    if (area === 'rail' && !this.rail.shown) area = 'grid';
    this.area = area;
    this.bar.setFocused(this.focused && area === 'bar');
    this.empty.setFocused(this.focused && area === 'retry');
    this.grid.setFocused(this.focused && area === 'grid');
    this.rail.setFocused(this.focused && area === 'rail');
  };

  AllMode.prototype.paintBar = function () {
    var self = this;
    var f = this.filters;
    var sort = this.sortDef();
    this.bar.set([
      { label: 'Sort', value: sort.label + (f.dir === 'desc' ? ' ↓' : ' ↑'), action: function () { self.pickSort(); } },
      { label: 'Genre', value: f.genre ? f.genre.title : 'All', active: !!f.genre, action: function () { self.pickTag('genre'); } },
      { label: 'Decade', value: f.decade ? f.decade.title : 'All', active: !!f.decade, action: function () { self.pickTag('decade'); } },
      { label: 'Unwatched', active: f.unwatched, action: function () { f.unwatched = !f.unwatched; self.apply(); } },
    ].concat(f.genre || f.decade || f.unwatched ? [{ label: 'Clear filters', action: function () { f.genre = f.decade = null; f.unwatched = false; self.apply(); } }] : []));
  };

  AllMode.prototype.apply = function () {
    PL.storage.set(filtersKey(this.section), this.filters);
    this.paintBar();
    this.screen.paintSurprise();
    this.count.textContent = '';
    this.empty.set();
    if (this.area === 'retry') this.focusArea('bar');
    this.flash.hide();
    this.grid.reset(0);
    this.loadLetters();
  };

  AllMode.prototype.pickSort = function () {
    var self = this;
    var f = this.filters;
    PL.app.push(screens.sheet([{
      heading: 'Sort by',
      rows: this.sorts.map(function (s) {
        var on = s.key === f.sort;
        return {
          label: s.label, sub: on ? (f.dir === 'desc' ? 'descending' : 'ascending') : '', checked: on,
          action: function () {
            if (on) f.dir = f.dir === 'desc' ? 'asc' : 'desc';
            else { f.sort = s.key; f.dir = s.dir; }
            self.apply();
          },
        };
      }),
    }]));
  };

  AllMode.prototype.pickTag = function (kind) {
    var self = this;
    var f = this.filters;
    if (this.picking) return;
    this.picking = true;
    PL.plex.get('/library/sections/' + this.section.key + '/' + kind, { type: this.section.type === 'show' ? 2 : 1 }).then(function (mc) {
      self.picking = false;
      if (self.alive === false || PL.app.top() !== self.screen) return;
      var dirs = mc.Directory || [];
      var rows = [{ label: 'All', checked: !f[kind], action: function () { f[kind] = null; self.apply(); } }];
      dirs.forEach(function (d) {
        rows.push({
          label: d.title, checked: !!f[kind] && String(f[kind].key) === String(d.key),
          action: function () { f[kind] = { key: d.key, title: d.title }; self.apply(); },
        });
      });
      PL.app.push(screens.sheet([{ heading: kind === 'genre' ? 'Genre' : 'Decade', rows: rows }]));
    }, function (err) { self.picking = false; PL.toast(PL.errorMessage(err)); });
  };

  // Surprise Me picks within the active genre/decade; the Unwatched filter makes it strict.
  AllMode.prototype.surpriseFilters = function () {
    var f = this.filters;
    var label = [f.genre && f.genre.title, f.decade && f.decade.title].filter(Boolean).join(' · ');
    return { genre: f.genre, decade: f.decade, unwatched: f.unwatched, label: label };
  };

  AllMode.prototype.setFocused = function (on) {
    this.focused = on;
    this.focusArea(this.area);
    if (!on) this.screen.shadow.hide();
  };

  AllMode.prototype.scrolled = function () {
    return this.focused && (this.area === 'grid' || this.area === 'rail') && this.grid.rowOf(this.grid.laidIndex()) > 0;
  };

  // the top row, in the same column
  AllMode.prototype.toTop = function () {
    this.focusArea('grid');
    this.grid.move(this.grid.index % this.grid.cols);
  };

  AllMode.prototype.applyScroll = function (scrolled) {
    this.bar.el.classList.toggle('faded', scrolled);
    this.count.classList.toggle('faded', scrolled);
  };

  AllMode.prototype.show = function () {
    var item = this.grid.items[this.grid.index];
    PL.app.backdrop.set(item ? ui.ambient(ui.artPath(item)) : null, 'ambient');
    this.grid.refreshPages();
  };

  AllMode.prototype.key = function (code) {
    var d = PL.az.digitOf(code);
    if (d >= 0) {
      this.digit(d);
      return true;
    }
    if (this.area === 'bar') {
      if (this.bar.key(code)) return true;
      if (code === K.DOWN && (this.grid.total > 0 || this.empty.row)) {
        this.focusArea(this.grid.total > 0 ? 'grid' : 'retry');
        return true;
      }
      return false;
    }
    if (this.area === 'retry') {
      if (code !== K.UP) return this.empty.key(code);
      this.focusArea('bar');
      return true;
    }
    if (this.area === 'rail') {
      if (this.rail.key(code)) return true;
      // Left (or Back) returns to the grid where it was. Up past the top letter goes to the filters
      // only while the grid is at its top row (the bar shares the screen with row 0 only).
      if (code === K.LEFT || PL.isBack(code)) {
        this.focusArea('grid');
        return true;
      }
      if (code === K.UP) {
        if (this.grid.rowOf(this.grid.index) === 0) this.focusArea('bar');
        return true;
      }
      return code === K.RIGHT;
    }
    if (this.grid.key(code)) return true;
    // Right from the last column (or the last title) moves into the rail
    if (code === K.RIGHT && this.rail.shown) {
      this.focusArea('rail');
      return true;
    }
    if (code === K.UP) {
      this.focusArea('bar');
      return true;
    }
    return false;
  };

  AllMode.prototype.hide = function () { this.ambient.cancel(); this.flash.hide(); };
  AllMode.prototype.destroy = function () { this.alive = false; this.ambient.cancel(); this.flash.hide(); };

  // ---- Collections ---------------------------------------------------------------------------------

  function CollectionsMode(screen) {
    this.screen = screen;
    var section = screen.section;
    this.el = PL.el('div', 'mode-col');
    this.count = PL.el('div', 'page-count fade');
    this.count.style.top = '228px';
    this.el.appendChild(this.count);
    this.empty = new ui.Status('grid-empty');
    this.empty.el.style.top = '310px';
    this.el.appendChild(this.empty.el);
    var self = this;
    this.grid = new ui.Grid({
      columns: 6,
      shadow: screen.shadow,
      anchor: 90,
      fetchPage: function (start, size) {
        return PL.plex.get('/library/sections/' + section.key + '/collections', {
          'X-Plex-Container-Start': start, 'X-Plex-Container-Size': size,
        }).then(function (mc) {
          return { total: mc.totalSize != null ? mc.totalSize : (mc.size || 0), items: mc.Metadata || [] };
        });
      },
      onLoaded: function (total) {
        self.count.textContent = total ? total + (total === 1 ? ' collection' : ' collections') : '';
        self.empty.set(total ? '' : 'No collections in this library');
      },
      onError: function (err) {
        if (self.grid.loaded) PL.toast(PL.errorMessage(err));
        else self.empty.error(err, function () { self.grid.reset(0); });
      },
      onFocusItem: function (item) { if (self.screen.visible) self.ambient(item); self.screen.updateHeader(); },
      onSelect: function (item) {
        PL.app.push(screens.items(item.title, '/library/collections/' + item.ratingKey + '/children', {}, { collection: item }));
      },
    });
    this.grid.el.style.top = '300px';
    this.el.appendChild(this.grid.el);
    this.ambient = PL.debounce(function (item) {
      if (item && self.screen.visible) PL.app.backdrop.set(ui.ambient(item.art || item.thumb), 'ambient');
    }, 400);
    this.grid.reset(0);
  }

  CollectionsMode.prototype.setFocused = function (on) {
    this.focused = on;
    this.empty.setFocused(on);
    this.grid.setFocused(on);
    if (!on) this.screen.shadow.hide();
  };
  CollectionsMode.prototype.scrolled = function () { return this.focused && this.grid.rowOf(this.grid.laidIndex()) > 0; };
  CollectionsMode.prototype.toTop = function () { this.grid.move(this.grid.index % this.grid.cols); };
  CollectionsMode.prototype.applyScroll = function (scrolled) { this.count.classList.toggle('faded', scrolled); };
  CollectionsMode.prototype.show = function () {
    var item = this.grid.items[this.grid.index];
    PL.app.backdrop.set(item ? ui.ambient(item.art || item.thumb) : null, 'ambient');
    this.grid.refreshPages();
  };
  CollectionsMode.prototype.key = function (code) { return this.grid.total > 0 ? this.grid.key(code) : this.empty.key(code); };
  CollectionsMode.prototype.hide = function () { this.ambient.cancel(); };
  CollectionsMode.prototype.destroy = function () { this.ambient.cancel(); };

  // ---- The screen ----------------------------------------------------------------------------------

  var MODES = [
    { label: 'Recommended', value: 'rec', make: function (s) { return new RecommendedMode(s); } },
    { label: 'Library', value: 'all', make: function (s) { return new AllMode(s); } },
    { label: 'Collections', value: 'col', make: function (s) { return new CollectionsMode(s); } },
  ];

  var sessionModes = {};

  function LibraryScreen(section) {
    this.root = true;
    this.longPress = true;
    this.section = section;
    this.el = PL.el('div', 'library');
    this.shadow = new ui.FocusShadow();
    this.modeHost = PL.el('div', 'mode-host');
    this.el.appendChild(this.modeHost);
    var self = this;
    // the chosen sub-tab is remembered while the app is open; every launch starts on Recommended
    var saved = sessionModes[section.key] || 'rec';
    var selected = Math.max(0, MODES.map(function (m) { return m.value; }).indexOf(saved));
    this.subnav = new ui.ChipRow(MODES.map(function (m) { return { label: m.label, value: m.value }; }), {
      selected: selected,
      onChange: function (value, i) { self.setMode(i); },
    });
    this.subnav.el.classList.add('subnav-row', 'fade');
    this.subnav.el.style.top = '136px';
    this.el.appendChild(this.subnav.el);
    // Surprise Me: an action pill after the mode chips (Right from the last chip)
    this.surpriseBtn = PL.el('div', 'surprise-pill');
    var dice = ui.icon('dice');
    if (dice) this.surpriseBtn.appendChild(dice);
    this.surpriseBtn.appendChild(document.createTextNode('Surprise Me'));
    this.surpriseValue = PL.el('span', 'chip-value');
    this.surpriseBtn.appendChild(this.surpriseValue);
    this.surpriseBtn.addEventListener('click', function () { self.surprise(); });
    this.subnav.track.appendChild(this.surpriseBtn);
    this.area = 'content';
    this.mode = null;
    // the pointer on a card (ui.js marks the event) brings the focus there from the tabs or sub-nav
    this.modeHost.addEventListener('mouseover', function (e) {
      if (!e.plZone || (self.area === 'content' && !PL.app.tabsFocused)) return;
      PL.app.blurTabs(true);
      self.focusArea('content');
    });
    this.setMode(selected);
  }

  LibraryScreen.prototype.setMode = function (i) {
    if (this.mode) {
      this.mode.setFocused(false);
      if (this.mode.destroy) this.mode.destroy();
      // the old view fades out over the new one's entrance instead of being cut away
      var old = this.mode.el;
      old.classList.add('mode-out');
      setTimeout(function () { if (old.parentNode) old.parentNode.removeChild(old); }, 90);
    }
    this.shadow.hide();
    [this.shadow.el, this.shadow.spare].forEach(function (el) { if (el.parentNode) el.parentNode.removeChild(el); });
    this.modeIndex = i;
    sessionModes[this.section.key] = MODES[i].value;
    this.mode = MODES[i].make(this);
    this.modeHost.appendChild(this.mode.el);
    if (this.everShown) ui.enter(this.mode.el, 'mode-in', 40);
    if (this.visible) this.mode.show();
    if (this.area === 'content' && !PL.app.tabsFocused) this.mode.setFocused(true);
    this.paintSurprise();
    this.updateHeader();
  };

  LibraryScreen.prototype.surpriseFilters = function () {
    return this.mode && this.mode.surpriseFilters ? this.mode.surpriseFilters() : {};
  };

  // the pill names the filters it will honour (Library view), e.g. "Surprise Me  Comedy · 1990s"
  LibraryScreen.prototype.paintSurprise = function () {
    this.surpriseValue.textContent = this.surpriseFilters().label || '';
  };

  LibraryScreen.prototype.surprise = function () {
    PL.app.push(screens.surprise(this.section, this.surpriseFilters()));
  };

  LibraryScreen.prototype.updateHeader = function () {
    var scrolled = this.area === 'content' && !PL.app.tabsFocused && this.mode && this.mode.scrolled();
    PL.app.tabs.show(!scrolled && this.visible);
    this.subnav.el.classList.toggle('faded', !!scrolled);
    if (this.mode && this.mode.applyScroll) this.mode.applyScroll(!!scrolled);
  };

  LibraryScreen.prototype.focusArea = function (area) {
    this.area = area;
    this.subnav.setFocused(area === 'subnav');
    this.surpriseBtn.classList.toggle('focused', area === 'surprise');
    if (this.mode) this.mode.setFocused(area === 'content');
    this.updateHeader();
  };

  LibraryScreen.prototype.focusFromTabs = function () { this.focusArea('subnav'); };

  LibraryScreen.prototype.onTabsFocus = function () {
    this.subnav.setFocused(false);
    this.surpriseBtn.classList.remove('focused');
    if (this.mode) this.mode.setFocused(false);
    this.updateHeader();
  };

  LibraryScreen.prototype.show = function () {
    this.visible = true;
    this.everShown = true;
    if (this.mode) this.mode.show();
    if (!PL.app.tabsFocused) this.focusArea(this.area);
  };

  LibraryScreen.prototype.hide = function () {
    this.visible = false;
    if (this.mode && this.mode.hide) this.mode.hide();
    PL.app.backdrop.dim(1);
  };

  LibraryScreen.prototype.destroy = function () {
    if (this.mode && this.mode.destroy) this.mode.destroy();
  };

  LibraryScreen.prototype.key = function (code) {
    if (this.area === 'surprise') {
      if (code === K.ENTER) { this.surprise(); return true; }
      if (code === K.LEFT) {
        this.subnav.index = this.subnav.chips.length - 1;
        this.focusArea('subnav');
        return true;
      }
      if (code === K.DOWN) { this.focusArea('content'); return true; }
      if (code === K.UP) {
        this.surpriseBtn.classList.remove('focused');
        return PL.app.focusTabs();
      }
      return code === K.RIGHT;
    }
    if (this.area === 'subnav') {
      if (code === K.RIGHT && this.subnav.index === this.subnav.chips.length - 1) {
        this.focusArea('surprise');
        return true;
      }
      if (code === K.DOWN) {
        this.subnav.choose();
        this.focusArea('content');
        return true;
      }
      if (code === K.UP) return PL.app.focusTabs();
      return this.subnav.key(code);
    }
    var handled = this.mode.key(code);
    if (!handled && code === K.UP) {
      this.focusArea('subnav');
      handled = true;
    }
    // Back on a scrolled page goes to its top first; Back at the top goes to the tabs (js/app.js)
    if (!handled && PL.isBack(code) && this.mode.scrolled()) {
      this.mode.toTop();
      handled = true;
    }
    this.updateHeader();
    return handled;
  };

  screens.library = function (section) { return new LibraryScreen(section); };

  // ---- Generic item grid (a collection, an actor's films, ...) --------------------------------

  // path: list endpoint; params: extra query parameters; opts.collection: the collection item, which
  // adds a "Surprise Me" pill (a random pick from it) after the title when it holds 2+ titles.
  screens.items = function (title, path, params, opts) {
    opts = opts || {};
    var el = PL.el('div', 'items-screen');
    var shadow = new ui.FocusShadow();
    var head = PL.el('div', 'page-title fade', title);
    var count = PL.el('div', 'page-count fade');
    var col = opts.collection || null;
    var pill = null;
    var area = 'grid';
    var headHost = head;
    if (col) {
      headHost = PL.el('div', 'items-head fade');
      headHost.appendChild(head);
      pill = PL.el('div', 'surprise-pill');
      var dice = ui.icon('dice');
      if (dice) pill.appendChild(dice);
      pill.appendChild(document.createTextNode('Surprise Me'));
      pill.style.display = 'none';
      pill.addEventListener('click', function () { surprise(); });
      headHost.appendChild(pill);
    }
    el.appendChild(headHost);
    el.appendChild(count);
    var status = new ui.Status('grid-empty');
    status.el.style.top = '270px';
    el.appendChild(status.el);
    var ambient = PL.debounce(function (item) {
      if (item) PL.app.backdrop.set(ui.ambient(ui.artPath(item)), 'ambient');
    }, 400);
    var pillShown = function () { return !!pill && pill.style.display !== 'none'; };
    var focusPill = function (on) {
      area = on ? 'pill' : 'grid';
      pill.classList.toggle('focused', on);
      grid.setFocused(!on);
    };
    var surprise = function () {
      PL.app.push(screens.surprise({
        key: String(col.librarySectionID || ''),
        type: col.subtype === 'show' ? 'show' : 'movie',
        collection: String(col.ratingKey),
      }, { label: title }));
    };
    var grid = new ui.Grid({
      columns: 6,
      shadow: shadow,
      anchor: 90,
      fetchPage: function (start, size) {
        var q = {};
        Object.keys(params || {}).forEach(function (k) { q[k] = params[k]; });
        q['X-Plex-Container-Start'] = start;
        q['X-Plex-Container-Size'] = size;
        return PL.plex.get(path, q).then(function (mc) {
          return { total: mc.totalSize != null ? mc.totalSize : (mc.size || 0), items: mc.Metadata || [] };
        });
      },
      onLoaded: function (total) {
        status.hide();
        count.textContent = total ? total + (total === 1 ? ' title' : ' titles') : 'Nothing here';
        if (pill) pill.style.display = total >= 2 ? '' : 'none';
        if (area === 'pill' && !pillShown()) focusPill(false);
      },
      onError: function (err) {
        if (grid.loaded) PL.toast(PL.errorMessage(err));
        else status.error(err, function () { grid.reset(0); });
      },
      onFocusItem: function (item) {
        ambient(item);
        var scrolled = grid.rowOf(grid.laidIndex()) > 0;
        headHost.classList.toggle('faded', scrolled);
        count.classList.toggle('faded', scrolled);
      },
      onSelect: function (item) { PL.app.push(screens.details(item)); },
    });
    grid.el.style.top = '260px';
    el.appendChild(grid.el);
    grid.reset(0);
    return {
      el: el,
      longPress: true,
      show: function () {
        var item = grid.items[grid.index];
        PL.app.backdrop.set(item ? ui.ambient(ui.artPath(item)) : null, 'ambient');
        grid.refreshPages();
        if (area === 'pill') pill.classList.add('focused');
        else grid.setFocused(true);
        status.setFocused(true);
      },
      hide: function () { ambient.cancel(); grid.setFocused(false); status.setFocused(false); },
      destroy: function () { ambient.cancel(); },
      key: function (code) {
        if (area === 'pill') {
          if (code === K.ENTER) { surprise(); return true; }
          if (code === K.DOWN) { focusPill(false); return true; }
          return code === K.LEFT || code === K.RIGHT || code === K.UP;
        }
        if (!grid.loaded) return status.key(code);
        if (grid.key(code)) return true;
        if (code === K.UP && pillShown()) {
          focusPill(true);
          return true;
        }
        return false;
      },
    };
  };
})();
