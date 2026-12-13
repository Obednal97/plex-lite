// Which shelves play a card when it is chosen instead of opening its page (js/ui.js
// ui.playsOnSelect), on every device: an episode in Continue Watching or Recently Released
// Episodes, a film in Continue Watching. And the hold-OK menu's "Go to episode" / "Go to show".
//   node --test test/cards.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

const ROOT = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

function load() {
  const pushed = [];
  const ctx = { window: { addEventListener() {} }, console: { log() {}, warn() {} }, setTimeout, clearTimeout };
  vm.createContext(ctx);
  vm.runInContext('var window = this.window;', ctx);
  vm.runInContext(read('js/core.js'), ctx, { filename: 'js/core.js' });
  vm.runInContext(read('js/ui.js'), ctx, { filename: 'js/ui.js' });
  vm.runInContext(read('js/screens/common.js'), ctx, { filename: 'js/screens/common.js' });
  const PL = ctx.window.PL;
  const under = {}; // the screen the menu opens over (a details page sets .full)
  PL.app = { push: (s) => pushed.push(s), top: () => under };
  PL.screens.sheet = (sections) => ({ sections });
  PL.screens.player = (item, opts) => ({ player: item, opts });
  PL.screens.details = (item) => ({ details: item });
  // a title's metadata, as Plex answers it (includeOnDeck=1)
  const meta = {};
  PL.plex = { metadata: (rk) => Promise.resolve(meta[rk]), onDeck: (show) => (show.OnDeck && show.OnDeck.Metadata[0]) || null };
  return { PL, pushed, under, meta };
}

const labelsOf = (sheet) => JSON.parse(JSON.stringify(sheet.sections[0].rows.map((r) => r.label)));

test('cards: Continue Watching and Recently Released episodes play, other shelves open the page', () => {
  const { PL } = load();
  const plays = (hub, type) => PL.ui.playsOnSelect(hub, { type });
  const cw = { hubIdentifier: 'tv.inprogress.2', title: 'Continue Watching' };
  const mcw = { hubIdentifier: 'movie.inprogress.1', title: 'Continue Watching' };
  const rel = { hubIdentifier: 'tv.recentlyaired.2', title: 'Recently Released Episodes' };
  const deck = { hubIdentifier: 'tv.ondeck.2', title: 'On Deck' };
  const added = { hubIdentifier: 'tv.recentlyadded.2', title: 'Recently Added TV' };
  assert.equal(plays(cw, 'episode'), true);
  assert.equal(plays(mcw, 'movie'), true);
  assert.equal(plays(rel, 'episode'), true);
  assert.equal(plays(deck, 'episode'), true);
  assert.equal(plays({ hubIdentifier: 'movie.ondeck.1', title: 'On Deck' }, 'movie'), false);
  assert.equal(plays({ hubIdentifier: 'home.continue', title: 'Continue Watching' }, 'episode'), true);
  // by title when the identifier says nothing
  assert.equal(plays({ title: 'Recently Released Episodes' }, 'episode'), true);
  assert.equal(plays({ title: 'Continue Watching' }, 'movie'), true);
  // shows, seasons and other shelves keep opening details
  assert.equal(plays(cw, 'show'), false);
  assert.equal(plays(cw, 'season'), false);
  assert.equal(plays(rel, 'movie'), false);
  assert.equal(plays(added, 'episode'), false);
  assert.equal(plays({ hubIdentifier: 'movie.recentlyadded.1', title: 'Recently Added' }, 'movie'), false);
  assert.equal(plays(null, 'episode'), false);
  assert.equal(PL.ui.playsOnSelect(cw, null), false);
});

test('cards: an episode\'s hold-OK menu has Go to episode and Go to show; a film keeps Details', () => {
  const { PL, pushed } = load();
  PL.screens.itemMenu({ type: 'episode', ratingKey: '5', grandparentRatingKey: '1', grandparentTitle: 'Show', parentIndex: 1, index: 2, viewOffset: 60000, duration: 120000 });
  const labels = labelsOf(pushed.pop());
  assert.deepEqual(JSON.parse(JSON.stringify(labels.slice(-2))), ['Go to episode', 'Go to show']);
  assert.ok(labels[0].indexOf('Resume') === 0);
  PL.screens.itemMenu({ type: 'movie', ratingKey: '6', duration: 5400000 });
  assert.equal(pushed.pop().sections[0].rows.slice(-1)[0].label, 'Details');
});

test('hold-OK menu: a film from Search\'s own index gets its watch state first (Resume, Mark as unwatched)', async () => {
  const { PL, pushed, meta } = load();
  meta['7'] = { type: 'movie', ratingKey: '7', title: 'Tears', duration: 734000, viewOffset: 462000 };
  meta['8'] = { type: 'movie', ratingKey: '8', title: 'Bunny', duration: 596000, viewCount: 1 };
  assert.equal(PL.screens.itemMenu({ type: 'movie', ratingKey: '7', title: 'Tears', year: 2012 }), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(labelsOf(pushed.pop()), ['Resume from 7:42', 'Play from beginning', 'Mark as watched', 'Mark as unwatched', 'Details']);
  PL.screens.itemMenu({ type: 'movie', ratingKey: '8', title: 'Bunny' });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(labelsOf(pushed.pop()), ['Play', 'Mark as unwatched', 'Details']);
});

test('hold-OK menu: a show offers its next episode ("Play S1 · E3"), which plays from On Deck', async () => {
  const { PL, pushed, meta } = load();
  const deck = { type: 'episode', ratingKey: '31', parentIndex: 1, index: 3, duration: 600000 };
  meta['3'] = { type: 'show', ratingKey: '3', title: 'Show', leafCount: 8, viewedLeafCount: 2, OnDeck: { Metadata: [deck] } };
  PL.screens.itemMenu({ type: 'show', ratingKey: '3', title: 'Show', leafCount: 8, viewedLeafCount: 2 });
  await new Promise((r) => setTimeout(r, 0));
  const sheet = pushed.pop();
  assert.deepEqual(labelsOf(sheet), ['Play S1 · E3', 'Mark as watched', 'Mark as unwatched', 'Details']);
  sheet.sections[0].rows[0].action();
  assert.equal(pushed.pop().player, deck);
  // part-watched: it resumes
  deck.viewOffset = 112000;
  PL.screens.itemMenu({ type: 'show', ratingKey: '3', title: 'Show' });
  await new Promise((r) => setTimeout(r, 0));
  const row = pushed.pop().sections[0].rows[0];
  assert.equal(row.label, 'Resume S1 · E3 from 1:52');
  row.action();
  assert.equal(pushed.pop().opts.offset, 112000);
});

test('hold-OK menu: Play marks the screen underneath for a reload when it shows again', () => {
  const { PL, pushed, under } = load();
  PL.screens.itemMenu({ type: 'episode', ratingKey: '5', grandparentRatingKey: '1', parentIndex: 1, index: 2, duration: 120000 });
  pushed.pop().sections[0].rows[0].action();
  assert.equal(under.refreshOnShow, true);
});

test('hold-OK menu: no row for the page it opens over; a season has one Go to show', () => {
  const { PL, pushed, under } = load();
  const ep = { type: 'episode', ratingKey: '5', grandparentRatingKey: '1', grandparentTitle: 'Show', parentIndex: 1, index: 2, duration: 120000 };
  under.full = { type: 'show', ratingKey: '1' };
  PL.screens.itemMenu(ep);
  assert.deepEqual(labelsOf(pushed.pop()).slice(-1), ['Go to episode']);
  under.full = { type: 'episode', ratingKey: '5' };
  PL.screens.itemMenu(ep);
  assert.deepEqual(labelsOf(pushed.pop()).slice(-1), ['Go to show']);
  under.full = null;
  PL.screens.itemMenu({ type: 'season', ratingKey: '11', parentRatingKey: '1', title: 'Season 1', leafCount: 4 });
  const season = pushed.pop().sections[0].rows;
  assert.deepEqual(season.map((r) => r.label).filter((l) => !/^Mark/.test(l)).join(), 'Go to show');
  season.slice(-1)[0].action();
  assert.equal(pushed.pop().details.ratingKey, '11', 'opens the show at that season');
});
