// End to end in a real browser, on the demo server (tools/demo): title pages keep their place and
// stay current. The focused pill survives a watched change, the season row and episode focus follow
// On Deck, quick actions on an episode refresh the page, and the pages you came from aren't pushed
// again (Go to show, Surprise Me > Details, Back from a profile's PIN). The TV and laptop share these.
//
// Needs playwright-core and Chrome (as test/playback-browser.test.mjs):
//   PLEXLITE_BROWSER_TESTS=1 [CHROMIUM=/path/to/chrome] node --test test/title-pages-browser.test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const ROOT = new URL('..', import.meta.url).pathname;
const RUN = process.env.PLEXLITE_BROWSER_TESTS === '1';
const SKIP = !RUN && 'set PLEXLITE_BROWSER_TESTS=1';
const expand = (p) => (p && p.startsWith('~/') ? join(homedir(), p.slice(2)) : p);
const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

let demo, browser, PORT;
before(async () => {
  if (!RUN) return;
  const require = createRequire(join(expand(process.env.PLAYWRIGHT_DIR || '~/.cache/plexlite-shots-tools'), 'node_modules/'));
  const { chromium } = require('playwright-core');
  const exe = expand(process.env.CHROMIUM) || (existsSync(MAC_CHROME) ? MAC_CHROME : undefined);
  PORT = await freePort();
  demo = spawn(process.execPath, [join(ROOT, 'tools/demo/server.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, fail) => { demo.stdout.once('data', ok); demo.once('exit', (code) => fail(new Error('the demo server stopped: ' + code))); });
  browser = await chromium.launch({ executablePath: exe });
});
after(async () => {
  if (browser) await browser.close();
  if (demo) demo.kill();
});

// A fresh app on the (shared) demo server; the server keeps watch state between tests.
async function app() {
  const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${PORT}/`);
  await page.waitForFunction(() => window.PL && PL.app && PL.app.ready, null, { timeout: 30000 });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const wait = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 15000 });
  const key = async (k, n = 1) => { for (let i = 0; i < n; i++) { await page.keyboard.press(k); await page.waitForTimeout(80); } };
  // opens a title's page from its library and waits until it is built
  const open = async (section, title) => {
    await ev(([sec, t]) => PL.plex.get('/library/sections/' + sec + '/all').then((mc) => {
      PL.app.push(PL.screens.details(mc.Metadata.filter((m) => m.title === t)[0]));
    }), [section, title]);
    await wait(() => { const s = PL.app.top(); return s.buttonRow && s.stack.zones.length > 2; });
  };
  const pill = () => ev(() => { const r = PL.app.top().buttonRow; return r.buttons[r.index].label; });
  const pills = () => ev(() => PL.app.top().buttonRow.buttons.map((b) => b.label));
  const sheetRows = () => ev(() => Array.from(PL.app.top().el.querySelectorAll('.sheet-row')).map((n) => n.textContent));
  // hold OK on episode i of the page's episode row, then the quick action with this label
  const quick = async (i, label) => {
    await ev((n) => { const s = PL.app.top(); s.stack.moveTo(s.stack.zones.indexOf(s.episodes)); s.episodes.index = n; s.episodes.render(); PL.app.longPress(); }, i);
    await wait(() => PL.app.top().overlay);
    const rows = await sheetRows();
    assert.ok(rows.includes(label), rows.join(', '));
    await key('ArrowDown', rows.indexOf(label));
    await key('Enter');
  };
  return { page, errors, ev, wait, key, open, pill, pills, quick };
}

test('Mark watched on a title page keeps the focus on the watched pill (#15)', { skip: SKIP, timeout: 60000 }, async () => {
  const { errors, open, pill, pills, key, wait } = await app();
  await open('1', 'Tears of Steel'); // part watched: Resume, From start, Watched…, Audio & subtitles
  await key('ArrowRight', (await pills()).indexOf('Watched…'));
  assert.equal(await pill(), 'Watched…');
  await key('Enter');
  await wait(() => PL.app.top().overlay);
  await key('Enter'); // Mark watched
  await wait(() => PL.app.top().buttonRow && PL.app.top().buttonRow.buttons[0].label === 'Play');
  assert.equal(await pill(), 'Mark unwatched');
  assert.deepEqual(errors, []);
});

test('a single-season show has no season row: Down from the pills reaches the episodes (#45)', { skip: SKIP, timeout: 60000 }, async () => {
  const { errors, ev, open, key } = await app();
  await open('2', 'Caminandes');
  const z = await ev(() => { const s = PL.app.top(); return { chips: !!s.chips, title: s.episodes.opts.title, season: s.seasons[0].title }; });
  assert.deepEqual(z, { chips: false, title: z.season, season: z.season });
  await key('ArrowDown');
  assert.equal(await ev(() => { const s = PL.app.top(); return s.stack.zones[s.stack.index] === s.episodes; }), true);
  assert.deepEqual(errors, []);
});

test('changing season focuses On Deck in its season; a failed season load puts the chip back (#48)', { skip: SKIP, timeout: 60000 }, async () => {
  const { errors, ev, wait, open } = await app();
  await open('2', 'NASA ScienceCasts'); // On Deck: S1 E3
  const deck = await ev(() => { const s = PL.app.top(); return { rk: s.onDeck.ratingKey, index: s.episodes.index }; });
  const choose = (i) => ev((n) => { const s = PL.app.top(); s.chips.index = n; s.chips.choose(); }, i);
  await choose(1);
  await wait(() => { const s = PL.app.top(); return s.episodes.items[0].parentRatingKey === s.seasons[1].ratingKey; });
  assert.equal(await ev(() => PL.app.top().episodes.index), 0);
  await choose(0);
  await wait(() => { const s = PL.app.top(); return s.episodes.items[0].parentRatingKey === s.seasons[0].ratingKey; });
  assert.equal(await ev(() => { const s = PL.app.top(); return s.episodes.current().ratingKey; }), deck.rk);
  // Season 2 fails to load: the chip and the season go back to Season 1, its episodes stay
  await ev(() => { const s = PL.app.top(); s.seasonEpisodes = {}; PL.plex.children = () => Promise.reject(new Error('offline')); });
  await choose(1);
  await wait(() => PL.app.top().chips.selected === 0);
  assert.deepEqual(await ev(() => { const s = PL.app.top(); return [s.seasonIndex, s.chips.index, s.episodes.items[0].parentRatingKey === s.seasons[0].ratingKey]; }), [0, 0, true]);
  assert.deepEqual(errors, []);
});

test('quick actions on a title page\'s episode refresh the page: Mark watched at once, Play on return (#8)', { skip: SKIP, timeout: 60000 }, async () => {
  const { errors, ev, wait, open, pills, quick } = await app();
  await open('2', 'Caminandes'); // E1 watched, E2 part watched, E3 new
  assert.match((await pills())[0], /^Resume S1 · E2/);
  await quick(1, 'Mark as watched');
  await wait(() => /^Play S1 · E3/.test(PL.app.top().buttonRow.buttons[0].label));
  await quick(2, 'Play');
  await wait(() => typeof PL.app.top().showOsd === 'function');
  // the player got 90 s into E3 (reported here, as the demo's video may not play headless)
  await ev(() => { const e = PL.app.stack[PL.app.stack.length - 2].episodes.items[2]; return PL.plex.timeline({ ratingKey: e.ratingKey, key: '/library/metadata/' + e.ratingKey, state: 'stopped', time: 90000, duration: e.duration }); });
  await ev(() => PL.app.pop());
  await wait(() => /^Resume S1 · E3 from 1:30/.test(PL.app.top().buttonRow.buttons[0].label));
  assert.deepEqual(errors, []);
});

test('Back from the player after Up Next crossed into the next season shows On Deck there (#9)', { skip: SKIP, timeout: 60000 }, async () => {
  const { errors, ev, wait, open } = await app();
  await open('2', 'NASA ScienceCasts');
  await ev(() => { const s = PL.app.top(); s.chips.index = 0; s.chips.choose(); });
  await wait(() => { const s = PL.app.top(); return s.episodes.items[0].parentRatingKey === s.seasons[0].ratingKey; });
  const last = await ev(() => { const s = PL.app.top(); const i = s.episodes.items.length - 1; s.stack.moveTo(s.stack.zones.indexOf(s.episodes)); s.episodes.index = i; s.episodes.onClick(i); return s.episodes.items[i]; });
  await wait(() => typeof PL.app.top().showOsd === 'function');
  // the player finished S1's last episode and Up Next got 90 s into S2 E1
  const next = await ev(() => { const s = PL.app.stack[PL.app.stack.length - 2]; return PL.plex.children(s.seasons[1].ratingKey).then((e) => e[0]); });
  const report = (e, time) => ev(([x, t]) => PL.plex.timeline({ ratingKey: x.ratingKey, key: '/library/metadata/' + x.ratingKey, state: 'stopped', time: t, duration: x.duration }), [e, time]);
  await report(last, Math.round(last.duration * 0.95));
  await report(next, 90000);
  await ev(() => PL.app.pop());
  await wait(() => /^Resume S2 · E1/.test(PL.app.top().buttonRow.buttons[0].label));
  const after = await ev(() => { const s = PL.app.top(); return { season: s.seasonIndex, chip: s.chips.selected, focused: s.episodes.current().ratingKey, onEpisodes: s.stack.zones[s.stack.index] === s.episodes }; });
  assert.deepEqual(after, { season: 1, chip: 1, focused: next.ratingKey, onEpisodes: true });
  // a watched change keeps the season and episode in view, wherever On Deck is
  await ev(() => { const s = PL.app.top(); s.chips.index = 0; s.chips.choose(); });
  await wait(() => { const s = PL.app.top(); return s.episodes.items[0].parentRatingKey === s.seasons[0].ratingKey; });
  await ev(() => { const s = PL.app.top(); s.episodes.index = 1; s.episodes.render(); return s.reload(); });
  assert.deepEqual(await ev(() => { const s = PL.app.top(); return [s.seasonIndex, s.episodes.index]; }), [0, 1]);
  assert.deepEqual(errors, []);
});

test('Go to show on an episode page opened from its show goes back to it, not to a copy (#22)', { skip: SKIP, timeout: 60000 }, async () => {
  const { errors, ev, wait, open, pills, key } = await app();
  await open('2', 'NASA Explorers');
  const depth = await ev(() => { PL.__show = PL.app.top(); PL.app.push(PL.screens.details(PL.__show.episodes.items[0])); return PL.app.stack.length; });
  await wait(() => { const s = PL.app.top(); return s !== PL.__show && s.buttonRow && s.stack.zones.length > 2; });
  await key('ArrowRight', (await pills()).indexOf('Go to show'));
  await key('Enter');
  await wait(() => PL.app.top() === PL.__show);
  assert.equal(await ev(() => PL.app.stack.length), depth - 1);
  assert.deepEqual(errors, []);
});

test('Surprise Me > Details takes the reveal\'s place, as Play does (#47)', { skip: SKIP, timeout: 60000 }, async () => {
  const { errors, ev, wait } = await app();
  const depth = await ev(() => { PL.app.top().surprise(); return PL.app.stack.length; });
  await wait(() => PL.app.top().pick && !PL.app.top().spinning);
  await ev(() => PL.app.top().details());
  await wait(() => PL.app.top().buttonRow && PL.app.top().stack.zones.length > 1);
  assert.equal(await ev(() => PL.app.stack.length), depth);
  assert.equal(await ev(() => PL.app.stack.some((s) => s.pick !== undefined)), false);
  assert.deepEqual(errors, []);
});

test('Back from a profile\'s PIN focuses the profile picked, not the current one (#51)', { skip: SKIP, timeout: 60000 }, async () => {
  const { errors, ev, wait, key } = await app();
  const focused = () => ev(() => { const n = document.querySelector('.fr-profile.focused .fr-pname'); return n && n.textContent; });
  await ev(() => PL.firstrun.pickProfile());
  await wait(() => document.querySelector('.fr-profile.focused'));
  assert.equal(await focused(), 'Demo');
  await key('ArrowRight', 2);
  assert.equal(await focused(), 'Guest');
  await key('Enter');
  await wait(() => document.querySelector('.fr-pin'));
  await key('Escape');
  await wait(() => !document.querySelector('.fr-pin') && document.querySelector('.fr-profile.focused'));
  assert.equal(await focused(), 'Guest');
  assert.deepEqual(errors, []);
});
