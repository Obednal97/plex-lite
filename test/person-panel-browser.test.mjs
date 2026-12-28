// End to end in a real browser, on the demo server: a cast member's side panel in the TV and laptop
// player (js/screens/person-panel.js). The phone's is in test/touch-screens-browser.test.mjs.
//
// Needs playwright-core and Chrome (as test/playback-browser.test.mjs):
//   PLEXLITE_BROWSER_TESTS=1 [CHROMIUM=/path/to/chrome] node --test test/person-panel-browser.test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const ROOT = new URL('..', import.meta.url).pathname;
const RUN = process.env.PLEXLITE_BROWSER_TESTS === '1';
const expand = (p) => (p && p.startsWith('~/') ? join(homedir(), p.slice(2)) : p);
const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

test('browser: OK on a cast member opens their panel over the playing video; Back returns to them', { skip: !RUN && 'set PLEXLITE_BROWSER_TESTS=1', timeout: 180000 }, async () => {
  const require = createRequire(join(expand(process.env.PLAYWRIGHT_DIR || '~/.cache/plexlite-shots-tools'), 'node_modules/'));
  const { chromium } = require('playwright-core');
  const exe = expand(process.env.CHROMIUM) || (existsSync(MAC_CHROME) ? MAC_CHROME : undefined);
  const PORT = await freePort();
  const demo = spawn(process.execPath, [join(ROOT, 'tools/demo/server.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, fail) => { demo.stdout.once('data', ok); demo.once('exit', (code) => fail(new Error('the demo server stopped: ' + code))); });
  const browser = await chromium.launch({ executablePath: exe, args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.waitForFunction(() => window.PL && PL.app && PL.app.ready, null, { timeout: 30000 });
    await page.evaluate(() => PL.plex.get('/library/sections/1/all').then((mc) => {
      window.player = PL.screens.player(mc.Metadata.find((m) => m.title === 'Charade'), { offset: 0 });
      PL.app.push(window.player);
    }));
    await page.waitForFunction(() => player.state === 'playing' && player.video.currentTime > 0.3, null, { timeout: 90000 });
    const press = async (...keys) => { for (const k of keys) { await page.keyboard.press(k); await page.waitForTimeout(250); } };
    const openCast = () => page.evaluate(() => { player.showOsd('bar'); player.focusTab(player.tabs.findIndex((t) => t.id === 'cast')); });
    await openCast();
    await press('ArrowDown');
    const at = await page.evaluate(() => {
      const tab = player.tabs[player.tabIndex];
      tab.index = player.castFor(player.full).findIndex((p) => p.name === 'Cary Grant');
      player.paintCards(tab);
      return tab.index;
    });
    await press('Enter');
    await page.locator('.pp-heading', { hasText: 'Not in your library' }).waitFor();
    const seen = await page.evaluate(() => ({
      name: document.querySelector('.pp-name').textContent, facts: document.querySelector('.pp-facts').textContent,
      rows: document.querySelectorAll('.pp-row').length, as: document.querySelectorAll('.pp-as').length,
      osd: player.osdHidden, held: Object.keys(player.held).length, t: player.video.currentTime,
    }));
    assert.equal(seen.name, 'Cary Grant');
    assert.match(seen.facts, /Born 18 January 1904/);
    assert.ok(seen.rows > 1 && seen.as > 0);
    assert.equal(seen.osd, true, 'the controls are out of the way');
    assert.equal(seen.held, 0, 'the OK that opened it isn\'t still held');
    await page.waitForFunction((t) => player.state === 'playing' && player.video.currentTime > t + 0.3, seen.t);

    // the remote's play/pause still works; Up from the first title reaches the biography
    await page.evaluate(() => PL.app.press(PL.KEY.PAUSE));
    await page.waitForFunction(() => player.video.paused);
    await page.evaluate(() => PL.app.press(PL.KEY.PLAY));
    await page.waitForFunction(() => !player.video.paused);
    await press('ArrowUp');
    assert.equal(await page.locator('.person-bio.focused').count(), 1);

    // Up Next arriving behind the panel waits for it
    await page.evaluate(() => player.showUpNext({ type: 'movie', ratingKey: '1', title: 'Next', duration: 60000 }));
    await page.waitForTimeout(2300);
    assert.equal(await page.evaluate(() => player.ecCount.textContent), 'in 10');
    await page.evaluate(() => player.hideUpNext());

    // Back: the same person in the Cast tab
    await press('Escape');
    assert.deepEqual(await page.evaluate(() => [PL.app.top() === player, player.zone, player.tabs[player.tabIndex].index, !!document.querySelector('.person-panel')]), [true, 'cards', at, false]);

    // a title asks first: keep watching, then open
    await press('Enter');
    await page.locator('.pp-row').first().waitFor();
    await press('Enter');
    await page.evaluate(() => PL.app.top().key(PL.KEY.ENTER, { repeat: true })); // OK still held from opening it
    assert.equal(await page.locator('.sheet-row').count(), 2, 'a held OK doesn\'t answer');
    await press('ArrowDown', 'Enter'); // Keep watching
    assert.equal(await page.locator('.sheet-row').count(), 0);
    assert.equal(await page.evaluate(() => player.state), 'playing');
    await press('Enter');
    await press('Enter');
    await page.waitForFunction(() => player.state === 'stopped' && PL.app.stack.indexOf(player) === -1 && !document.querySelector('.person-panel'));
    await page.locator('.details').waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    demo.kill();
  }
});
