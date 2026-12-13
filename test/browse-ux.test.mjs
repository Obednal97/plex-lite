// TV browsing fixes of the 2026-12-13 UX round (js/ui.js, js/screens/library.js, js/core.js):
// Continue Watching keeps the focus on the show after a refresh and the hero follows; hold OK >
// Mark as watched refreshes the rows; Back on a scrolled page goes to its top first; grids re-read
// the rows on screen when shown again; a row that fits never slides; "Under 1m left"; and with the
// Magic Remote's pointer the focus follows the card under it, and a cut-off card pages its row.
//   node --test test/browse-ux.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { domEnv, wait } from './fixtures/mini-dom.mjs';

const ep = (k, show, extra) => Object.assign({ ratingKey: String(k), type: 'episode', title: 'E' + k, grandparentRatingKey: show, grandparentTitle: 'Show ' + show, parentIndex: 1, index: k % 10, duration: 600000 }, extra);
const film = (k, extra) => Object.assign({ ratingKey: String(k), type: 'movie', title: 'Film ' + k, duration: 5400000 }, extra);
const hub = (id, title, type, items) => ({ hubIdentifier: id, title, type, size: items.length, Metadata: items });

function libraryEnv(answers, files = []) {
  const e = domEnv(['js/plex.js', 'js/az.js'].concat(files, ['js/screens/library.js']));
  const { PL } = e;
  PL.storage = { get: (k, d) => d, set() {} };
  PL.app = { push() {}, top() { return null; }, tabsFocused: false, tabs: { show() {} }, focusTabs() {}, backdrop: { set() {}, dim() {} } };
  PL.plex.server = { uri: 'http://plex.test', token: 't' };
  const asked = [];
  PL.plex.get = (path, params) => {
    asked.push(path);
    return Promise.resolve(answers(path, params, asked.length));
  };
  return { PL, asked };
}

function recommended(hubsFor) {
  const env = libraryEnv((path, params, n) => ({ Hub: hubsFor(n) }));
  const screen = env.PL.screens.library({ key: '2', type: 'show', title: 'TV Shows' });
  screen.show();
  return Object.assign(env, { screen, rec: screen.mode });
}

test('Continue Watching: after a refresh the focus stays on its show (the next episode) and the hero follows', async () => {
  // the viewer finished Show B's E2 (index 1): Plex now puts B's E3 first
  const before = [ep(12, 'A'), ep(22, 'B'), ep(32, 'C')];
  const after = [ep(23, 'B'), ep(12, 'A'), ep(32, 'C')];
  const { rec, screen } = recommended((n) => [hub('tv.inprogress.2', 'Continue Watching', 'episode', n === 1 ? before : after)]);
  await wait(10);
  const cw = rec.stack.current();
  cw.index = 1;
  const shown = [];
  rec.hero.update = Object.assign((item) => shown.push(item.ratingKey), { cancel() {} });
  rec.loadedAt = 0;
  screen.hide();
  screen.show();
  await wait(10);
  assert.equal(cw.current().ratingKey, '23', 'the focus follows the show');
  assert.equal(shown[shown.length - 1], '23', 'the hero shows the focused card');
});

test('hold OK > Mark as watched on Recommended asks for the rows again at once', async () => {
  const { PL, rec, asked } = recommended(() => [hub('tv.inprogress.2', 'Continue Watching', 'episode', [ep(12, 'A'), ep(22, 'B')])]);
  await wait(10);
  PL.screens.itemMenu = (item, done) => { done(); return true; }; // the sheet, with Mark as watched chosen
  const n = asked.length;
  assert.equal(rec.stack.current().key(PL.KEY.OK_LONG), true);
  await wait(10);
  assert.equal(asked.length, n + 1, 'refreshed although the rows are less than 15 s old');
});

test('Back on a scrolled Recommended goes to the top row first, then (unhandled) to the tabs', async () => {
  const { PL, rec, screen } = recommended(() => [
    hub('tv.inprogress.2', 'Continue Watching', 'episode', [ep(12, 'A')]),
    hub('tv.recentlyadded.2', 'Recently Added', 'show', [{ ratingKey: '1', type: 'show', title: 'S' }]),
    hub('tv.genre.2', 'Drama', 'show', [{ ratingKey: '2', type: 'show', title: 'T' }]),
  ]);
  await wait(10);
  rec.stack.moveTo(2);
  assert.equal(rec.scrolled(), true);
  assert.equal(screen.key(PL.KEY.BACK), true);
  assert.equal(rec.stack.index, 0);
  assert.equal(screen.key(PL.KEY.BACK), false, 'at the top, Back is the app\'s: the tabs');
});

test('Back on a scrolled Library grid goes to the top row in the same column', async () => {
  const items = Array.from({ length: 40 }, (_, i) => film(100 + i));
  const { PL } = libraryEnv((path, params) => {
    if (/firstCharacter$/.test(path)) return { Directory: [] };
    const start = params['X-Plex-Container-Start'] || 0;
    return { totalSize: items.length, Metadata: items.slice(start, start + params['X-Plex-Container-Size']) };
  });
  const screen = PL.screens.library({ key: '1', type: 'movie', title: 'Movies' });
  screen.show();
  screen.setMode(1);
  await wait(10);
  const all = screen.mode;
  all.focusArea('grid');
  all.grid.move(2 * 6 + 3);
  assert.equal(all.scrolled(), true);
  assert.equal(screen.key(PL.KEY.BACK), true);
  assert.equal(all.grid.index, 3, 'row 0, same column');
  assert.equal(screen.key(PL.KEY.BACK), false);
});

test('a grid shown again re-reads the rows on screen: changed cards redrawn, a title gone drops out', async () => {
  const { PL } = domEnv([]);
  let items = Array.from({ length: 20 }, (_, i) => film(100 + i));
  const loaded = [];
  const grid = new PL.ui.Grid({
    columns: 6,
    fetchPage: (start, size) => Promise.resolve({ total: items.length, items: items.slice(start, start + size) }),
    onLoaded: (total, again) => loaded.push([total, !!again]),
    onSelect() {},
  });
  grid.reset(0);
  await wait(5);
  grid.move(7);
  const kept = grid.nodes[8];
  const watched = grid.nodes[7];
  grid.refreshPages();
  await wait(5);
  assert.equal(grid.nodes[8], kept, 'within 15 s nothing is asked for');
  // film 107 is watched and the Unwatched filter is on: it leaves the listing
  items = items.filter((it) => it.ratingKey !== '107');
  grid.loadedAt -= 20000;
  grid.refreshPages();
  await wait(5);
  assert.equal(grid.total, 19);
  assert.equal(grid.index, 7, 'the focus keeps its place');
  assert.equal(grid.items[7].ratingKey, '108');
  assert.notEqual(grid.nodes[7], watched);
  assert.deepEqual(JSON.parse(JSON.stringify(loaded)), [[20, false], [19, true]]);
});

test('a row that fits on the screen never slides (four wide cards)', () => {
  const { PL } = domEnv([]);
  const shelf = new PL.ui.Shelf({ items: [1, 2, 3, 4].map((k) => ep(k, 'A')), kind: 'wide' });
  assert.equal(shelf.maxShift(), 0);
  shelf.index = 3;
  assert.equal(shelf.shift(), 0);
  const five = new PL.ui.Shelf({ items: [1, 2, 3, 4, 5].map((k) => ep(k, 'A')), kind: 'wide' });
  assert.ok(five.maxShift() > 0);
});

test('time left under half a minute reads "Under 1m left"', () => {
  const { PL } = domEnv([]);
  assert.equal(PL.fmt.remaining({ duration: 120000, viewOffset: 100000 }), 'Under 1m left');
  assert.equal(PL.fmt.remaining({ duration: 120000, viewOffset: 60000 }), '1m left');
});

test('pointer: the card under it takes the focus without moving the row; arrows carry on from it', () => {
  const { PL, document } = domEnv([]);
  const seen = [];
  const shelf = new PL.ui.Shelf({ items: Array.from({ length: 12 }, (_, i) => film(i)), onFocusItem: (it) => seen.push(it.ratingKey) });
  shelf.attach();
  shelf.setFocused(true);
  shelf.nodes[3].dispatch('mouseover', { clientX: 900, clientY: 300 });
  assert.equal(shelf.index, 0, 'remote keys in use: the pointer\'s hover changes nothing');
  document.body.classList.add('pointer');
  shelf.nodes[3].dispatch('mouseover', { clientX: 901, clientY: 300 });
  assert.equal(shelf.index, 3);
  assert.equal(shelf.shift(), 0, 'the row stays under the pointer');
  assert.equal(seen[seen.length - 1], '3');
  // content moving under a still pointer is not a hover
  shelf.nodes[4].dispatch('mouseover', { clientX: 901, clientY: 300 });
  assert.equal(shelf.index, 3);
  document.body.classList.remove('pointer');
  shelf.key(PL.KEY.RIGHT);
  assert.equal(shelf.index, 4);
  assert.equal(shelf.shift(), 4 * 280, 'keys lay the row out for the focus again');
  shelf.key(PL.KEY.LEFT);
  assert.equal(shelf.shift(), 3 * 280);
});

test('pointer: another row\'s card takes the stack\'s focus without scrolling the page', () => {
  const { PL, document } = domEnv([]);
  const host = PL.el('div');
  const rows = [0, 1, 2].map((r) => new PL.ui.Shelf({ title: 'Row ' + r, items: [film(r * 10), film(r * 10 + 1)] }));
  const stack = new PL.ui.VStack(host, { top: 640, anchor: (i, top) => (i === 0 ? top : 150) });
  stack.setZones(rows, 0);
  stack.focus(true);
  document.body.classList.add('pointer');
  // (the card's mouseover marks the event, which bubbles up to the stack)
  const ev = { clientX: 500, clientY: 900 };
  rows[1].onHover(1, ev);
  stack.inner.dispatch('mouseover', ev);
  assert.equal(stack.index, 1);
  assert.equal(rows[1].focused, true);
  assert.equal(rows[1].index, 1);
  assert.equal(stack.laidIndex(), 0, 'the page stays where it was');
  assert.equal(rows[0].el.classList.contains('zone-above'), false);
  stack.key(PL.KEY.DOWN);
  assert.equal(stack.index, 2);
  assert.equal(stack.laidIndex(), 2);
});

test('pointer on the TV: choosing a card cut off at the screen\'s edge pages the row instead of opening it', () => {
  const { PL, document } = domEnv([]);
  const opened = [];
  const shelf = new PL.ui.Shelf({ items: Array.from({ length: 20 }, (_, i) => film(i)), onSelect: (it) => opened.push(it.ratingKey) });
  shelf.attach();
  document.body.classList.add('pointer');
  shelf.onClick(6); // x 1776-2026: past the screen's edge (1920)
  assert.deepEqual(opened, []);
  assert.equal(shelf.index, 6);
  assert.equal(shelf.shift(), 6 * 280, 'it leads the next page');
  shelf.onClick(5); // now before the row's start: it ends the previous page
  assert.equal(shelf.index, 5);
  assert.ok(shelf.shift() < 5 * 280 && 96 + 5 * 280 - shelf.shift() + 250 <= 1920 - 96, 'on screen, at the right');
  shelf.onClick(4);
  assert.deepEqual(opened, ['4'], 'a card on screen opens');
});
