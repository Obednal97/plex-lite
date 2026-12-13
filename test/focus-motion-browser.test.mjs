// End to end in a real browser, on the demo server (tools/demo): the shared focus shadow moves with
// the card it sits under. Moving along a row, the shadow's slide and the focused card's lift use the
// same duration and curve, so the shadow doesn't trail the card; on key repeat it glides; moving to
// another row it lands at once.
//
// Needs playwright-core and Chrome (as test/playback-browser.test.mjs):
//   PLEXLITE_BROWSER_TESTS=1 [CHROMIUM=/path/to/chrome] node --test test/focus-motion-browser.test.mjs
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

test('browser: the focus shadow moves in step with the card', { skip: !RUN && 'set PLEXLITE_BROWSER_TESTS=1', timeout: 120000 }, async () => {
  const require = createRequire(join(expand(process.env.PLAYWRIGHT_DIR || '~/.cache/plexlite-shots-tools'), 'node_modules/'));
  const { chromium } = require('playwright-core');
  const exe = expand(process.env.CHROMIUM) || (existsSync(MAC_CHROME) ? MAC_CHROME : undefined);
  const PORT = await freePort();
  const demo = spawn(process.execPath, [join(ROOT, 'tools/demo/server.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, fail) => { demo.stdout.once('data', ok); demo.once('exit', (code) => fail(new Error('the demo server stopped: ' + code))); });
  const browser = await chromium.launch({ executablePath: exe });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await ctx.addInitScript(() => localStorage.setItem('pl.tip.holdOk', 'true'));
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.waitForFunction(() => window.PL && PL.app && PL.app.ready && document.querySelector('.focus-shadow'), null, { timeout: 30000 });
    // the transform transition of the shadow and of the focused card's inner box
    const motion = () => page.evaluate(() => {
      const pick = (el) => {
        const cs = getComputedStyle(el);
        const props = cs.transitionProperty.split(',').map((s) => s.trim());
        const i = Math.max(0, props.indexOf('transform'));
        const at = (list) => { const a = list.split(/,(?![^(]*\))/).map((s) => s.trim()); return a[i % a.length]; };
        return props.indexOf('transform') < 0 && props[0] !== 'all' ? 'none' : at(cs.transitionDuration) + ' ' + at(cs.transitionTimingFunction);
      };
      const shadow = document.querySelector('.focus-shadow');
      return { shadow: pick(shadow), card: pick(document.querySelector('.card.focused .card-inner')), glide: shadow.classList.contains('glide') };
    });
    // focus in a shelf, then one step along it
    for (let i = 0; i < 6 && !(await page.evaluate(() => document.querySelector('.card.focused'))); i++) await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(600);
    await page.keyboard.press('ArrowRight');
    const one = await motion();
    assert.equal(one.shadow, one.card, 'one step: the shadow slides as the card lifts');
    assert.equal(one.glide, false);
    // key repeat: the shadow glides on (same duration)
    await page.keyboard.press('ArrowRight');
    const rep = await motion();
    assert.equal(rep.glide, true);
    assert.equal(rep.shadow.split(' ')[0], rep.card.split(' ')[0], 'gliding, it still lands with the card');
    // another row: the shadow lands at once
    await page.waitForTimeout(600);
    // (key-down and read in one go: 'instant' only lasts two frames)
    const down = await page.evaluate(() => {
      const e = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
      Object.defineProperty(e, 'keyCode', { get: () => 40 });
      Object.defineProperty(e, 'which', { get: () => 40 });
      document.dispatchEvent(e);
      document.dispatchEvent(Object.assign(new KeyboardEvent('keyup', { key: 'ArrowDown', bubbles: true }), {}));
      return getComputedStyle(document.querySelector('.focus-shadow')).transitionProperty;
    });
    assert.equal(down, 'none');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    demo.kill();
  }
});
