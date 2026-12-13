// End to end in a real browser: the web build's desk stage (laptop/desktop) on the demo server
// (tools/demo). The demo serves the TV build, so the web build (tools/build-web.mjs) is built into a
// temporary folder and served by a small proxy here that hands everything else (Plex, plex.tv, the
// demo's dev-config) to the demo. Checks: screen-reader names and the live region (web/web-cards.js),
// the right-click menu at the pointer, row arrows for a TV browser's cursor, Settings using the
// window's height (web/web.css) and reduced motion.
//
// Needs playwright-core and Chrome (as test/playback-browser.test.mjs):
//   PLEXLITE_BROWSER_TESTS=1 [CHROMIUM=/path/to/chrome] node --test test/desk-browser.test.mjs
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { after, before, test } from 'node:test';

const ROOT = new URL('..', import.meta.url).pathname;
const RUN = process.env.PLEXLITE_BROWSER_TESTS === '1';
const SKIP = !RUN && 'set PLEXLITE_BROWSER_TESTS=1';
const expand = (p) => (p && p.startsWith('~/') ? join(homedir(), p.slice(2)) : p);
const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.json': 'application/json' };

let out; let demo; let proxy; let browser; let base;

// The web build on one port; Plex, plex.tv and dev-config from the demo, its own address swapped for ours
function startProxy(port, demoPort) {
  const self = `http://127.0.0.1:${port}`;
  const demoBase = `http://127.0.0.1:${demoPort}`;
  const forward = (req, res, rewrite) => {
    const headers = { ...req.headers, host: `127.0.0.1:${demoPort}` };
    if (headers.origin) headers.origin = demoBase;
    delete headers.referer;
    delete headers['accept-encoding'];
    const up = request({ host: '127.0.0.1', port: demoPort, method: req.method, path: req.url, headers }, (r) => {
      const h = { ...r.headers };
      if (h.location) h.location = h.location.replace(demoBase, self);
      if (!rewrite) { res.writeHead(r.statusCode, h); return r.pipe(res); }
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => { delete h['content-length']; res.writeHead(r.statusCode, h); res.end(Buffer.concat(chunks).toString('utf8').split(demoBase).join(self)); });
    });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  };
  return new Promise((resolve) => {
    const server = createServer(async (req, res) => {
      const path = decodeURIComponent(new URL(req.url, self).pathname);
      if (path === '/' || path === '/index.html') {
        const html = (await readFile(join(out, 'index.html'), 'utf8')).replace('<script src="web/env.js', '<script src="/js/dev-config.js"></script><script src="web/env.js');
        res.writeHead(200, { 'Content-Type': TYPES['.html'] });
        return res.end(html);
      }
      if (path === '/js/dev-config.js' || path.startsWith('/plextv/')) return forward(req, res, true);
      const file = normalize(join(out, path));
      if (file.startsWith(out + sep)) {
        try {
          const body = await readFile(file);
          res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
          return res.end(body);
        } catch { /* not a file of the build: Plex */ }
      }
      forward(req, res, false);
    }).listen(port, '127.0.0.1', () => resolve(server));
  });
}

before(async () => {
  if (!RUN) return;
  out = mkdtempSync(join(tmpdir(), 'plexlite-desk-'));
  execFileSync(process.execPath, [join(ROOT, 'tools/build-web.mjs'), out], { stdio: 'ignore' });
  const demoPort = await freePort();
  demo = spawn(process.execPath, [join(ROOT, 'tools/demo/server.mjs')], { env: { ...process.env, PORT: String(demoPort) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, fail) => { demo.stdout.once('data', ok); demo.once('exit', (code) => fail(new Error('the demo server stopped: ' + code))); });
  const port = await freePort();
  proxy = await startProxy(port, demoPort);
  base = `http://127.0.0.1:${port}/`;
  const require = createRequire(join(expand(process.env.PLAYWRIGHT_DIR || '~/.cache/plexlite-shots-tools'), 'node_modules/'));
  const { chromium } = require('playwright-core');
  browser = await chromium.launch({ executablePath: expand(process.env.CHROMIUM) || (existsSync(MAC_CHROME) ? MAC_CHROME : undefined) });
});

after(async () => {
  if (browser) await browser.close();
  if (proxy) proxy.close();
  if (demo) demo.kill();
  if (out) rmSync(out, { recursive: true, force: true });
});

// A page on the desk stage, signed in to the demo. opts: viewport, reducedMotion, input (Settings ->
// Controls), ua.
async function open(opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1440, height: 900 }, reducedMotion: opts.reducedMotion || 'no-preference', userAgent: opts.ua });
  await ctx.addInitScript((input) => {
    localStorage.setItem('pl.tip.holdOk', 'true');
    localStorage.setItem('pl.tip.firstPlay', 'true');
    localStorage.setItem('pl.lnaSkipped', 'true');
    if (input) localStorage.setItem('pl.input', JSON.stringify(input));
    // headless Chrome leaves the local-network permission at 'prompt': skip the explanation screen
    if (navigator.permissions) { const q = navigator.permissions.query.bind(navigator.permissions); navigator.permissions.query = (d) => (/local/.test(d && d.name) ? Promise.reject(new TypeError('no')) : q(d)); }
  }, opts.input || null);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(base);
  await page.waitForFunction(() => window.PL && PL.app && PL.app.ready && document.querySelector('.shelf .card:not(.card-placeholder)'), null, { timeout: 30000 });
  await page.waitForTimeout(800);
  return page;
}

// the centre of the first real card of the n-th shelf on screen, in window px
const cardAt = (page, n = 0) => page.evaluate((n) => {
  const shelves = Array.from(document.querySelectorAll('.screen:last-child .shelf')).filter((s) => s.querySelector('.card:not(.card-placeholder)'));
  const r = shelves[n].querySelector('.card:not(.card-placeholder) .card-inner').getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}, n);

test('desk: cards, tabs, chips and buttons have a role and a name; the keys\' focus is read out; images are decorative', { skip: SKIP, timeout: 120000 }, async () => {
  const page = await open();
  const names = await page.evaluate(() => {
    const role = (sel) => Array.from(document.querySelectorAll(sel)).map((n) => [n.getAttribute('role'), n.getAttribute('aria-label') || n.textContent.trim()]);
    return {
      cards: role('.shelf .card:not(.card-placeholder)'),
      tabs: role('.tab'),
      chips: role('.screen:last-child .chip'),
      noAlt: Array.from(document.querySelectorAll('img')).filter((i) => !i.hasAttribute('alt')).length,
      live: Array.from(document.querySelectorAll('[aria-live]')).length,
    };
  });
  assert.ok(names.cards.length > 3);
  names.cards.forEach(([role, label]) => { assert.equal(role, 'button'); assert.ok(label, 'a card has a name'); });
  assert.ok(names.tabs.length > 2 && names.tabs.every(([role, label]) => role === 'button' && label));
  assert.ok(names.chips.length > 1 && names.chips.every(([role, label]) => role === 'button' && label));
  assert.equal(names.noAlt, 0, 'every image has alt');
  assert.equal(names.live, 1, 'one live region');
  // a card's name: its title and the line under it
  const film = await page.evaluate(() => { const n = document.querySelector('.shelf .card-poster:not(.card-placeholder)'); return [n.getAttribute('aria-label'), n.querySelector('.card-title').textContent]; });
  assert.ok(film[0].indexOf(film[1]) === 0, JSON.stringify(film));
  // the keys move the focus: the live region names what it is on now
  for (let i = 0; i < 6 && !(await page.evaluate(() => document.querySelector('.shelf .card.focused'))); i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(100);
  const said = await page.evaluate(() => [document.querySelector('[aria-live]').textContent, document.querySelector('.shelf .card.focused').getAttribute('aria-label')]);
  assert.equal(said[0], said[1]);
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(100);
  const up = await page.evaluate(() => [document.querySelector('[aria-live]').textContent, (document.querySelector('.screen:last-child .focused') || {}).textContent]);
  assert.notEqual(up[0], said[0], 'moving to another row reads that out');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('desk: a right-click\'s menu opens at the pointer', { skip: SKIP, timeout: 120000 }, async () => {
  const page = await open();
  const at = await cardAt(page, 0);
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.waitForFunction(() => document.querySelector('.sheet:not(.sheet-enter)'), null, { timeout: 5000 });
  await page.waitForTimeout(400);
  const r = await page.evaluate(() => { const b = document.querySelector('.sheet').getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; });
  const vw = 1440; const vh = 900;
  assert.ok(Math.abs(r.left - at.x) < 30 || Math.abs(r.right - at.x) < 30, `beside the pointer: ${JSON.stringify(r)} vs ${JSON.stringify(at)}`);
  assert.ok(r.top <= at.y + 30 && r.bottom >= at.y - 30, `level with the pointer: ${JSON.stringify(r)} vs ${JSON.stringify(at)}`);
  assert.ok(r.left >= 0 && r.right <= vw && r.top >= 0 && r.bottom <= vh, 'inside the window');
  // the keys' hold OK keeps the TV's place (top right)
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  for (let i = 0; i < 6 && !(await page.evaluate(() => document.querySelector('.shelf .card.focused'))); i++) await page.keyboard.press('ArrowDown');
  await page.evaluate(() => PL.app.longPress());
  await page.waitForTimeout(400);
  const keys = await page.evaluate(() => { const b = document.querySelector('.sheet').getBoundingClientRect(); return { right: b.right, top: b.top }; });
  assert.ok(keys.right > vw - 120 && keys.top < 160, JSON.stringify(keys));
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('desk: a TV browser\'s cursor (remote layout) pages a row with its arrows; the keys work as before', { skip: SKIP, timeout: 120000 }, async () => {
  const page = await open({ viewport: { width: 1920, height: 1080 }, ua: 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0 Safari/537.36 WebAppManager' });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.input), 'remote');
  // Movies: rows longer than the screen
  await page.evaluate(() => PL.app.selectTab(PL.app.tabs.tabs.findIndex((t) => t.label === 'Movies')));
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.screen:last-child .shelf')).some((el) => el.webShelf && el.webShelf.maxShift() > 0), null, { timeout: 10000 });
  // the keys first: Right moves along the row
  for (let i = 0; i < 6 && !(await page.evaluate(() => document.querySelector('.shelf .card.focused'))); i++) await page.keyboard.press('ArrowDown');
  const before = await page.evaluate(() => PL.app.top().mode.stack.current().index);
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => PL.app.top().mode.stack.current().index), before + 1);
  // the cursor over a long row shows its next arrow; a click pages the row
  const longFocused = () => page.evaluate(() => { const z = PL.app.top().mode.stack.current(); return !!(z && z.maxShift && z.maxShift() > 0); });
  for (let i = 0; i < 8 && !(await longFocused()); i++) await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(700);
  const long = await page.evaluate(() => {
    const shelves = Array.from(document.querySelectorAll('.screen:last-child .shelf'));
    const i = shelves.indexOf(PL.app.top().mode.stack.current().el);
    const r = shelves[i].querySelector('.card:not(.card-placeholder) .card-inner').getBoundingClientRect();
    return { i, x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  assert.ok(long.i >= 0);
  await page.mouse.move(long.x - 40, long.y - 20);
  await page.mouse.move(long.x, long.y, { steps: 6 });
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.nav), 'pointer');
  const arrow = await page.evaluate((i) => {
    const shelf = document.querySelectorAll('.screen:last-child .shelf')[i];
    const a = shelf.querySelector('.web-row-arrow-next');
    if (!a) return null;
    const b = a.getBoundingClientRect();
    return { visible: getComputedStyle(a).visibility, x: b.left + b.width / 2, y: b.top + b.height / 2, shift: shelf.webShelf.shift() };
  }, long.i);
  assert.ok(arrow, 'the row has arrows');
  assert.equal(arrow.visible, 'visible');
  await page.mouse.move(arrow.x, arrow.y, { steps: 4 });
  await page.mouse.click(arrow.x, arrow.y);
  await page.waitForTimeout(600);
  assert.ok(await page.evaluate((i) => document.querySelectorAll('.screen:last-child .shelf')[i].webShelf.shift() > 0, long.i), 'the row paged');
  // the remote layout keeps its own look: no ▶ / "…" on a card under the cursor
  assert.equal(await page.evaluate(() => document.querySelectorAll('.web-acts').length), 0);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('desk: Settings fills a tall window, and keeps the TV\'s height in a short one', { skip: SKIP, timeout: 120000 }, async () => {
  const measure = async (viewport) => {
    const page = await open({ viewport });
    await page.evaluate(() => PL.app.selectTab(PL.app.tabs.tabs.findIndex((t) => t.id === 'settings')));
    await page.waitForFunction(() => document.querySelector('.settings .panel .row'), null, { timeout: 10000 });
    const m = await page.evaluate(() => {
      const p = document.querySelector('.settings .panel');
      return { h: p.offsetHeight, rows: p.querySelector('.panel-rows').offsetHeight, stageH: PL.web.stage.h };
    });
    assert.deepEqual(page.errors, []);
    await page.context().close();
    return m;
  };
  const tall = await measure({ width: 1440, height: 1100 });
  assert.ok(tall.stageH > 1300 && tall.rows > tall.h, JSON.stringify(tall));
  assert.equal(tall.h, tall.stageH - 450, 'the panel takes the extra height');
  const short = await measure({ width: 1440, height: 600 });
  assert.ok(short.stageH < 1080, JSON.stringify(short));
  assert.equal(short.h, 630);
});

test('desk: reduced motion lands rows, focus and entrances at once', { skip: SKIP, timeout: 120000 }, async () => {
  const page = await open({ reducedMotion: 'reduce' });
  const t = await page.evaluate(() => {
    const ms = (s) => Math.max.apply(null, s.split(',').map((x) => parseFloat(x) * (/ms$/.test(x.trim()) ? 1 : 1000)));
    const track = document.querySelector('.shelf-track');
    const enter = document.createElement('div');
    enter.className = 'zone-enter';
    document.body.appendChild(enter);
    const out = { track: ms(getComputedStyle(track).transitionDuration), enter: ms(getComputedStyle(enter).animationDuration), spin: null };
    enter.remove();
    const spin = document.createElement('div');
    spin.className = 'spinner';
    document.body.appendChild(spin);
    out.spin = ms(getComputedStyle(spin).animationDuration);
    spin.remove();
    return out;
  });
  assert.ok(t.track < 1, 'rows move at once: ' + t.track);
  assert.ok(t.enter < 1, 'entrances land at once: ' + t.enter);
  assert.ok(t.spin > 100, 'a spinner still turns: ' + t.spin);
  // the TV's motion without the setting
  const page2 = await open();
  assert.ok(await page2.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.shelf-track')).transitionDuration) > 0.1));
  await page.context().close();
  await page2.context().close();
});
