// End to end in a real browser: the web build's input on each kind of device (docs/WEB.md "Input
// modes", "Phones and tablets"). The web build (tools/build-web.mjs) goes to a temporary folder and
// is served in front of the demo server (tools/demo), which answers for Plex and plex.tv.
//   - laptop: the first wheel notch from the tab bar scrolls; Ctrl+wheel is the browser's zoom; Tab
//     moves the focus; Tizen's Return (10009) is Back; a right-click on the player's picture is the
//     browser's own video menu
//   - touch laptop: a one-finger drag steps through the stage; a touch keeps the mouse layout
//   - touch-first wide screen: the phone and tablet layer; a TV browser under 1100 px: the stage
//   - narrow window: arrow keys scroll the layer; resized narrow with a screen open: the layer after Back
//   - phone: Back from another tab's top goes to the start tab's top, then leaves the site
//
// Needs playwright-core and Chrome (as test/playback-browser.test.mjs):
//   PLEXLITE_BROWSER_TESTS=1 [CHROMIUM=/path/to/chrome] node --test test/web-input-browser.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import test from 'node:test';

const ROOT = new URL('..', import.meta.url).pathname;
const RUN = process.env.PLEXLITE_BROWSER_TESTS === '1';
const expand = (p) => (p && p.startsWith('~/') ? join(homedir(), p.slice(2)) : p);
const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.png': 'image/png' };
const PHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const FIRE_TV_UA = 'Mozilla/5.0 (Linux; Android 9; AFTMM Build/PS7233; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 Silk/120';

// The web build's files, with the demo's sign-in (window.PL_DEV) put first; the rest goes to the demo.
function serve(dist, port, demoPort) {
  const self = `http://127.0.0.1:${port}`;
  let devJs = '';
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, self).pathname);
    if (path === '/__dev.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(devJs); }
    const file = normalize(join(dist, path === '/' ? 'index.html' : path));
    if (file.startsWith(dist) && /\.(html|js|css|json|woff2|jpg|png|svg)$/.test(file) && !/^\/(library|photo|plextv|helper|api)\//.test(path)) {
      try {
        let body = await readFile(file);
        if (path === '/') body = Buffer.from(String(body).replace('<script src="web/env.js', '<script src="/__dev.js"></script><script src="web/env.js'));
        res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
        return res.end(body);
      } catch { /* the demo's */ }
    }
    const headers = { ...req.headers, host: `127.0.0.1:${demoPort}` };
    delete headers.origin;
    delete headers.referer;
    const up = request({ host: '127.0.0.1', port: demoPort, path: req.url, method: req.method, headers }, (r) => {
      res.writeHead(r.statusCode, { ...r.headers, 'access-control-allow-origin': '*' });
      r.pipe(res);
    });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', async () => {
    const text = await (await fetch(`http://127.0.0.1:${demoPort}/js/dev-config.js`)).text();
    const dev = JSON.parse(/window\.PL_DEV = (\{.*?\});/.exec(text)[1]);
    dev.server.uri = self;
    dev.plexTv = self + '/plextv';
    devJs = `window.PL_DEV = ${JSON.stringify(dev)};`;
    resolve(server);
  }));
}

test('browser: the web build on each kind of device', { skip: !RUN && 'set PLEXLITE_BROWSER_TESTS=1', timeout: 300000 }, async () => {
  const require = createRequire(join(expand(process.env.PLAYWRIGHT_DIR || '~/.cache/plexlite-shots-tools'), 'node_modules/'));
  const { chromium } = require('playwright-core');
  const exe = expand(process.env.CHROMIUM) || (existsSync(MAC_CHROME) ? MAC_CHROME : undefined);
  const dist = mkdtempSync(join(tmpdir(), 'plexlite-web-'));
  execFileSync(process.execPath, [join(ROOT, 'tools/build-web.mjs'), dist], { stdio: 'ignore' });
  const DEMO = await freePort();
  const PORT = await freePort();
  const demo = spawn(process.execPath, [join(ROOT, 'tools/demo/server.mjs')], { env: { ...process.env, PORT: String(DEMO) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, fail) => { demo.stdout.once('data', ok); demo.once('exit', (code) => fail(new Error('the demo server stopped: ' + code))); });
  const web = await serve(dist, PORT, DEMO);
  const browser = await chromium.launch({ executablePath: exe });
  const errors = [];
  const open = async (opts) => {
    const ctx = await browser.newContext(opts);
    await ctx.addInitScript(() => {
      if (location.protocol !== 'http:') return;
      for (const k of ['tip.holdOk', 'tip.firstPlay', 'lnaSkipped']) localStorage.setItem('pl.' + k, 'true');
      // no local-network permission to ask about here
      if (navigator.permissions) {
        const q = navigator.permissions.query.bind(navigator.permissions);
        navigator.permissions.query = (d) => (/local/.test(d && d.name) ? Promise.reject(new TypeError('none')) : q(d));
      }
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.waitForFunction(() => window.PL && PL.app && PL.app.ready && PL.app.top(), null, { timeout: 30000 });
    await page.waitForTimeout(800);
    const ev = (fn, arg) => page.evaluate(fn, arg);
    const cdp = await ctx.newCDPSession(page);
    // one finger from (x, y) by (dx, dy)
    const drag = async (x, y, dx, dy) => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let i = 1; i <= 10; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + (dx * i) / 10, y: y + (dy * i) / 10 }] });
        await page.waitForTimeout(16);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(400);
    };
    return { ctx, page, ev, drag, cdp };
  };
  const scrolled = (ev) => ev(() => [...PL.app.top().el.querySelectorAll('.vstack, .grid-inner')].map((n) => n.style.transform).join('|'));
  const focused = (ev) => ev(() => { const n = document.querySelector('#app .card.focused'); return n ? n.textContent : null; });
  const firstFilm = (ev, how) => ev((h) => PL.plex.get('/library/sections/1/all').then((mc) => {
    const it = mc.Metadata[0];
    if (h === 'player') PL.app.push(PL.screens.player(it, {}));
    else if (h === 'details') PL.app.push(PL.screens.details(it));
    else PL.touch.open(it);
  }), how);
  try {
    // ---- laptop, mouse and keyboard
    {
      const { ctx, page, ev } = await open({ viewport: { width: 1440, height: 900 } });
      await page.mouse.move(700, 600);
      await page.mouse.move(720, 620);
      for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(450); }
      assert.equal(await ev(() => PL.app.tabsFocused), true);
      const top = await scrolled(ev);
      await page.mouse.wheel(0, 100);
      await page.waitForTimeout(450);
      assert.notEqual(await scrolled(ev), top, 'the first notch down from the tab bar scrolls the page');
      assert.equal(await ev(() => {
        const e = new WheelEvent('wheel', { deltaY: 50, ctrlKey: true, bubbles: true, cancelable: true });
        document.body.dispatchEvent(e);
        return e.defaultPrevented;
      }), false, 'Ctrl+wheel and a pinch are the browser\'s zoom');
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(300);
      const card = await focused(ev);
      await page.keyboard.press('Tab');
      await page.waitForTimeout(300);
      assert.notEqual(await focused(ev), card, 'Tab moves the focus along');
      // Settings: a notch down from the tab bar is one step (one back up returns), and Tab steps down the list
      await ev(() => PL.app.selectTab(PL.app.tabs.tabs.findIndex((t) => t.id === 'settings')));
      await page.waitForTimeout(400);
      await page.keyboard.press('ArrowUp');
      await page.waitForTimeout(300);
      assert.equal(await ev(() => PL.app.tabsFocused), true);
      await page.mouse.wheel(0, 100);
      await page.waitForTimeout(450);
      await page.mouse.wheel(0, -100);
      await page.waitForTimeout(450);
      assert.equal(await ev(() => PL.app.tabsFocused), true, 'one notch down from the tab bar is one step');
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(300);
      const row = () => ev(() => { const n = document.querySelector('.settings .focused'); return n && n.textContent; });
      const first = await row();
      await page.keyboard.press('Tab');
      await page.waitForTimeout(300);
      assert.notEqual(await row(), first, 'Tab steps down Settings');
      await firstFilm(ev, 'details');
      await page.waitForTimeout(500);
      await ev(() => document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 10009, bubbles: true })));
      await page.waitForTimeout(300);
      assert.equal(await ev(() => PL.app.stack.length), 1, 'Tizen\'s Return is Back');
      await firstFilm(ev, 'player');
      await page.waitForFunction(() => PL.app.top().video, null, { timeout: 10000 });
      assert.deepEqual(await ev(() => {
        const p = PL.app.top();
        const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
        p.video.dispatchEvent(e);
        // the veil over the picture lets the right-click through to the video
        return [getComputedStyle(p.el.querySelector('.player-veil')).pointerEvents, e.defaultPrevented];
      }), ['none', false], 'a right-click on the picture is the browser\'s video menu');
      await ctx.close();
    }
    // ---- touch laptop: a mouse and keyboard first, touch too
    {
      const { ctx, page, ev, drag, cdp } = await open({ viewport: { width: 1920, height: 1080 } });
      const before = await scrolled(ev);
      await drag(900, 800, 0, -400);
      assert.notEqual(await scrolled(ev), before, 'a drag up scrolls the stage');
      assert.equal(await ev(() => PL.app.stack.length), 1, 'a drag opens nothing');
      assert.deepEqual(await ev(() => [PL.input.mode(), PL.touch.engaged]), ['pointer', false], 'a touch on the stage keeps the mouse layout');
      // a tap on a card opens it, the second time too (the card it left hovered doesn't play)
      const tap = async () => {
        const at = await ev(() => {
          // a poster (Continue Watching's landscape cards play when chosen)
          const r = [...document.querySelectorAll('#app .shelf-poster .card')].map((n) => n.getBoundingClientRect())
            .find((b) => b.x > 0 && b.y > 0 && b.right < innerWidth && b.bottom < innerHeight);
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.waitForTimeout(700);
        return ev(() => PL.app.top().video ? 'player' : PL.app.stack.length);
      };
      await ev(() => { PL.app.selectTab(PL.app.startTab()); });
      await page.waitForTimeout(800);
      assert.equal(await tap(), 2, 'a tap opens the title');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(700);
      assert.equal(await tap(), 2, 'a second tap on the same card opens it too');
      await ctx.close();
    }
    // ---- touch-first, wider than 1400 (a Surface in tablet mode): the layer
    {
      const { ctx, ev } = await open({ viewport: { width: 1440, height: 960 }, hasTouch: true, isMobile: true });
      assert.equal(await ev(() => PL.touch.engaged && document.documentElement.classList.contains('pl-touch')), true);
      await ctx.close();
    }
    // ---- a TV browser at 960x540 CSS px: the stage, driven by the D-pad
    {
      const { ctx, page, ev } = await open({ viewport: { width: 960, height: 540 }, userAgent: FIRE_TV_UA });
      assert.equal(await ev(() => PL.touch.engaged), false);
      const card = await focused(ev);
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(300);
      assert.ok(card && (await focused(ev)) !== card, 'the D-pad moves the focus');
      await ctx.close();
    }
    // ---- a narrow window: the layer; arrows scroll it
    {
      const { ctx, page, ev } = await open({ viewport: { width: 1000, height: 800 } });
      assert.equal(await ev(() => PL.touch.visible), true);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(400);
      assert.ok((await ev(() => window.scrollY)) > 0, 'arrows scroll the page');
      await ctx.close();
    }
    // ---- resized below 1100 px with a screen open: Back comes to the layer
    {
      const { ctx, page, ev } = await open({ viewport: { width: 1440, height: 900 } });
      await firstFilm(ev, 'details');
      await page.waitForTimeout(500);
      await page.setViewportSize({ width: 900, height: 900 });
      await page.waitForTimeout(500);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(800);
      assert.deepEqual(await ev(() => [PL.touch.engaged, PL.touch.visible]), [true, true]);
      // the keys reach a player over the layer
      await firstFilm(ev, 'player');
      await page.waitForFunction(() => PL.app.top().video, null, { timeout: 10000 });
      await ev(() => { const p = PL.app.top(); const k = p.key; p.keysSeen = []; p.key = function (c) { p.keysSeen.push(c); return k.apply(this, arguments); }; });
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(200);
      assert.ok((await ev(() => PL.app.top().keysSeen)).includes(39), 'Right reaches the player');
      await ctx.close();
    }
    // ---- phone: Back from another tab's top, then Back at the start tab's top
    {
      const { ctx, page, ev } = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: PHONE_UA });
      const start = await ev(() => PL.touch.tab.id);
      await ev(() => PL.plex.get('/library/sections/2/all').then((mc) => PL.touch.open(mc.Metadata[0])));
      await page.waitForTimeout(500);
      await ev(() => PL.touch.selectTab('section.1'));
      await page.keyboard.press('Shift'); // any key or touch keeps a history entry above the page
      await page.goBack();
      await page.waitForTimeout(600);
      assert.deepEqual(await ev(() => [PL.touch.tab.id, PL.touch.tab.stack.length]), [start, 1], 'the start tab\'s top, not the page left there');
      await page.goBack();
      await page.waitForTimeout(1000);
      assert.equal(page.url(), 'about:blank', 'the next Back leaves the site');
      await ctx.close();
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    web.close();
    demo.kill();
    rmSync(dist, { recursive: true, force: true });
  }
});
