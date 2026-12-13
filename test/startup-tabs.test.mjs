// Startup (js/app.js load): the tabs show as soon as the libraries answer, without waiting for the
// DVR check, and Live TV's tab joins when that answers, with the selected and focused tabs kept. On a
// phone (web/touch/shell.js) it joins the bottom tabs without dropping the pages already open.
//   node --test test/startup-tabs.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { domEnv, wait } from './fixtures/mini-dom.mjs';

const ROOT = new URL('..', import.meta.url).pathname;

// phone: the web build at phone width, with the touch layer
function start(phone) {
  const { win, document } = domEnv([], { bare: true });
  const run = (f) => vm.runInContext(readFileSync(ROOT + f, 'utf8'), win, { filename: f });
  if (phone) {
    win.PL_PLATFORM = 'web';
    win.matchMedia = () => ({ matches: false, addListener() {}, addEventListener() {} });
    win.Event = class { constructor(t) { this.type = t; } };
    win.scrollTo = () => {};
    document.documentElement.clientWidth = 400;
  }
  document.getElementById = () => document.body;
  ['js/core.js', 'js/plex.js', 'js/icons.js', 'js/ui.js', 'js/app.js'].forEach(run);
  if (phone) ['web/web-input.js', 'web/touch/logic.js', 'web/touch/kit.js'].forEach(run);
  const PL = win.PL;
  const screen = (name) => () => ({ name, root: true, el: document.createElement('div') });
  PL.screens = { search: screen('search'), library: screen('library'), livetv: screen('livetv'), settings: screen('settings'), player: screen('player') };
  if (phone) run('web/touch/shell.js');
  PL.toast = () => {};
  PL.plex.init = () => {};
  PL.storage = { get: (k, d) => (k === 'tip.holdOk' ? true : d), set() {} };
  let answer;
  const dvr = new Promise((r) => { answer = r; });
  PL.plex.sections = () => Promise.resolve([{ key: '1', type: 'movie', title: 'Movies' }, { key: '2', type: 'show', title: 'TV Shows' }]);
  PL.plex.get = (path) => (path === '/livetv/dvrs' ? dvr : Promise.resolve({}));
  PL.plex.checkProfileAdmin = () => {};
  PL.plex.user = () => Promise.resolve({});
  PL.plex.server = { machineId: 'm' };
  let load = null;
  PL.firstrun = { run: (fn) => { load = fn; } };
  PL.app.init();
  load({ name: 'Home' });
  return { PL, app: PL.app, T: PL.touch, answer, ids: (list) => Array.from(list || PL.app.tabs.tabs, (t) => t.id) };
}

test('startup: the tabs show before the DVR check answers; Live TV joins after, keeping the tab', async () => {
  const { app, answer, ids } = start();
  await wait(5);
  assert.equal(app.ready, true);
  assert.deepEqual(ids(), ['search', 'section.1', 'section.2', 'settings']);
  assert.equal(app.top().name, 'library');
  assert.equal(app.tabs.selected, 2, 'TV Shows');
  // the viewer is on Settings in the tab bar when the answer comes
  app.focusTabs();
  app.tabs.index = 3;
  const shown = app.top();
  answer({ Dvr: [{ key: '1' }] });
  await wait(5);
  assert.deepEqual(ids(), ['search', 'section.1', 'section.2', 'livetv', 'settings']);
  assert.equal(app.tabs.selected, 2);
  assert.equal(app.tabs.index, 4, 'focus stays on Settings');
  assert.equal(app.top(), shown, 'the screen is not rebuilt');
});

test('startup: no DVR, no Live TV tab', async () => {
  const { answer, ids } = start();
  answer({ Dvr: [] });
  await wait(5);
  assert.deepEqual(ids(), ['search', 'section.1', 'section.2', 'settings']);
});

test('startup on a phone: Live TV joins the bottom tabs and the open page stays', async () => {
  const { T, answer, ids } = start(true);
  await wait(5);
  assert.equal(T.engaged, true);
  assert.deepEqual(ids(T.tabs), ['section.1', 'section.2', 'search']);
  const tab = T.tab.id;
  const page = T.tab.stack[0];
  answer({ Dvr: [{ key: '1' }] });
  await wait(5);
  assert.deepEqual(ids(T.tabs), ['section.1', 'section.2', 'livetv', 'search']);
  assert.equal(T.tab.id, tab);
  assert.equal(T.tab.stack[0], page);
  assert.ok(T.tab.button.classList.contains('on'));
});
