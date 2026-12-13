// End to end in a real browser, on the demo server (tools/demo): choosing an episode on a show's
// page, and in an episode page's "More in" row, plays it straight away (the page is one step away:
// hold OK, Go to episode). The TV and laptop builds share this screen.
//
// Needs playwright-core and Chrome (as test/playback-browser.test.mjs):
//   PLEXLITE_BROWSER_TESTS=1 [CHROMIUM=/path/to/chrome] node --test test/episode-select-browser.test.mjs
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

test('browser: an episode chosen on a show or episode page plays at once', { skip: !RUN && 'set PLEXLITE_BROWSER_TESTS=1', timeout: 120000 }, async () => {
  const require = createRequire(join(expand(process.env.PLAYWRIGHT_DIR || '~/.cache/plexlite-shots-tools'), 'node_modules/'));
  const { chromium } = require('playwright-core');
  const exe = expand(process.env.CHROMIUM) || (existsSync(MAC_CHROME) ? MAC_CHROME : undefined);
  const PORT = await freePort();
  const demo = spawn(process.execPath, [join(ROOT, 'tools/demo/server.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, fail) => { demo.stdout.once('data', ok); demo.once('exit', (code) => fail(new Error('the demo server stopped: ' + code))); });
  const browser = await chromium.launch({ executablePath: exe });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 } })).newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.waitForFunction(() => window.PL && PL.app && PL.app.ready, null, { timeout: 30000 });
    const top = (fn, arg) => page.evaluate(fn, arg);
    // a details page's episode row, once it has loaded
    const shelf = () => page.waitForFunction(() => { const s = PL.app.top(); return s.episodes && s.episodes.items.length > 1; }, null, { timeout: 20000 });
    const choose = (i) => top((n) => { const s = PL.app.top(); s.episodes.onClick(n); return s.episodes.items[n].ratingKey; }, i);
    const topIsPlayerOf = async (rk) => {
      await page.waitForFunction(() => typeof PL.app.top().showOsd === 'function', null, { timeout: 10000 });
      assert.equal(await top(() => String(PL.app.top().item.ratingKey)), String(rk));
    };

    await top(() => PL.plex.get('/library/sections/2/all').then((mc) => PL.app.push(PL.screens.details(mc.Metadata[0]))));
    await shelf();
    await topIsPlayerOf(await choose(1));

    await top(() => PL.app.pop());
    await top(() => { const s = PL.app.top(); PL.app.push(PL.screens.details(s.episodes.items[0])); });
    await shelf();
    await topIsPlayerOf(await choose(1));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    demo.kill();
  }
});
