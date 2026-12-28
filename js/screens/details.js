// Title page for a movie, show, season or episode.
'use strict';

(function () {
  var screens = PL.screens = PL.screens || {};
  var ui = PL.ui;

  // A non-focusable text block that lives in the VStack, so the page scrolls as one.
  function HeadZone(item) {
    this.skip = true;
    this.el = PL.el('div', 'details-head-zone');
    // sized to its text (VStack measures zones whose height is null), bottom-aligned, min 360
    var head = PL.el('div', 'details-text');
    head.style.marginLeft = '96px';
    head.style.width = '900px';
    var st = this.el.style;
    st.width = '1920px';
    st.minHeight = '360px';
    st.paddingBottom = '24px';
    st.display = 'flex';
    st.flexDirection = 'column';
    st.justifyContent = 'flex-end';
    this.height = null;
    this.head = head;
    this.el.appendChild(head);
    this.fill(item);
  }

  HeadZone.prototype.fill = function (item) {
    var h = this.head;
    PL.clear(h);
    var eyebrow = '';
    if (item.type === 'episode') eyebrow = item.grandparentTitle || '';
    if (item.type === 'season') eyebrow = item.parentTitle || '';
    var title = item.title || '';
    if (item.type === 'episode' || item.type === 'season') {
      // the show's logo stands in for its name above the episode/season title
      var showArt = ui.titleArt(item, eyebrow, { small: true, area: 26000, minH: 44, maxH: 96, boxW: 520, textClass: 'hero-eyebrow' });
      if (showArt) h.appendChild(showArt);
      else if (eyebrow) h.appendChild(PL.el('div', 'hero-eyebrow', eyebrow));
      h.appendChild(PL.el('div', 'hero-title' + (title.length > 26 ? ' long' : ''), title));
    } else {
      var art = ui.titleArt(item, title, { area: 72000, maxH: 190, boxW: 760 });
      h.appendChild(art || PL.el('div', 'hero-title' + (title.length > 26 ? ' long' : ''), title));
    }
    var meta = PL.el('div', 'hero-meta');
    meta.appendChild(document.createTextNode(ui.metaLine(item)));
    meta.appendChild(ui.badges(item));
    var ratings = ratingBadges(item);
    if (ratings) meta.appendChild(ratings);
    h.appendChild(meta);
    if (item.summary) {
      var s = PL.el('div', 'hero-summary', item.summary);
      s.style.webkitLineClamp = '4';
      h.appendChild(s);
    }
    var people = [];
    var dir = (item.Director || []).slice(0, 1).map(function (d) { return d.tag; });
    var cast = (item.Role || []).slice(0, 3).map(function (r) { return r.tag; });
    if (dir.length) people.push('Director ' + dir.join(', '));
    if (cast.length) people.push('Starring ' + cast.join(', '));
    if (people.length) h.appendChild(PL.el('div', 'details-extra', people.join('   ·   ')));
  };

  HeadZone.prototype.setFocused = function () {};
  HeadZone.prototype.key = function () { return false; };

  // Rating[] entries look like {image: 'imdb://image.rating', value: 7.5, type: 'audience'}.
  function ratingText(r) {
    var img = r.image || '';
    var v = Number(r.value);
    if (!v) return null;
    if (img.indexOf('imdb://') === 0) return 'IMDb ' + v.toFixed(1);
    if (img.indexOf('rottentomatoes://') === 0) {
      return (r.type === 'critic' ? 'RT ' : 'RT Audience ') + Math.round(v * 10) + '%';
    }
    if (img.indexOf('themoviedb://') === 0) return 'TMDb ' + Math.round(v * 10) + '%';
    return null;
  }

  function ratingBadges(item) {
    var texts = (item.Rating || []).map(ratingText).filter(Boolean);
    if (!texts.length) return null;
    var wrap = PL.el('span', 'rating-badges');
    texts.forEach(function (t) { wrap.appendChild(PL.el('span', 'rating-badge', t)); });
    return wrap;
  }

  function versionLabel(media) {
    var bits = [];
    var res = String(media.videoResolution || '');
    if (res) bits.push(/^\d+$/.test(res) ? res + 'p' : res.toUpperCase());
    if (media.videoCodec) bits.push(String(media.videoCodec).toUpperCase());
    var part = media.Part && media.Part[0];
    if (part && part.size) bits.push((part.size / 1073741824).toFixed(1) + ' GB');
    if (media.bitrate) bits.push((media.bitrate / 1000).toFixed(1) + ' Mbps');
    return bits.join(' · ') || 'Version';
  }

  var MAX_CAST = 30;
  var EXTRA_LABEL = {
    trailer: 'Trailer', behindTheScenes: 'Behind the scenes', deletedScene: 'Deleted scene', interview: 'Interview',
    featurette: 'Featurette', sceneOrSample: 'Scene', short: 'Short',
  };

  // The index of the item with this ratingKey in a list, or -1.
  function indexOfKey(list, item) {
    for (var i = 0; item && i < list.length; i++) if (list[i].ratingKey === item.ratingKey) return i;
    return -1;
  }

  // The pill with this id (pills come and go with watched state and plugins), else the clamped index.
  function pillAt(buttons, id, index) {
    for (var i = 0; id && i < buttons.length; i++) if (buttons[i].id === id) return i;
    return PL.clamp(index, 0, buttons.length - 1);
  }

  function fetchFull(ratingKey) {
    return PL.plex.get('/library/metadata/' + ratingKey, { includeOnDeck: 1, includeExtras: 1, checkFiles: 0 }).then(function (mc) {
      var item = (mc.Metadata || [])[0];
      if (!item) throw new Error('This item is no longer on the server');
      return item;
    });
  }

  // Cast first, then crew, as {id, name, tagKey, role, thumb, filter}. `filter` is the library filter
  // that lists this person's titles.
  function people(item) {
    var out = [];
    (item.Role || []).slice(0, MAX_CAST).forEach(function (r) {
      out.push({ id: r.id, name: r.tag, tagKey: r.tagKey, role: r.role || '', thumb: r.thumb, filter: 'actor' });
    });
    (item.Director || []).forEach(function (d) { out.push({ id: d.id, name: d.tag, tagKey: d.tagKey, role: 'Director', thumb: d.thumb, filter: 'director' }); });
    (item.Writer || []).slice(0, 3).forEach(function (w) { out.push({ id: w.id, name: w.tag, tagKey: w.tagKey, role: 'Writer', thumb: w.thumb, filter: 'writer' }); });
    return out.filter(function (p) { return (p.id != null || p.tagKey) && p.name; });
  }

  function extraLabel(extra) {
    var bits = [EXTRA_LABEL[extra.subtype] || 'Extra'];
    if (extra.duration) bits.push(PL.fmt.duration(extra.duration));
    return bits.join(' · ');
  }

  function makeExtraCard(extra, kind, geo) {
    var card = ui.makeCard(extra, kind, geo);
    var sub = card.querySelector('.card-sub');
    if (sub) sub.textContent = extraLabel(extra);
    return card;
  }


  function DetailsScreen(item) {
    this.item = item;
    this.longPress = true;
    this.el = PL.el('div', 'details');
    this.shadow = new ui.FocusShadow();
    this.status = new ui.Status();
    this.status.set('', true);
    this.el.appendChild(this.status.el);
    var self = this;
    this.stack = new ui.VStack(this.el, {
      top: 120,
      keep: 2,
      anchor: function (i, top, zone) { return Math.min(top, 1040 - zone.height); },
      // once the title block has scrolled away, dim the sharp art so the rows below stay legible
      onFocusZone: function () { self.dimForScroll(); },
    });
    this.seasonEpisodes = {};
    this.alive = true;
    this.load();
    this.backdropUrl = PL.plex.image(ui.artPath(item), 1280, 720, { quality: 75 });
    this.refreshOnShow = false;
  }

  // follow: the On Deck episode before playback; a page whose On Deck has moved on since (Up Next)
  // shows On Deck's season, as a fresh page does.
  DetailsScreen.prototype.load = function (follow) {
    var self = this;
    var item = this.item;
    var key = item.type === 'season' ? item.parentRatingKey : item.ratingKey;
    var p = (item.online ? PL.onlineTitle(item) : fetchFull(key)).then(function (full) {
      self.full = full;
      self.extras = (full.Extras && full.Extras.Metadata) || [];
      self.cast = people(full);
      if (full.online) return null;
      if (full.type === 'show') {
        return PL.plex.children(full.ratingKey).then(function (seasons) {
          self.seasons = seasons;
          var deck = PL.plex.onDeck(full);
          self.onDeck = deck || null;
          self.deckMoved = follow != null && !!deck && deck.ratingKey !== follow;
          var want = item.type === 'season' && !self.deckMoved ? item.ratingKey : null;
          var idx = Math.max(0, seasons.indexOf(PL.plex.firstSeason(seasons)));
          seasons.forEach(function (s, i) {
            if (want ? s.ratingKey === want : deck && s.ratingKey === deck.parentRatingKey) idx = i;
          });
          self.seasonIndex = idx;
          if (!seasons.length) { self.showTarget = null; return null; }
          // Play's episode may be in another season than the one shown (opened from a season, or a
          // reload): load that one too, sharing the request when it is the same season
          var shown = self.episodesFor(seasons[idx]);
          var target = PL.plex.playTarget(full, seasons, function (s) { return s === seasons[idx] ? shown : self.episodesFor(s); });
          return Promise.all([shown, target.then(function (t) { self.showTarget = t; }, function () { self.showTarget = null; })]);
        });
      }
      if (full.type === 'episode') {
        var siblings = PL.plex.children(full.parentRatingKey).then(function (eps) {
          self.siblings = eps;
        }, function () { self.siblings = []; });
        // episodes without their own cast borrow the show's
        var showCast = self.cast.length || !full.grandparentRatingKey ? null : fetchFull(full.grandparentRatingKey).then(function (show) {
          self.cast = people(show);
        }, function () {});
        return Promise.all([siblings, showCast]);
      }
      if (full.type === 'movie') {
        return PL.plex.get('/library/metadata/' + full.ratingKey + '/related', { count: 20 }).then(function (mc) {
          self.related = (mc.Hub || []).filter(PL.plex.isVideoHub)[0] || null;
        }, function () { self.related = null; });
      }
      return null;
    });
    return p.then(function () {
      if (!self.alive) return;
      self.status.hide();
      self.build();
    }, function (err) {
      // (a reload that fails keeps the page as it was)
      if (self.alive && !self.stack.zones.length) self.status.error(err, function () { self.load(); });
    });
  };

  DetailsScreen.prototype.episodesFor = function (season) {
    var self = this;
    if (this.seasonEpisodes[season.ratingKey]) return Promise.resolve(this.seasonEpisodes[season.ratingKey]);
    return PL.plex.children(season.ratingKey).then(function (eps) {
      self.seasonEpisodes[season.ratingKey] = eps;
      return eps;
    });
  };

  // What Play does: resume/start this movie or episode, or the show's next episode (PL.plex.playTarget).
  DetailsScreen.prototype.playTarget = function () {
    var f = this.full;
    if (f.type === 'movie' || f.type === 'episode') return f;
    return this.showTarget || null;
  };

  DetailsScreen.prototype.trailer = function () {
    var f = this.full;
    var extras = this.extras || [];
    if (f.type !== 'movie' && f.type !== 'show') return null;
    var primary = f.primaryExtraKey;
    var main = primary && extras.filter(function (e) { return e.key === primary; })[0];
    return main || extras.filter(function (e) { return e.subtype === 'trailer'; })[0] || null;
  };

  // Trailers and extras play in the normal player but do not change this item's progress.
  DetailsScreen.prototype.playExtra = function (extra) {
    PL.app.push(screens.player(extra, { offset: 0 }));
  };

  DetailsScreen.prototype.buttons = function () {
    var self = this;
    var f = this.full;
    if (f.online) {
      var r = this.request || { label: 'Checking…' };
      return [{ id: 'request', kind: 'primary', icon: r.done ? 'check' : 'download', label: r.label, action: r.run }];
    }
    var target = this.playTarget();
    var out = [];
    if (target) {
      var resume = target.viewOffset > 0;
      var label = resume ? 'Resume' : 'Play';
      if (f.type === 'show') label += ' ' + PL.fmt.episode(target);
      if (resume) label += ' from ' + PL.fmt.clock(target.viewOffset / 1000);
      out.push({ id: 'play', kind: 'primary', icon: 'play', label: label, action: function () { self.play(target, resume ? target.viewOffset : 0, self.mediaIndex); } });
      if (resume) out.push({ id: 'restart', icon: 'restart', label: 'From start', hint: 'Play from the beginning', action: function () { self.play(target, 0, self.mediaIndex); } });
    }
    if ((f.type === 'movie' || f.type === 'episode') && f.Media && f.Media.length > 1) {
      out.push({ id: 'versions', icon: 'versions', label: 'Versions', hint: 'Choose version (' + f.Media.length + ')', action: function () { self.pickVersion(); } });
    }
    if (f.type === 'show') {
      out.push({ id: 'shuffle', icon: 'shuffle', label: 'Shuffle', hint: 'Shuffle all episodes', action: function () { self.shuffle(); } });
    }
    var trailer = this.trailer();
    if (trailer) {
      out.push({ id: 'trailer', icon: 'trailer', label: 'Trailer', hint: 'Watch trailer', action: function () { self.playExtra(trailer); } });
    }
    // Watched actions: one direct pill when there is a single sensible choice, otherwise one
    // "Watched…" pill that opens a sheet (keeps the row short and never shows contradictory pills).
    var watched = ui.isWatched(f);
    var partial = !watched && (f.viewOffset > 0 || (f.viewedLeafCount > 0 && f.viewedLeafCount < f.leafCount));
    var noun = f.type === 'show' ? 'show ' : '';
    var choices = [];
    if (!watched) choices.push({ label: 'Mark ' + noun + 'watched', action: function () { self.setWatched(true); } });
    if (watched || partial) choices.push({ label: 'Mark ' + noun + 'unwatched', action: function () { self.setWatched(false); } });
    var season = f.type === 'show' && this.seasons && this.seasons[this.seasonIndex];
    if (season) {
      var seasonWatched = ui.isWatched(season);
      choices.push({
        label: 'Mark ' + (season.title || 'season') + (seasonWatched ? ' unwatched' : ' watched'),
        action: function () { self.toggleSeasonWatched(season); },
      });
    }
    if (choices.length === 1) {
      out.push({ id: 'watched', icon: watched ? 'watched' : 'check', label: choices[0].label, action: choices[0].action });
    } else if (choices.length > 1) {
      out.push({
        id: 'watched', icon: watched ? 'watched' : 'check', label: 'Watched…',
        action: function () { PL.app.push(screens.sheet([{ heading: 'Watched status', rows: choices }])); },
      });
    }
    if (f.type === 'movie' || f.type === 'episode') {
      out.push({ id: 'tracks', icon: 'tracks', label: 'Audio & subtitles', hint: 'Audio and subtitles', action: function () { screens.trackSheet(f, null, self.mediaIndex || 0); } });
    }
    (this.pluginActions || []).forEach(function (a) {
      out.push({ id: 'plugin:' + a.label, icon: a.icon, label: a.label, action: a.run });
    });
    if (f.type === 'episode' && f.grandparentRatingKey) {
      out.push({
        id: 'show', icon: 'show', label: 'Go to show', hint: 'Go to ' + (f.grandparentTitle || 'show'),
        action: function () {
          // opened from the show's page: back to it rather than a second copy
          var under = PL.app.stack[PL.app.stack.length - 2];
          if (under instanceof DetailsScreen && under.full && under.full.ratingKey === f.grandparentRatingKey) PL.app.pop();
          else PL.app.push(screens.details({ ratingKey: f.grandparentRatingKey, type: 'show', title: f.grandparentTitle, art: f.grandparentArt }));
        },
      });
    }
    return out;
  };

  DetailsScreen.prototype.build = function () {
    var self = this;
    var f = this.full;
    this.backdropUrl = PL.plex.image(ui.artPath(f), 1280, 720, { quality: 75 }) || this.backdropUrl;
    if (this.visible) PL.app.backdrop.set(this.backdropUrl, 'detail');
    this.head = new HeadZone(f);
    this.buttonRow = new ui.ButtonRow(this.buttons());
    var hint = PL.el('div', 'btn-hint');
    hint.style.top = '84px';
    this.buttonRow.el.appendChild(hint);
    this.buttonRow.onHint = function (text) { hint.textContent = text; };
    var buttonZone = { el: PL.el('div', 'button-zone'), height: 132, row: this.buttonRow };
    buttonZone.el.appendChild(this.buttonRow.el);
    buttonZone.setFocused = function (on) { self.buttonRow.setFocused(on); };
    buttonZone.key = function (code) { return self.buttonRow.key(code); };
    var zones = [this.head, buttonZone];

    if (f.type === 'show' && this.seasons && this.seasons.length) {
      var season = this.seasons[this.seasonIndex];
      // one season: no chip row to step through; the episode row carries its name
      this.chips = null;
      if (this.seasons.length > 1) {
        this.chips = new ui.ChipRow(this.seasons.map(function (s) { return { label: s.title, value: s }; }), {
          selected: this.seasonIndex,
          selectOnFocus: true,
          onChange: function (s, i) { self.selectSeason(i); },
        });
        zones.push(this.chips);
      }
      this.episodes = this.makeEpisodeShelf(this.seasonEpisodes[season.ratingKey] || [], this.onDeck, this.chips ? null : season.title);
      zones.push(this.episodes);
    } else if (f.type === 'episode' && this.siblings && this.siblings.length) {
      this.episodes = this.makeEpisodeShelf(this.siblings, f, 'More in ' + (f.parentTitle || 'this season'));
      zones.push(this.episodes);
    } else if (this.related) {
      var hub = this.related;
      zones.push(new ui.Shelf({
        title: hub.title,
        items: hub.Metadata,
        kind: 'poster',
        total: hub.size,
        shadow: this.shadow,
        onSelect: function (item) { PL.app.push(screens.details(item)); },
      }));
    }
    if (this.extras && this.extras.length > 1 && f.type !== 'episode') {
      zones.push(new ui.Shelf({
        title: 'Extras',
        items: this.extras,
        kind: 'wide',
        shadow: this.shadow,
        makeCard: makeExtraCard,
        onSelect: function (extra) { self.playExtra(extra); },
      }));
    }
    if (this.cast && this.cast.length) {
      // no shared shadow here: it is a rounded rectangle; the focused portrait carries its own
      zones.push(new ui.Shelf({
        title: 'Cast & Crew',
        items: this.cast,
        kind: 'person',
        geometry: ui.PERSON_GEO,
        makeCard: ui.makePersonCard,
        onSelect: function (person) { self.openPerson(person); },
      }));
    }
    this.stack.setZones(zones, 1);
    if (!this.entered) {
      this.entered = true;
      this.stack.enter();
    }
    if (this.visible) this.stack.focus(true);
    if (f.online) {
      this.loadRequest();
      return;
    }
    this.loadPluginActions(f);
    this.loadBadges(f);
  };

  // A title that isn't in the libraries has Request where Play would be (js/online-title.js).
  DetailsScreen.prototype.loadRequest = function () {
    var self = this;
    PL.requestButton(this.full, function () { self.loadRequest(); }).then(function (b) {
      if (!self.alive) return;
      self.request = b;
      self.buttonRow.setButtons(self.buttons());
    });
  };

  // Their work in every library (person page); crew use the director/writer filter.
  DetailsScreen.prototype.openPerson = function (person) {
    PL.app.push(screens.person(person, { filter: person.filter || 'actor' }));
  };

  // Plugin actions (e.g. "Request on Overseerr") become extra pills: the ones known at once with the
  // page, a slower plugin's when it answers. The focus stays on the pill it was on, and an answer for
  // an earlier load of this page (a reload since) is dropped.
  DetailsScreen.prototype.loadPluginActions = function (item) {
    if (!PL.plugins || !PL.plugins.actions) return;
    var self = this;
    var apply = function (list) {
      if (!self.alive || !list || !list.length || !self.buttonRow || self.full !== item) return;
      var row = self.buttonRow;
      var was = row.buttons[row.index];
      self.pluginActions = list;
      var next = self.buttons();
      row.index = pillAt(next, was && was.id, row.index);
      row.setButtons(next);
    };
    var got = PL.plugins.actions(item, apply);
    if (got && typeof got.then === 'function') got.then(apply, function () {}); // (a host without onLate)
    else apply(got);
  };

  // Late badges join the meta line's keyline badges when they arrive: a file of the wrong length
  // (js/runtime.js) and the plugins' (e.g. "Downloading 45%").
  DetailsScreen.prototype.loadBadges = function (item) {
    var self = this;
    var head = this.head;
    var add = function (list) {
      if (!self.alive || self.head !== head || !list || !list.length) return;
      var wrap = head.head.querySelector('.badges');
      if (!wrap) return;
      list.forEach(function (b) {
        wrap.appendChild(PL.el('span', 'badge plugin-badge' + (b.tone ? ' tone-' + b.tone : ''), b.label));
      });
      // a badge that wraps the meta line makes the text block taller
      if (self.stack && self.stack.zones.indexOf(head) !== -1) self.stack.reflow(head);
    };
    PL.markRuntimes([item]).then(function () { if (item.offRuntime) add([{ label: item.offRuntime, tone: 'warn' }]); });
    if (PL.plugins && PL.plugins.badges) PL.plugins.badges(item).then(add, function () {});
  };

  // Episode cards whose file is the wrong length say so.
  DetailsScreen.prototype.markEpisodes = function (shelf, episodes) {
    var self = this;
    PL.markRuntimes(episodes).then(function (off) {
      if (self.alive && self.episodes === shelf) off.forEach(function (ep) { ui.Shelf.prototype.refreshItem.call(shelf, ep.ratingKey); });
    });
  };

  DetailsScreen.prototype.makeEpisodeShelf = function (episodes, focusItem, title) {
    var self = this;
    var shelf = new ui.Shelf({
      title: title || 'Episodes',
      items: episodes,
      kind: 'wide',
      index: Math.max(0, indexOfKey(episodes, focusItem)),
      cardOpts: { episodeTitles: true },
      shadow: this.shadow,
      // an episode plays at once; its page is one step away (hold OK: Go to episode)
      onSelect: function (ep) { self.play(ep, ep.viewOffset || 0); },
    });
    // a watched change from an episode's quick actions moves the pills and On Deck too
    shelf.refreshItem = function (ratingKey) {
      ui.Shelf.prototype.refreshItem.call(this, ratingKey);
      self.reload();
    };
    this.markEpisodes(shelf, episodes);
    return shelf;
  };

  // The episodes open on On Deck when it is in that season, else the first; a season that fails to
  // load puts the chip back on the season still shown.
  DetailsScreen.prototype.selectSeason = function (i) {
    var self = this;
    var was = this.seasonIndex;
    this.seasonIndex = i;
    this.buttonRow.setButtons(this.buttons());
    this.episodesFor(this.seasons[i]).then(function (eps) {
      if (!self.alive || self.seasonIndex !== i) return;
      self.episodes.replaceItems(eps, eps.length);
      self.episodes.index = Math.max(0, indexOfKey(eps, self.onDeck));
      self.episodes.render();
      self.markEpisodes(self.episodes, eps);
    }, function (err) {
      PL.toast(PL.errorMessage(err));
      if (!self.alive || self.seasonIndex !== i) return;
      self.seasonIndex = self.chips.selected = self.chips.index = was;
      self.chips.paint();
      self.buttonRow.setButtons(self.buttons());
    });
  };

  DetailsScreen.prototype.play = function (item, offset, mediaIndex, queue) {
    this.refreshOnShow = true;
    var opts = { offset: offset || 0 };
    if (mediaIndex) opts.mediaIndex = mediaIndex;
    if (queue) opts.queue = queue;
    PL.app.push(screens.player(item, opts));
  };

  DetailsScreen.prototype.pickVersion = function () {
    var self = this;
    var f = this.full;
    var current = this.mediaIndex || 0;
    PL.app.push(screens.sheet([{
      heading: 'Versions',
      rows: f.Media.map(function (media, i) {
        return {
          label: versionLabel(media), checked: i === current,
          action: function () {
            self.mediaIndex = i;
            self.play(f, f.viewOffset || 0, i);
          },
        };
      }),
    }]));
  };

  // A shuffled play queue of the whole show; the player gets the queue so "next" follows it.
  // The POST returns a window of ~20 items; a GET with window=200 fetches the rest.
  DetailsScreen.prototype.shuffle = function () {
    var self = this;
    var f = this.full;
    if (this.shuffling) return;
    this.shuffling = true;
    PL.plex.request('POST', '/playQueues', {
      type: 'video',
      uri: 'server://' + PL.plex.server.machineId + '/com.plexapp.plugins.library/library/metadata/' + f.ratingKey,
      shuffle: 1,
      continuous: 0,
      own: 1,
    }).then(function (mc) {
      var items = (mc && mc.Metadata) || [];
      if (!items.length) throw new Error('Nothing to shuffle');
      if (!(mc.playQueueTotalCount > items.length)) return mc;
      return PL.plex.get('/playQueues/' + mc.playQueueID, {
        window: 200, center: mc.playQueueSelectedItemID, own: 1,
      }).then(function (full) { return full && full.Metadata && full.Metadata.length ? full : mc; }, function () { return mc; });
    }).then(function (mc) {
      self.shuffling = false;
      if (!self.alive || PL.app.top() !== self) return;
      var items = mc.Metadata;
      var index = 0;
      items.forEach(function (it, i) { if (it.playQueueItemID === mc.playQueueSelectedItemID) index = i; });
      self.play(items[index], 0, 0, { items: items, index: index, id: mc.playQueueID });
    }).catch(function (err) {
      self.shuffling = false;
      if (self.alive) PL.toast(PL.errorMessage(err));
    });
  };

  DetailsScreen.prototype.toggleSeasonWatched = function (season) {
    var self = this;
    var watched = !ui.isWatched(season);
    PL.plex.setWatched(season.ratingKey, watched).then(function () {
      if (!self.alive) return;
      PL.toast(season.title + (watched ? ' marked as watched' : ' marked as unwatched'));
      self.reload();
    }, function (err) { PL.toast(PL.errorMessage(err)); });
  };

  DetailsScreen.prototype.toggleWatched = function () {
    this.setWatched(!ui.isWatched(this.full));
  };

  DetailsScreen.prototype.setWatched = function (watched) {
    var self = this;
    var f = this.full;
    PL.plex.setWatched(f.ratingKey, watched).then(function () {
      PL.toast(watched ? 'Marked as watched' : 'Marked as unwatched');
      self.reload();
    }, function (err) { PL.toast(PL.errorMessage(err)); });
  };

  // Re-reads progress after playback (afterPlay) or a watched change, keeping the focus where it was
  // (the same pill, season and episode). After playback the episodes follow On Deck if it has moved on.
  DetailsScreen.prototype.reload = function (afterPlay) {
    var self = this;
    var stackIndex = this.stack.index;
    var row = this.buttonRow;
    var pill = row ? row.buttons[row.index] : null;
    var buttonIndex = row ? row.index : 0;
    var episodeIndex = this.episodes ? this.episodes.index : 0;
    var deck = this.onDeck ? this.onDeck.ratingKey : '';
    var item = this.full || this.item;
    if (this.seasons) this.item = { ratingKey: this.seasons[this.seasonIndex].ratingKey, parentRatingKey: item.ratingKey, type: 'season' };
    this.seasonEpisodes = {};
    this.refreshOnShow = false;
    this.stack.focus(false);
    return this.load(afterPlay ? deck : null).then(function () {
      if (!self.alive || !self.stack.zones.length) return;
      self.stack.focus(false);
      if (self.buttonRow) {
        self.buttonRow.index = pillAt(self.buttonRow.buttons, pill && pill.id, buttonIndex);
        self.buttonRow.paint();
      }
      // (a moved On Deck is focused already: makeEpisodeShelf)
      if (self.episodes && !self.deckMoved) {
        self.episodes.index = PL.clamp(episodeIndex, 0, Math.max(0, self.episodes.items.length - 1));
        self.episodes.render();
      }
      self.stack.index = PL.clamp(stackIndex, 1, self.stack.zones.length - 1);
      self.stack.layout();
      if (self.visible) self.stack.focus(true);
    });
  };

  DetailsScreen.prototype.show = function () {
    this.visible = true;
    PL.app.backdrop.set(this.backdropUrl, 'detail');
    if (this.refreshOnShow && this.full) {
      this.reload(true);
      return;
    }
    if (this.stack.zones.length) this.stack.focus(true);
    else this.status.setFocused(true);
    this.dimForScroll();
  };

  DetailsScreen.prototype.dimForScroll = function () {
    if (!this.visible) return;
    // dim the sharp art once the title block scrolls away or focus is past the episodes/related rows
    var clipped = this.head && this.head.el.classList.contains('zone-clipped');
    // (laidIndex: the row the page is scrolled to, which a pointer's focus doesn't move)
    PL.app.backdrop.dim(clipped || this.stack.laidIndex() >= 3 ? 0.3 : 1);
  };

  DetailsScreen.prototype.hide = function () {
    PL.app.backdrop.dim(1);
    this.visible = false;
    this.stack.focus(false);
    this.status.setFocused(false);
    this.shadow.hide();
  };

  DetailsScreen.prototype.destroy = function () { this.alive = false; };

  DetailsScreen.prototype.key = function (code) {
    if (!this.stack.zones.length) return this.status.key(code);
    // hold OK on an episode: a Play from its quick actions refreshes the page on the way back
    if (code === PL.KEY.OK_LONG && this.stack.zones[this.stack.index] === this.episodes) this.refreshOnShow = true;
    return this.stack.key(code);
  };

  screens.details = function (item) {
    if (item.type === 'collection') {
      return screens.items(item.title, '/library/collections/' + item.ratingKey + '/children', {}, { collection: item });
    }
    return new DetailsScreen(item);
  };
})();
