// End to end in a real browser, on the demo server: the TV's page for a title that isn't in the
// library, and Request on the demo's Overseerr. The phone's is in test/touch-screens-browser.test.mjs.
//
// Needs playwright-core and Chrome (as test/playback-browser.test.mjs):
//   PLEXLITE_BROWSER_TESTS=1 [CHROMIUM=/path/to/chrome] node --test test/online-title-browser.test.mjs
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

test('browser: a title that isn\'t in the library opens its page, and Request asks Overseerr', { skip: !RUN && 'set PLEXLITE_BROWSER_TESTS=1', timeout: 120000 }, async () => {
  const require = createRequire(join(expand(process.env.PLAYWRIGHT_DIR || '~/.cache/plexlite-shots-tools'), 'node_modules/'));
  const { chromium } = require('playwright-core');
  const exe = expand(process.env.CHROMIUM) || (existsSync(MAC_CHROME) ? MAC_CHROME : undefined);
  const PORT = await freePort();
  const demo = spawn(process.execPath, [join(ROOT, 'tools/demo/server.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, fail) => { demo.stdout.once('data', ok); demo.once('exit', (code) => fail(new Error('the demo server stopped: ' + code))); });
  const browser = await chromium.launch({ executablePath: exe });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.waitForFunction(() => window.PL && PL.app && PL.app.ready, null, { timeout: 30000 });
    await page.evaluate(() => {
      // signed in to the demo's Overseerr before: the session comes back by itself
      const key = PL.overseerr.profileKey({ profile: () => null, plexToken: () => PL.plex.token });
      PL.storage.set('plugin.overseerr.config', { url: location.origin, profiles: { [key]: { user: { id: 1, displayName: 'Demo', permissions: 2 }, at: 1 } } });
      return PL.plex.get('/hubs/search', { query: 'Cary Grant' }).then((mc) => {
        const p = mc.Hub.find((h) => h.type === 'actor').Directory[0];
        PL.app.push(PL.screens.person({ id: p.id, name: p.tag, tagKey: p.tagKey, thumb: p.thumb }));
      });
    });
    await page.locator('.shelf-title', { hasText: 'Not in your library' }).waitFor();
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(400);
    await page.keyboard.press('Enter');
    const pill = page.locator('.details .btn-label');
    await pill.filter({ hasText: /^Request$/ }).waitFor();
    assert.equal(await page.locator('.details .btn').count(), 1);
    assert.equal(await page.locator('.details .hero-title').textContent(), 'North by Northwest');
    await page.waitForTimeout(600);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await page.keyboard.press('Enter');
    await pill.filter({ hasText: /Requested|Processing/ }).waitFor();
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-after.png') });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    demo.kill();
  }
});
