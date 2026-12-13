// End to end in a real browser, on the demo server (tools/demo): the Live TV guide.
// - The guide request fails: the lineup's channels still show and can be watched; moving asks again.
// - Number entry: OK watches the channel typed; the pause after typing only jumps to it.
// - Removing a favourite on Favourites keeps the focus where it was, not back at the top.
// - The time ruler has times wherever the view goes (it stopped 24 h ahead).
// - Right at the end of the loaded hours steps on once they come.
// - Short programmes: titles cut short rather than blank boxes; the focused one widens to name it.
// - A failed channel's status line steps aside for the mini guide.
//
// Needs playwright-core and Chrome (as test/playback-browser.test.mjs):
//   PLEXLITE_BROWSER_TESTS=1 [CHROMIUM=/path/to/chrome] node --test test/livetv-guide-browser.test.mjs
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
const K = { RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 461, YELLOW: 405 };

test('browser: the Live TV guide', { skip: !RUN && 'set PLEXLITE_BROWSER_TESTS=1', timeout: 180000 }, async () => {
  const require = createRequire(join(expand(process.env.PLAYWRIGHT_DIR || '~/.cache/plexlite-shots-tools'), 'node_modules/'));
  const { chromium } = require('playwright-core');
  const exe = expand(process.env.CHROMIUM) || (existsSync(MAC_CHROME) ? MAC_CHROME : undefined);
  const PORT = await freePort();
  const demo = spawn(process.execPath, [join(ROOT, 'tools/demo/server.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, fail) => { demo.stdout.once('data', ok); demo.once('exit', (code) => fail(new Error('the demo server stopped: ' + code))); });
  const browser = await chromium.launch({ executablePath: exe, args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await ctx.addInitScript(() => localStorage.setItem('pl.tip.holdOk', 'true'));
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const press = async (code, wait = 200) => { await ev((c) => PL.app.press(c), code); await page.waitForTimeout(wait); };
    const start = async () => {
      await page.goto(`http://127.0.0.1:${PORT}/`);
      await page.waitForFunction(() => window.PL && PL.app && PL.app.ready, null, { timeout: 30000 });
      await ev(() => PL.app.selectTab(PL.app.tabs.tabs.map((t) => t.id).indexOf('livetv')));
    };
    const guide = () => ev(() => { const s = PL.app.top(); return { rows: s.list.length, ch: s.channel() && s.channel().vcn, cur: s.cur && s.cur.b, status: s.status.style.display !== 'none' && s.status.textContent }; });

    // ---- the guide request fails: the channels are there all the same, and the guide comes later
    let failGrid = true;
    await page.route('**/grid?**', (r) => (failGrid ? r.fulfill({ status: 500, body: 'boom' }) : r.continue()));
    await start();
    await page.waitForFunction(() => PL.app.top().list && PL.app.top().list.length > 0, null, { timeout: 15000 });
    let g = await guide();
    assert.equal(g.status, false, 'no "Couldn\'t load the guide" over the channels');
    assert.equal(g.cur, null);
    await page.waitForSelector('.lg-cell.focused', { timeout: 5000 });
    failGrid = false;
    await press(K.DOWN);
    await page.waitForFunction(() => PL.app.top().cur, null, { timeout: 15000 });
    await press(K.ENTER, 500);
    assert.equal(await ev(() => PL.app.top() instanceof PL.Player), true, 'a channel plays');
    await ev(() => PL.app.top().exit());
    await page.unroute('**/grid?**');

    // ---- number entry
    await start();
    await page.waitForSelector('.lg-cell.focused', { timeout: 20000 });
    await ev(() => { [49, 48, 52].forEach((c) => PL.app.press(c)); }); // 104, then wait: a jump only
    await page.waitForTimeout(1000);
    assert.equal(await ev(() => PL.app.top() instanceof PL.Player), false);
    assert.equal((await guide()).ch, '104');
    await ev(() => { [49, 48, 51, 13].forEach((c) => PL.app.press(c)); }); // 103 OK: watch it
    await page.waitForTimeout(300);
    assert.equal(await ev(() => PL.app.top() instanceof PL.Player && PL.app.top().live.channel.vcn), '103');
    await ev(() => PL.app.top().exit());
    await page.waitForTimeout(300);

    // ---- removing a favourite on Favourites keeps the row
    await ev(() => {
      const s = PL.app.top();
      PL.liveGuide.channels.slice(0, 4).forEach((c) => PL.liveGuide.toggleFavourite(c.identifier));
      s.setSel({ base: 'fav' });
      s.focusArea('grid');
    });
    await press(K.DOWN);
    await press(K.DOWN);
    const favs = await ev(() => PL.app.top().list.map((c) => c.vcn));
    assert.equal(favs.length, 4);
    await press(K.YELLOW, 400);
    g = await guide();
    assert.equal(g.rows, 3);
    assert.equal(g.ch, favs[3], 'the focus goes to the channel below, not the top');
    await ev(() => { PL.liveGuide.favourites().forEach((id) => PL.liveGuide.toggleFavourite(id)); PL.app.top().setSel({ base: 'all' }); });

    // ---- Right at the end of the loaded hours
    await page.waitForFunction(() => !Object.keys(PL.liveGuide.blocks).some((k) => PL.liveGuide.blocks[k].pending), null, { timeout: 15000 });
    let release;
    const held = new Promise((r) => { release = r; });
    let asked = 0;
    await page.route('**/grid?**', async (r) => { asked++; await held; await r.continue(); });
    const was = await ev(() => {
      const s = PL.app.top();
      const list = PL.liveGuide.list(s.channel().identifier);
      s.anchor = list[list.length - 1].b;
      s.refocus();
      s.render();
      return s.cur.b;
    });
    await press(K.RIGHT, 500);
    assert.ok(asked > 0, 'the next hours were asked for');
    assert.equal((await guide()).cur, was, 'nothing to step to yet');
    release();
    await page.waitForFunction((b) => PL.app.top().cur && PL.app.top().cur.b > b, was, { timeout: 15000 });
    await page.unroute('**/grid?**');

    // ---- the ruler a day and more ahead
    const ticks = await ev(() => {
      const s = PL.app.top();
      s.start = s.origin + 25 * 3600;
      s.render();
      const x0 = (s.start - s.origin) * (1412 / 7200);
      return s.ticks.filter((k) => k.x >= x0 && k.x <= x0 + 1412).length;
    });
    assert.ok(ticks >= 4, ticks + ' times on the ruler 25 h ahead');
    await press(K.BACK, 300); // back to now

    // ---- short programmes
    const short = await ev(() => {
      const s = PL.app.top();
      for (let i = 0; i < s.list.length; i++) {
        const list = PL.liveGuide.list(s.list[i].identifier);
        const a = list.find((x) => x.b > Date.now() / 1000 && x.e - x.b <= 300);
        if (!a) continue;
        s.row = i;
        s.anchor = a.b;
        s.refocus();
        s.render();
        const n = s.focusNode;
        return { title: a.title, cls: n.className, text: n.textContent, width: n.getBoundingClientRect().width };
      }
      return null;
    });
    assert.ok(short, 'the demo has a short programme ahead');
    assert.match(short.cls, /narrow/);
    assert.equal(short.text, short.title);
    assert.ok(short.width >= 300, 'the focused short programme widens: ' + short.width);

    // ---- a failed channel: the status line steps aside for the mini guide
    await ev(() => { [49, 49, 50, 13].forEach((c) => PL.app.press(c)); }); // 112: the demo always fails it
    await page.waitForFunction(() => PL.app.top().state === 'error', null, { timeout: 30000 });
    const vis = () => ev(() => getComputedStyle(PL.app.top().status).visibility);
    assert.equal(await vis(), 'visible');
    await press(K.DOWN, 300);
    assert.equal(await vis(), 'hidden');
    await ev(() => PL.app.top().exit());

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    demo.kill();
  }
});
