// A screen whose first load fails shows the error with Try again (js/ui.js ui.Status), and Try again
// loads it: a library's Recommended and its grid (js/screens/library.js), a title's page
// (js/screens/details.js), a person's page (js/screens/person.js), where a library that didn't
// answer is an error rather than "Nothing with …", Collections and a collection's titles. A later page
// of a grid that fails says so in a toast and leaves the grid as it is.
//   node --test test/load-errors.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { domEnv, wait } from './fixtures/mini-dom.mjs';

const film = (k) => ({ ratingKey: String(k), type: 'movie', title: 'Film ' + k, thumb: '/t/' + k });
const down = () => Object.assign(new Error('offline'), { code: 'NETWORK' });

// answer(path, n): the server's answer to the nth request for that kind of path (throws to fail)
function env(answer) {
  const e = domEnv(['js/plex.js', 'js/az.js', 'js/screens/common.js', 'js/screens/library.js', 'js/runtime.js', 'js/screens/details.js', 'js/person-data.js', 'js/screens/person.js']);
  const { PL } = e;
  PL.storage = { get: (k, d) => d, set() {} };
  PL.app = { push() {}, top() { return null; }, tabsFocused: false, tabs: { show() {} }, focusTabs() {}, backdrop: { set() {}, dim() {} },
    sections: [{ key: '1', type: 'movie', title: 'Movies' }] };
  PL.toasts = [];
  PL.toast = (text) => PL.toasts.push(text);
  PL.warn = () => {};
  const seen = {};
  PL.plex.get = (path) => {
    const kind = path.replace(/\d+/g, 'N');
    seen[kind] = (seen[kind] || 0) + 1;
    try { return Promise.resolve(answer(kind, seen[kind])); } catch (err) { return Promise.reject(err); }
  };
  return PL;
}

const K = (PL, name) => PL.KEY[name];
const tryAgain = (status) => status.el.querySelector('.btn');

test('load errors: Recommended shows the error with Try again, focused; OK loads the rows', async () => {
  const PL = env((kind, n) => {
    if (n === 1) throw down();
    return { Hub: [{ hubIdentifier: 'movie.recentlyadded.1', title: 'Recently Added', type: 'movie', size: 1, Metadata: [film(1)] }] };
  });
  const screen = PL.screens.library({ key: '1', type: 'movie', title: 'Movies' });
  screen.show();
  await wait(5);
  const rec = screen.mode;
  assert.ok(tryAgain(rec.status), 'Try again is there');
  assert.ok(tryAgain(rec.status).classList.contains('focused'));
  assert.equal(screen.key(K(PL, 'ENTER')), true);
  await wait(5);
  assert.equal(rec.stack.zones.length, 1);
  assert.equal(rec.status.el.style.display, 'none');
});

test('load errors: the library grid\'s first page failing offers Try again below the filters', async () => {
  const PL = env((kind, n) => {
    if (kind === '/library/sections/N/all' && n === 1) throw down();
    if (kind === '/library/sections/N/all') return { totalSize: 2, Metadata: [film(1), film(2)] };
    return {};
  });
  const screen = PL.screens.library({ key: '1', type: 'movie', title: 'Movies' });
  screen.setMode(1);
  screen.show();
  await wait(5);
  const all = screen.mode;
  assert.equal(all.area, 'bar');
  assert.ok(tryAgain(all.empty));
  assert.equal(screen.key(K(PL, 'DOWN')), true, 'Down reaches Try again');
  assert.equal(all.area, 'retry');
  assert.ok(tryAgain(all.empty).classList.contains('focused'));
  screen.key(K(PL, 'ENTER'));
  await wait(5);
  assert.equal(all.grid.total, 2);
  assert.equal(tryAgain(all.empty), null);
  assert.equal(all.area, 'bar');
  screen.key(K(PL, 'DOWN'));
  assert.equal(all.area, 'grid');
});

test('load errors: a later page of the library grid failing says so in a toast, not over the grid', async () => {
  const PL = env((kind, n) => {
    if (kind === '/library/sections/N/all' && n === 2) throw down();
    if (kind === '/library/sections/N/all') return { totalSize: 200, Metadata: Array.from({ length: 70 }, (_, i) => film(i + 1)) };
    return {};
  });
  const screen = PL.screens.library({ key: '1', type: 'movie', title: 'Movies' });
  screen.setMode(1);
  screen.show();
  await wait(5);
  const all = screen.mode;
  all.grid.ensurePage(1);
  await wait(5);
  assert.equal(PL.toasts.length, 1);
  assert.equal(all.empty.el.textContent, '');
  all.grid.ensurePage(1);
  await wait(5);
  assert.equal(all.grid.items[70].ratingKey, '1', 'asked for again, it loads');
  assert.equal(all.empty.el.textContent, '');
});

test('load errors: Collections offers Try again, Up still reaches the sub-tabs, and OK loads them', async () => {
  const PL = env((kind, n) => {
    if (kind === '/library/sections/N/collections' && n === 1) throw down();
    if (kind === '/library/sections/N/collections') return { totalSize: 1, Metadata: [{ ratingKey: '40', type: 'collection', title: 'Set' }] };
    return {};
  });
  const screen = PL.screens.library({ key: '1', type: 'movie', title: 'Movies' });
  screen.setMode(2);
  screen.show();
  await wait(5);
  const col = screen.mode;
  assert.ok(tryAgain(col.empty).classList.contains('focused'));
  screen.key(K(PL, 'UP'));
  assert.equal(screen.area, 'subnav');
  screen.key(K(PL, 'DOWN'));
  assert.equal(screen.mode, col);
  assert.ok(tryAgain(col.empty).classList.contains('focused'));
  assert.equal(screen.key(K(PL, 'ENTER')), true);
  await wait(5);
  assert.equal(col.grid.total, 1);
  assert.equal(tryAgain(col.empty), null);
});

test('load errors: a collection\'s titles offer Try again, and OK loads them', async () => {
  const PL = env((kind, n) => {
    if (n === 1) throw down();
    return { totalSize: 2, Metadata: [film(1), film(2)] };
  });
  const screen = PL.screens.items('Set', '/library/collections/40/children', {});
  screen.show();
  await wait(5);
  const status = screen.el.querySelector('.grid-empty');
  assert.ok(status.querySelector('.btn.focused'));
  assert.equal(screen.key(K(PL, 'ENTER')), true);
  await wait(5);
  assert.equal(status.style.display, 'none');
  assert.match(screen.el.querySelector('.page-count').textContent, /2 titles/);
});

test('load errors: a title\'s page shows Try again, and OK loads it', async () => {
  const PL = env((kind, n) => {
    if (n === 1) throw down();
    return kind === '/library/metadata/N' ? { Metadata: [film(7)] } : {};
  });
  const screen = PL.screens.details({ ratingKey: '7', type: 'movie' });
  screen.show();
  await wait(5);
  assert.ok(tryAgain(screen.status));
  assert.ok(tryAgain(screen.status).classList.contains('focused'));
  screen.key(K(PL, 'ENTER'));
  await wait(5);
  assert.ok(screen.stack.zones.length > 0);
  assert.equal(screen.status.el.style.display, 'none');
});

test('load errors: a person\'s page says the server didn\'t answer, not "Nothing with"; Try again loads it', async () => {
  const PL = env((kind, n) => {
    if (n === 1) throw down();
    return { Metadata: [film(3)] };
  });
  const screen = PL.screens.person({ id: 5, name: 'A. Person' });
  screen.show();
  await wait(5);
  const status = screen.el.querySelector('.grid-empty');
  assert.doesNotMatch(status.textContent, /Nothing with/);
  assert.ok(status.querySelector('.btn'));
  screen.key(K(PL, 'ENTER'));
  await wait(5);
  assert.equal(status.style.display, 'none');
  assert.equal(screen.el.querySelectorAll('.shelf').length, 1);
});

test('load errors: a person with nothing in the libraries still reads "Nothing with"', async () => {
  const PL = env(() => ({ Metadata: [] }));
  const screen = PL.screens.person({ id: 5, name: 'A. Person' });
  await wait(5);
  assert.match(screen.el.querySelector('.grid-empty').textContent, /Nothing with A\. Person/);
});
