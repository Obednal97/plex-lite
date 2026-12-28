// The page of a title that isn't in the libraries: js/online-title.js, its TV page
// (js/screens/details.js), and Request through a plugin or the Plex watchlist.
//   node --test test/online-title.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { domEnv, wait } from './fixtures/mini-dom.mjs';

const ITEM = { online: true, ratingKey: 'abc', guid: 'plex://movie/abc', type: 'movie', title: 'Film' };
const FULL = { ratingKey: 'abc', type: 'movie', title: 'Film', year: 2016, summary: 'A plot.', Guid: [{ id: 'tmdb://5' }],
  Role: [{ id: 'p1', tag: 'A. Person', role: 'Belle' }], Director: [{ id: 'p2', tag: 'B. Person', role: 'Director' }] };

function env({ listed = false, plugin = null, fail = false } = {}) {
  const { PL } = domEnv(['js/plex.js', 'js/plugins.js', 'js/person-data.js', 'js/online-title.js', 'js/screens/common.js', 'js/runtime.js', 'js/screens/details.js', 'js/screens/person.js']);
  PL.storage = { get: (k, d) => d, set() {} };
  PL.app = { pushed: [], stack: [], push(s) { this.pushed.push(s); }, top() { return null; }, backdrop: { set() {}, dim() {} }, sections: [{ key: '1', type: 'movie', title: 'Movies' }] };
  PL.toasts = [];
  PL.toast = (t) => PL.toasts.push(t);
  PL.warn = () => {};
  PL.asked = [];
  PL.plex.get = (path) => { PL.asked.push(path); return Promise.resolve({}); };
  PL.plex.discover = (path, method) => {
    PL.asked.push((method || 'GET') + ' ' + path);
    if (fail) return Promise.reject(new Error('offline'));
    return Promise.resolve(/userState$/.test(path) ? { UserState: [listed ? { watchlistedAt: 1 } : {}] } : /^\/actions/.test(path) ? {} : { Metadata: [FULL] });
  };
  // a plugin's actions are for titles in the library
  PL.plugins.register({ id: 'other', name: 'Other', version: '1', apiVersion: 1, actions: () => [{ label: 'Report a problem', run() {} }] });
  if (plugin) PL.plugins.register({ id: 'asker', name: 'Asker', version: '1', apiVersion: 1, request: plugin });
  return PL;
}
const open = async (PL) => { const s = PL.screens.details(ITEM); s.show(); await wait(20); return s; };
const pills = (s) => Array.from(s.el.querySelectorAll('.btn-label'), (n) => n.textContent);

test('its page has the summary, the cast and Request, and asks the library for nothing', async () => {
  const PL = env();
  const s = await open(PL);
  assert.equal(s.el.querySelector('.hero-summary').textContent, 'A plot.');
  assert.deepEqual(pills(s), ['Request']);
  assert.ok(PL.asked.every((a) => a.startsWith('GET ')), PL.asked.join());
  assert.deepEqual(Array.from(s.cast, (p) => [p.name, p.tagKey, p.id, p.filter]), [['A. Person', 'p1', undefined, 'actor'], ['B. Person', 'p2', undefined, 'director']]);
});

test('without a plugin Request adds to the Plex watchlist, and takes it off again', async () => {
  const PL = env();
  const s = await open(PL);
  s.key(PL.KEY.ENTER);
  await wait(10);
  assert.ok(PL.asked.includes('PUT /actions/addToWatchlist?ratingKey=abc'));
  assert.deepEqual(pills(s), ['On your watchlist']);
  assert.match(PL.toasts[0], /added to your Plex watchlist/);
  s.key(PL.KEY.ENTER);
  await wait(10);
  assert.ok(PL.asked.includes('PUT /actions/removeFromWatchlist?ratingKey=abc'));
  assert.deepEqual(pills(s), ['Request']);
  assert.deepEqual(pills(await open(env({ listed: true }))), ['On your watchlist']);
});

test('a plugin that takes requests goes first; one that can\'t, or breaks, leaves it to the watchlist', async () => {
  let asked = 0;
  const PL = env({ plugin: (item, ctx, changed) => Promise.resolve({ label: asked ? 'Requested' : 'Request', run() { asked += 1; changed(); } }) });
  const s = await open(PL);
  s.key(PL.KEY.ENTER);
  await wait(10);
  assert.equal(asked, 1);
  assert.deepEqual(pills(s), ['Requested']);
  assert.ok(!PL.asked.some((a) => /actions|userState/.test(a)));
  for (const plugin of [() => null, () => Promise.reject(new Error('down'))]) {
    const P = env({ plugin });
    (await open(P)).key(P.KEY.ENTER);
    assert.ok(P.asked.includes('PUT /actions/addToWatchlist?ratingKey=abc'));
  }
});

test('Plex\'s catalogue out of reach: an error with Try again', async () => {
  assert.deepEqual(pills(await open(env({ fail: true }))), ['Try again']);
});

test('someone from its cast, known only by their catalogue id: their library titles come from the credits', async () => {
  const PL = env();
  const mine = { ratingKey: '9', guid: 'plex://movie/m9', type: 'movie', title: 'Mine' };
  PL.plex.discover = () => Promise.resolve({ CreditGroup: [{ type: 'actor', Credit: [{ role: 'Zed', Metadata: { ratingKey: 'm9', type: 'movie', title: 'Mine' } }] }] });
  PL.plex.get = (path, q) => { assert.ok(q.guid, 'never an actor filter without an id'); return Promise.resolve({ Metadata: [{ ...mine }] }); };
  const d = PL.person({ tagKey: 'p1' }, 'actor');
  const w = await d.career(await d.titles());
  assert.deepEqual(Array.from(w.results[0].items, (i) => [i.title, i.role]), [['Mine', 'Zed']]);
  PL.plex.discover = () => Promise.reject(new Error('offline'));
  const off = PL.person({ tagKey: 'p1' }, 'actor');
  assert.ok((await off.career(await off.titles())).results[0].err, 'offline is an error, not "nothing"');
});
