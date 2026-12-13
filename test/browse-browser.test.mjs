// End to end in a real browser, on the demo server (tools/demo): TV browsing fixes of the 2026-12-13
// UX round. Continue Watching keeps the focus on the show after a refresh and the hero follows; Back
// on a scrolled Recommended or Search goes to the top first; Search comes back from the tabs to the
// row it left, keeps typing after an extra Backspace and says when the server's search failed (Try
// again); with the pointer (Magic Remote) the focus follows the card under it.
//
// Needs playwright-core and Chrome (as test/playback-browser.test.mjs):
//   PLEXLITE_BROWSER_TESTS=1 [CHROMIUM=/path/to/chrome] node --test test/browse-browser.test.mjs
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

test('browser: TV browsing (Continue Watching refresh, Back to the top, Search, pointer focus)', { skip: !RUN && 'set PLEXLITE_BROWSER_TESTS=1', timeout: 180000 }, async () => {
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
    await page.waitForFunction(() => window.PL && PL.app && PL.app.ready, null, { timeout: 30000 });
    const run = (fn, arg) => page.evaluate(fn, arg);
    const key = async (k, n = 1) => { for (let i = 0; i < n; i++) { await page.keyboard.press(k); await page.waitForTimeout(80); } };
    const tab = (id) => run((t) => PL.app.selectTab(PL.app.tabs.tabs.map((x) => x.id).indexOf(t)), id);
    const tabIds = await run(() => PL.app.tabs.tabs.map((x) => x.id));

    // ---- TV Shows > Recommended: Continue Watching after the focused episode is finished ----
    const shows = tabIds.find((id) => /2/.test(String(id))) || tabIds[1];
    await tab(shows);
    await page.waitForFunction(() => { const m = PL.app.top().mode; return m && m.stack && m.stack.zones.length > 2; }, null, { timeout: 20000 });
    await run(() => PL.app.blurTabs());
    const cw = await run(() => {
      const rec = PL.app.top().mode;
      const row = rec.stack.zones[0];
      row.index = Math.min(1, row.items.length - 1);
      row.render();
      return { show: row.current().grandparentRatingKey, rk: row.current().ratingKey, n: row.items.length };
    });
    assert.ok(cw.n >= 2, 'the demo has a Continue Watching row');
    await run((rk) => PL.plex.setWatched(rk, true), cw.rk);
    await run(() => { const s = PL.app.top(); s.mode.loadedAt = 0; s.hide(); s.show(); });
    await page.waitForFunction((rk) => { const row = PL.app.top().mode.stack.zones[0]; return !row.items.some((it) => it.ratingKey === rk); }, cw.rk, { timeout: 10000 });
    await page.waitForTimeout(700); // the hero's debounce and its text swap
    const after = await run(() => {
      const rec = PL.app.top().mode;
      const it = rec.stack.zones[0].current();
      return { show: it.grandparentRatingKey, eyebrow: document.querySelector('.hero-eyebrow').textContent, want: PL.fmt.episode(it) };
    });
    assert.equal(after.show, cw.show, 'the focus stays on the show (its next episode)');
    assert.ok(after.eyebrow.indexOf(after.want) === 0, 'the hero describes the focused card: ' + after.eyebrow);

    // ---- Back on a scrolled Recommended: the top row first, then the tabs ----
    await key('ArrowDown', 3);
    assert.ok(await run(() => PL.app.top().mode.stack.index >= 2));
    await key('Escape');
    assert.deepEqual(await run(() => ({ row: PL.app.top().mode.stack.index, tabs: PL.app.tabsFocused })), { row: 0, tabs: false });
    await key('Escape');
    assert.equal(await run(() => PL.app.tabsFocused), true);

    // ---- pointer (Magic Remote): from the tabs, the card under it takes the focus; arrows carry on ----
    await run(() => PL.app.pointer.set(true));
    const target = await run(() => {
      const row = PL.app.top().mode.stack.zones[0];
      const i = (row.index + 1) % row.items.length;
      const r = row.nodes[i].getBoundingClientRect();
      const step = i + 1 < row.items.length ? 1 : -1;
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, rk: row.items[i].ratingKey, step, next: row.items[i + step].ratingKey };
    });
    await page.mouse.move(target.x - 40, target.y - 40);
    await page.mouse.move(target.x, target.y, { steps: 4 });
    const pointed = await run(() => { const s = PL.app.top(); return { tabs: PL.app.tabsFocused, area: s.area, rk: s.mode.stack.current().current().ratingKey }; });
    assert.deepEqual(pointed, { tabs: false, area: 'content', rk: target.rk }, 'focus on the hovered card');
    await key(target.step > 0 ? 'ArrowRight' : 'ArrowLeft');
    assert.equal(await run(() => PL.app.top().mode.stack.current().current().ratingKey), target.next);
    // the wheel goes on from the row on screen, not the one the pointer left the focus on, and the
    // rows gliding under the still pointer don't take the focus
    await key('ArrowDown');
    await page.waitForTimeout(600); // the page's scroll
    await run(() => PL.app.pointer.set(true));
    const two = await run(() => {
      const st = PL.app.top().mode.stack;
      const laid = st.laidIndex();
      for (let i = laid + 1; i < st.zones.length; i++) {
        const row = st.zones[i];
        const n = row.nodes && row.nodes[row.index];
        const r = n && n.getBoundingClientRect();
        if (r && r.top > 0 && r.top + 60 < innerHeight) return { i, x: r.left + r.width / 2, y: r.top + 40, laid };
      }
      return { laid };
    });
    assert.ok(two.i, 'a row below the focused one is on screen');
    await page.mouse.move(two.x - 30, two.y - 30);
    await page.mouse.move(two.x, two.y, { steps: 4 });
    assert.equal(await run(() => PL.app.top().mode.stack.index), two.i, 'the pointer focused the row below');
    await page.mouse.wheel(0, 100);
    await page.waitForTimeout(600);
    assert.deepEqual(await run(() => { const st = PL.app.top().mode.stack; return [st.laidIndex(), st.index]; }), [two.laid + 1, two.laid + 1], 'one notch, one row');
    await page.mouse.move(5, 5);

    // ---- Search: Back resets scrolled results; tabs and back; Backspace; a failed search ----
    await tab('search');
    await run(() => PL.app.blurTabs());
    await page.waitForTimeout(300);
    await page.keyboard.type('the');
    await page.waitForFunction(() => PL.app.top().stack.zones.length >= 3, null, { timeout: 10000 });
    await run(() => PL.app.top().focusResults());
    await key('ArrowDown', 2);
    await key('Escape');
    assert.deepEqual(await run(() => ({ area: PL.app.top().area, row: PL.app.top().stack.index })), { area: 'keys', row: 0 }, 'Back: keyboard, results at their top');
    await run(() => PL.app.top().focusResults());
    await key('ArrowUp');
    assert.equal(await run(() => PL.app.tabsFocused), true);
    await key('ArrowDown');
    assert.equal(await run(() => PL.app.top().area), 'results', 'Down from the tabs: back to the results');
    // one Backspace too many stays in Search and typing carries on
    await key('Backspace', 4);
    assert.equal(await run(() => PL.app.tabsFocused), false);
    await page.keyboard.type('xq');
    assert.equal(await run(() => PL.app.top().query), 'xq');
    // the server's search fails and nothing matched locally: the error, with Try again
    await run(() => { PL.plex._url = PL.plex.url; PL.plex.url = (p, q) => PL.plex._url(p === '/hubs/search' ? '/hubs/broken' : p, q); });
    await key('Backspace', 2);
    await page.keyboard.type('zzzqqq');
    await page.waitForFunction(() => /Try again/.test(document.querySelector('.search-status').textContent), null, { timeout: 10000 });
    await run(() => { PL.plex.url = PL.plex._url; });
    await key('ArrowRight', 6);
    assert.equal(await run(() => PL.app.top().area), 'retry');
    await key('Enter');
    await page.waitForFunction(() => /No results/.test(document.querySelector('.search-status').textContent), null, { timeout: 10000 });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    demo.kill();
  }
});
