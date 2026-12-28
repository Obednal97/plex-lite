// UI building blocks: shelves (virtualised horizontal rows), the poster grid, button and chip rows,
// a vertical stack that scrolls between them, and the shared focus shadow.
//
// Performance rules: only cards near the screen exist in the DOM; scrolling and focus are
// transform/opacity only; one shadow element per screen follows the focus instead of a
// box-shadow per card.
'use strict';

(function () {
  var ui = PL.ui = {};

  ui.SCREEN_W = 1920;
  ui.SCREEN_H = 1080;
  ui.MARGIN = 96;

  // Shelf opts.geometry overrides these (custom card kinds such as cast portraits use it with
  // opts.makeCard(item, kind, geo) -> node with .card and .card-inner).
  ui.GEOMETRY = {
    // fewer, larger cards with more air (docs/DESIGN.md); scale is the focus pop
    poster: { w: 250, h: 375, pitch: 280, scale: 1.09 },
    wide: { w: 420, h: 236, pitch: 448, scale: 1.09 },
    season: { w: 200, h: 300, pitch: 228, scale: 1.09 },
    // people: square photo shown as a circle (ui.makePersonCard); circles need a bigger pop to read
    person: { w: 190, h: 190, pitch: 230, scale: 1.13, round: true },
  };

  // ---- Item helpers ------------------------------------------------------------------------------

  ui.itemTitle = function (item) {
    if (item.type === 'episode') return item.grandparentTitle || item.title;
    if (item.type === 'season') return item.parentTitle ? item.parentTitle : item.title;
    return item.title;
  };

  ui.itemSubtitle = function (item) {
    if (item.type === 'collection') return item.childCount ? item.childCount + ' items' : '';
    if (item.type === 'episode') {
      var ep = PL.fmt.episode(item);
      return (ep ? ep + ' · ' : '') + item.title;
    }
    if (item.type === 'season') return item.title;
    if (item.type === 'show') return item.childCount ? item.childCount + (item.childCount === 1 ? ' season' : ' seasons') : (item.year || '');
    return item.year ? String(item.year) : '';
  };

  ui.progress = function (item) {
    if (!item.viewOffset || !item.duration) return 0;
    return PL.clamp(item.viewOffset / item.duration, 0, 1);
  };

  // Shelves where choosing a card plays it instead of opening its page (the owner's choice, on every
  // device): an episode in Continue Watching (or On Deck) or Recently Released Episodes, and a film
  // in Continue Watching. The page stays one step away: hold OK, right-click, long-press or "…"
  // (Go to episode, Go to show). hub: {hubIdentifier, title}; Plex's identifiers end in a section
  // number (tv.inprogress.2), the titles are the fallback.
  ui.playsOnSelect = function (hub, item) {
    if (!hub || !item) return false;
    var id = String(hub.hubIdentifier || '');
    var title = String(hub.title || '');
    var watching = /inprogress|continue/i.test(id) || /^continue watching\b/i.test(title);
    var deck = /ondeck/i.test(id) || /^on deck\b/i.test(title);
    var released = /recentlyaired|recentlyreleased/i.test(id) || /^recently released episodes\b/i.test(title);
    if (item.type === 'episode') return watching || deck || released;
    if (item.type === 'movie') return watching;
    return false;
  };

  ui.isWatched = function (item) {
    if (item.type === 'show' || item.type === 'season') return item.leafCount > 0 && item.viewedLeafCount === item.leafCount;
    return item.viewCount > 0 && !item.viewOffset;
  };

  ui.posterPath = function (item) {
    if (item.type === 'episode') return item.grandparentThumb || item.parentThumb || item.thumb;
    if (item.type === 'season') return item.thumb || item.parentThumb;
    return item.thumb;
  };

  ui.widePath = function (item) {
    if (item.type === 'episode') return item.thumb || item.grandparentArt || item.art;
    return item.art || item.thumb;
  };

  ui.artPath = function (item) {
    if (!item) return null;
    if (item.type === 'episode') return item.grandparentArt || item.art || item.thumb;
    if (item.type === 'season') return item.art || item.parentArt;
    return item.art || item.thumb;
  };

  ui.ambient = function (path) {
    return PL.plex.image(path, 480, 270, { blur: 28, opacity: 50, background: '2b2b2e', format: 'jpeg', quality: 70 });
  };

  // ---- Shared focus shadow ---------------------------------------------------------------------

  // One pair per screen, living in the track that holds its card so it rides the track's transform.
  // A shadow never slides between cards (sliding, it passed over the card being left, which drops
  // below it at once while still shrinking): the old card's settles and fades with it, and the
  // other element grows in place under the new card, on the card's own lift.
  function FocusShadow() {
    this.el = PL.el('div', 'focus-shadow');
    this.spare = PL.el('div', 'focus-shadow');
  }

  function shadowAt(el, x, y, scale, opacity) {
    el.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) scale(' + scale + ')';
    el.style.opacity = opacity;
  }

  // round: circular cards (people) get a circular shadow
  FocusShadow.prototype.place = function (parent, x, y, w, h, scale, round) {
    var el = this.el;
    var moved = el.parentNode !== parent || x !== this.x || y !== this.y;
    if (moved) {
      this.hide();
      this.el = this.spare;
      this.spare = el;
      el = this.el;
    }
    el.style.borderRadius = round ? '50%' : '';
    el.style.width = w + 'px';
    el.style.height = h + 'px';
    if (moved) {
      // start from the card at rest, committed (a style flush, no layout) before it grows
      el.classList.add('instant');
      if (el.parentNode !== parent) parent.appendChild(el);
      shadowAt(el, x, y, 1, '0');
      void getComputedStyle(el).opacity;
      el.classList.remove('instant');
      this.x = x;
      this.y = y;
    }
    shadowAt(el, x, y, scale, '1');
  };

  FocusShadow.prototype.hide = function () {
    if (this.x !== undefined) shadowAt(this.el, this.x, this.y, 1, '0');
  };

  ui.FocusShadow = FocusShadow;

  // ---- Cards -----------------------------------------------------------------------------------

  // cardOpts.episodeTitles: inside a show's own page, title episode cards by episode, not show
  function makeCard(item, kind, geo, cardOpts) {
    var card = PL.el('div', 'card card-' + kind);
    var inner = PL.el('div', 'card-inner');
    inner.style.width = geo.w + 'px';
    inner.style.height = geo.h + 'px';
    var path = kind === 'wide' ? ui.widePath(item) : ui.posterPath(item);
    var src = path ? PL.plex.image(path, geo.w, geo.h) : null;
    if (src) {
      var img = PL.el('img', 'card-img');
      img.width = geo.w;
      img.height = geo.h;
      img.onerror = function () { img.style.visibility = 'hidden'; inner.classList.add('no-art'); };
      ui.fadeInImage(img, src);
      inner.appendChild(img);
    } else {
      inner.classList.add('no-art');
    }
    inner.appendChild(PL.el('div', 'card-fallback', ui.itemTitle(item)));
    var p = ui.progress(item);
    if (p > 0) {
      var bar = PL.el('div', 'card-progress');
      var fill = PL.el('div', 'card-progress-fill');
      fill.style.transform = 'scaleX(' + p.toFixed(3) + ')';
      bar.appendChild(fill);
      inner.appendChild(bar);
    } else if (ui.isWatched(item)) {
      inner.appendChild(PL.el('div', 'card-check'));
    }
    inner.appendChild(PL.el('div', 'card-edge'));
    card.appendChild(inner);
    var meta = PL.el('div', 'card-meta');
    meta.style.width = geo.w + 'px';
    if (kind === 'wide' && cardOpts && cardOpts.episodeTitles && item.type === 'episode') {
      meta.appendChild(PL.el('div', 'card-title', item.title));
      var bits = [PL.fmt.episode(item), item.offRuntime || PL.fmt.remaining(item) || PL.fmt.duration(item.duration)].filter(Boolean);
      meta.appendChild(PL.el('div', 'card-sub' + (item.offRuntime ? ' tone-warn' : ''), bits.join(' · ')));
    } else if (kind === 'wide') {
      meta.appendChild(PL.el('div', 'card-title', ui.itemTitle(item)));
      var sub = ui.itemSubtitle(item);
      var rem = PL.fmt.remaining(item);
      meta.appendChild(PL.el('div', 'card-sub', rem ? sub + ' · ' + rem : sub));
    } else {
      meta.appendChild(PL.el('div', 'card-title', kind === 'season' ? item.title : ui.itemTitle(item)));
      meta.appendChild(PL.el('div', 'card-sub', kind === 'season' ? (item.leafCount ? item.leafCount + ' episodes' : '') : ui.itemSubtitle(item)));
      if (item.role) meta.appendChild(PL.el('div', 'card-sub card-role', item.role)); // a person's page
    }
    card.appendChild(meta);
    return card;
  }

  function makePlaceholder(kind, geo) {
    var card = PL.el('div', 'card card-' + kind + ' card-placeholder');
    var inner = PL.el('div', 'card-inner');
    inner.style.width = geo.w + 'px';
    inner.style.height = geo.h + 'px';
    card.appendChild(inner);
    return card;
  }

  ui.makeCard = makeCard;

  // Round portrait cards (details Cast & Crew, Search People). Accepts a Plex role/person
  // ({name|tag|title, thumb, role|sub}) so both callers can pass what they already have.
  ui.PERSON_GEO = ui.GEOMETRY.person;

  function initials(name) {
    var parts = String(name || '').split(/\s+/).filter(Boolean);
    var first = parts[0] ? parts[0].charAt(0) : '';
    var last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : '';
    return (first + last).toUpperCase();
  }

  ui.makePersonCard = function (person, kind, geo) {
    geo = geo || ui.PERSON_GEO;
    var name = person.name || person.tag || person.title || '';
    var role = person.role || person.sub || '';
    var card = PL.el('div', 'card card-person');
    var inner = PL.el('div', 'card-inner');
    inner.style.width = geo.w + 'px';
    inner.style.height = geo.h + 'px';
    inner.appendChild(PL.el('div', 'person-initials', initials(name)));
    if (person.thumb) {
      var img = PL.el('img', 'card-img');
      img.width = geo.w;
      img.height = geo.h;
      img.onerror = function () { img.style.visibility = 'hidden'; };
      ui.fadeInImage(img, PL.plex.image(person.thumb, geo.w, geo.h));
      inner.appendChild(img);
    }
    inner.appendChild(PL.el('div', 'card-edge'));
    card.appendChild(inner);
    var meta = PL.el('div', 'card-meta person-meta');
    meta.appendChild(PL.el('div', 'card-title', name));
    if (role) meta.appendChild(PL.el('div', 'card-sub', role));
    card.appendChild(meta);
    return card;
  };

  // ---- Magic Remote: the focus follows the pointer ------------------------------------------------

  // While the pointer is in use (body.pointer), the card under it takes its list's focus, so the
  // arrow keys carry on from there, but the list doesn't move under the pointer: `held.laid` is the
  // index the list stays laid out for until a key moves the focus. Only a real move counts: content
  // moving under a still pointer (a wheel step) sends mouseover too, where the last move left it.
  var pointerAt = '';
  ui.pointerMoved = function (e) { pointerAt = e.clientX + ',' + e.clientY; }; // every mousemove (js/app.js)
  function pointing(e) {
    if (!document.body.classList.contains('pointer')) return false;
    var at = e.clientX + ',' + e.clientY;
    if (at === pointerAt) return false;
    pointerAt = at;
    return true;
  }

  function laid(list) {
    var h = list.held;
    return h && h.index === list.index ? h.laid : list.index;
  }

  var lastHold = null; // the page (a stack or grid) the pointer last moved the focus in
  function hold(list, i, at) {
    list.held = { index: i, laid: at != null ? at : laid(list) };
    list.index = i;
    if (!(list instanceof Shelf)) lastHold = list;
  }

  // A wheel step goes on from the row on screen, not from where the pointer left the focus.
  ui.dropHold = function () {
    var list = lastHold;
    var h = list && list.held;
    lastHold = null;
    if (!h || h.index !== list.index || h.laid === list.index) return;
    if (list.moveTo && list.active) return list.moveTo(h.laid);
    list.held = null;
    list.index = h.laid;
    if (list.layout) list.layout();
    else {
      list.render();
      if (list.focused) list.notify();
    }
  };

  // a card can stay when it shows the same title with the same watch state (and character)
  function sameCard(a, b) {
    return !!a && !!b && a.ratingKey != null && a.ratingKey === b.ratingKey &&
      a.viewOffset === b.viewOffset && a.viewCount === b.viewCount && a.viewedLeafCount === b.viewedLeafCount && a.role === b.role;
  }

  // ---- Shelf: a virtualised horizontal row ---------------------------------------------------

  // opts: {title, items, kind, total, loadMore(start) -> Promise<items>, onSelect(item, index),
  //        onFocusItem(item, index), shadow}
  function Shelf(opts) {
    this.opts = opts;
    this.kind = opts.kind || 'poster';
    this.geo = opts.geometry || ui.GEOMETRY[this.kind];
    this.items = opts.items.slice();
    this.total = Math.max(opts.total || 0, this.items.length);
    this.index = PL.clamp(opts.index || 0, 0, Math.max(0, this.items.length - 1));
    this.focused = false;
    this.nodes = {};
    this.loading = false;
    this.el = PL.el('div', 'shelf shelf-' + this.kind);
    if (opts.title) this.el.appendChild(PL.el('div', 'shelf-title', opts.title));
    this.track = PL.el('div', 'shelf-track');
    this.el.appendChild(this.track);
    // landscape cards carry their title on the art, so they only need room for the focus pop
    this.height = (opts.title ? 60 : 0) + this.geo.h + (this.kind === 'wide' ? 56 : 124);
    this.left = opts.left != null ? opts.left : ui.MARGIN;
    this.attached = false;
  }

  // A row that fits on the screen (into the right margin) never moves.
  Shelf.prototype.maxShift = function () {
    var visible = ui.SCREEN_W - ui.MARGIN - this.left;
    var width = this.total * this.geo.pitch - (this.geo.pitch - this.geo.w);
    return width <= ui.SCREEN_W - this.left ? 0 : Math.max(0, width - visible);
  };

  Shelf.prototype.shift = function () {
    return Math.min(laid(this) * this.geo.pitch, this.maxShift());
  };

  Shelf.prototype.attach = function () {
    this.attached = true;
    this.render();
  };

  // Drops every card node (the shelf is far off screen); state is kept for when it comes back.
  Shelf.prototype.detach = function () {
    this.attached = false;
    var self = this;
    Object.keys(this.nodes).forEach(function (k) { self.track.removeChild(self.nodes[k]); });
    this.nodes = {};
  };

  Shelf.prototype.render = function () {
    if (!this.attached) return;
    var shift = this.shift();
    if (shift !== this.lastShift) {
      ui.glide(this.track, this);
      this.lastShift = shift;
    }
    PL.translate(this.track, this.left - shift, 0);
    var pitch = this.geo.pitch;
    var first = Math.max(0, Math.floor((shift - this.left) / pitch) - 1);
    var last = Math.min(this.total - 1, Math.ceil((shift + ui.SCREEN_W) / pitch) + 1);
    var self = this;
    Object.keys(this.nodes).forEach(function (k) {
      var i = Number(k);
      if (i < first || i > last) {
        self.track.removeChild(self.nodes[k]);
        delete self.nodes[k];
      }
    });
    for (var i = first; i <= last; i++) {
      var node = this.nodes[i];
      var item = this.items[i];
      if (node && item && node.classList.contains('card-placeholder')) {
        this.track.removeChild(node);
        node = null;
      }
      if (!node) {
        node = item ? (this.opts.makeCard || makeCard)(item, this.kind, this.geo, this.opts.cardOpts) : makePlaceholder(this.kind, this.geo);
        node.style.left = (i * pitch) + 'px';
        node.addEventListener('click', this.onClick.bind(this, i));
        node.addEventListener('mouseover', this.onHover.bind(this, i));
        if (PL.isWeb) node.addEventListener('contextmenu', this.onContext.bind(this, i));
        this.track.appendChild(node);
        this.nodes[i] = node;
      }
      node.classList.toggle('focused', this.focused && i === this.index);
    }
    if (this.focused && this.opts.shadow) {
      this.opts.shadow.place(this.track, this.index * pitch, 0, this.geo.w, this.geo.h, this.geo.scale, this.geo.round);
    }
    if (last >= this.items.length - 4 && this.items.length < this.total) this.loadMore();
  };

  Shelf.prototype.onClick = function (i) {
    // the TV has no row arrows: there the pointer pages a row by the card cut off at its edge
    if (!PL.isWeb && document.body.classList.contains('pointer') && this.pageTo(i)) return;
    this.index = i;
    if (this.opts.onSelect && this.items[i]) this.opts.onSelect(this.items[i], i);
  };

  // The pointer's card takes the focus (VStack moves to this row: e.plZone).
  Shelf.prototype.onHover = function (i, e) {
    if (!pointing(e)) return;
    e.plZone = this;
    if (i === this.index || !this.items[i]) return;
    hold(this, i);
    this.render();
    if (this.focused && this.opts.onFocusItem) this.opts.onFocusItem(this.items[i], i);
  };

  // Card i, cut off past the screen's edge, leads the next page; one before the row's start ends the
  // previous page. False when it is on screen.
  Shelf.prototype.pageTo = function (i) {
    var pitch = this.geo.pitch;
    var x = this.left + i * pitch - this.shift();
    var per = Math.max(1, Math.floor((ui.SCREEN_W - ui.MARGIN - this.left + pitch - this.geo.w) / pitch));
    if (x + this.geo.w > ui.SCREEN_W) hold(this, i, i);
    else if (x < this.left - 1) hold(this, i, Math.max(0, i - per + 1));
    else return false;
    this.render();
    if (this.focused && this.opts.onFocusItem && this.items[i]) this.opts.onFocusItem(this.items[i], i);
    return true;
  };

  // The web build: right-click (or a long press) on a card is hold OK on that card.
  function contextHold(list, i, e) {
    var held = list.items[i];
    var top = PL.app && PL.app.top();
    if (!held || !top || !top.longPress) return;
    var done = (list.opts.onLongPress || ui.longPress)(held, function () { list.refreshItem(held.ratingKey); });
    if (done) {
      e.preventDefault();
      e.plHandled = true;
    }
  }

  Shelf.prototype.onContext = function (i, e) { contextHold(this, i, e); };

  Shelf.prototype.loadMore = function () {
    if (this.loading || !this.opts.loadMore) return;
    this.loading = true;
    var self = this;
    this.opts.loadMore(this.items.length).then(function (more) {
      self.loading = false;
      if (!more.length) {
        self.total = self.items.length;
      } else {
        self.items = self.items.concat(more);
        self.total = Math.max(self.total, self.items.length);
      }
      self.render();
    }, function (err) {
      self.loading = false;
      PL.warn('shelf loadMore failed', err && err.message);
    });
  };

  Shelf.prototype.setFocused = function (on) {
    this.focused = on;
    if (!on && this.opts.shadow && this.opts.shadow.el.parentNode === this.track) this.opts.shadow.hide();
    this.el.classList.toggle('shelf-focused', on);
    this.render();
    if (on && this.opts.onFocusItem && this.items[this.index]) this.opts.onFocusItem(this.items[this.index], this.index);
  };

  Shelf.prototype.current = function () {
    return this.items[this.index];
  };

  // Long-press OK on a card opens its quick actions (PL.screens.itemMenu); onDone repaints the card.
  ui.longPress = function (item, onDone) {
    return !!(PL.screens && PL.screens.itemMenu && PL.screens.itemMenu(item, onDone));
  };

  Shelf.prototype.refreshItem = function (ratingKey) {
    for (var i = 0; i < this.items.length; i++) {
      if (this.items[i] && this.items[i].ratingKey === ratingKey && this.nodes[i]) {
        this.track.removeChild(this.nodes[i]);
        delete this.nodes[i];
      }
    }
    this.render();
  };

  Shelf.prototype.key = function (code) {
    var K = PL.KEY;
    if (code === K.OK_LONG) {
      var held = this.items[this.index];
      var self = this;
      return !!held && (this.opts.onLongPress || ui.longPress)(held, function () { self.refreshItem(held.ratingKey); });
    }
    if (code === K.LEFT || code === K.RIGHT) {
      var next = this.index + (code === K.RIGHT ? 1 : -1);
      if (next < 0 || next >= this.items.length) return false;
      this.held = null;
      this.index = next;
      this.render();
      if (this.opts.onFocusItem) this.opts.onFocusItem(this.items[next], next);
      return true;
    }
    if (code === K.ENTER) {
      var item = this.items[this.index];
      if (item && this.opts.onSelect) this.opts.onSelect(item, this.index);
      return true;
    }
    return false;
  };

  // A card stays when the same Plex item, with the same progress, is still in its place (shelves with
  // their own makeCard show more than that, so theirs are always redrawn). The focus follows its
  // title, else the same show (its next episode in Continue Watching), else keeps its place.
  Shelf.prototype.replaceItems = function (items, total) {
    var was = this.items[this.index];
    var old = this.items;
    this.items = items.slice();
    this.total = Math.max(total || 0, this.items.length);
    var find = function (field) {
      if (!was || was[field] == null) return -1;
      for (var i = 0; i < items.length; i++) if (items[i][field] === was[field]) return i;
      return -1;
    };
    var found = find('ratingKey');
    if (found < 0) found = find('grandparentRatingKey');
    this.index = PL.clamp(found >= 0 ? found : this.index, 0, Math.max(0, this.items.length - 1));
    var self = this;
    Object.keys(this.nodes).forEach(function (k) {
      if (!self.opts.makeCard && sameCard(old[k], self.items[k])) return;
      self.track.removeChild(self.nodes[k]);
      delete self.nodes[k];
    });
    this.render();
  };

  ui.Shelf = Shelf;

  // ---- Motion helpers (docs/MOTION.md) -----------------------------------------------------------

  // A value that is retargeted while it is still moving keeps its speed (PlxNative's springs do;
  // a CSS transition would restart from rest), so the next move takes the "glide" curve.
  ui.glide = function (el, owner) {
    var now = Date.now();
    el.classList.toggle('glide', now - (owner.movedAt || 0) < 380);
    owner.movedAt = now;
  };

  // Plays a one-shot entrance (CSS animation class) after `delay` ms and removes the class when it
  // ends, so no layer lingers once the element is at rest.
  ui.enter = function (el, cls, delay) {
    el.style.animationDelay = Math.min(delay || 0, 320) + 'ms';
    el.classList.add(cls);
    var done = function () {
      el.removeEventListener('animationend', done);
      el.classList.remove(cls);
      el.style.animationDelay = '';
    };
    el.addEventListener('animationend', done);
  };

  // Art that arrives after its placeholder dissolves in; art already in memory is drawn at once.
  ui.fadeInImage = function (img, src) {
    img.src = src;
    if (img.complete && img.naturalWidth) return;
    img.classList.add('img-wait');
    img.addEventListener('load', function () { img.classList.remove('img-wait'); });
  };

  // One selection plate and one focus capsule per bar, each a single element that travels between
  // the measured pills (PlxNative's TabStrip: "OK moves the plate", the capsule follows focus).
  // opts.twoD: the pills may sit on different lines (a column of buttons on a phone, a row that
  // wraps): the marks then travel in x and y and take each pill's height too.
  function Glider(container, opts) {
    this.container = container;
    this.twoD = !!(opts && opts.twoD);
    this.plateEl = PL.el('div', 'glide-plate');
    this.capEl = PL.el('div', 'glide-cap');
    container.insertBefore(this.capEl, container.firstChild);
    container.insertBefore(this.plateEl, container.firstChild);
    this.rects = null;
  }

  // null while the bar is not laid out (built before it was in the page, screen still parked): then
  // `again` runs on a later frame (up to 30), so the marks are placed once it is
  Glider.prototype.measure = function (nodes, again) {
    if (this.rects && this.rects.length === nodes.length && this.rects.w) return this.rects;
    var twoD = this.twoD;
    var rects = nodes.map(function (n) {
      return twoD ? { x: n.offsetLeft, y: n.offsetTop, w: n.offsetWidth, h: n.offsetHeight } : { x: n.offsetLeft, w: n.offsetWidth };
    });
    var total = rects.reduce(function (a, r) { return a + r.w; }, 0);
    if (!total) {
      var self = this;
      if (again && !this.retry && (this.tries = (this.tries || 0) + 1) <= 30) {
        this.retry = requestAnimationFrame(function () { self.retry = 0; again(); });
      }
      return null;
    }
    this.tries = 0;
    rects.w = total;
    this.rects = rects;
    return rects;
  };

  Glider.prototype.invalidate = function () { this.rects = null; this.tries = 0; };

  Glider.prototype.place = function (el, r, on, land) {
    if (!r) {
      el.classList.remove('on');
      return;
    }
    var first = !el.style.width || land;
    if (first) el.classList.add('instant');
    el.style.width = r.w + 'px';
    if (r.h) el.style.height = r.h + 'px';
    el.style.transform = 'translate3d(' + r.x + 'px,' + (r.y || 0) + 'px,0)';
    if (on) el.classList.add('on');
    if (first) {
      el.offsetWidth; // the first placement lands; later ones travel
      el.classList.remove('instant');
    }
  };

  Glider.prototype.plate = function (r) { this.place(this.plateEl, r, true); };
  // a capsule that was not showing LANDS on its pill rather than flying in from where it last was
  Glider.prototype.cap = function (r) { this.place(this.capEl, r, true, !this.capEl.classList.contains('on')); };

  ui.Glider = Glider;

  // ---- Title art (Plex clearLogo) ------------------------------------------------------------------

  // The item's clearLogo path, or for an episode/season its show's (hub items carry the show's).
  ui.logoPath = function (item) {
    var imgs = (item && item.Image) || [];
    for (var i = 0; i < imgs.length; i++) if (imgs[i].type === 'clearLogo' && imgs[i].url) return imgs[i].url;
    return null;
  };

  // A reserved box holding the logo, sized by CONSTANT AREA (PlxNative's rule: a square emblem and
  // a wide wordmark carry the same weight), bottom-left aligned; the text title shows instead if the
  // logo is missing or fails. opts: {area, minH, maxH, boxW, small, textClass}
  ui.titleArt = function (item, title, opts) {
    opts = opts || {};
    var path = ui.logoPath(item);
    if (!path) return null;
    var box = PL.el('div', 'title-art' + (opts.small ? ' small' : ''));
    var text = PL.el('div', 'title-art-text ' + (opts.textClass || 'hero-title'), title || '');
    box.appendChild(text);
    var img = PL.el('img', '');
    img.alt = '';
    var settled = false;
    var fallback = function () {
      if (settled) return;
      settled = true;
      box.classList.add('fallback');
    };
    img.onload = function () {
      if (settled) return;
      settled = true;
      var aspect = img.naturalWidth / Math.max(1, img.naturalHeight);
      var area = opts.area || 72000;
      var h = PL.clamp(Math.sqrt(area / aspect), opts.minH || 70, opts.maxH || 200);
      var w = h * aspect;
      var boxW = opts.boxW || 760;
      if (w > boxW) { w = boxW; h = w / aspect; }
      img.style.width = Math.round(w) + 'px';
      img.style.height = Math.round(h) + 'px';
      box.classList.add('loaded');
    };
    img.onerror = fallback;
    setTimeout(fallback, 2500);
    img.src = ui.logoUrl(path);
    box.appendChild(img);
    return box;
  };

  // The clearLogo as a transparent PNG, never upscaled (also used to preload a logo).
  ui.logoUrl = function (path) {
    return PL.plex.image(path, 800, 300, { format: 'png', minSize: 0, upscale: 0 });
  };

  // ---- Icons: Phosphor (js/icons.js, generated) as inline SVG -------------------------------

  var SVG = 'http://www.w3.org/2000/svg';

  ui.icon = function (name) {
    var parts = PL.ICONS && PL.ICONS[name];
    if (!parts) return null;
    var svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 256 256');
    svg.setAttribute('class', 'ico');
    svg.setAttribute('fill', 'currentColor');
    parts.forEach(function (p) {
      var n = document.createElementNS(SVG, p[0]);
      Object.keys(p[1]).forEach(function (k) { n.setAttribute(k, p[1][k]); });
      svg.appendChild(n);
    });
    return svg;
  };

  // ---- Button row: a primary pill, then labelled secondary pills ---------------------------

  // buttons: [{label, icon, kind:'primary'|'round', action()}]
  function ButtonRow(buttons) {
    this.el = PL.el('div', 'button-row');
    this.height = 112;
    this.index = 0;
    this.focused = false;
    this.setButtons(buttons);
  }

  ButtonRow.prototype.setButtons = function (buttons) {
    PL.clear(this.el);
    this.buttons = buttons;
    this.nodes = buttons.map(function (b) {
      var n = PL.el('div', 'btn btn-' + (b.kind === 'primary' ? 'primary' : 'secondary'));
      var ico = b.icon && ui.icon(b.icon);
      if (ico) n.appendChild(ico);
      if (b.label) n.appendChild(PL.el('span', 'btn-label', b.label));
      return n;
    });
    var self = this;
    this.nodes.forEach(function (n, i) {
      n.addEventListener('click', function () { self.index = i; self.press(); });
      self.el.appendChild(n);
    });
    this.index = PL.clamp(this.index, 0, buttons.length - 1);
    this.paint();
  };

  ButtonRow.prototype.paint = function () {
    var self = this;
    this.nodes.forEach(function (n, i) { n.classList.toggle('focused', self.focused && i === self.index); });
    this.hint();
  };

  ButtonRow.prototype.hint = function () {
    var b = this.buttons[this.index];
    if (this.onHint) this.onHint(this.focused && b ? b.hint || '' : '');
  };

  ButtonRow.prototype.setFocused = function (on) {
    this.focused = on;
    this.paint();
  };

  ButtonRow.prototype.press = function () {
    var b = this.buttons[this.index];
    if (b && b.action) b.action();
  };

  ButtonRow.prototype.key = function (code) {
    var K = PL.KEY;
    if (code === K.LEFT || code === K.RIGHT) {
      var next = this.index + (code === K.RIGHT ? 1 : -1);
      if (next < 0 || next >= this.buttons.length) return false;
      this.index = next;
      this.paint();
      return true;
    }
    if (code === K.ENTER) {
      this.press();
      return true;
    }
    return false;
  };

  ui.ButtonRow = ButtonRow;

  // What a screen shows instead of its content: a spinner, a message, or a load error with Try again.
  // The screen passes it focus and keys while it has nothing else. cls: 'loading' (centred) by default.
  function Status(cls) {
    this.el = PL.el('div', cls || 'loading');
    this.row = null;
    this.focused = false;
  }

  Status.prototype.set = function (text, spin) {
    PL.clear(this.el);
    this.row = null;
    this.el.style.display = '';
    if (spin) this.el.appendChild(ui.spinner());
    if (text) this.el.appendChild(PL.el('div', '', text));
  };

  Status.prototype.error = function (err, retry) {
    var self = this;
    this.set(PL.errorMessage(err));
    this.row = new ButtonRow([{ label: 'Try again', kind: 'primary', icon: 'refresh', action: function () { self.set('', true); retry(); } }]);
    this.el.appendChild(this.row.el);
    this.row.setFocused(this.focused);
  };

  Status.prototype.hide = function () {
    this.set();
    this.el.style.display = 'none';
  };

  Status.prototype.setFocused = function (on) {
    this.focused = on;
    if (this.row) this.row.setFocused(on);
  };

  Status.prototype.key = function (code) { return !!this.row && this.row.key(code); };

  ui.Status = Status;

  // ---- Chip row (seasons, sort options) -------------------------------------------------------

  // chips: [{label, value}], opts: {selected, onChange(value, index), title}
  function ChipRow(chips, opts) {
    this.opts = opts || {};
    this.el = PL.el('div', 'chip-row sliding');
    this.track = PL.el('div', 'chip-track');
    this.el.appendChild(this.track);
    this.glider = new Glider(this.track);
    this.height = 88;
    this.focused = false;
    this.chips = chips;
    this.selected = PL.clamp(this.opts.selected || 0, 0, chips.length - 1);
    this.index = this.selected;
    var self = this;
    this.nodes = chips.map(function (c, i) {
      // optional: c.cls (extra class), c.glyph (an icon before the label), c.count (dimmer, after it)
      var n = PL.el('div', 'chip' + (c.cls ? ' ' + c.cls : ''), c.label);
      if (c.glyph) n.insertBefore(c.glyph, n.firstChild);
      if (c.count != null) n.appendChild(PL.el('span', 'chip-value', String(c.count)));
      n.addEventListener('click', function () { self.index = i; self.choose(); });
      self.track.appendChild(n);
      return n;
    });
    this.paint();
  }

  ChipRow.prototype.paint = function () {
    var self = this;
    this.nodes.forEach(function (n, i) {
      n.classList.toggle('focused', self.focused && i === self.index);
      n.classList.toggle('selected', i === self.selected);
    });
    // built before it was in the page (details, library): the plate is placed once it is laid out,
    // so the chosen chip has its plate before the row is first focused
    var rects = this.glider.measure(this.nodes, this.paint.bind(this));
    if (!rects) return;
    this.glider.plate(rects[this.selected]);
    this.glider.cap(this.focused ? rects[this.index] : null);
    // keep the focused chip on screen when there are many (long-running shows)
    var r = rects[this.index];
    if (r) {
      var limit = ui.SCREEN_W - ui.MARGIN * 2;
      var shift = r.x + r.w > limit ? r.x + r.w - limit : 0;
      PL.translate(this.track, -shift, 0);
    }
  };

  ChipRow.prototype.setFocused = function (on) {
    this.focused = on;
    if (!on) this.index = this.selected;
    this.paint();
  };

  ChipRow.prototype.choose = function () {
    if (this.selected === this.index) return;
    this.selected = this.index;
    this.paint();
    if (this.opts.onChange) this.opts.onChange(this.chips[this.index].value, this.index);
  };

  ChipRow.prototype.key = function (code) {
    var K = PL.KEY;
    if (code === K.LEFT || code === K.RIGHT) {
      var next = this.index + (code === K.RIGHT ? 1 : -1);
      if (next < 0 || next >= this.chips.length) return false;
      this.index = next;
      if (this.opts.selectOnFocus) this.choose();
      else this.paint();
      return true;
    }
    if (code === K.ENTER) {
      this.choose();
      return true;
    }
    return false;
  };

  ui.ChipRow = ChipRow;

  // ---- Vertical stack ---------------------------------------------------------------------------

  // Stacks zones (shelves, button rows, chip rows) and scrolls so the focused one sits at
  // anchor(index). Zones more than `keep` away from focus are detached to save memory.
  // opts: {top, anchor(index, zoneTop) -> y, keep, onFocusZone(index)}
  function VStack(container, opts) {
    this.container = container;
    this.opts = opts || {};
    this.zones = [];
    this.index = 0;
    this.active = false;
    this.inner = PL.el('div', 'vstack');
    container.appendChild(this.inner);
    var self = this;
    // the pointer on another row's card (Shelf.onHover marks the event): that row takes the focus,
    // or will have it when the stack is focused (the screen may do that: e.plZone tells it)
    this.inner.addEventListener('mouseover', function (e) {
      var i = self.zones.indexOf(e.plZone);
      if (i < 0) return;
      if (self.active) self.moveTo(i, true);
      else if (i !== self.index) {
        hold(self, i);
        self.layout();
      }
    });
  }

  // Zones with skip: true (text blocks) are laid out but never focused. A zone without a height
  // is measured once after it is in the DOM. Zones already in the stack stay where they are in the
  // DOM (they are placed by their top), so rows joining a page late cost only the new rows.
  VStack.prototype.setZones = function (zones, index) {
    var inner = this.inner;
    var els = zones.map(function (z) { return z.el; });
    var kids = inner.childNodes;
    for (var i = kids.length - 1; i >= 0; i--) {
      if (els.indexOf(kids[i]) === -1) inner.removeChild(kids[i]);
    }
    this.zones = zones;
    this.held = null;
    zones.forEach(function (z) {
      z.el.style.position = 'absolute';
      if (z.el.parentNode !== inner) inner.appendChild(z.el);
    });
    var y = this.opts.top || 0;
    zones.forEach(function (z) {
      if (z.height == null) z.height = z.el.offsetHeight;
      z.top = y;
      z.el.style.top = y + 'px';
      y += z.height;
    });
    this.index = PL.clamp(index || 0, 0, Math.max(0, zones.length - 1));
    if (zones[this.index] && zones[this.index].skip) this.index = this.nextFocusable(this.index, 1);
    this.layout();
  };

  // Re-measures one zone whose content changed size (e.g. a late badge that wrapped a line) and moves
  // the zones below it; the focused zone keeps its place on screen.
  VStack.prototype.reflow = function (zone) {
    var h = zone.el.offsetHeight;
    if (!h || h === zone.height) return false;
    zone.height = h;
    var y = this.opts.top || 0;
    this.zones.forEach(function (z) {
      z.top = y;
      z.el.style.top = y + 'px';
      y += z.height;
    });
    this.layout();
    return true;
  };

  // A fresh page: its first rows rise in one after another (only rows on screen, capped).
  VStack.prototype.enter = function () {
    var n = 0;
    this.zones.forEach(function (z) {
      if (n < 4 && z.top < ui.SCREEN_H + 200) ui.enter(z.el, 'zone-enter', n++ * 60);
    });
  };

  VStack.prototype.nextFocusable = function (from, dir) {
    for (var i = from; i >= 0 && i < this.zones.length; i += dir) if (!this.zones[i].skip) return i;
    return -1;
  };

  // Scrolled for the focused zone, or for the one the pointer left it at (laid).
  VStack.prototype.layout = function () {
    var at = laid(this);
    var z = this.zones[at];
    var keep = this.opts.keep || 3;
    var self = this;
    var shiftY = z ? (this.opts.anchor ? this.opts.anchor(at, z.top, z) : z.top) - z.top : 0;
    this.zones.forEach(function (zone, i) {
      // text blocks (skip zones) only fade once scrolling pushes them off the top of the screen
      if (zone.skip) {
        zone.el.classList.toggle('zone-clipped', zone.top + shiftY < 0);
        return;
      }
      zone.el.classList.toggle('zone-above', i < at);
      var near = Math.abs(i - at) <= keep || i === self.index;
      if (zone.attach) {
        if (near && !zone.attached) zone.attach();
        else if (!near && zone.attached) zone.detach();
      }
    });
    if (!z) return;
    if (shiftY !== this.lastY) {
      ui.glide(this.inner, this);
      this.lastY = shiftY;
    }
    PL.translate(this.inner, 0, shiftY);
  };

  VStack.prototype.laidIndex = function () { return laid(this); };

  VStack.prototype.focus = function (on) {
    this.active = on;
    var z = this.zones[this.index];
    if (z) z.setFocused(on);
  };

  VStack.prototype.current = function () {
    return this.zones[this.index];
  };

  // pointer: the pointer moved the focus (the page doesn't scroll). A move to the focused zone still
  // scrolls to it when the pointer left the page elsewhere.
  VStack.prototype.moveTo = function (i, pointer) {
    if (i < 0 || i >= this.zones.length || (i === this.index && (pointer || laid(this) === i))) return false;
    var old = this.zones[this.index];
    if (old) old.setFocused(false);
    if (pointer) hold(this, i);
    else {
      this.held = null;
      this.index = i;
    }
    this.layout();
    this.zones[i].setFocused(true);
    if (this.opts.onFocusZone) this.opts.onFocusZone(i);
    return true;
  };

  VStack.prototype.key = function (code) {
    var K = PL.KEY;
    var z = this.zones[this.index];
    if (z && z.key(code)) return true;
    // (on the last row, left out of view by the pointer, Down brings it into view)
    if (code === K.DOWN) {
      var next = this.nextFocusable(this.index + 1, 1);
      return this.moveTo(next < 0 && this.held ? this.index : next);
    }
    if (code === K.UP) return this.moveTo(this.nextFocusable(this.index - 1, -1));
    return false;
  };

  ui.VStack = VStack;

  // ---- Poster grid (library) ---------------------------------------------------------------------

  // opts: {columns, total, fetchPage(start, size) -> Promise<{items,total}>, onSelect(item),
  //        onFocusItem(item, index), top, shadow, pageSize}
  function Grid(opts) {
    this.opts = opts;
    this.cols = opts.columns || 7;
    // captions show under the focused poster only, so a row needs room for one caption + air
    this.geo = { w: 250, h: 375, pitch: 296, rowPitch: 500, scale: 1.09 };
    this.items = [];
    this.total = opts.total || 0;
    this.index = 0;
    this.focused = false;
    this.nodes = {};
    this.pages = {};
    this.pageSize = opts.pageSize || 70;
    this.el = PL.el('div', 'grid');
    this.inner = PL.el('div', 'grid-inner');
    this.el.appendChild(this.inner);
    this.generation = 0;
  }

  Grid.prototype.reset = function (total) {
    var self = this;
    Object.keys(this.nodes).forEach(function (k) { self.inner.removeChild(self.nodes[k]); });
    this.nodes = {};
    this.items = [];
    this.pages = {};
    this.total = total || 0;
    this.index = 0;
    this.held = null;
    this.loadedAt = Date.now();
    this.generation++;
    this.windowGen = null;
    this.loaded = false;
    this.entering = true;
    this.ensurePage(0);
    this.render();
  };

  Grid.prototype.setPage = function (start, items, total) {
    for (var i = 0; i < items.length; i++) this.items[start + i] = items[i];
    if (total != null) this.total = total;
  };

  Grid.prototype.ensurePage = function (page) {
    if (this.pages[page]) return;
    this.pages[page] = 'loading';
    var self = this;
    var gen = this.generation;
    this.opts.fetchPage(page * this.pageSize, this.pageSize).then(function (res) {
      if (gen !== self.generation) return;
      self.pages[page] = 'done';
      self.setPage(page * self.pageSize, res.items, res.total);
      if (!self.loaded) {
        self.loaded = true;
        if (self.opts.onLoaded) self.opts.onLoaded(self.total);
      }
      self.render();
      self.entering = false;
      if (self.focused) self.notify();
    }, function (err) {
      if (gen !== self.generation) return;
      delete self.pages[page];
      PL.warn('grid page failed', err && err.message);
      if (self.opts.onError) self.opts.onError(err);
    });
  };

  Grid.prototype.rowOf = function (i) { return Math.floor(i / this.cols); };

  Grid.prototype.laidIndex = function () { return laid(this); };

  // Row 0 sits at the grid's top; deeper rows are pinned `anchor` px below it (the header hides).
  Grid.prototype.scrollY = function () {
    var row = this.rowOf(laid(this));
    return row === 0 ? 0 : row * this.geo.rowPitch - (this.opts.anchor != null ? this.opts.anchor : 90);
  };

  Grid.prototype.render = function () {
    var scroll = this.scrollY();
    if (scroll !== this.lastScroll) {
      ui.glide(this.inner, this);
      this.lastScroll = scroll;
    }
    PL.translate(this.inner, ui.MARGIN, -scroll);
    var row = this.rowOf(this.index);
    var at = this.rowOf(laid(this));
    var firstRow = Math.max(0, Math.min(row, at) - 2);
    var lastRow = Math.max(row, at) + 3;
    var first = firstRow * this.cols;
    var last = Math.min(this.total - 1, (lastRow + 1) * this.cols - 1);
    var self = this;
    Object.keys(this.nodes).forEach(function (k) {
      var i = Number(k);
      if (i < first || i > last) {
        self.inner.removeChild(self.nodes[k]);
        delete self.nodes[k];
      }
    });
    for (var i = first; i <= last; i++) {
      var item = this.items[i];
      if (!item) this.ensurePage(Math.floor(i / this.pageSize));
      var node = this.nodes[i];
      if (node && item && node.classList.contains('card-placeholder')) {
        this.inner.removeChild(node);
        node = null;
      }
      if (!node) {
        node = item ? makeCard(item, 'poster', this.geo) : makePlaceholder('poster', this.geo);
        node.classList.add('grid-card');
        node.style.left = ((i % this.cols) * this.geo.pitch) + 'px';
        node.style.top = (this.rowOf(i) * this.geo.rowPitch) + 'px';
        // a fresh grid's first two rows rise in, row by row and left to right (capped at ~0.3 s)
        if (item && this.entering && i < this.cols * 2) ui.enter(node, 'card-enter', this.rowOf(i) * 70 + (i % this.cols) * 28);
        node.addEventListener('click', this.onClick.bind(this, i));
        node.addEventListener('mouseover', this.onHover.bind(this, i));
        if (PL.isWeb) node.addEventListener('contextmenu', this.onContext.bind(this, i));
        this.inner.appendChild(node);
        this.nodes[i] = node;
      }
      node.classList.toggle('focused', this.focused && i === this.index);
    }
    // prefetch the next page before the user reaches it (not while a jump's window is loading: its
    // JSON would compete with the window's on the TV's one fast core)
    var ahead = Math.min(this.total - 1, (lastRow + 4) * this.cols);
    if (ahead >= 0 && !this.items[ahead] && !this.windowGen) this.ensurePage(Math.floor(ahead / this.pageSize));
    if (this.focused && this.opts.shadow && this.total > 0) {
      this.opts.shadow.place(this.inner, (this.index % this.cols) * this.geo.pitch, row * this.geo.rowPitch,
        this.geo.w, this.geo.h, this.geo.scale);
    }
  };

  Grid.prototype.onClick = function (i) {
    this.index = i;
    if (this.items[i]) this.opts.onSelect(this.items[i]);
  };

  Grid.prototype.onContext = function (i, e) { contextHold(this, i, e); };

  Grid.prototype.onHover = function (i, e) {
    if (!pointing(e)) return;
    e.plZone = this;
    if (i === this.index || !this.items[i]) return;
    hold(this, i);
    this.render();
    if (this.focused) this.notify();
  };

  Grid.prototype.setFocused = function (on) {
    this.focused = on;
    if (!on && this.opts.shadow) this.opts.shadow.hide();
    this.render();
    this.notify();
  };

  Grid.prototype.notify = function () {
    if (this.opts.onFocusItem) this.opts.onFocusItem(this.items[this.index], this.index);
  };

  Grid.prototype.move = function (next) {
    if (next < 0 || next >= this.total || (next === this.index && laid(this) === next)) return false;
    this.held = null;
    this.index = next;
    this.render();
    this.notify();
    return true;
  };

  // Jumps straight to item `index` (the A–Z rail). There is no scroll across the gap: the grid lands
  // at once and the old card's shadow goes at once, the rows around the target appear as placeholder
  // frames, and only the page(s) holding them are fetched (render() asks for them); posters fill in
  // as they arrive.
  Grid.prototype.jumpTo = function (index) {
    if (this.total <= 0) return false;
    index = PL.clamp(index, 0, this.total - 1);
    if (index === this.index) return false;
    this.held = null;
    this.index = index;
    var inner = this.inner;
    var shadow = this.opts.shadow && this.opts.shadow.el;
    inner.classList.add('instant');
    if (shadow) shadow.classList.add('instant');
    this.movedAt = 0;
    this.loadWindow();
    this.render();
    // the fade-up from the frames (css/az.css); cards' own entrance animations bubble here too
    if (!this.jumpEnd) {
      this.jumpEnd = function (e) { if (e.target === inner) inner.classList.remove('grid-jump'); };
      inner.addEventListener('animationend', this.jumpEnd);
    }
    inner.classList.add('grid-jump');
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        inner.classList.remove('instant');
        if (shadow) shadow.classList.remove('instant');
      });
    });
    this.notify();
    return true;
  };

  // After a jump, fetch just the rows render() is about to draw (36 titles) in one request instead of
  // the one or two whole pages around them: half the JSON to parse on the TV before the cards show.
  // The pages it touches are held while it runs and released afterwards, so scrolling on still loads
  // them in full (render's prefetch usually asks for them straight away, after the cards are up).
  Grid.prototype.loadWindow = function () {
    var row = this.rowOf(this.index);
    var first = Math.max(0, row - 2) * this.cols;
    var last = Math.min(this.total - 1, (row + 4) * this.cols - 1);
    var held = [];
    for (var p = Math.floor(first / this.pageSize); p <= Math.floor(last / this.pageSize); p++) {
      if (!this.pages[p]) {
        this.pages[p] = 'window';
        held.push(p);
      }
    }
    if (!held.length) return;
    var self = this;
    var gen = this.generation;
    var token = this.windowGen = {};
    var release = function () {
      held.forEach(function (pg) { if (self.pages[pg] === 'window') delete self.pages[pg]; });
      if (self.windowGen === token) self.windowGen = null;
    };
    this.opts.fetchPage(first, last - first + 1).then(function (res) {
      if (gen !== self.generation) return;
      self.setPage(first, res.items, res.total);
      release();
      self.render();
      if (self.focused) self.notify();
    }, function (err) {
      if (gen !== self.generation) return;
      release();
      PL.warn('grid window failed', err && err.message);
      self.render();
    });
  };

  // Back on screen (from a title or the player): the rows around the focus are asked for again, so
  // watch marks and progress are current and a title the filters no longer match (Unwatched) drops
  // out. At most every 15 s; the focus keeps its place. onLoaded(total, true) when the count changed.
  Grid.prototype.refreshPages = function () {
    if (!this.loaded || Date.now() - this.loadedAt < 15000) return;
    this.loadedAt = Date.now();
    var first = Math.max(0, this.rowOf(this.index) - 2) * this.cols;
    var self = this;
    var gen = this.generation;
    this.opts.fetchPage(first, 6 * this.cols).then(function (res) {
      if (gen !== self.generation) return;
      var old = self.items;
      var moved = res.total !== self.total;
      if (moved) {
        // the titles outside these rows have shifted: they are fetched again when they come into view
        self.items = [];
        self.pages = {};
      }
      self.setPage(first, res.items, res.total);
      Object.keys(self.nodes).forEach(function (k) {
        if (sameCard(old[k], self.items[k])) return;
        self.inner.removeChild(self.nodes[k]);
        delete self.nodes[k];
      });
      self.held = null;
      self.index = PL.clamp(self.index, 0, Math.max(0, self.total - 1));
      if (moved && self.opts.onLoaded) self.opts.onLoaded(self.total, true);
      self.render();
      if (self.focused) self.notify();
    }, function (err) { PL.warn('grid refresh failed', err && err.message); });
  };

  Grid.prototype.refreshItem = function (ratingKey) {
    var self = this;
    Object.keys(this.nodes).forEach(function (k) {
      var it = self.items[Number(k)];
      if (it && it.ratingKey === ratingKey) {
        self.inner.removeChild(self.nodes[k]);
        delete self.nodes[k];
      }
    });
    this.render();
  };

  Grid.prototype.key = function (code) {
    var K = PL.KEY;
    if (code === K.OK_LONG) {
      var held = this.items[this.index];
      var self = this;
      return !!held && (this.opts.onLongPress || ui.longPress)(held, function () { self.refreshItem(held.ratingKey); });
    }
    var col = this.index % this.cols;
    if (code === K.LEFT) return col > 0 && this.move(this.index - 1);
    if (code === K.RIGHT) return col < this.cols - 1 && this.move(this.index + 1);
    if (code === K.UP) return this.index >= this.cols && this.move(this.index - this.cols);
    if (code === K.DOWN) {
      if (this.rowOf(this.index) >= this.rowOf(this.total - 1)) return false;
      return this.move(Math.min(this.total - 1, this.index + this.cols));
    }
    if (code === K.CH_DOWN) return this.move(Math.min(this.total - 1, this.index + this.cols * 5)) || true;
    if (code === K.CH_UP) return this.move(Math.max(0, this.index - this.cols * 5)) || true;
    if (code === K.ENTER) {
      var item = this.items[this.index];
      if (item) this.opts.onSelect(item);
      return true;
    }
    return false;
  };

  ui.Grid = Grid;

  // ---- Small pieces -----------------------------------------------------------------------------

  ui.spinner = function () {
    return PL.el('div', 'spinner');
  };

  ui.badges = function (item) {
    var out = [];
    var media = item.Media && item.Media[0];
    if (media) {
      var res = String(media.videoResolution || '');
      if (res === '4k') out.push('4K');
      else if (res === '1080' || res === '720') out.push('HD');
      if (media.videoDynamicRange === 'HDR' || /hdr|dolby/i.test(media.videoProfile || '')) out.push('HDR');
      if (media.audioChannels >= 6) out.push(media.audioChannels === 8 ? '7.1' : '5.1');
    }
    if (item.contentRating) out.push(item.contentRating);
    var parts = media && media.Part && media.Part[0];
    var hasSubs = parts && (parts.Stream || []).some(function (s) { return s.streamType === 3; });
    if (hasSubs) out.push('CC');
    var wrap = PL.el('div', 'badges');
    out.forEach(function (b) { wrap.appendChild(PL.el('span', 'badge', b)); });
    return wrap;
  };

  // opts.skipEpisode: the caller already shows "S1 · E2" elsewhere (hero eyebrow)
  ui.metaLine = function (item, opts) {
    var bits = [];
    if (item.type === 'episode') {
      var ep = opts && opts.skipEpisode ? '' : PL.fmt.episode(item);
      if (ep) bits.push(ep);
      if (item.originallyAvailableAt) bits.push(item.originallyAvailableAt.slice(0, 4));
    } else if (item.year) {
      bits.push(String(item.year));
    }
    if (item.Genre && item.Genre.length) bits.push(item.Genre.slice(0, 2).map(function (g) { return g.tag; }).join(', '));
    if (item.duration && item.type !== 'show' && item.type !== 'season') bits.push(PL.fmt.duration(item.duration));
    if (item.type === 'show' && item.childCount) bits.push(item.childCount + (item.childCount === 1 ? ' season' : ' seasons'));
    return bits.join(' · ');
  };
})();
