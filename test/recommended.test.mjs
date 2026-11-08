// Coming back to a library's Recommended (js/screens/library.js RecommendedMode.refresh): a row that
// appeared since (Continue Watching after a first watch) is added, an emptied one goes, and the cards
// of unchanged titles are kept rather than rebuilt (js/ui.js Shelf.replaceItems).
//   node --test test/recommended.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { domEnv, wait } from './fixtures/mini-dom.mjs';

const film = (k, extra) => Object.assign({ ratingKey: String(k), type: 'movie', title: 'Film ' + k, thumb: '/t/' + k }, extra);
const hub = (id, title, items) => ({ hubIdentifier: id, title, type: 'movie', size: items.length, Metadata: items });
const ADDED = hub('movie.recentlyadded.1', 'Recently Added', [film(1), film(2), film(3)]);
const GENRE = hub('movie.genre.1', 'Comedy', [film(4), film(5)]);

function env(answers) {
  const e = domEnv(['js/plex.js', 'js/screens/library.js']);
  const { PL } = e;
  PL.storage = { get: (k, d) => d, set() {} };
  PL.app = { push() {}, top() { return null; }, tabsFocused: false, tabs: { show() {} }, focusTabs() {}, backdrop: { set() {}, dim() {} } };
  PL.plex.server = { uri: 'http://plex.test', token: 't' };
  let n = 0;
  PL.plex.get = () => Promise.resolve({ Hub: answers[Math.min(n++, answers.length - 1)] });
  const screen = PL.screens.library({ key: '1', type: 'movie', title: 'Movies' });
  screen.show();
  return { PL, screen, rec: screen.mode };
}

const titles = (rec) => rec.stack.zones.map((z) => z.opts.title);

async function comeBack(rec, screen) {
  rec.loadedAt = 0; // as if the viewer was away for a while
  screen.hide();
  screen.show();
  await wait(10);
}

test('recommended: a row that appears above while away (Continue Watching) is added, focus stays on its row', async () => {
  const cw = hub('movie.inprogress.1', 'Continue Watching', [film(9, { viewOffset: 60000 })]);
  const { rec, screen } = env([[ADDED, GENRE], [cw, ADDED, GENRE]]);
  await wait(10);
  assert.deepEqual(titles(rec), ['Recently Added', 'Comedy']);
  assert.equal(rec.stack.index, 0);
  const added = rec.stack.zones[0];
  const kept = rec.stack.zones[1];
  await comeBack(rec, screen);
  assert.deepEqual(titles(rec), ['Continue Watching', 'Recently Added', 'Comedy']);
  assert.equal(rec.stack.current(), added);
  assert.equal(rec.stack.zones[2], kept, 'unchanged rows are the same shelves');
});

test('recommended: when the top row the focus was on goes, the focus goes to the new top row', async () => {
  const cw = hub('movie.inprogress.1', 'Continue Watching', [film(9, { viewOffset: 60000 })]);
  const { rec, screen } = env([[cw, ADDED, GENRE], [ADDED, GENRE]]);
  await wait(10);
  assert.equal(rec.stack.index, 0);
  await comeBack(rec, screen);
  assert.deepEqual(titles(rec), ['Recently Added', 'Comedy']);
  assert.equal(rec.stack.index, 0);
});

test('recommended: an emptied row goes, and the focus stays on its own row', async () => {
  const cw = hub('movie.inprogress.1', 'Continue Watching', [film(9, { viewOffset: 60000 })]);
  const { rec, screen } = env([[cw, ADDED, GENRE], [ADDED, GENRE]]);
  await wait(10);
  rec.stack.moveTo(2);
  const comedy = rec.stack.current();
  await comeBack(rec, screen);
  assert.deepEqual(titles(rec), ['Recently Added', 'Comedy']);
  assert.equal(rec.stack.current(), comedy);
});

test('recommended: unchanged cards are kept; a title whose progress changed is redrawn', async () => {
  const again = hub('movie.recentlyadded.1', 'Recently Added', [film(1), film(2, { viewOffset: 30000 }), film(3)]);
  const { rec, screen } = env([[ADDED, GENRE], [again, GENRE]]);
  await wait(10);
  const shelf = rec.stack.zones[0];
  const before = Object.assign({}, shelf.nodes);
  await comeBack(rec, screen);
  assert.equal(shelf.nodes[0], before[0]);
  assert.equal(shelf.nodes[2], before[2]);
  assert.notEqual(shelf.nodes[1], before[1]);
  assert.equal(shelf.items[1].viewOffset, 30000);
});
