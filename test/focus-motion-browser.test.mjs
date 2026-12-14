// End to end in a real browser, on the demo server (tools/demo): the focus shadow belongs to its card.
// It never slides between cards (sliding, it passed over the card being left, which drops below it at
// once while still shrinking): the old card's shadow settles and fades with it, the new card's grows
// in place on the card's own lift, along a row, on key repeat and to another row.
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

test('browser: the focus shadow stays with its card', { skip: !RUN && 'set PLEXLITE_BROWSER_TESTS=1', timeout: 120000 }, async () => {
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
    // the shadows (each element's track, x, scale, opacity, as set inline) and the transform
    // transition of the visible shadow and of the focused card's inner box
    const state = () => page.evaluate(() => {
      const pick = (el) => {
        const cs = getComputedStyle(el);
        const props = cs.transitionProperty.split(',').map((s) => s.trim());
        const i = Math.max(0, props.indexOf('transform'));
        const at = (list) => { const a = list.split(/,(?![^(]*\))/).map((s) => s.trim()); return a[i % a.length]; };
        return props.indexOf('transform') < 0 && props[0] !== 'all' ? 'none' : at(cs.transitionDuration) + ' ' + at(cs.transitionTimingFunction);
      };
      const shadows = Array.prototype.map.call(document.querySelectorAll('.focus-shadow'), (el) => {
        const m = /translate3d\((-?[\d.]+)px, *(-?[\d.]+)px[^)]*\) scale\(([\d.]+)\)/.exec(el.style.transform) || [];
        return { el, track: el.parentNode, x: +m[1], y: +m[2], scale: +m[3], on: el.style.opacity === '1' };
      });
      const card = document.querySelector('.card.focused');
      const lit = shadows.filter((s) => s.on);
      return {
        shadows: shadows.map((s) => ({ x: s.x, y: s.y, scale: s.scale, on: s.on, sameTrack: s.track === card.parentNode })),
        cardX: parseFloat(card.style.left), lit: lit.length,
        timing: lit.length ? pick(lit[0].el) : 'none', card: pick(card.querySelector('.card-inner')),
      };
    });
    // focus in a shelf, then one step along it
    for (let i = 0; i < 6 && !(await page.evaluate(() => document.querySelector('.card.focused'))); i++) await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(600);
    const before = await state();
    await page.keyboard.press('ArrowRight');
    const one = await state();
    // the shadow never travels: the old card's stays where it was and settles with it (scale 1,
    // fading), the new card's grows in place, on the card's own lift
    assert.equal(one.lit, 1, 'one shadow is lit');
    const lit = one.shadows.find((s) => s.on);
    assert.equal(lit.x, one.cardX, 'the lit shadow sits under the new card');
    assert.ok(one.cardX !== before.cardX, 'focus moved');
    const old = one.shadows.find((s) => !s.on && s.x === before.cardX && s.sameTrack);
    assert.ok(old, 'the old card keeps its shadow where it was: ' + JSON.stringify(one.shadows));
    assert.equal(old.scale, 1, 'and it settles with the card');
    assert.equal(one.timing, one.card, 'the new shadow grows as the card lifts');
    // key repeat: still no travel
    const prev = one.cardX;
    await page.keyboard.press('ArrowRight');
    const rep = await state();
    assert.equal(rep.lit, 1);
    assert.equal(rep.shadows.find((s) => s.on).x, rep.cardX);
    assert.ok(rep.shadows.some((s) => !s.on && s.x === prev), 'key repeat: the last card keeps its shadow too');
    assert.equal(rep.timing, rep.card);
    // another row: the new row's card gets its own shadow; the old row's fades where it was
    await page.waitForTimeout(600);
    const up = await state();
    await page.keyboard.press('ArrowDown');
    const down = await state();
    assert.equal(down.lit, 1);
    const dl = down.shadows.find((s) => s.on);
    assert.ok(dl.sameTrack && dl.x === down.cardX, 'the new row\'s card has the lit shadow');
    assert.ok(down.shadows.some((s) => !s.on && !s.sameTrack && s.x === up.cardX), 'the old row\'s shadow stays put and fades');
    // the library's filter bar (Sort, Genre, Decade, Unwatched): focus travels on the same capsule
    // as the tabs and the sub-nav chips, instead of jumping from chip to chip
    const run = (fn, arg) => page.evaluate(fn, arg);
    await run(() => { const ids = PL.app.tabs.tabs.map((x) => String(x.id)); PL.app.selectTab(Math.max(1, ids.findIndex((id) => /2/.test(id)))); });
    await page.waitForFunction(() => PL.app.top().setMode, null, { timeout: 20000 });
    await run(() => PL.app.top().setMode(1));
    await page.waitForFunction(() => document.querySelector('.filter-bar .chip'), null, { timeout: 20000 });
    await run(() => { PL.app.blurTabs(); const s = PL.app.top(); s.focusArea('content'); s.mode.focusArea('bar'); });
    await page.waitForTimeout(500);
    const bar = () => run(() => {
      const cap = document.querySelector('.filter-bar .glide-cap.on');
      const chip = document.querySelector('.filter-bar .chip.focused');
      const m = cap && /translate3d\((-?[\d.]+)px/.exec(cap.style.transform);
      return { cap: !!cap, x: m ? +m[1] : null, w: cap ? parseFloat(cap.style.width) : null, chipX: chip.offsetLeft, chipW: chip.offsetWidth,
        moving: cap ? getComputedStyle(cap).transitionProperty !== 'none' && !cap.classList.contains('instant') : false };
    });
    const b0 = await bar();
    assert.ok(b0.cap, 'the filter bar has a focus capsule');
    assert.deepEqual([b0.x, b0.w], [b0.chipX, b0.chipW], 'on the focused chip');
    await page.keyboard.press('ArrowRight');
    const b1 = await bar();
    assert.ok(b1.chipX > b0.chipX, 'focus moved right');
    assert.deepEqual([b1.x, b1.w], [b1.chipX, b1.chipW], 'the capsule heads for the next chip');
    assert.ok(b1.moving, 'and travels there');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    demo.kill();
  }
});
