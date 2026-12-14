// Tests for the player fixes of the 2026-12-13 UX round (notes/review-ux-2026-12-13-plan.md, batch P),
// on the real js/screens/player.js with a fake DOM, a fake <video> and a fake Plex. Mocked timers.
// Invented titles and channels.
//   node --test test/player-ux.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { domEnv } from './fixtures/mini-dom.mjs';

const FILES = ['js/plex.js', 'js/logos.js', 'js/player-logic.js', 'js/screens/player.js',
  'js/livetv-logic.js', 'js/livetv-browse.js', 'js/livetv-data.js', 'js/screens/live-osd.js'];

const flush = () => new Promise((r) => setImmediate(r));
async function run(t, ms) {
  for (let i = 0; i < ms; i += 50) {
    t.mock.timers.tick(50);
    await flush();
  }
}

const audio = (id, lang, selected) => ({ id, streamType: 2, languageCode: lang, language: lang, codec: 'aac', selected });
const sub = (id, lang, extra) => ({ id, streamType: 3, languageCode: lang, language: lang, codec: 'srt', ...extra });
const media = (part, streams) => [{ Part: [{ id: part, key: '/library/parts/' + part + '/file.mkv', Stream: streams }] }];
const credits = (ms) => [{ type: 'credits', startTimeOffset: ms, endTimeOffset: ms + 20000, final: true }];
const ITEMS = {
  11: { ratingKey: '11', type: 'episode', title: 'One', grandparentRatingKey: '1', parentRatingKey: '2', parentIndex: 1, index: 1,
    duration: 100000, Marker: credits(80000), Media: media(110, [audio(101, 'eng', true), audio(102, 'jpn'), sub(103, 'eng', { key: '/library/streams/103' })]) },
  12: { ratingKey: '12', type: 'episode', title: 'Two', grandparentRatingKey: '1', parentRatingKey: '2', parentIndex: 1, index: 2,
    duration: 100000, viewOffset: 30000, Marker: credits(80000), Media: media(120, [audio(201, 'eng', true), audio(202, 'jpn'), sub(203, 'eng')]) },
  21: { ratingKey: '21', type: 'movie', title: 'Film', duration: 100000, Marker: credits(80000), Media: media(210, [audio(211, 'eng', true)]) },
};

// The player's world. E.calls: every request [method, path, params]; E.queue: what POST /playQueues
// answers with.
function stage(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 0 });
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
      Object.assign(n, { paused: true, currentTime: 0, duration: NaN, seeking: false, seekable: { length: 0 } });
      n.play = () => { n.paused = false; return Promise.resolve(); };
      n.pause = () => { if (!n.paused) { n.paused = true; n.dispatch('pause'); } };
      n.load = () => {};
    }
    return n;
  };
  E.toasts = [];
  PL.log = () => {};
  PL.warn = () => {};
  PL.toast = (m) => E.toasts.push(m);
  PL.http = () => Promise.resolve('');
  PL.plex.server = { uri: 'http://srv', token: 't', machineId: 'm' };
  PL.plex.clientId = 'c';
  E.calls = [];
  E.queue = ['11', '12'];
  E.handler = (m, path) => {
    const meta = /^\/library\/metadata\/(\d+)$/.exec(path);
    if (meta) return Promise.resolve({ Metadata: [structuredClone(ITEMS[meta[1]])] });
    if (/decision$/.test(path)) return Promise.resolve({ Metadata: [{ Media: [{ Part: [{ decision: 'directplay', key: '/f.mkv' }] }] }] });
    if (m === 'POST' && path === '/playQueues') return Promise.resolve({ Metadata: E.queue.map((k) => structuredClone(ITEMS[k])) });
    return Promise.resolve({});
  };
  PL.plex.request = (method, path, params) => { E.calls.push([method, path, params || {}]); return E.handler(method, path, params || {}); };
  PL.plex.get = (path, params) => PL.plex.request('GET', path, params);
  PL.app = {
    stack: [], backdrop: { set() {} },
    top() { return this.stack[this.stack.length - 1]; },
    pop() { const s = this.stack.pop(); if (s && s.destroy) s.destroy(); return true; },
    push(s) { this.stack.push(s); if (s.show) s.show(); },
  };
  E.open = (rk, opts) => { const p = PL.screens.player({ ratingKey: rk }, opts); PL.app.push(p); return p; };
  // the video plays from `sec` (as after a start or a seek)
  E.playing = (p, sec) => { p.video.currentTime = sec; p.video.paused = false; p.video.dispatch('playing'); };
  E.at = (p, sec) => { p.video.currentTime = sec; p.video.dispatch('timeupdate'); };
  E.timelines = () => E.calls.filter((c) => c[1] === '/:/timeline').map((c) => c[2].state + '@' + c[2].time);
  E.decisions = () => E.calls.filter((c) => /decision$/.test(c[1])).map((c) => c[2].path.split('/').pop() + '@' + (c[2].offset || 0));
  E.key = (p, code) => p.key(code, { type: 'keydown' }) && p.keyUp(code);
  return E;
}

test('player: Up Next waits while paused or under a menu, and counts on once the video plays', async (t) => {
  const E = stage(t);
  const p = E.open('11');
  await run(t, 200);
  E.playing(p, 79);
  E.at(p, 80);
  assert.equal(p.upnextNext.ratingKey, '12', 'the end card is up at the credits');
  p.togglePause(false);
  await run(t, 1000);
  let paints = 0;
  const paint = p.paintCta;
  p.paintCta = function () { paints++; return paint.apply(this, arguments); };
  await run(t, 14000);
  assert.equal(paints, 0, 'waiting: no repaint every 250 ms');
  p.paintCta = paint;
  assert.equal(p.full.ratingKey, '11', 'paused: still on the first episode');
  assert.equal(p.ecCount.textContent, 'in 9');
  assert.equal(p.ecLine.style.transform, 'scaleX(0.9)', 'the line stops where the count is');
  E.playing(p, 80);
  await run(t, 3000);
  assert.equal(p.ecCount.textContent, 'in 7');
  assert.equal(p.ecLine.style.transitionDuration, '9s', 'and runs out with it from there');
  p.openMenu('subtitles');
  await run(t, 15000);
  assert.equal(p.full.ratingKey, '11', 'under the Subtitles menu: still waiting');
  assert.equal(p.ecLine.style.transitionDuration, '', 'stopped, not gliding');
  p.closeMenu();
  await run(t, 7000);
  assert.equal(p.item.ratingKey, '12', 'then the next episode plays');
  p.exit();
});

test('player: Up Next starts the next episode from its own resume point (D5)', async (t) => {
  const E = stage(t);
  const p = E.open('11');
  await run(t, 200);
  E.playing(p, 79);
  E.at(p, 80);
  await run(t, 11000);
  assert.deepEqual(E.decisions(), ['11@0', '12@25'], 'Two resumes 5 s before its 0:30');
  p.exit();
});

test('player: a finished title: one report at the full length, then a scrobble only if the server didn\'t count it', async (t) => {
  const E = stage(t);
  const scrobbles = () => E.calls.filter((c) => c[1] === '/:/scrobble').map((c) => c[2].key);
  const p = E.open('21');
  await run(t, 200);
  E.playing(p, 82); // 82 %: in the marked credits, under 90 %
  E.calls.length = 0;
  p.exit();
  assert.deepEqual(E.timelines(), ['stopped@100000'], 'no resume point at the credits');
  assert.deepEqual(scrobbles(), [], 'not at once: the server may count it from the report');
  await run(t, 2000);
  assert.deepEqual(scrobbles(), ['21'], 'its play count didn\'t move: marked watched');

  // Skip Credits on the film, the server counting it this time: no scrobble (no second count)
  const q = E.open('21');
  await run(t, 200);
  E.playing(q, 79);
  E.at(q, 80);
  E.calls.length = 0;
  const handler = E.handler;
  E.handler = (m, path, params) => handler(m, path, params).then((r) => {
    if (path === '/library/metadata/21') r.Metadata[0].viewCount = (r.Metadata[0].viewCount || 0) + 1;
    return r;
  });
  assert.equal(q.pressCta(), true);
  assert.deepEqual(E.timelines(), ['stopped@100000']);
  assert.equal(q.state, 'stopped');
  await run(t, 2000);
  assert.deepEqual(scrobbles(), []);
  E.handler = handler;

  // the Next episode icon in the credits: the same (the next item's report follows at once, and the
  // server then doesn't count this one: seen on the TV)
  const r = E.open('11');
  await run(t, 200);
  E.playing(r, 82);
  E.calls.length = 0;
  r.playNext(true);
  assert.deepEqual(E.timelines(), ['stopped@100000']);
  await run(t, 2000);
  assert.deepEqual(scrobbles(), ['11']);
  r.exit();
});


test('player: a stream that stops delivering fails after 20 s; OK tries again where it was', async (t) => {
  const E = stage(t);
  const p = E.open('21');
  await run(t, 200);
  E.playing(p, 40);
  p.video.dispatch('waiting');
  await run(t, 10000);
  E.at(p, 45); // it moved on without a 'playing': fine
  await run(t, 10500);
  assert.equal(p.state, 'playing');
  p.video.dispatch('waiting');
  await run(t, 20500);
  assert.equal(p.state, 'error');
  assert.match(p.statusText.textContent, /OK to try again/);
  p.video.currentTime = 0; // fail() tore the video down (the fake keeps its time)
  const sent = E.calls.length;
  E.key(p, E.PL.KEY.ENTER);
  await run(t, 200);
  assert.deepEqual(E.decisions(), ['21@0', '21@45']);
  assert.deepEqual(E.calls.slice(sent).filter((c) => c[1] === '/:/timeline').map((c) => c[2].time), [45000],
    'the old session is reported stopped where it stopped, not at 0');
  assert.equal(p.state, 'loading');
  // a stream that never starts fails too (after the longer start limit), and Back then saves where it was
  await run(t, 45500);
  assert.equal(p.state, 'error');
  E.calls.length = 0;
  E.key(p, E.PL.KEY.BACK);
  assert.deepEqual(E.timelines(), ['stopped@45000']);
});

test('player: a slow start isn\'t a stall: it waits longer, and again while data arrives', async (t) => {
  const E = stage(t);
  const p = E.open('21');
  await run(t, 30200);
  assert.equal(p.state, 'loading', 'nothing after 30 s: still starting');
  p.video.dispatch('progress');
  await run(t, 40000);
  assert.equal(p.state, 'loading', 'data came: the wait starts again');
  await run(t, 5500);
  assert.equal(p.state, 'error');
  p.exit();
});

test('player: a track pick answered after the next episode began is dropped quietly', async (t) => {
  const E = stage(t);
  const p = E.open('11');
  await run(t, 200);
  E.playing(p, 10);
  let answer;
  const plain = E.handler;
  E.handler = (m, path, q) => (m === 'PUT' ? new Promise((r) => { answer = r; }) : plain(m, path, q));
  p.openMenu('audio');
  p.menu.rows.find((r) => r.label === 'jpn').run();
  E.handler = () => new Promise(() => {}); // the next episode is still loading
  const errors = [];
  const onErr = (e) => errors.push(e);
  process.on('unhandledRejection', onErr);
  p.playNext(true);
  answer({});
  await run(t, 200);
  process.off('unhandledRejection', onErr);
  assert.deepEqual(errors.map(String), []);
  assert.equal(p.item.ratingKey, '12');
  assert.equal(p.full, null);
  p.exit();
});

test('player: subtitles and audio picked in one episode carry on to the next', async (t) => {
  const E = stage(t);
  const p = E.open('11');
  await run(t, 200);
  E.playing(p, 10);
  p.openMenu('audio');
  p.menu.rows.find((r) => r.label === 'jpn').run();
  await run(t, 200);
  p.openMenu('subtitles');
  p.menu.rows.find((r) => r.label === 'eng').run();
  await run(t, 200);
  E.calls.length = 0;
  p.playNext(true);
  await run(t, 200);
  const put = E.calls.findIndex((c) => c[0] === 'PUT');
  assert.ok(put >= 0, 'the next file gets the same picks');
  assert.equal(E.calls[put][1], '/library/parts/120');
  assert.equal(E.calls[put][2].audioStreamID, 202);
  assert.equal(E.calls[put][2].subtitleStreamID, 203);
  assert.ok(put < E.calls.findIndex((c) => /decision$/.test(c[1])), 'before the stream is asked for');
  assert.equal(p.subs.kind, 'embedded', 'and plays with them');
  p.exit();
});

test('player: carryTracks keeps what was picked, and only where the file differs', () => {
  const E = domEnv(['js/player-logic.js'], {});
  const L = E.PL.playerLogic;
  const carry = (s, pick) => JSON.parse(JSON.stringify(L.carryTracks(s, pick)));
  const streams = () => [audio(1, 'eng', true), audio(2, 'jpn'), sub(3, 'eng', { forced: true }), sub(4, 'eng'), { id: 5, streamType: 3, codec: 'srt' }];
  assert.deepEqual(carry(streams(), { audio: 'jpn', sub: 'eng', forced: false }), { audioStreamID: 2, subtitleStreamID: 4 });
  assert.deepEqual(carry(streams(), { audio: 'eng' }), null, 'already so');
  assert.deepEqual(carry(streams(), { sub: '' }), null, 'off and nothing on');
  const on = streams();
  on[3].selected = true;
  assert.deepEqual(carry(on, { sub: '' }), { subtitleStreamID: 0 });
  assert.deepEqual(carry(on, { sub: 'eng', forced: false }), null);
  assert.deepEqual(carry(streams(), { audio: 'fre', sub: 'ger' }), null, 'no such track: the server\'s choice stays');
  assert.deepEqual(carry(streams(), {}), null, 'a pick without a language carries nothing');
});

test('player: a binge past the play queue\'s window asks for a new one instead of ending', async (t) => {
  const E = stage(t);
  const p = E.open('11');
  await run(t, 200);
  E.playing(p, 10);
  p.playNext(true); // Two: the last of the window
  await run(t, 200);
  assert.equal(E.calls.filter((c) => c[1] === '/playQueues').length, 2);
  p.exit();
  // a queue the caller made (a shuffle) plays out as it is
  const q = E.open('11', { queue: { items: [ITEMS[11], ITEMS[12]], index: 0, id: 9 } });
  await run(t, 200);
  E.calls.length = 0;
  q.playNext(true);
  await run(t, 200);
  assert.equal(E.calls.filter((c) => c[1] === '/playQueues').length, 0);
  assert.equal(q.nextItem(), null);
  q.exit();
});

test('player: FF with the Subtitles menu open closes it; a late subtitle failure stays quiet', async (t) => {
  const E = stage(t);
  const p = E.open('11');
  await run(t, 200);
  E.playing(p, 10);
  p.openMenu('subtitles');
  E.key(p, E.PL.KEY.FF);
  assert.equal(p.menu, null);
  assert.equal(p.zone, 'bar');

  let fail;
  E.PL.http = () => new Promise((resolve, reject) => { fail = reject; });
  p.loadExternalSubs(ITEMS[11].Media[0].Part[0].Stream[2]);
  p.gen++; // a restart, or the player left
  fail(new Error('timeout'));
  await run(t, 50);
  assert.deepEqual(E.toasts, []);
  p.exit();
});

test('player: paused with the controls hidden, OK plays', () => {
  const E = domEnv(['js/player-logic.js'], {});
  const L = E.PL.playerLogic;
  const c = { hidden: true, zone: 'bar', cta: null, live: false, playable: true, paused: true };
  assert.equal(L.keyAction(c, 'ok'), 'play');
  assert.equal(L.keyAction({ ...c, paused: false }, 'ok'), 'show', 'playing: OK only shows them');
  assert.equal(L.keyAction({ ...c, cta: 'pill' }, 'ok'), 'cta-press');
});

const converted = (E) => {
  const base = E.handler;
  E.handler = (m, path, params) => /decision$/.test(path)
    ? Promise.resolve({ Metadata: [{ Media: [{ Part: [{ decision: 'transcode' }] }] }] }) : base(m, path, params);
};

test('player: a seek on a converted stream leaves hidden controls hidden', async (t) => {
  const E = stage(t);
  converted(E);
  const p = E.open('21');
  await run(t, 200);
  E.playing(p, 40);
  p.hideOsd();
  p.seekTo(60); // Skip Intro, FF: the stream restarts at 60
  await run(t, 200);
  assert.equal(p.state, 'loading');
  E.playing(p, 56); // the server's stream starts at the keyframe before it (seen on the TV)
  assert.equal(p.osdHidden, true, 'no controls over the picture');
  p.exit();
});

test('player: a converted stream that errors names the connection, not the TV', async (t) => {
  const E = stage(t);
  converted(E);
  const p = E.open('21');
  await run(t, 200);
  E.playing(p, 40);
  p.video.setAttribute('src', p.video.src); // (the fake DOM keeps a property apart from the attribute)
  p.video.error = { code: 3 }; // what the TV reports when the server goes away
  p.video.dispatch('error');
  assert.equal(p.state, 'error');
  assert.match(p.statusText.textContent, /Check the connection to the Plex server/);
  p.exit();
  // the web build: hls.js names its failure; only a load failure is the connection
  for (const [why, text] of [['fragLoadError', /Check the connection/], ['bufferAddCodecError', /could not be played/]]) {
    const q = E.open('21');
    await run(t, 200);
    E.playing(q, 40);
    q.video.setAttribute('src', q.video.src);
    q.onVideoError(why);
    assert.match(q.statusText.textContent, text, why);
    q.exit();
  }
});

// ---- Live TV ----------------------------------------------------------------------------------------

const chans = [1, 2].map((i) => ({ identifier: 'c' + i, id: i, vcn: String(i), title: 'Ch ' + i, thumb: null }));
function tuneReply(id) {
  return { MediaSubscription: [{ MediaGrabOperation: [{ Metadata: { key: '/livetv/sessions/x/' + id, ratingKey: 'r' + id,
    Media: [{ uuid: 'grab-' + id, Part: [{ key: '/livetv/sessions/u/' + id + '/index.m3u8' }] }] } }] }] };
}
function live(E) {
  E.handler = (m, path) => {
    const tune = /\/channels\/([^/]+)\/tune$/.exec(path);
    if (tune) return Promise.resolve(tuneReply(tune[1]));
    if (/decision$/.test(path)) return Promise.resolve({ Metadata: [{ Media: [{ Part: [{ decision: 'transcode' }] }] }] });
    return Promise.resolve({});
  };
  E.tunes = () => E.calls.filter((c) => /\/tune$/.test(c[1])).map((c) => c[1].split('/')[5]);
  return (i, list) => {
    const p = E.PL.screens.player(null, { live: { dvrKey: 'd', channel: list[i], channels: list, index: i, label: 'All' } });
    E.PL.app.push(p);
    return p;
  };
}

test('live player: CH+ with one channel in the list keeps it playing', async (t) => {
  const E = stage(t);
  const open = live(E);
  const p = open(0, [chans[0]]);
  await run(t, 200);
  E.playing(p, 1);
  E.key(p, E.PL.KEY.CH_UP);
  await run(t, 2000);
  assert.deepEqual(E.tunes(), ['c1'], 'no second tune');
  assert.ok(!E.calls.some((c) => c[0] === 'DELETE'), 'the tuner is kept');
  assert.equal(p.state, 'playing');
  p.exit();
});

test('live player: a channel that stops sending is tuned again once, then fails', async (t) => {
  const E = stage(t);
  const open = live(E);
  const p = open(0, chans);
  await run(t, 200);
  E.playing(p, 1);
  p.video.dispatch('waiting');
  await run(t, 20500);
  assert.deepEqual(E.tunes(), ['c1', 'c1']);
  assert.equal(p.state, 'loading');
  await run(t, 45500); // the new stream never starts
  assert.equal(p.state, 'error');
  assert.deepEqual(E.tunes(), ['c1', 'c1']);
  // another channel gets its own retune
  p.tuneChannel(chans[1], 0);
  await run(t, 200);
  await run(t, 45500);
  assert.deepEqual(E.tunes(), ['c1', 'c1', 'c2', 'c2']);
  assert.equal(p.state, 'loading');
  p.exit();
});

test('live player: a channel whose stream errors is tuned again once, then fails', async (t) => {
  const E = stage(t);
  const open = live(E);
  const p = open(0, chans);
  await run(t, 200);
  E.playing(p, 1);
  p.video.setAttribute('src', p.video.src);
  p.video.error = { code: 3 };
  p.video.dispatch('error');
  await run(t, 200);
  assert.deepEqual(E.tunes(), ['c1', 'c1']);
  assert.equal(p.state, 'loading');
  p.video.setAttribute('src', p.video.src);
  p.video.dispatch('error'); // the new stream fails too, before it plays
  assert.equal(p.state, 'error');
  assert.match(p.statusText.textContent, /The channel stopped/);
  assert.deepEqual(E.tunes(), ['c1', 'c1']);
  p.exit();
});

test('live player: leaving remembers the channel that was on for the next player', async (t) => {
  const E = stage(t);
  const open = live(E);
  const p = open(0, chans);
  await run(t, 200);
  E.playing(p, 1);
  p.exit();
  assert.equal(E.PL.liveGuide.lastChannel.identifier, 'c1');
  // a player left during "Tuning…" of another channel: the one watched before it
  const q = open(1, chans);
  await run(t, 200);
  E.playing(q, 1);
  q.tuneChannel(chans[0], 0);
  q.exit();
  assert.equal(E.PL.liveGuide.lastChannel.identifier, 'c2');
});
