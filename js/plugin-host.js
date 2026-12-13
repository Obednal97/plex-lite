// Plugin host (Phase 2): runs separately installed plugins in sandboxed iframes and exposes them
// to the app with the same hook shapes as bundled Phase 1 plugins (searchRows, shelfRows, actions,
// settingsRows). Plugins never see the Plex token or other plugins' data unless the user grants it;
// everything they can do is a host capability checked against their grants. See
// docs/PLUGINS-v2-design.md.
'use strict';

(function () {
  var PL = window.PL = window.PL || {};
  var host = PL.pluginHost = PL.pluginHost || {};

  var API_VERSION = 1;
  var LIMITS = {
    callTimeoutMs: 4000,
    readyTimeoutMs: 6000,
    maxMessageBytes: 256 * 1024,
    maxPending: 16,
    maxActiveFrames: 3,
    idleUnloadMs: 5 * 60 * 1000,
    maxFailures: 5,
    storageBytes: 64 * 1024,
    fetchBytes: 1024 * 1024,
    // playback events reach external plugins this long after the event (then when the page is idle),
    // so a plugin's frame never starts while a video is starting
    playbackDelayMs: 4000,
    playbackIdleMs: 2000,
    // how often a message held while something plays checks whether the player has closed
    heldToastCheckMs: 2000,
  };
  host.LIMITS = LIMITS;

  // ---- Permissions -------------------------------------------------------------------------------

  var KNOWN = {
    'plex:read': { risk: 'low', text: 'Read your Plex libraries (titles, artwork, watch progress)' },
    'plex:token': { risk: 'high', text: 'Use your Plex sign-in (full access to your Plex account)' },
    'service': { risk: 'medium', text: 'Run its own background service on the TV' },
    'tabs': { risk: 'low', text: 'Add its own tab to Plex Lite' },
    // onPlayback: what is playing (title, type, genres, rating) and when it plays, pauses or stops
    'playback': { risk: 'medium', text: 'See what you\'re watching and when it plays or pauses' },
  };

  function originOf(url) {
    var m = /^(https?):\/\/([A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::(\d{1,5}))?(?:[\/?#]|$)/.exec(String(url || ''));
    if (!m) return null;
    var port = m[3] && !((m[1] === 'https' && m[3] === '443') || (m[1] === 'http' && m[3] === '80')) ? ':' + m[3] : '';
    return m[1].toLowerCase() + '://' + m[2].toLowerCase() + port;
  }

  // manifest.permissions: ["plex:read", "plex:token", "service", "network:https://api.example.com",
  // "network:user"] ("network:user" = an address the user types into the plugin's settings).
  function parsePermissions(manifest) {
    var out = [];
    var errors = [];
    (manifest.permissions || []).forEach(function (p) {
      if (typeof p !== 'string') { errors.push('bad permission'); return; }
      if (KNOWN[p]) {
        out.push({ id: p, risk: KNOWN[p].risk, text: KNOWN[p].text });
      } else if (p === 'network:user') {
        out.push({ id: p, risk: 'medium', text: 'Contact a server address you enter' });
      } else if (p.indexOf('network:') === 0 && originOf(p.slice(8))) {
        var o = originOf(p.slice(8));
        out.push({ id: 'network:' + o, risk: 'medium', text: 'Contact ' + o.replace(/^https?:\/\//, '') });
      } else {
        errors.push('unknown permission ' + p);
      }
    });
    return { list: out, errors: errors };
  }

  // Grant records live in PL.storage('pluginHost.grants'): {id: {version, hash, granted: [...],
  // origins: [...user-approved origins], denied: bool}}.
  function Grants(storage) {
    this.storage = storage;
  }

  Grants.prototype.all = function () { return this.storage.get('pluginHost.grants', {}) || {}; };
  Grants.prototype.get = function (id) { return this.all()[id] || null; };
  Grants.prototype.set = function (id, rec) {
    var all = this.all();
    all[id] = rec;
    this.storage.set('pluginHost.grants', all);
  };
  Grants.prototype.remove = function (id) {
    var all = this.all();
    delete all[id];
    this.storage.set('pluginHost.grants', all);
  };

  // Permissions the plugin asks for that the user has not granted yet. An update that adds one must
  // ask again; a code-only update keeps grants, EXCEPT "plex:token" (Sensitive), which is re-asked
  // whenever the version or code hash changes.
  Grants.prototype.missing = function (id, manifest, hash) {
    var rec = this.get(id);
    var have = rec && !rec.denied ? rec.granted : [];
    var changed = !!rec && (rec.version !== manifest.version || (hash && rec.hash && rec.hash !== hash));
    return parsePermissions(manifest).list.filter(function (p) {
      return have.indexOf(p.id) === -1 || (p.id === 'plex:token' && changed);
    });
  };

  function hasGrant(rec, perm) {
    return !!rec && !rec.denied && rec.granted.indexOf(perm) !== -1;
  }

  // ---- Namespaces --------------------------------------------------------------------------------

  // A plugin's data is one key under the host's own prefix: whatever its id, it can't reach a bundled
  // plugin's keys (plugin.<id>.<key>, js/plugins.js) or the app's.
  function dataKey(id) { return 'pluginHost.data.' + id; }

  // An external plugin may not take a bundled plugin's id (it would replace it in the registry and
  // share its on/off switch), nor have a bundled plugin's or the TV's own Luna service as its "service".
  var SYSTEM_SERVICES = /^(com\.(webos|palm|lge|lg)|org\.webosbrew)(\.|$)/;
  function reserved(manifest) {
    var own = PL.plugins && PL.plugins.bundled ? PL.plugins.bundled() : { ids: [], services: [] };
    if (own.ids.indexOf(manifest.id) !== -1) return 'id belongs to a built-in plugin';
    var svc = manifest.service;
    if (svc && (SYSTEM_SERVICES.test(svc) || own.services.indexOf(svc) !== -1)) return 'service id is reserved';
    return null;
  }
  host.reserved = reserved;

  function originAllowed(rec, url) {
    var o = originOf(url);
    if (!o || !rec || rec.denied) return false;
    if (rec.granted.indexOf('network:' + o) !== -1) return true;
    return rec.granted.indexOf('network:user') !== -1 && (rec.origins || []).indexOf(o) !== -1;
  }

  // ---- Sanitising what crosses the boundary ------------------------------------------------------

  function str(v, max) {
    return typeof v === 'string' ? v.slice(0, max) : (typeof v === 'number' ? String(v).slice(0, max) : '');
  }

  // What a plugin learns about a Plex item: plain facts, never URLs (they carry the token).
  var ITEM_FIELDS = ['ratingKey', 'type', 'title', 'year', 'guid', 'grandparentTitle', 'parentTitle',
    'parentIndex', 'index', 'duration', 'viewOffset', 'viewCount', 'librarySectionID', 'originallyAvailableAt'];

  function projectItem(item) {
    var out = {};
    ITEM_FIELDS.forEach(function (k) {
      var v = item && item[k];
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    });
    return out;
  }

  // Images: a Plex path (resized by the Plex server) or an http(s) URL on an origin the plugin may contact.
  function sanitizeImage(img, rec) {
    if (!img) return null;
    if (typeof img === 'object' && typeof img.plex === 'string' && /^\/library\/[A-Za-z0-9\/_.-]+$/.test(img.plex)) {
      return { plex: img.plex };
    }
    if (typeof img === 'string' && originAllowed(rec, img)) return { url: img.slice(0, 1024) };
    return null;
  }

  function sanitizeShelf(raw, rec) {
    if (!raw || typeof raw !== 'object') return null;
    var items = (Array.isArray(raw.items) ? raw.items : []).slice(0, 40).map(function (it, i) {
      it = it || {};
      return {
        key: str(it.key || String(i), 64),
        title: str(it.title, 120),
        subtitle: str(it.subtitle, 120),
        image: sanitizeImage(it.image, rec),
        progress: typeof it.progress === 'number' && it.progress >= 0 && it.progress <= 1 ? it.progress : 0,
        ratingKey: /^\d{1,12}$/.test(String(it.ratingKey || '')) ? String(it.ratingKey) : null,
        select: typeof it.select === 'string' ? it.select : null,
      };
    }).filter(function (it) { return it.title; });
    if (!items.length) return null;
    return { title: str(raw.title, 80) || 'From a plugin', kind: raw.kind === 'wide' ? 'wide' : 'poster', items: items };
  }

  var ICONS = ['play', 'restart', 'trailer', 'shuffle', 'check', 'watched', 'season', 'tracks', 'versions', 'show'];

  function sanitizeList(raw, max) {
    return (Array.isArray(raw) ? raw : []).slice(0, max).map(function (a) {
      a = a || {};
      return {
        id: typeof a.id === 'string' ? a.id : null,
        label: str(a.label, 48),
        value: str(a.value, 48),
        icon: ICONS.indexOf(a.icon) !== -1 ? a.icon : null,
      };
    }).filter(function (a) { return a.label && a.id; });
  }

  // Plex API reads a plugin may make through the host (GET only, the host adds the token).
  var PLEX_PATHS = [
    /^\/library\/sections(\/\d+(\/(all|collections|genre|decade|firstCharacter|recentlyAdded))?)?$/,
    /^\/library\/metadata\/\d+(\/(children|related|extras))?$/,
    /^\/library\/collections\/\d+\/children$/,
    /^\/hubs(\/(search|home\/(onDeck|continueWatching|recentlyAdded)|sections\/\d+))?$/,
  ];

  function plexPathAllowed(path) {
    return typeof path === 'string' && PLEX_PATHS.some(function (re) { return re.test(path); });
  }

  function cleanParams(params) {
    var out = {};
    Object.keys(params || {}).slice(0, 20).forEach(function (k) {
      var v = params[k];
      if (/^X-Plex-Token$/i.test(k)) return;
      if (/^[A-Za-z0-9_.:-]{1,40}$/.test(k) && (typeof v === 'string' || typeof v === 'number')) out[k] = String(v).slice(0, 200);
    });
    return out;
  }

  // Anything carrying a token (it shouldn't, but URLs inside responses can) is removed: the account's
  // and the server's.
  function scrubToken(value, tokens) {
    var text = JSON.stringify(value);
    var found = false;
    [].concat(tokens).forEach(function (t) {
      if (t && text.indexOf(t) !== -1) {
        text = text.split(t).join('');
        found = true;
      }
    });
    return found ? JSON.parse(text) : value;
  }

  // ---- RPC over postMessage ---------------------------------------------------------------------

  // opts: {post(msg), onCall(method, args) -> Promise, timeoutMs, maxPending, maxBytes}
  function Rpc(opts) {
    this.opts = opts;
    this.seq = 0;
    this.pending = {};
    this.count = 0;
    this.closed = false;
  }

  Rpc.prototype.size = function (msg) {
    try { return JSON.stringify(msg).length; } catch (e) { return Infinity; }
  };

  Rpc.prototype.call = function (method, args) {
    var self = this;
    if (this.closed) return Promise.reject(new Error('Plugin is not running'));
    if (this.count >= (this.opts.maxPending || LIMITS.maxPending)) return Promise.reject(new Error('Plugin is busy'));
    return new Promise(function (resolve, reject) {
      var id = ++self.seq;
      var timer = setTimeout(function () {
        if (!self.pending[id]) return;
        delete self.pending[id];
        self.count--;
        reject(new Error('Plugin did not answer in time'));
      }, self.opts.timeoutMs || LIMITS.callTimeoutMs);
      self.pending[id] = { resolve: resolve, reject: reject, timer: timer };
      self.count++;
      self.opts.post({ pl: 1, t: 'call', id: id, m: method, a: args || [] });
    });
  };

  // Handles one message from the plugin. Returns false for anything malformed or oversized.
  Rpc.prototype.receive = function (msg) {
    var self = this;
    if (this.closed || !msg || msg.pl !== 1 || typeof msg.t !== 'string') return false;
    if (this.size(msg) > (this.opts.maxBytes || LIMITS.maxMessageBytes)) return false;
    if (msg.t === 'res') {
      var p = this.pending[msg.id];
      if (!p) return false;
      delete this.pending[msg.id];
      this.count--;
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg.v);
      else p.reject(new Error(str(msg.e, 200) || 'Plugin error'));
      return true;
    }
    if (msg.t === 'call') {
      if (typeof msg.m !== 'string' || !Array.isArray(msg.a)) return false;
      var reply = function (ok, v) {
        if (self.closed) return;
        self.opts.post(ok ? { pl: 1, t: 'res', id: msg.id, ok: true, v: v === undefined ? null : v }
          : { pl: 1, t: 'res', id: msg.id, ok: false, e: str((v && v.message) || v, 200) });
      };
      var run;
      try { run = Promise.resolve(this.opts.onCall(msg.m, msg.a)); } catch (e) { run = Promise.reject(e); }
      run.then(function (v) { reply(true, v); }, function (e) { reply(false, e); });
      return true;
    }
    if (msg.t === 'ready' && this.opts.onReady) {
      this.opts.onReady(msg.info || {});
      return true;
    }
    return false;
  };

  Rpc.prototype.close = function () {
    var self = this;
    this.closed = true;
    Object.keys(this.pending).forEach(function (id) {
      clearTimeout(self.pending[id].timer);
      self.pending[id].reject(new Error('Plugin stopped'));
    });
    this.pending = {};
    this.count = 0;
  };

  // ---- One plugin at runtime --------------------------------------------------------------------

  // The frame: opaque origin (sandbox without allow-same-origin), no network (connect-src 'none'),
  // no images/styles, no forms/popups/navigation of the app. The plugin's code is inlined.
  function buildSrcdoc(sdkSource, pluginSource) {
    var csp = "default-src 'none'; script-src 'unsafe-inline'; connect-src 'none'; img-src 'none'; " +
      "style-src 'none'; font-src 'none'; media-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'";
    var esc = function (s) { return String(s).replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--'); };
    return '<!doctype html><html><head><meta charset="utf-8">' +
      '<meta http-equiv="Content-Security-Policy" content="' + csp + '"></head><body>' +
      '<script>' + esc(sdkSource) + '</script><script>' + esc(pluginSource) + '</script></body></html>';
  }

  // bundle: {manifest, source, hash}; deps: {grants, sdkSource, createFrame?, plex, storage, toast, sheet, http}
  function Runtime(bundle, deps) {
    this.manifest = bundle.manifest;
    this.id = bundle.manifest.id;
    this.source = bundle.source;
    this.hash = bundle.hash || null;
    this.deps = deps;
    this.frame = null;
    this.rpc = null;
    this.ready = null;
    this.info = null;
    this.failures = 0;
    this.disabled = false;
    this.lastUsed = 0;
    this.idleTimer = null;
  }

  Runtime.prototype.grant = function () {
    return this.deps.grants.get(this.id);
  };

  Runtime.prototype.start = function () {
    var self = this;
    if (this.ready) return this.ready;
    this.ready = new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error('Plugin did not start')); }, LIMITS.readyTimeoutMs);
      var frame = (self.deps.createFrame || createIframe)(buildSrcdoc(self.deps.sdkSource, self.source), function (msg) {
        self.rpc.receive(msg);
      });
      self.frame = frame;
      self.rpc = new Rpc({
        post: function (m) { frame.post(m); },
        onCall: function (method, args) { return self.capability(method, args); },
        onReady: function (info) {
          clearTimeout(timer);
          if (info.id !== self.id || (info.apiVersion || 1) > API_VERSION) {
            reject(new Error('Plugin identity or API version mismatch'));
            return;
          }
          self.info = info;
          resolve(info);
        },
      });
    });
    this.ready.then(null, function () { self.stop(); });
    return this.ready;
  };

  Runtime.prototype.stop = function () {
    if (this.rpc) this.rpc.close();
    if (this.frame) this.frame.destroy();
    this.frame = this.rpc = this.ready = this.info = null;
    clearTimeout(this.idleTimer);
  };

  // Calls a hook, starting the frame on first use and unloading it after a quiet spell.
  Runtime.prototype.call = function (method, args) {
    var self = this;
    if (this.disabled) return Promise.reject(new Error('Plugin disabled after repeated errors'));
    this.lastUsed = Date.now();
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(function () { self.stop(); }, LIMITS.idleUnloadMs);
    if (this.deps.beforeStart) this.deps.beforeStart(this);
    return this.start().then(function (info) {
      if (method !== 'invoke' && info.hooks.indexOf(method) === -1) return null;
      return self.rpc.call(method, args);
    }).then(function (v) {
      self.failures = 0;
      return v;
    }, function (e) {
      self.failures++;
      if (self.failures >= LIMITS.maxFailures) {
        self.disabled = true;
        self.stop();
        if (self.deps.toast) toastWhenNotPlaying(self.deps.toast, (self.manifest.title || self.id) + ' was turned off after repeated errors');
      }
      throw e;
    });
  };

  // Nothing is shown over a player: a message for the viewer waits until it has closed.
  var heldToasts = [];
  var heldTimer = null;

  function playing() { return !!(PL.plugins && PL.plugins.playerOpen && PL.plugins.playerOpen()); }

  function toastWhenNotPlaying(toast, text) {
    if (!playing()) { toast(text); return; }
    heldToasts.push({ toast: toast, text: text });
    if (heldTimer) return;
    var check = function () {
      if (playing()) { heldTimer = setTimeout(check, LIMITS.heldToastCheckMs); return; }
      heldTimer = null;
      var list = heldToasts;
      heldToasts = [];
      // one toast replaces another: say them all at once
      if (list.length) list[0].toast(list.map(function (t) { return t.text; }).join(' · '), 6000);
    };
    heldTimer = setTimeout(check, LIMITS.heldToastCheckMs);
  }

  // Playback events for an external plugin, delivered in order a few seconds after the event and
  // when the page is idle (a sandboxed frame starting costs ~50 ms on the TV: not while a video
  // starts). While the page goes away they go at once (timers may not run after that).
  // -> Promise that settles when this event has been delivered
  Runtime.prototype.queuePlayback = function (ev) {
    var self = this;
    return new Promise(function (resolve, reject) {
      self.playbackQueue = self.playbackQueue || [];
      self.playbackQueue.push({ ev: ev, resolve: resolve, reject: reject });
      var hidden = !!PL.leaving || (typeof document !== 'undefined' && !!document.hidden);
      if (hidden) { self.flushPlayback(); return; }
      if (self.playbackTimer) return;
      self.playbackTimer = setTimeout(function () {
        var go = function () { self.flushPlayback(); };
        if (typeof requestIdleCallback === 'function') requestIdleCallback(go, { timeout: LIMITS.playbackIdleMs });
        else go();
      }, LIMITS.playbackDelayMs);
    });
  };

  Runtime.prototype.flushPlayback = function () {
    var self = this;
    clearTimeout(this.playbackTimer);
    this.playbackTimer = null;
    var list = this.playbackQueue || [];
    this.playbackQueue = [];
    // removed, or no longer allowed since the event: nothing goes out (and no frame starts)
    if (this.removed || !hasGrant(this.grant(), 'playback')) {
      list.forEach(function (q) { q.resolve(null); });
      return;
    }
    // one after another, in order
    list.reduce(function (chain, q) {
      return chain.then(function () {
        return self.call('onPlayback', [q.ev]).then(function () { q.resolve(null); }, q.reject);
      });
    }, Promise.resolve());
  };

  // Everything a plugin can ask the host to do. Unknown or ungranted requests are refused.
  Runtime.prototype.capability = function (method, args) {
    var d = this.deps;
    var rec = this.grant();
    var self = this;
    if (method === 'plex.token' && hasGrant(rec, 'plex:token') && !this.tokenLogged) {
      // which plugin holds the sign-in is logged; the token itself never is
      this.tokenLogged = true;
      if (PL.log) PL.log('Plex sign-in handed to plugin', this.id);
    }
    switch (method) {
      case 'plex.get': {
        if (!hasGrant(rec, 'plex:read')) throw new Error('permission_denied: plex:read');
        if (!plexPathAllowed(args[0])) throw new Error('That Plex path is not available to plugins');
        return d.plex.get(args[0], cleanParams(args[1])).then(function (mc) {
          return scrubToken(mc, [d.plex.token(), d.plex.serverToken && d.plex.serverToken()]);
        });
      }
      case 'plex.token':
        if (!hasGrant(rec, 'plex:token')) throw new Error('permission_denied: plex:token');
        return d.plex.token();
      // own keys only, so "constructor" isn't Object's and "__proto__" is stored as data
      case 'storage.get': {
        var all = d.storage.get(dataKey(this.id), {}) || {};
        var name = str(args[0], 64);
        return Object.prototype.hasOwnProperty.call(all, name) ? all[name] : undefined;
      }
      case 'storage.set': {
        var store = d.storage.get(dataKey(this.id), {}) || {};
        Object.defineProperty(store, str(args[0], 64), { value: args[1], enumerable: true, writable: true, configurable: true });
        if (JSON.stringify(store).length > LIMITS.storageBytes) throw new Error('Plugin storage is full');
        d.storage.set(dataKey(this.id), store);
        return true;
      }
      case 'toast':
        d.toast(str(args[0], 120));
        return true;
      case 'sheet': {
        // never over a player (a plugin may ask at any time, e.g. from its playback hook)
        if (PL.plugins && PL.plugins.playerOpen && PL.plugins.playerOpen()) throw new Error('Not while something is playing');
        var rows = sanitizeList(args[1], 20);
        d.sheet(str(args[0], 60), rows.map(function (r) {
          return { label: r.label, sub: r.value, action: function () { self.call('invoke', [r.id]).then(null, function () {}); } };
        }));
        return true;
      }
      case 'net.fetch': {
        var url = String(args[0] || '');
        if (!originAllowed(rec, url)) throw new Error('permission_denied: network ' + (originOf(url) || 'invalid address'));
        var o = args[1] || {};
        var method2 = /^(GET|POST|PUT|DELETE)$/.test(o.method) ? o.method : 'GET';
        var headers = {};
        Object.keys(o.headers || {}).forEach(function (k) {
          if (/^(content-type|accept|authorization|x-api-key)$/i.test(k)) headers[k] = String(o.headers[k]).slice(0, 2048);
        });
        return d.http(method2, url, { headers: headers, body: o.body == null ? null : String(o.body), timeout: 10000, text: true })
          .then(function (text) {
            text = String(text == null ? '' : text);
            if (text.length > LIMITS.fetchBytes) throw new Error('Response too large');
            return text;
          });
      }
      case 'service':
        if (!hasGrant(rec, 'service') || !d.service) throw new Error('permission_denied: service');
        return d.service(this.manifest.service, str(args[0], 40), args[1] || {});
      default:
        throw new Error('Unknown capability ' + method);
    }
  };

  // ---- Phase 1 adapter: an external plugin as a bundled-style definition ---------------------------

  // Screen models from a plugin: limited, plain data; functions arrive as ids and become closures.
  function sanitizeModel(raw, rec, rt) {
    if (!raw || typeof raw !== 'object' || ['shelves', 'grid', 'page'].indexOf(raw.type) === -1) return null;
    var toItems = function (list, max) {
      var s = sanitizeShelf({ title: 'x', items: (list || []).slice(0, max) }, rec);
      return s ? s.items : [];
    };
    var m = { type: raw.type, title: str(raw.title, 80) };
    if (raw.type === 'grid') m.items = toItems(raw.items, 500).map(function (it) { return itemFor(it, rt); });
    if (raw.type === 'page') {
      m.eyebrow = str(raw.eyebrow, 60);
      m.subtitle = str(raw.subtitle, 120);
      m.summary = str(raw.summary, 600);
      m.art = raw.art && typeof raw.art === 'object' ? (sanitizeImage(raw.art, rec) || {}).plex || null : null;
      m.actions = sanitizeList(raw.actions, 5).map(function (a) {
        return { label: a.label, icon: a.icon, run: function () { return invokeModel(rt, a.id); } };
      });
    }
    m.shelves = (Array.isArray(raw.shelves) ? raw.shelves : []).slice(0, 8).map(function (s) {
      var clean = sanitizeShelf(s, rec);
      return clean ? { title: clean.title, kind: clean.kind, items: clean.items.map(function (it) { return itemFor(it, rt); }) } : null;
    }).filter(Boolean);
    return m;
  }

  // An option that may answer with a new screen model.
  function invokeModel(rt, id, arg) {
    return rt.call('invoke', arg === undefined ? [id] : [id, arg]).then(function (v) { return sanitizeModel(v, rt.grant(), rt); });
  }

  // A sanitised plugin item as a card item for Plex Lite's components.
  function itemFor(it, rt) {
    return {
      ratingKey: it.ratingKey || 'plugin:' + rt.id + ':' + it.key,
      type: it.ratingKey ? 'movie' : 'plugin',
      title: it.title,
      year: it.subtitle,
      thumb: it.image ? (it.image.plex || it.image.url) : null,
      viewOffset: it.progress ? Math.round(it.progress * 1000) : 0,
      duration: it.progress ? 1000 : 0,
      onSelect: it.select ? function () { return invokeModel(rt, it.select); } : null,
    };
  }

  // A playback event as an external plugin gets it (onPlayback): the documented fields only.
  var PLAYBACK_EVENTS = ['play', 'pause', 'resume', 'stop', 'ended', 'buffering-start', 'buffering-end'];
  function sanitizePlayback(ev) {
    if (!ev || PLAYBACK_EVENTS.indexOf(ev.event) === -1) return null;
    var it = ev.item || {};
    var item = { type: str(it.type, 12), kind: typeof it.kind === 'string' ? str(it.kind, 12) : null, title: str(it.title, 200) };
    ['showTitle', 'contentRating', 'channel'].forEach(function (k) { if (typeof it[k] === 'string') item[k] = str(it[k], 200); });
    ['season', 'episode', 'year', 'durationMs'].forEach(function (k) { if (typeof it[k] === 'number' && isFinite(it[k])) item[k] = it[k]; });
    if (it.type === 'live') item.liveCategory = typeof it.liveCategory === 'string' ? str(it.liveCategory, 12) : null;
    item.genres = (Array.isArray(it.genres) ? it.genres : []).slice(0, 3).map(function (g) { return str(g, 40); }).filter(Boolean);
    item.isKids = it.isKids === true;
    return {
      event: ev.event, at: typeof ev.at === 'number' ? ev.at : Date.now(), item: item,
      positionMs: typeof ev.positionMs === 'number' && isFinite(ev.positionMs) ? ev.positionMs : null,
    };
  }

  function toDefinition(rt, deps) {
    var rec = function () { return rt.grant(); };
    var shelfItems = function (shelf) {
      if (!shelf) return null;
      return {
        title: shelf.title,
        kind: shelf.kind,
        items: shelf.items.map(function (it) { return itemFor(it, rt); }),
        // OK on an item: the plugin's own option (may open a screen model), else Plex details
        onSelect: function (item) {
          if (item.onSelect) {
            // the plugin's screen comes later: only over the screen the viewer chose it on, never over a player
            var still = PL.plugins && PL.plugins.lateGuard ? PL.plugins.lateGuard() : null;
            item.onSelect().then(function (m) {
              if (still && !still()) return;
              if (m && PL.screens && PL.screens.pluginScreen) PL.app.push(PL.screens.pluginScreen(m, { title: m.title }));
            }, function (e) { if (PL.toast) PL.toast(String((e && e.message) || e)); });
          } else if (/^\d+$/.test(String(item.ratingKey)) && PL.screens) {
            PL.app.push(PL.screens.details(item));
          }
        },
      };
    };
    var def = {
      id: rt.id,
      name: rt.manifest.title || rt.id,
      version: rt.manifest.version,
      apiVersion: API_VERSION,
      external: true,
      description: rt.manifest.description,
      searchRows: function (q) {
        return rt.call('searchRows', [str(q, 100)]).then(function (s) { return shelfItems(sanitizeShelf(s, rec())); });
      },
      shelfRows: function (section) {
        var sec = { key: section && section.key, type: section && section.type, title: section && section.title };
        return rt.call('shelfRows', [sec]).then(function (list) {
          return (Array.isArray(list) ? list : []).slice(0, 3).map(function (s) { return shelfItems(sanitizeShelf(s, rec())); })
            .filter(Boolean);
        });
      },
      actions: function (item) {
        var projected = hasGrant(rec(), 'plex:read') ? projectItem(item) : { type: item && item.type };
        return rt.call('actions', [projected]).then(function (list) {
          return sanitizeList(list, 4).map(function (a) {
            return { label: a.label, icon: a.icon, run: function () { return rt.call('invoke', [a.id, projected]); } };
          });
        });
      },
      settingsRows: function () {
        return rt.call('settingsRows', []).then(function (list) {
          return sanitizeList(list, 10).map(function (a) {
            return { label: a.label, value: a.value, action: function () { return rt.call('invoke', [a.id]); } };
          });
        });
      },
      // Tabs need the "tabs" grant; the list comes from the manifest so it's known without starting
      // the plugin (max 2 per plugin; the registry caps plugin tabs overall).
      tabs: function () {
        if (!hasGrant(rec(), 'tabs')) return [];
        return (rt.manifest.tabs || []).slice(0, 2);
      },
      screen: function (tabId) {
        if (!hasGrant(rec(), 'tabs')) return Promise.resolve(null);
        return rt.call('screen', [str(tabId, 40)]).then(function (m) { return sanitizeModel(m, rec(), rt); });
      },
    };
    // Playback events only for plugins that ask for them ("playback") and were allowed to: the
    // registry then never wakes the others' frames while something plays.
    if ((rt.manifest.permissions || []).indexOf('playback') !== -1) {
      def.onPlayback = function (event) {
        if (!hasGrant(rec(), 'playback')) return null;
        var clean = sanitizePlayback(event);
        return clean ? rt.queuePlayback(clean) : null;
      };
    }
    if (deps && deps.onDefinition) deps.onDefinition(def);
    return def;
  }

  // ---- Browser glue: frames, consent, loaders -----------------------------------------------------

  // A hidden sandboxed iframe; onMessage only receives messages from this frame.
  function createIframe(srcdoc, onMessage) {
    var holder = document.getElementById('plugin-frames');
    if (!holder) {
      holder = document.createElement('div');
      holder.id = 'plugin-frames';
      holder.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden';
      document.body.appendChild(holder);
    }
    var iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.style.cssText = 'width:0;height:0;border:0';
    // The web build: the page's Content-Security-Policy (no inline scripts) would also apply to a
    // srcdoc frame, so the frame is a static page with its own policy (web/plugin-frame.html) that
    // writes this document into itself when the app sends it.
    var viaPage = PL.isWeb;
    var listener = function (e) {
      if (e.source !== iframe.contentWindow) return;
      if (viaPage && e.data && e.data.plFrameReady === 1) {
        viaPage = false;
        iframe.contentWindow.postMessage({ plFrameDoc: srcdoc }, '*');
        return;
      }
      onMessage(e.data);
    };
    window.addEventListener('message', listener);
    if (viaPage) iframe.src = 'web/plugin-frame.html';
    else iframe.srcdoc = srcdoc;
    holder.appendChild(iframe);
    return {
      post: function (m) { if (iframe.contentWindow) iframe.contentWindow.postMessage(m, '*'); },
      destroy: function () {
        window.removeEventListener('message', listener);
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      },
    };
  }

  // "Hello Shelf wants to: …" — resolves true (allow) or false (don't allow).
  host.consent = function (manifest, perms) {
    return new Promise(function (resolve) {
      var done = false;
      var finish = function (v) {
        if (done) return;
        done = true;
        resolve(v);
      };
      var rows = perms.map(function (p) {
        return { label: p.text, sub: p.risk === 'high' ? 'Sensitive' : '', action: function () {} };
      });
      PL.app.push(PL.screens.sheet([
        { heading: (manifest.title || manifest.id) + ' ' + (manifest.version || '') + ' wants to', rows: rows },
        { heading: '', rows: [
          { label: 'Allow', action: function () { PL.app.pop(); finish(true); } },
          { label: 'Don\'t allow', action: function () { PL.app.pop(); finish(false); } },
        ] },
      ], { closeOnSelect: false, focus: perms.length }));
    });
  };

  host.runtimes = {};
  host.definitions = {};
  host.pending = [];

  function liveFrames() {
    return Object.keys(host.runtimes).map(function (k) { return host.runtimes[k]; }).filter(function (r) { return r.frame; });
  }

  // Keeps at most LIMITS.maxActiveFrames plugin frames alive (least recently used are unloaded).
  function makeRoom(starting) {
    var live = liveFrames().filter(function (r) { return r !== starting; });
    live.sort(function (a, b) { return a.lastUsed - b.lastUsed; });
    while (live.length >= LIMITS.maxActiveFrames) live.shift().stop();
  }

  // opts: {sdkSource, callService(svc, method, params), createFrame?}
  host.init = function (opts) {
    host.opts = opts || {};
    host.grants = host.grants || new Grants(PL.storage);
  };

  // bundle: {manifest, source, hash} — an installed plugin (see js/plugin-store.js). Replaces any
  // previous runtime for the same id (updates). Activates at once if its grants are complete,
  // otherwise it waits in host.pending until the user connects it (consent).
  host.addRuntime = function (bundle) {
    var m = bundle.manifest;
    var opts = host.opts || {};
    var taken = m && m.id ? reserved(m) : null;
    if (!m || !m.id || m.apiVersion > API_VERSION || parsePermissions(m).errors.length || taken) {
      PL.warn('plugin skipped', m && m.id, taken || 'invalid manifest or newer API');
      return null;
    }
    host.removeRuntime(m.id, true);
    var rt = new Runtime(bundle, {
      grants: host.grants,
      sdkSource: opts.sdkSource,
      plex: {
        get: PL.plex.get,
        token: function () { return PL.plex.token; },
        serverToken: function () { return PL.plex.server && PL.plex.server.token; },
      },
      storage: PL.storage,
      toast: PL.toast,
      http: PL.http,
      service: opts.callService ? function (svc, method, params) { return opts.callService(svc, method, params); } : null,
      sheet: function (heading, rows) { PL.app.push(PL.screens.sheet([{ heading: heading, rows: rows }])); },
      beforeStart: makeRoom,
      createFrame: opts.createFrame,
    });
    host.runtimes[m.id] = rt;
    var rec = host.grants.get(m.id);
    var missing = host.grants.missing(m.id, m, bundle.hash);
    if (rec && !rec.denied && !missing.length) return host.activate(m.id);
    if (host.pending.indexOf(m.id) === -1) host.pending.push(m.id);
    return null;
  };

  // keepGrants: an update replaces the code but keeps the user's grants (re-checked on activation)
  // and its data; otherwise both go.
  host.removeRuntime = function (id, keepGrants) {
    var rt = host.runtimes[id];
    if (rt) {
      rt.removed = true;
      rt.stop();
    }
    delete host.runtimes[id];
    // only what the host registered: never a bundled plugin of the same id
    if (host.definitions[id] && PL.plugins && PL.plugins.unregister) PL.plugins.unregister(id);
    delete host.definitions[id];
    host.pending = host.pending.filter(function (p) { return p !== id; });
    if (keepGrants) return;
    if (host.grants) host.grants.remove(id);
    PL.storage.del(dataKey(id));
  };

  host.start = function (bundles, opts) {
    host.init(opts);
    (bundles || []).forEach(function (b) { host.addRuntime(b); });
    return Promise.resolve(host.list());
  };

  host.activate = function (id) {
    var rt = host.runtimes[id];
    var def = toDefinition(rt, null);
    host.definitions[id] = def;
    if (PL.plugins && PL.plugins.register) {
      try { PL.plugins.register(def); } catch (e) { PL.warn('plugin register failed', id, e && e.message); }
    }
    return def;
  };

  // Asks the user (first enable, or an update adding permissions), then activates.
  host.enable = function (id) {
    var rt = host.runtimes[id];
    if (!rt) return Promise.reject(new Error('No such plugin'));
    var m = rt.manifest;
    var missing = host.grants.missing(id, m, rt.hash);
    var ask = missing.length ? host.consent(m, missing) : Promise.resolve(true);
    return ask.then(function (ok) {
      var prev = host.grants.get(id) || { granted: [], origins: [] };
      if (!ok) {
        host.grants.set(id, { version: m.version, hash: rt.hash, granted: prev.granted || [], origins: prev.origins || [], denied: true });
        return null;
      }
      var granted = parsePermissions(m).list.map(function (p) { return p.id; });
      host.grants.set(id, { version: m.version, hash: rt.hash, granted: granted, origins: prev.origins || [], denied: false });
      if (granted.indexOf('plex:token') !== -1 && PL.log) PL.log('Plex sign-in granted to plugin', id);
      host.pending = host.pending.filter(function (p) { return p !== id; });
      return host.activate(id);
    });
  };

  // An address the user typed for a "network:user" plugin (e.g. their Overseerr server).
  host.allowOrigin = function (id, url) {
    var rec = host.grants.get(id);
    var o = originOf(url);
    if (!rec || !o || rec.granted.indexOf('network:user') === -1) return false;
    if ((rec.origins || []).indexOf(o) === -1) rec.origins = (rec.origins || []).concat([o]);
    host.grants.set(id, rec);
    return true;
  };

  // Turns a plugin off and revokes everything it was granted (it asks again if re-enabled).
  host.revoke = function (id) {
    var rt = host.runtimes[id];
    if (rt) { rt.stop(); rt.disabled = false; rt.failures = 0; rt.tokenLogged = false; }
    delete host.definitions[id];
    if (PL.plugins && PL.plugins.unregister) PL.plugins.unregister(id);
    if (host.grants) host.grants.remove(id);
    if (host.pending.indexOf(id) === -1) host.pending.push(id);
    if (PL.log) PL.log('plugin access revoked', id);
  };
  host.disable = host.revoke;

  // Plugins that hold the Plex sign-in (shown in Settings → Plugins).
  host.tokenHolders = function () {
    return Object.keys(host.runtimes).filter(function (id) { return hasGrant(host.grants && host.grants.get(id), 'plex:token'); });
  };

  host.list = function () {
    return Object.keys(host.runtimes).map(function (id) {
      var rt = host.runtimes[id];
      var rec = host.grants && host.grants.get(id);
      return {
        id: id, title: rt.manifest.title, version: rt.manifest.version, description: rt.manifest.description,
        active: !!host.definitions[id], disabled: rt.disabled,
        permissions: parsePermissions(rt.manifest).list,
        granted: rec && !rec.denied ? rec.granted.slice() : [],
        holdsToken: hasGrant(rec, 'plex:token'),
      };
    });
  };

  // The SDK is not loaded into the app page; its source is inlined into each plugin frame.
  // A local file: file:// requests report status 0 even when they succeed.
  function readOwnFile(path) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open('GET', path, true);
      x.onload = function () {
        if ((x.status === 200 || x.status === 0) && x.responseText) resolve(x.responseText);
        else reject(new Error('Cannot read ' + path));
      };
      x.onerror = function () { reject(new Error('Cannot read ' + path)); };
      x.send();
    });
  }
  host.readOwnFile = readOwnFile;

  // Luna call from the app page (PalmServiceBridge). onUpdate(reply) -> true when the call is done
  // (for services that answer several times, e.g. Homebrew Channel's install progress).
  host.luna = function (uri, params, timeoutMs, onUpdate) {
    return new Promise(function (resolve, reject) {
      if (typeof PalmServiceBridge === 'undefined') { reject(new Error('Not on the TV')); return; }
      var bridge = new PalmServiceBridge();
      var done = false;
      var finish = function (fn, v) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        host.bridges.splice(host.bridges.indexOf(bridge), 1);
        if (onUpdate) { try { bridge.cancel(); } catch (e) { /* already closed */ } } // ends a subscription
        fn(v);
      };
      var timer = setTimeout(function () { finish(reject, new Error('No answer from ' + uri)); }, timeoutMs || 8000);
      host.bridges = (host.bridges || []).concat([bridge]); // keep a reference until it answers
      bridge.onservicecallback = function (msg) {
        var r;
        try { r = JSON.parse(msg); } catch (e) { r = { returnValue: false, errorText: 'Bad reply' }; }
        if (r.returnValue === false) { finish(reject, new Error(r.errorText || 'Service error')); return; }
        if (!onUpdate || onUpdate(r)) finish(resolve, r);
      };
      bridge.call(uri, JSON.stringify(params || {}));
    });
  };

  // Starts the host with the plugins installed from the catalogue (js/plugin-store.js). Never rejects.
  host.autoStart = function () {
    if (!PL.pluginStore) return Promise.resolve([]);
    host.booted = readOwnFile('js/plugin-sdk.js').then(function (sdk) {
      return host.start(PL.pluginStore.installedBundles(), {
        sdkSource: sdk,
        callService: function (svc, method, params) {
          if (!svc) return Promise.reject(new Error('This plugin has no service'));
          return host.luna('luna://' + svc + '/' + method, params, 25000);
        },
      });
    }).then(null, function (e) {
      PL.warn('plugin host', e && e.message);
      return [];
    });
    return host.booted;
  };

  // Internals for tests.
  host._internals = {
    API_VERSION: API_VERSION, originOf: originOf, parsePermissions: parsePermissions, Grants: Grants, hasGrant: hasGrant,
    originAllowed: originAllowed, projectItem: projectItem, sanitizeShelf: sanitizeShelf, sanitizeList: sanitizeList,
    plexPathAllowed: plexPathAllowed, cleanParams: cleanParams, scrubToken: scrubToken, Rpc: Rpc, Runtime: Runtime,
    sanitizeModel: sanitizeModel, sanitizePlayback: sanitizePlayback,
    buildSrcdoc: buildSrcdoc, toDefinition: toDefinition, dataKey: dataKey,
  };
})();
