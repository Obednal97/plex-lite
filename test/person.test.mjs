// A person's page: js/person-data.js (who they are, their work in the libraries with the character
// they play, and what isn't there), and the TV's page over it (js/screens/person.js).
//   node --test test/person.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { domEnv, wait } from './fixtures/mini-dom.mjs';

const J = (x) => JSON.parse(JSON.stringify(x));
const film = (k, date, more) => ({ ratingKey: String(k), guid: 'plex://movie/' + k, type: 'movie', title: 'Film ' + k, year: Number(date.slice(0, 4)), originallyAvailableAt: date, ...more });
const credit = (k, role, date = '2001-01-01', type = 'movie') => ({ role, Metadata: { ratingKey: String(k), type, title: 'Film ' + k, year: Number(date.slice(0, 4)), originallyAvailableAt: date, thumb: 'https://img/' + k } });
const TAG = { id: 5, tagKey: 'abc', name: 'A. Person' };

// lib: what the actor filter finds; owned: what a lookup by guid finds; credits/about: Plex's online
// answers (null: unreachable); roles: ratingKey -> the character on the title itself
function env({ lib = [], owned = [], credits = null, about = null, roles = {}, profile = null, fail = null }) {
  const e = domEnv(['js/plex.js', 'js/person-data.js', 'js/online-title.js', 'js/screens/common.js', 'js/runtime.js', 'js/screens/details.js', 'js/screens/person.js']);
  const { PL } = e;
  PL.storage = { get: (k, d) => (k === 'profile' ? profile : d), set() {} };
  PL.app = { pushed: [], push(s) { this.pushed.push(s); }, pop() { this.popped = true; }, top() { return null; }, backdrop: { set() {} }, sections: [{ key: '1', type: 'movie', title: 'Movies' }] };
  PL.plugins = { request: () => Promise.resolve(null) };
  PL.toasts = [];
  PL.toast = (t) => PL.toasts.push(t);
  PL.warn = () => {};
  PL.asked = [];
  PL.plex.discover = (path) => {
    PL.asked.push(path);
    const mc = /credits$/.test(path) ? credits && { CreditGroup: credits } : about && { Metadata: [about] };
    return mc ? Promise.resolve(mc) : Promise.reject(new Error('offline'));
  };
  PL.plex.get = (path, params) => {
    PL.asked.push(path);
    if (fail && fail(path, params || {})) return Promise.reject(new Error('down'));
    if (path.startsWith('/library/metadata/')) {
      return Promise.resolve({ Metadata: path.split('/').pop().split(',').map((k) => ({ ratingKey: k, Role: roles[k] ? [{ id: 5, role: roles[k] }] : [] })) });
    }
    if (params.guid) { const ids = params.guid.split(','); return Promise.resolve({ Metadata: owned.filter((m) => ids.includes(m.guid)) }); }
    return Promise.resolve({ Metadata: J(lib) });
  };
  return PL;
}
const career = async (PL, filter = 'actor') => { const d = PL.person(TAG, filter); return d.career(await d.titles()); };

test('person: facts read as a line, with the age, or the age they died at', () => {
  const PL = env({});
  const now = new Date();
  const born = `${now.getFullYear() - 40}-01-01`;
  assert.equal(PL.person.facts({ knownFor: 'Acting', bornAt: born, birthPlace: 'Paris, France' }), `Acting · Born 1 January ${now.getFullYear() - 40} (age 40) in Paris, France`);
  assert.equal(PL.person.facts({ bornAt: '1957-03-21', diedAt: '2023-10-20', birthPlace: 'Hurstpierpoint' }), 'Born 21 March 1957 in Hurstpierpoint · Died 20 October 2023 (aged 66)');
  assert.equal(PL.person.facts({ bornAt: '1957-03-21', diedAt: '2023-03-20' }), 'Born 21 March 1957 · Died 20 March 2023 (aged 65)', 'the day before the birthday');
  assert.equal(PL.person.facts({ birthPlace: 'Greece' }), 'Born in Greece');
  assert.equal(PL.person.facts({}), '');
});

test('person: characters come from the credits; a title they miss is asked of the server', async () => {
  const PL = env({ lib: [film(2, '2010-01-01'), film(1, '2005-01-01')], credits: [{ type: 'actor', Credit: [credit(2, 'Belle')] }], roles: { 1: 'Sam', 2: 'wrong' } });
  const w = await career(PL);
  assert.deepEqual(J(w.results[0].items.map((i) => i.role)), ['Belle', 'Sam']);
  assert.ok(PL.asked.includes('/library/metadata/1'), 'only the one without a character');
});

test('person: a title in the library that only the credits name joins its library, by date', async () => {
  const PL = env({ lib: [film(3, '2010-01-01'), film(1, '2000-01-01')], owned: [film(2, '2005-01-01')], credits: [{ type: 'actor', Credit: [credit(1, 'A'), credit(2, 'Guest'), credit(3, 'C')] }] });
  const w = await career(PL);
  assert.deepEqual(J(w.results[0].items.map((i) => [i.ratingKey, i.role])), [['3', 'C'], ['2', 'Guest'], ['1', 'A']]);
  assert.equal(w.missing.length, 0);
});

test('person: the rest of the career is what isn\'t in the library, newest first, without archive footage or other jobs', async () => {
  const PL = env({ lib: [film(1, '2000-01-01')], credits: [
    { type: 'actor', Credit: [credit(1, 'A'), credit(7, 'Old', '1990-01-01'), credit(8, 'New', '2020-01-01'), credit(9, 'Belle (archive Footage)')] },
    { type: 'appeared', Credit: [credit(10, 'Self')] },
    { type: 'director', Credit: [credit(11, 'Director')] },
  ] });
  const w = await career(PL);
  assert.deepEqual(J(w.missing.map((i) => [i.title, i.role])), [['Film 8', 'New'], ['Film 7', 'Old']]);
  const d = await career(PL, 'director');
  assert.deepEqual(J(d.missing.map((i) => i.title)), ['Film 11']);
  assert.equal(d.missing[0].role, undefined, 'a job isn\'t a character');
});

test('person: nothing is called missing when a library didn\'t answer, or for a profile that isn\'t the owner\'s', async () => {
  const credits = [{ type: 'actor', Credit: [credit(7, 'X')] }];
  assert.equal((await career(env({ credits }))).missing.length, 1);
  assert.equal((await career(env({ credits, fail: (p, q) => q.guid }))).missing.length, 0);
  assert.equal((await career(env({ credits, fail: (p, q) => q.actor }))).missing.length, 0);
  assert.equal((await career(env({ credits, profile: { uuid: 'kid', admin: false } }))).missing.length, 0);
  assert.equal((await career(env({ credits, profile: { uuid: 'me', admin: true } }))).missing.length, 1);
});

test('person: without Plex\'s online service the page still has the titles and characters', async () => {
  const PL = env({ lib: [film(1, '2000-01-01')], roles: { 1: 'Sam' } });
  const screen = PL.screens.person(TAG, { filter: 'actor' });
  screen.show();
  await wait(10);
  assert.equal(screen.el.querySelectorAll('.shelf').length, 1);
  assert.equal(screen.el.querySelector('.card-role').textContent, 'Sam');
  assert.equal(screen.el.querySelector('.person-bio').style.display, 'none');
});

test('person page: facts, bio (OK opens it all), characters, and a last row of what isn\'t in the library', async () => {
  const PL = env({ lib: [film(1, '2000-01-01')], about: { knownFor: 'Acting', birthPlace: 'Paris', summary: 'Long life.' },
    credits: [{ type: 'actor', Credit: [credit(1, 'Belle'), credit(7, 'Zed')] }] });
  const K = PL.KEY;
  const screen = PL.screens.person(TAG, { filter: 'actor' });
  screen.show();
  await wait(10);
  assert.equal(screen.el.querySelector('.person-facts').textContent, 'Acting · Born in Paris');
  assert.match(screen.el.querySelector('.person-bio').textContent, /Long life\./);
  const titles = screen.el.querySelectorAll('.shelf-title').map((n) => n.textContent);
  assert.deepEqual(J(titles), ['Movies', 'Not in your library']);
  assert.deepEqual(J(screen.el.querySelectorAll('.card-role').map((n) => n.textContent)), ['Belle', 'Zed']);
  // focus starts on their titles; Up reaches the bio
  screen.key(K.UP);
  screen.key(K.ENTER);
  assert.match(PL.app.pushed[0].el.textContent, /Long life\./);
  screen.key(K.DOWN);
  screen.key(K.DOWN);
  screen.key(K.ENTER);
  assert.equal(PL.app.pushed.length, 2, 'a title that isn\'t there has a page too');
  assert.equal(PL.app.pushed[1].item.title, 'Film 7');
  assert.equal(PL.app.pushed[1].item.online, true);
  assert.equal(screen.key(K.OK_LONG), true, 'but no quick actions');
  assert.equal(PL.app.pushed.length, 2);
});

test('person page: someone with nothing in the libraries still shows their career', async () => {
  const PL = env({ credits: [{ type: 'actor', Credit: [credit(7, 'Zed')] }] });
  const screen = PL.screens.person(TAG);
  screen.show();
  await wait(10);
  assert.deepEqual(J(screen.el.querySelectorAll('.shelf-title').map((n) => n.textContent)), ['Not in your library']);
  assert.equal(screen.el.querySelector('.grid-empty').style.display, 'none');
});

test('person page: rows that arrive late keep the focus where it was moved to', async () => {
  const PL = env({ lib: [film(1, '2002-01-01'), film(2, '2000-01-01')], credits: [{ type: 'actor', Credit: [credit(7, 'Zed')] }] });
  const real = PL.plex.discover;
  let go;
  const gate = new Promise((r) => { go = r; });
  PL.plex.discover = (p) => gate.then(() => real(p));
  const screen = PL.screens.person(TAG);
  screen.show();
  await wait(5);
  screen.key(PL.KEY.RIGHT);
  go();
  await wait(10);
  assert.equal(screen.el.querySelectorAll('.shelf').length, 2);
  assert.match(screen.el.querySelector('.card.focused').textContent, /Film 2/);
});

test('person page: a lookup that fails on coming back keeps the rows on screen', async () => {
  let down = false;
  const PL = env({ lib: [film(1, '2000-01-01')], credits: [{ type: 'actor', Credit: [credit(7, 'Zed')] }], fail: (p, q) => down && q.guid });
  const w = PL.person(TAG, 'actor');
  await w.career(await w.titles());
  down = true;
  assert.equal((await w.career(await w.titles())).failed, true);
  down = false;
  const screen = PL.screens.person(TAG);
  screen.show();
  await wait(10);
  down = true;
  const now = Date.now;
  Date.now = () => now() + 20000;
  try { screen.hide(); screen.show(); } finally { Date.now = now; }
  await wait(10);
  assert.deepEqual(J(screen.el.querySelectorAll('.shelf-title').map((n) => n.textContent)), ['Movies', 'Not in your library']);
});

test('person page: with no titles at all, OK still opens the biography', async () => {
  for (const late of [false, true]) {
    const PL = env({ about: { summary: 'Long life.' } });
    const real = PL.plex.discover;
    if (late) PL.plex.discover = (p) => (/credits/.test(p) ? real(p) : wait(15).then(() => real(p)));
    const screen = PL.screens.person(TAG);
    screen.show();
    await wait(30);
    assert.match(screen.el.querySelector('.grid-empty').textContent, /Nothing with/);
    assert.ok(screen.el.querySelector('.person-bio').classList.contains('focused'), 'late: ' + late);
    screen.key(PL.KEY.ENTER);
    assert.equal(PL.app.pushed.length, 1);
  }
});
