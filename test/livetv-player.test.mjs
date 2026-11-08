// Tests for the TV live player (js/screens/player.js with js/screens/live-osd.js) against a fake Plex
// with one tuner: tunes never overlap (zapping, or Back during "Tuning…" and another channel), an
// error releases the tuner and the banner says so, and the banner doesn't name a programme from the
// guide hours that have run out. Mocked timers, so a real 9 s tune costs nothing. Invented channels.
//   node --test test/livetv-player.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { domEnv } from './fixtures/mini-dom.mjs';

const FILES = ['js/plex.js', 'js/logos.js', 'js/player-logic.js', 'js/screens/player.js',
  'js/livetv-logic.js', 'js/livetv-browse.js', 'js/livetv-data.js', 'js/screens/live-osd.js'];
const T0 = Date.UTC(2026, 0, 5, 18, 0, 0); // on the half hour
const T0S = T0 / 1000;
const TUNE_MS = 9000; // the fastest real tune
const chans = [1, 2, 3].map((i) => ({ identifier: 'c' + i, id: i, vcn: String(i), title: 'Ch ' + i, thumb: null }));
const spec = (i) => ({ dvrKey: 'd', channel: chans[i], channels: chans, index: i, label: 'All' });

const flush = () => new Promise((r) => setImmediate(r));
// Moves the mocked clock on in small steps, letting promise chains run between them.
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

// The player's world: a fake DOM, a <video> that loads nothing, and Plex answered by E.handler.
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
  E.handler = () => Promise.resolve({});
  PL.plex.request = (method, path, params) => E.handler(method, path, params || {});
  PL.plex.get = (path, params) => PL.plex.request('GET', path, params);
  PL.plex.timeline = (p) => PL.plex.request('GET', '/:/timeline', p);
  PL.app = {
    stack: [], backdrop: { set() {} },
    top() { return this.stack[this.stack.length - 1]; },
    pop() { const s = this.stack.pop(); if (s && s.destroy) s.destroy(); return true; },
    push(s) { this.stack.push(s); if (s.show) s.show(); },
  };
  E.open = (i) => { const p = PL.screens.player(null, { live: spec(i) }); PL.app.push(p); return p; };
  return E;
}

// One tuner, as the server has: from a tune's POST until its grab is released, nobody else gets it.
// hang: channels whose tune never answers.
function oneTuner(E, hang = []) {
  const s = { log: [], holder: null, overlaps: [] };
  const at = () => Date.now() - T0;
  E.handler = (m, path) => {
    const tune = /\/channels\/([^/]+)\/tune$/.exec(path);
    if (tune) {
      const ch = tune[1];
      if (s.holder) s.overlaps.push(ch + ' tuned while ' + s.holder + ' held the tuner');
      s.holder = ch;
      s.log.push({ ev: 'tune', ch, at: at() });
      if (hang.includes(ch)) return new Promise(() => {});
      return new Promise((r) => setTimeout(() => { s.log.push({ ev: 'tuned', ch, at: at() }); r(tuneReply(ch)); }, TUNE_MS));
    }
    const grab = /\/transcode\/sessions\/grab-(\w+)$/.exec(path);
    if (m === 'DELETE' && grab) {
      s.log.push({ ev: 'release', ch: grab[1], at: at() });
      if (s.holder === grab[1]) s.holder = null;
    }
    if (/decision/.test(path)) return Promise.resolve({ Metadata: [{ Media: [{ Part: [{ decision: 'transcode' }] }] }] });
    return Promise.resolve({});
  };
  s.tunes = () => s.log.filter((x) => x.ev === 'tune');
  s.when = (ev, ch) => (s.log.find((x) => x.ev === ev && x.ch === ch) || {}).at;
  return s;
}

const pill = (p) => p.liveOsd.eyebrow.childNodes[0].textContent;

test('live player: zapping during a tune waits for it, and tunes only the last channel picked', async (t) => {
  const E = stage(t);
  const tuner = oneTuner(E);
  const p = E.open(0);
  await run(t, 1000);
  p.tuneChannel(chans[1], 0);
  await run(t, 500);
  p.tuneChannel(chans[2], 0);
  await run(t, 3 * TUNE_MS);
  assert.deepEqual(tuner.overlaps, []);
  assert.deepEqual(tuner.tunes().map((x) => x.ch), ['c1', 'c3']);
  assert.ok(tuner.when('tune', 'c3') >= tuner.when('release', 'c1'));
  assert.equal(p.live.channel.identifier, 'c3');
  assert.equal(p.liveUuid, 'grab-c3');
  p.exit();
});

test('live player: Back during "Tuning…" and another channel waits for the old tune and its release', async (t) => {
  const E = stage(t);
  const tuner = oneTuner(E);
  const a = E.open(0);
  await run(t, 100);
  a.exit();
  const b = E.open(1);
  await run(t, 3 * TUNE_MS);
  assert.deepEqual(tuner.overlaps, []);
  assert.ok(tuner.when('release', 'c1') >= TUNE_MS);
  assert.ok(tuner.when('tune', 'c2') >= tuner.when('release', 'c1'));
  assert.equal(b.liveUuid, 'grab-c2');
  b.exit();
});

test('live player: a tune that never answers holds the next one back only so long', async (t) => {
  const E = stage(t);
  const tuner = oneTuner(E, ['c1']);
  const a = E.open(0);
  await run(t, 100);
  a.exit();
  E.open(1);
  await run(t, 50000);
  const at = tuner.when('tune', 'c2');
  // longer than the slowest real tune (14 s), shorter than the tune request's own 45 s timeout
  assert.ok(at > 14000 && at < 45000, 'c2 tuned at ' + at);
});

test('live player: an error after a good tune releases the tuner and the banner says so', async (t) => {
  const E = stage(t);
  const tuner = oneTuner(E);
  const base = E.handler;
  E.handler = (m, path, params) => (/decision/.test(path)
    ? Promise.reject(Object.assign(new Error('Transcoder failed'), { status: 500 }))
    : base(m, path, params));
  const p = E.open(0);
  await run(t, TUNE_MS + 500);
  assert.equal(p.state, 'error');
  assert.equal(p.liveUuid, null);
  assert.ok(tuner.when('release', 'c1') >= TUNE_MS);
  assert.equal(pill(p), 'NO SIGNAL');
  // the stream ending is an error too
  E.handler = base;
  p.tuneChannel(chans[1], 0);
  await run(t, TUNE_MS + 500);
  assert.equal(p.liveUuid, 'grab-c2');
  p.onEnded();
  assert.equal(p.liveUuid, null);
  assert.equal(pill(p), 'NO SIGNAL');
  assert.deepEqual(tuner.overlaps, []);
  p.exit();
});

test('live player: the banner asks the guide again once its hours run out, never showing the tune-time title', async (t) => {
  const E = stage(t);
  const { PL } = E;
  const G = PL.liveGuide;
  const grids = [];
  E.handler = (m, path, params) => {
    if (/\/tune$/.test(path)) return Promise.resolve(tuneReply(path.split('/')[5]));
    if (/decision/.test(path)) return Promise.resolve({ Metadata: [{ Media: [{ Part: [{ decision: 'transcode' }] }] }] });
    if (/\/grid$/.test(path)) {
      grids.push(params);
      const b = T0S + 4 * 3600 - 600;
      return new Promise((r) => setTimeout(() => r({
        Metadata: [{ type: 'movie', title: 'Late film', Media: [{ channelIdentifier: 'c1', beginsAt: b, endsAt: b + 7200 }] }],
      }), 1000));
    }
    return Promise.resolve({});
  };
  // the guide as the Live TV tab left it: hours from 18:00, c1 known, c2 without guide data
  G.src = { dvrKey: 'd', provider: 'epg' };
  G.base = T0S;
  G.airings = { c1: [{ b: T0S - 600, e: T0S + 3600, title: 'Evening news' }] };
  G.blocks = { 0: { at: T0 } };
  const p = E.open(0);
  await run(t, 200);
  const title = () => p.liveOsd.title.textContent;
  assert.equal(title(), 'Evening news');
  assert.equal(grids.length, 0);
  // four hours later: the loaded hours have run out
  t.mock.timers.setTime(T0 + 4 * 3600 * 1000);
  p.liveOsd.hide();
  p.showOsd();
  assert.equal(title(), 'Ch 1'); // not "Tuned on c1", which ended hours ago
  await run(t, 1500);
  assert.equal(grids.length, 1);
  assert.equal(title(), 'Late film');
  p.exit();
});

test('live player: a channel the guide knows nothing about keeps the title the tuner gave', async (t) => {
  const E = stage(t);
  const G = E.PL.liveGuide;
  E.handler = (m, path) => (/\/tune$/.test(path) ? Promise.resolve(tuneReply(path.split('/')[5])) : Promise.resolve({}));
  G.src = { dvrKey: 'd', provider: 'epg' };
  G.base = T0S;
  G.airings = { c1: [{ b: T0S - 600, e: T0S + 3600, title: 'Evening news' }] };
  G.blocks = { 0: { at: T0 } };
  const p = E.open(1);
  await run(t, 200);
  assert.equal(p.liveOsd.title.textContent, 'Tuned on c2');
  p.exit();
});
