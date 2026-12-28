// What Play starts for a show (js/plex.js plex.firstSeason / plex.playTarget) and that every caller
// agrees: the TV details page, Surprise Me (js/screens/surprise.js) and the phone details page. A
// finished show starts again at its first regular season, never at Specials.
//   node --test test/play-target.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { domEnv, wait } from './fixtures/mini-dom.mjs';

const SPECIALS = { ratingKey: 's0', index: 0, title: 'Specials' };
const S1 = { ratingKey: 's1', index: 1, title: 'Season 1' };
const S2 = { ratingKey: 's2', index: 2, title: 'Season 2' };
const EPS = {
  s0: [{ ratingKey: 'e01', type: 'episode', parentIndex: 0, index: 1 }],
  s1: [{ ratingKey: 'e11', type: 'episode', parentIndex: 1, index: 1 }, { ratingKey: 'e12', type: 'episode', parentIndex: 1, index: 2 }],
  s2: [{ ratingKey: 'e21', type: 'episode', parentIndex: 2, index: 1 }],
};

// A fake server: the show's metadata, its seasons and their episodes.
function env(show, seasons) {
  const e = domEnv(['js/plex.js', 'js/screens/common.js', 'js/runtime.js', 'js/screens/details.js', 'js/screens/surprise.js']);
  const { PL } = e;
  PL.storage = { get: (k, d) => d, set() {} };
  PL.app = { push() {}, top() { return null; }, backdrop: { set() {}, dim() {} } };
  PL.plex.get = (path) => {
    const m = /^\/library\/metadata\/(\w+)(\/children)?/.exec(path);
    if (m && m[2]) return Promise.resolve({ Metadata: m[1] === show.ratingKey ? seasons : EPS[m[1]] || [] });
    if (m && m[1] === show.ratingKey) return Promise.resolve({ Metadata: [show] });
    return Promise.resolve({});
  };
  return PL;
}

const finished = { ratingKey: 'show', type: 'show', title: 'Show', leafCount: 4, viewedLeafCount: 4 };

test('play target: the first regular season; Specials only when the show has nothing else', () => {
  const { plex } = env(finished, []);
  assert.equal(plex.firstSeason([SPECIALS, S1, S2]), S1);
  assert.equal(plex.firstSeason([S2, S1]), S2);
  assert.equal(plex.firstSeason([SPECIALS]), SPECIALS);
  assert.equal(plex.firstSeason([]), null);
});

test('play target: On Deck first, else S1 E1 of a finished show with Specials', async () => {
  const deck = { ratingKey: 'e12', type: 'episode', viewOffset: 5000 };
  let PL = env(finished, [SPECIALS, S1, S2]);
  assert.equal((await PL.plex.playTarget(Object.assign({ OnDeck: { Metadata: deck } }, finished))).ratingKey, 'e12');
  assert.equal((await PL.plex.playTarget(finished)).ratingKey, 'e11');
  PL = env(finished, [SPECIALS]);
  assert.equal((await PL.plex.playTarget(finished)).ratingKey, 'e01');
  PL = env(finished, []);
  assert.equal(await PL.plex.playTarget(finished), null);
});

test('play target: the TV details page opens on Season 1 and its Play starts S1 E1, not Specials', async () => {
  const PL = env(finished, [SPECIALS, S1, S2]);
  const screen = PL.screens.details({ type: 'show', ratingKey: 'show' });
  await wait(20);
  assert.equal(screen.seasonIndex, 1);
  assert.equal(screen.playTarget().ratingKey, 'e11');
});

test('play target: the TV details page opened from a later season, or reloaded there, still offers S1 E1', async () => {
  const PL = env(finished, [SPECIALS, S1, S2]);
  const asked = [];
  const get = PL.plex.get;
  PL.plex.get = (path, q) => { asked.push(path); return get(path, q); };
  const screen = PL.screens.details({ type: 'season', ratingKey: 's2', parentRatingKey: 'show' });
  await wait(20);
  assert.equal(screen.seasonIndex, 2);
  assert.equal(screen.playTarget().ratingKey, 'e11');
  assert.match(screen.buttonRow.buttons[0].label, /^Play/);
  await screen.reload();
  assert.equal(screen.playTarget().ratingKey, 'e11');
  // opened on Season 1 itself, its episodes are asked for once
  asked.length = 0;
  PL.screens.details({ type: 'show', ratingKey: 'show' });
  await wait(20);
  assert.equal(asked.filter((p) => p === '/library/metadata/s1/children').length, 1);
});

test('play target: Surprise Me agrees, and still says "again" for a finished show', async () => {
  const PL = env(finished, [SPECIALS, S1, S2]);
  const r = await PL.surprise.resolve(finished);
  assert.equal(r.target.ratingKey, 'e11');
  assert.equal(r.how, 'again');
});
