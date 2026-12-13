// Tests for the live player's controls (js/screens/live-osd.js) on the real player with a fake Plex:
// Back during "Tuning…" leaves at once, OK after a failed tune tries again, the banner offers the
// channel the last player was on, and the status line steps aside for the mini guide. Mocked timers
// (a 9 s tune costs nothing). Invented channels.
//   node --test test/livetv-osd.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { domEnv } from './fixtures/mini-dom.mjs';

const FILES = ['js/plex.js', 'js/logos.js', 'js/player-logic.js', 'js/screens/player.js',
  'js/livetv-logic.js', 'js/livetv-browse.js', 'js/livetv-data.js', 'js/screens/live-osd.js'];
const T0 = Date.UTC(2026, 0, 5, 18, 0, 0);
const TUNE_MS = 9000;
const chans = [1, 2, 3, 4].map((i) => ({ identifier: 'c' + i, id: i, vcn: String(i), title: 'Ch ' + i, thumb: null }));

const flush = () => new Promise((r) => setImmediate(r));
async function run(t, ms) {
  for (let i = 0; i < ms; i += 50) {
    t.mock.timers.tick(50);
    await flush();
  }
}

function tuneReply(id) {
  return {
    MediaSubscription: [{
      MediaGrabOperation: [{ Metadata: { key: '/livetv/sessions/x/' + id, ratingKey: 'r' + id, Media: [{ uuid: 'grab-' + id, Part: [{ key: '/livetv/sessions/u/' + id + '/index.m3u8' }] }] } }],
      Timeline: { Metadata: [{ title: 'Tuned on ' + id }] },
    }],
  };
}

// The player in a fake DOM; Plex tunes in TUNE_MS unless E.failTune names the channel.
function stage(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: T0 });
  const E = domEnv(FILES);
  const { PL, document } = E;
  E.win.crypto = globalThis.crypto;
  E.win.performance = globalThis.performance;
  const NP = Object.getPrototypeOf(document.createElement('div'));
  NP.replaceChild = function (a, b) { this.insertBefore(a, b); this.removeChild(b); return b; };
  const create = document.createElement;
  document.createElement = (tag) => {
    const n = create(tag);
    if (String(tag).toLowerCase() === 'video') {
      Object.assign(n, { paused: true, currentTime: 0, duration: NaN, seekable: { length: 0 } });
      n.play = () => { n.paused = false; return Promise.resolve(); };
      n.pause = () => { n.paused = true; };
      n.load = () => {};
    }
    return n;
  };
  PL.log = () => {};
  PL.warn = () => {};
  PL.toast = () => {};
  PL.plex.server = { uri: 'http://srv', token: 't', machineId: 'm' };
  PL.plex.clientId = 'c';
  E.tunes = [];
  E.failTune = null;
  PL.plex.request = (m, path) => {
    const tune = /\/channels\/([^/]+)\/tune$/.exec(path);
    if (tune) {
      E.tunes.push(tune[1]);
      if (tune[1] === E.failTune) return Promise.reject(Object.assign(new Error('Tuner unavailable'), { status: 500 }));
      return new Promise((r) => setTimeout(() => r(tuneReply(tune[1])), TUNE_MS));
    }
    if (/decision/.test(path)) return Promise.resolve({ Metadata: [{ Media: [{ Part: [{ decision: 'transcode' }] }] }] });
    return Promise.resolve({});
  };
  PL.plex.get = (path, params) => PL.plex.request('GET', path, params);
  PL.plex.timeline = (p) => PL.plex.request('GET', '/:/timeline', p);
  PL.app = {
    stack: [], backdrop: { set() {} },
    top() { return this.stack[this.stack.length - 1]; },
    pop() { const s = this.stack.pop(); if (s && s.destroy) s.destroy(); return true; },
    push(s) { this.stack.push(s); if (s.show) s.show(); },
  };
  E.open = (i, list = chans) => {
    const p = PL.screens.player(null, { live: { dvrKey: 'd', channel: list[i], channels: list, index: i, label: 'Favourites' } });
    PL.app.push(p);
    return p;
  };
  E.K = PL.KEY;
  return E;
}

const open = (E, p) => E.PL.app.stack.includes(p);
// the fake <video> plays nothing: tell the player the stream started
async function started(t, p) {
  await run(t, 2 * TUNE_MS);
  p.video.paused = false;
  (p.video.listeners.playing || []).forEach((fn) => fn({ type: 'playing' }));
}

test('live controls: Back while "Tuning…" leaves at once, from the banner or its icons', async (t) => {
  const E = stage(t);
  const a = E.open(0);
  await run(t, 500);
  assert.equal(a.state, 'loading');
  assert.equal(a.liveOsd.view, 'banner');
  a.key(E.K.BACK);
  assert.equal(open(E, a), false, 'one Back leaves');
  const b = E.open(1);
  await run(t, 500);
  b.key(E.K.UP); // to the icons
  assert.equal(b.liveOsd.zone, 'icons');
  b.key(E.K.BACK);
  assert.equal(open(E, b), false);
  // playing: Back hides the banner first, as before
  const c = E.open(2);
  await started(t, c);
  assert.equal(c.state, 'playing');
  c.liveOsd.showBanner();
  c.key(E.K.BACK);
  assert.equal(c.liveOsd.view, 'none');
  assert.equal(open(E, c), true);
  c.exit();
});

test('live controls: after a failed tune OK tries the channel again', async (t) => {
  const E = stage(t);
  E.failTune = 'c1';
  const p = E.open(0);
  await run(t, 20000);
  assert.equal(p.state, 'error');
  assert.equal(p.liveOsd.hintOk.style.display, '');
  assert.equal(p.liveOsd.hintOk.lastChild.textContent, 'Try again');
  const before = E.tunes.length;
  E.failTune = null;
  p.key(E.K.ENTER);
  assert.equal(p.state, 'loading');
  await started(t, p);
  assert.equal(E.tunes.length, before + 1);
  assert.equal(p.state, 'playing');
  assert.equal(p.live.channel.identifier, 'c1');
  assert.equal(p.liveOsd.hintOk.lastChild.textContent, 'Pause');
  p.exit();
});

test('live controls: the banner offers the channel the last player was on, and Red tunes it', async (t) => {
  const E = stage(t);
  const G = E.PL.liveGuide;
  G.channels = chans.map((c) => Object.assign({ name: c.title }, c));
  const favs = chans.slice(0, 2);
  // the player sets it on the way out (js/screens/player.js stop()); here by hand
  G.lastChannel = chans[3];
  const p = E.open(0, favs);
  await run(t, 2 * TUNE_MS);
  const icons = () => p.liveOsd.icons.map((x) => x.id);
  assert.ok(icons().includes('last'), 'icons: ' + icons());
  assert.equal(p.liveOsd.lastChannel().identifier, 'c4');
  p.key(E.K.RED);
  await run(t, 2 * TUNE_MS);
  assert.equal(p.live.channel.identifier, 'c4');
  // c4 isn't a favourite: CH+/CH− and the mini guide go through All channels from here
  assert.equal(p.live.channels.length, 4);
  assert.equal(p.live.label, 'All channels');
  // and within the player, its own last channel
  assert.equal(p.liveOsd.lastChannel().identifier, 'c1');
  // the last player's channel is the one on now: nothing to go back to
  G.lastChannel = chans[2];
  const q = E.open(2);
  await run(t, 2 * TUNE_MS);
  assert.equal(q.liveOsd.lastChannel(), null);
  q.exit();
  p.exit();
});

test('live controls: the status line steps aside while the mini guide is open', async (t) => {
  const E = stage(t);
  E.failTune = 'c1';
  const p = E.open(0);
  await run(t, 20000);
  assert.equal(p.state, 'error');
  const cls = () => p.el.classList.contains('live-guide-open');
  assert.equal(cls(), false);
  p.key(E.K.DOWN);
  assert.equal(p.liveOsd.view, 'guide');
  assert.equal(cls(), true);
  p.key(E.K.BACK);
  assert.equal(p.liveOsd.view, 'banner');
  assert.equal(cls(), false);
  p.exit();
});
