// End to end in a real browser, on the demo server (tools/demo): the phone layer's screens
// (web/touch/screens, the Live TV guide, the touch player) as an iPhone-sized page sees them. The
// demo serves the TV build, so the page is the web build's index.html (tools/build-web.mjs, built to
// a temporary folder) with the demo's dev-config hook; every other file comes from the demo, which
// serves this checkout. Chrome stands in for Safari: what needs an iPhone (taps unlocking video,
// the notch) is checked by its effect here.
//
// Needs playwright-core and Chrome (as test/playback-browser.test.mjs):
//   PLEXLITE_BROWSER_TESTS=1 [CHROMIUM=/path/to/chrome] node --test test/touch-screens-browser.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

const ROOT = new URL('..', import.meta.url).pathname;
const RUN = process.env.PLEXLITE_BROWSER_TESTS === '1';
const expand = (p) => (p && p.startsWith('~/') ? join(homedir(), p.slice(2)) : p);
const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const IPHONE = {
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
};

describe('touch screens in a browser (phone)', { skip: !RUN && 'set PLEXLITE_BROWSER_TESTS=1', timeout: 300000 }, () => {
  let browser;
  let demo;
  let PORT;
  let html;
  let out;

  before(async () => {
    const require = createRequire(join(expand(process.env.PLAYWRIGHT_DIR || '~/.cache/plexlite-shots-tools'), 'node_modules/'));
    const { chromium } = require('playwright-core');
    out = mkdtempSync(join(tmpdir(), 'plexlite-web-'));
    execFileSync(process.execPath, [join(ROOT, 'tools/build-web.mjs'), out], { stdio: 'ignore' });
    html = readFileSync(join(out, 'index.html'), 'utf8').replace(/<script src="web\/env\.js/, '<script src="js/dev-config.js"></script>\n  $&');
    PORT = await freePort();
    demo = spawn(process.execPath, [join(ROOT, 'tools/demo/server.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise((ok, fail) => { demo.stdout.once('data', ok); demo.once('exit', (code) => fail(new Error('the demo server stopped: ' + code))); });
    const exe = expand(process.env.CHROMIUM) || (existsSync(MAC_CHROME) ? MAC_CHROME : undefined);
    browser = await chromium.launch({ executablePath: exe, args: ['--autoplay-policy=no-user-gesture-required'] });
  });
  after(async () => {
    if (browser) await browser.close();
    if (demo) demo.kill();
    if (out) rmSync(out, { recursive: true, force: true });
  });

  // A fresh phone page on the web build, signed in to the demo, the touch layer showing.
  // opts.time: the browser's clock (Date only; timers run as usual)
  async function phone(opts = {}) {
    const ctx = await browser.newContext(IPHONE);
    await ctx.addInitScript(() => {
      // headless Chrome leaves the local-network permission at "prompt": answer it as granted
      const q = navigator.permissions && navigator.permissions.query.bind(navigator.permissions);
      if (q) navigator.permissions.query = (d) => (/local-network/.test(d && d.name) ? Promise.resolve({ state: 'granted', addEventListener() {} }) : q(d));
    });
    await ctx.route(`http://127.0.0.1:${PORT}/`, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: html }));
    const page = await ctx.newPage();
    if (opts.time) await page.clock.setFixedTime(opts.time);
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.waitForFunction(() => window.PL && PL.app && PL.app.ready && PL.touch && PL.touch.tab && PL.touch.visible, null, { timeout: 30000 });
    page.done = async () => { assert.deepEqual(page.errors, []); await ctx.close(); };
    return page;
  }
  const tab = (page, id) => page.evaluate((x) => PL.touch.selectTab(x), id);
  // a long press: the quick actions, which take taps once open 400 ms (web/touch/sheets.js)
  const hold = async (loc) => { await loc.dispatchEvent('contextmenu'); await loc.page().waitForTimeout(450); };
  const chip = (page, label) => page.locator('.t-page:not([hidden]) .t-lib-chips .t-chip', { hasText: label }).click();
  // the Live TV guide on All channels
  const liveAll = async (page) => {
    await tab(page, 'livetv');
    await page.locator('.t-page:not([hidden]) .t-lv-chips .t-chip', { hasText: /^All/ }).first().click();
  };

  test('the A–Z rail hides while the player is over the Library view (#7)', async () => {
    const page = await phone();
    await tab(page, 'section.1');
    await chip(page, 'Library');
    await page.waitForSelector('.t-bw-rail.on', { state: 'visible' });
    await page.evaluate(() => PL.plex.get('/library/sections/1/all').then((mc) => PL.touch.play(mc.Metadata[0], {})));
    await page.waitForFunction(() => document.documentElement.classList.contains('t-covered'));
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.t-bw-rail')).display), 'none');
    await page.done();
  });

  test('a long press on a collection, which has no quick actions, lets the tap open it (#73)', async () => {
    const page = await phone();
    await tab(page, 'section.1');
    await chip(page, 'Collections');
    const card = page.locator('.t-page:not([hidden]) .t-bw-cols .t-card').first();
    await card.waitFor();
    const box = await card.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(800);
    await page.mouse.up();
    await page.waitForFunction(() => PL.touch.top().el.classList.contains('t-bw-colpage'), null, { timeout: 5000 });
    await page.done();
  });

  test('a library opened from Settings has a Back button (#29)', async () => {
    const page = await phone();
    await page.evaluate(() => { PL.touch.more = [PL.app.sections[0]]; PL.touch.openSettings(); });
    await page.locator('.t-sheet .t-sheet-row, .t-sheet button', { hasText: await page.evaluate(() => PL.app.sections[0].title) }).first().click();
    await page.waitForFunction(() => PL.touch.tab.stack.length === 2 && PL.touch.top().el.classList.contains('t-lib'));
    const back = page.locator('.t-page:not([hidden]) .t-top button[aria-label="Back"]');
    await back.click();
    await page.waitForFunction(() => PL.touch.tab.stack.length === 1);
    await page.done();
  });

  test('tapping the library tab again keeps the Library view (#87)', async () => {
    const page = await phone();
    await tab(page, 'section.1');
    await chip(page, 'Library');
    await page.locator('.t-tab', { hasText: 'Movies' }).click();
    await page.waitForTimeout(300);
    assert.equal(await page.locator('.t-page:not([hidden]) .t-lib-chips .t-chip.on').textContent(), 'Library');
    await page.done();
  });

  test('Recommended rows keep their sideways place after a refresh (#27)', async () => {
    const page = await phone();
    await tab(page, 'section.1');
    const row = '.t-page:not([hidden]) .t-shelf .t-row';
    await page.waitForSelector(row);
    const n = await page.evaluate((sel) => {
      const rows = [...document.querySelectorAll(sel)];
      const i = rows.findIndex((r) => r.scrollWidth > r.clientWidth + 200);
      rows[i].scrollLeft = 200;
      return i;
    }, row);
    assert.ok(n >= 0);
    await page.waitForTimeout(300);
    const x = await page.evaluate(({ sel, i }) => document.querySelectorAll(sel)[i].scrollLeft, { sel: row, i: n }); // (snapped to a card)
    assert.ok(x > 0);
    // a title's page for longer than the shelves stay fresh (15 s), then Back
    await page.evaluate(() => PL.plex.get('/library/sections/1/all').then((mc) => PL.touch.open(mc.Metadata[0])));
    await page.evaluate(() => { const real = Date.now; Date.now = () => real() + 20000; });
    const refetched = page.waitForResponse((r) => /\/hubs\/sections\/1\b/.test(r.url()));
    await page.evaluate(() => PL.touch.back());
    await refetched;
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(({ sel, i }) => document.querySelectorAll(sel)[i].scrollLeft, { sel: row, i: n }), x);
    await page.done();
  });

  test('a person\'s page shows a watched mark at once and after coming back (#72)', async () => {
    const page = await phone();
    const name = await page.evaluate(() => PL.plex.get('/library/sections/1/all').then((mc) => PL.plex.metadata(mc.Metadata.find((m) => !m.viewCount && !m.viewOffset).ratingKey))
      .then((full) => { PL.touch.openPerson(full.Role[0]); return full.title; }));
    const poster = page.locator('.t-page:not([hidden]) .t-person-grid .t-card', { hasText: name }).first();
    await poster.waitFor();
    assert.equal(await poster.locator('.t-watched').count(), 0);
    await hold(poster);
    await page.locator('.t-sheet button', { hasText: 'Mark as watched' }).click();
    await page.waitForFunction((t) => [...document.querySelectorAll('.t-page:not([hidden]) .t-person-grid .t-card')]
      .some((c) => c.textContent.includes(t) && c.querySelector('.t-watched')), name, { timeout: 5000 });
    // marked elsewhere (the title's page), then Back: the mark goes
    const key = await page.evaluate((t) => PL.plex.get('/library/sections/1/all').then((mc) => mc.Metadata.find((m) => m.title === t).ratingKey), name);
    await page.evaluate((k) => PL.touch.open({ ratingKey: k, type: 'movie' }), key);
    await page.evaluate((k) => PL.plex.setWatched(k, false), key);
    await page.evaluate(() => PL.touch.back());
    await page.waitForFunction((t) => [...document.querySelectorAll('.t-page:not([hidden]) .t-person-grid .t-card')]
      .some((c) => c.textContent.includes(t) && !c.querySelector('.t-watched')), name, { timeout: 5000 });
    await page.done();
  });

  test('a person\'s page says who they are, whom they play, and what isn\'t in the library', async () => {
    const page = await phone();
    await page.evaluate(() => PL.plex.get('/hubs/search', { query: 'Cary Grant' }).then((mc) => PL.touch.openPerson(mc.Hub.find((h) => h.type === 'actor').Directory[0])));
    const on = page.locator('.t-page:not([hidden])');
    await on.locator('.t-shelf-title', { hasText: 'Not in your library' }).waitFor();
    assert.match(await on.locator('.t-person-facts').textContent(), /Born 18 January 1904 in Bristol, England, UK · Died 29 November 1986 \(aged 82\)/);
    assert.equal(await on.locator('.t-card', { hasText: 'Charade' }).locator('.t-card-role').textContent(), 'Peter Joshua');
    await on.locator('.t-det-more').click();
    assert.equal(await on.locator('.t-det-more').textContent(), 'Less');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
    await on.locator('.t-card', { hasText: 'Notorious' }).click();
    // its page: what it is, who is in it, and Request where Play would be
    const btn = on.locator('.t-det-play .t-btn-label');
    await btn.filter({ hasText: 'Request' }).waitFor();
    assert.match(await on.locator('.t-det-sumtext').textContent(), /demo summary for Notorious/);
    assert.equal(await on.locator('.t-det-actions .t-btn').count(), 0);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-missing.png') });
    await btn.click();
    await btn.filter({ hasText: 'On your watchlist' }).waitFor();
    // someone in its cast has their page, with their library titles
    await on.locator('.t-personcard', { hasText: 'Cary Grant' }).click();
    await on.locator('.t-card', { hasText: 'Charade' }).waitFor();
    await page.done();
  });

  test('coming back to Search with results doesn\'t bring up the keyboard (#31)', async () => {
    const page = await phone();
    await page.locator('.t-tab', { hasText: 'Search' }).click();
    const input = page.locator('.t-page:not([hidden]) input').first();
    await input.fill('sintel');
    await page.locator('.t-tab', { hasText: 'Movies' }).click();
    await page.locator('.t-tab', { hasText: 'Search' }).click();
    await page.waitForTimeout(200);
    assert.notEqual(await page.evaluate(() => document.activeElement && document.activeElement.tagName), 'INPUT');
    // with nothing typed, the tab's tap is ready to type
    await input.fill('');
    await page.locator('.t-tab', { hasText: 'Movies' }).click();
    await page.locator('.t-tab', { hasText: 'Search' }).click();
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.tagName), 'INPUT');
    await page.done();
  });

  test('Search\'s "Show in guide" shows the guide, not a Live TV page left open (#77)', async () => {
    const page = await phone();
    await tab(page, 'livetv');
    await page.locator('.t-page:not([hidden]) button[aria-label="Search Live TV"]').click();
    await page.waitForFunction(() => PL.touch.tab.stack.length === 2);
    await page.locator('.t-tab', { hasText: 'Search' }).click();
    const ch = await page.evaluate(() => PL.liveGuide.channels[0].name);
    await page.locator('.t-page:not([hidden]) input').first().fill(ch);
    const card = page.locator('.t-page:not([hidden]) .t-search-chan').first();
    await card.waitFor();
    await hold(card);
    await page.locator('.t-sheet button', { hasText: 'Show in guide' }).click();
    await page.waitForFunction(() => PL.touch.tab.id === 'livetv');
    assert.equal(await page.evaluate(() => PL.touch.tab.stack.length), 1);
    await page.done();
  });

  test('a Library grid page that failed loads again by itself (#78)', async () => {
    const page = await phone();
    // a library of 130: the second page (from 60) fails once
    const asked = [];
    await page.route(/\/library\/sections\/1\/all\?/, async (route) => {
      const start = Number(new URL(route.request().url()).searchParams.get('X-Plex-Container-Start') || 0);
      if (start === 60) {
        asked.push(start);
        if (asked.length === 1) return route.fulfill({ status: 503, body: 'busy' });
      }
      const res = await route.fetch();
      const json = await res.json();
      json.MediaContainer.totalSize = 130;
      return route.fulfill({ response: res, json });
    });
    await tab(page, 'section.1');
    await chip(page, 'Library');
    await page.waitForSelector('.t-page:not([hidden]) .t-bw-lib .t-card');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    for (let t = 0; asked.length < 1 && t < 5000; t += 100) await page.waitForTimeout(100);
    assert.equal(asked.length, 1);
    for (let t = 0; asked.length < 2 && t < 5000; t += 100) await page.waitForTimeout(100);
    assert.equal(asked.length, 2, 'retried without a scroll');
    await page.done();
  });

  test('the Library filters\' Clear chip comes into view (#79)', async () => {
    const page = await phone();
    await tab(page, 'section.1');
    await chip(page, 'Library');
    await page.locator('.t-page:not([hidden]) .t-bw-chips .t-chip', { hasText: 'Unwatched' }).click();
    const clear = page.locator('.t-page:not([hidden]) .t-bw-chips .t-chip', { hasText: 'Clear' });
    await clear.waitFor();
    await page.waitForTimeout(600);
    const box = await clear.boundingBox();
    assert.ok(box.x + box.width <= 390, 'Clear ends at ' + (box.x + box.width));
    await page.done();
  });

  test('the Live guide opened just after the half hour shows what is on readably (#26)', async () => {
    const at = new Date();
    at.setHours(12, 4, 0, 0);
    const page = await phone({ time: at });
    await liveAll(page);
    await page.waitForSelector('.t-lv-cell.t-lv-now');
    const r = await page.evaluate(() => {
      const col = document.querySelector('.t-lv-corner').getBoundingClientRect();
      const chip = document.querySelector('.t-lv-nowchip').getBoundingClientRect();
      // how much of each programme on now is cut off by the guide's start (px; 3.6 px a minute)
      const cut = [...document.querySelectorAll('.t-lv-cell.t-lv-now')].filter((n) => n.getBoundingClientRect().top < innerHeight)
        .map((n) => ({ w: n.getBoundingClientRect().width, full: (n._a.e - n._a.b) / 60 * 3.6 - 4 })).filter((c) => c.w < c.full - 1);
      return { colRight: col.right, chipLeft: chip.left, narrowest: Math.min(...cut.map((c) => c.w)) };
    });
    assert.ok(r.chipLeft >= r.colRight, `now chip at ${r.chipLeft}, column ends at ${r.colRight}`);
    assert.ok(r.narrowest >= 60, `a programme on now is cut to ${r.narrowest} px`);
    await page.done();
  });

  test('the Live guide\'s channel column clears a notch on the left, and the times still line up (#74)', async () => {
    const page = await phone();
    await page.evaluate(() => document.documentElement.style.setProperty('--t-safe-l', '47px'));
    await liveAll(page);
    await page.waitForSelector('.t-lv-ch');
    const r = await page.evaluate(() => ({
      plate: document.querySelector('.t-lv-ch').getBoundingClientRect().left,
      ticks: document.querySelector('.t-lv-ticks').getBoundingClientRect().left,
      progs: document.querySelector('.t-lv-progs').getBoundingClientRect().left,
    }));
    assert.ok(r.plate >= 47, 'the column starts at ' + r.plate);
    assert.equal(r.ticks, r.progs);
    await page.done();
  });

  test('a show page\'s Back bar turns solid before the title reaches it (#80)', async () => {
    const page = await phone();
    await page.evaluate(() => PL.plex.get('/library/sections/2/all').then((mc) => PL.touch.open(mc.Metadata[0])));
    await page.waitForFunction(() => PL.touch.top().details && PL.touch.top().details.loaded);
    await page.waitForTimeout(300);
    // scroll until the title block's top is just under the bar's bottom edge, then a little more
    await page.evaluate(() => {
      const bar = document.querySelector('.t-page:not([hidden]) .t-backbar').getBoundingClientRect();
      const body = document.querySelector('.t-page:not([hidden]) .t-det-body').getBoundingClientRect();
      window.scrollTo(0, window.scrollY + body.top - bar.bottom + 10);
    });
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => document.querySelector('.t-page:not([hidden]) .t-backbar').classList.contains('t-solid')), true);
    await page.done();
  });

  test('a plugin\'s action has a button on a title page whose own four fill the row', async () => {
    const page = await phone();
    await page.evaluate(() => {
      PL.plugins.actions = () => [{ label: 'Report a problem', run() {} }];
      return PL.plex.get('/library/sections/1/all').then((mc) => PL.touch.open(mc.Metadata.find((m) => m.title === 'Night of the Living Dead')));
    });
    await page.waitForFunction(() => PL.touch.top().details && PL.touch.top().details.loaded);
    const labels = await page.locator('.t-page:not([hidden]) .t-det-actions button').allTextContents();
    assert.deepEqual(labels, ['From start', 'Trailer', 'Watched', 'Audio & subs', 'Report a problem']);
    await page.done();
  });

  test('Shuffle and a show\'s Play open the player inside the tap, then play an episode (#30)', async () => {
    const page = await phone();
    await page.evaluate(() => PL.plex.get('/library/sections/2/all').then((mc) => PL.touch.open(mc.Metadata[0])));
    const shuffle = page.locator('.t-page:not([hidden]) .t-det-actions button', { hasText: 'Shuffle' });
    await shuffle.waitFor();
    // (the click and the check in one task: the tap is still being handled)
    assert.equal(await shuffle.evaluate((b) => { b.click(); return !!PL.app.top().touchOverlay; }), true);
    await page.waitForFunction(() => PL.app.top().full && PL.app.top().full.type === 'episode' && PL.app.top().queue, null, { timeout: 10000 });
    await page.evaluate(() => PL.app.top().exit());
    await page.waitForFunction(() => !PL.app.top().touchOverlay);
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => PL.plex.get('/library/sections/2/all').then((mc) => { PL.touch.playItem(mc.Metadata[0]); return !!PL.app.top().touchOverlay; })), true);
    await page.waitForFunction(() => PL.app.top().full && PL.app.top().full.type === 'episode', null, { timeout: 10000 });
    await page.done();
  });

  test('the player\'s Next episode chip takes a tap just above it; the bar leaves the screen\'s edge to Safari (#75, #76)', async () => {
    const page = await phone();
    await page.evaluate(() => PL.plex.get('/library/sections/2/all').then((mc) => PL.plex.children(mc.Metadata[0].ratingKey))
      .then((seasons) => PL.plex.children(seasons[0].ratingKey)).then((eps) => PL.touch.play(eps[0], { offset: 0 })));
    await page.waitForFunction(() => PL.app.top().nextBtn && !PL.app.top().nextBtn.hidden, null, { timeout: 15000 });
    await page.evaluate(() => PL.app.top().showChrome());
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => {
      const next = PL.app.top().nextBtn.getBoundingClientRect();
      const bar = document.querySelector('.tp-bar').getBoundingClientRect();
      const at = (x, y) => document.elementFromPoint(x, y);
      return { next: at(next.left + 10, next.top - 3) === PL.app.top().nextBtn, edge: at(12, bar.top + 2).className };
    });
    assert.equal(r.next, true);
    assert.doesNotMatch(String(r.edge), /tp-barhit/);
    await page.done();
  });

  test('a tap on a cast member opens their panel while the video plays; it leaves the picture clear', async () => {
    const page = await phone();
    await page.evaluate(() => PL.plex.get('/library/sections/1/all')
      .then((mc) => PL.touch.play(mc.Metadata.find((m) => m.title === 'Charade'), { offset: 0 })));
    await page.waitForFunction(() => PL.app.top().tabs && PL.app.top().tabs.some((t) => t.id === 'cast') && PL.app.top().video.currentTime > 0.2, null, { timeout: 60000 });
    const open = async () => {
      await page.evaluate(() => { const p = PL.app.top(); p.showChrome(); p.pickTab(p.tabs.findIndex((t) => t.id === 'cast')); });
      await page.locator('.tp-person', { hasText: 'Cary Grant' }).tap();
      await page.locator('.tp-who .t-sheet-heading', { hasText: 'Not in your library' }).waitFor();
      await page.waitForTimeout(400);
      return page.evaluate(() => {
        const s = document.querySelector('.tp-who .t-sheet').getBoundingClientRect();
        const f = document.querySelector('.tp-frame').getBoundingClientRect();
        return { top: s.top, left: s.left, right: s.right, picture: f.bottom, facts: document.querySelector('.tp-who .t-person-facts').textContent, playing: !PL.app.top().video.paused };
      });
    };
    const tall = await open();
    assert.ok(tall.top >= tall.picture - 1, 'under the picture');
    assert.match(tall.facts, /Born 18 January 1904/);
    assert.equal(tall.playing, true);
    await page.evaluate(() => PL.app.top().back());
    await page.locator('.tp-who').waitFor({ state: 'detached' });

    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => PL.app.top().t.land);
    const wide = await open();
    assert.ok(wide.top === 0 && wide.left > 200 && wide.right === 844, 'at the side');
    await page.evaluate(() => PL.app.top().back());
    await page.waitForFunction(() => PL.app.top().t.paneOpen && PL.app.top().t.up);
    await page.done();
  });

  test('Settings has no Surprise Me countdown row on the phone layer (#88)', async () => {
    const page = await phone();
    await page.evaluate(() => PL.touch.openSettings());
    await page.locator('.t-sheet', { hasText: 'Include watched titles' }).waitFor();
    assert.equal(await page.locator('.t-sheet', { hasText: 'Autoplay countdown' }).count(), 0);
    await page.done();
  });

  // Browsers skip history entries added without a user gesture when going back (iOS Safari left the
  // site on the first swipe). Playwright's goBack doesn't, so the gesture itself is checked.
  test('Back in the browser (a swipe) steps back through what was opened, one entry each, added by the taps', async () => {
    const page = await phone();
    page.setDefaultTimeout(8000);
    await page.evaluate(() => {
      const push = history.pushState;
      window.pushes = [];
      history.pushState = function () { window.pushes.push(navigator.userActivation.isActive); return push.apply(this, arguments); };
    });
    const at = () => page.evaluate(() => ({ depth: PL.touch.depth(), pages: PL.touch.tab.stack.length, sheets: PL.touch.sheets.count(), entries: (history.state && history.state.pl) || 0 }));
    const back = async () => { await page.goBack(); await page.waitForTimeout(300); return at(); };
    const start = await page.evaluate(() => PL.touch.tab.id);
    await page.locator('.t-tabbar .t-tab:not(.on)').first().tap();
    await page.locator('.t-page:not([hidden]) .t-lib-chips .t-chip', { hasText: 'Library' }).tap();
    await page.locator('.t-page:not([hidden]) .t-bw-grid .t-card, .t-page:not([hidden]) .t-bw .t-card').first().tap();
    await page.waitForFunction(() => PL.touch.tab.stack.length === 2);
    await page.waitForTimeout(1200); // later than the tap
    assert.deepEqual(await at(), { depth: 2, pages: 2, sheets: 0, entries: 2 });
    await page.evaluate(() => { window.film = PL.touch.top().el; window.scrollTo(0, 120); });
    assert.deepEqual(await back(), { depth: 1, pages: 1, sheets: 0, entries: 1 }, 'the page closed');
    assert.deepEqual(await back(), { depth: 0, pages: 1, sheets: 0, entries: 0 }, 'no tap between: the start tab');
    assert.equal(await page.evaluate(() => PL.touch.tab.id), start);
    assert.deepEqual(await page.evaluate(() => window.pushes), [true, true]);

    // Forward opens them again: the tab, then the page, the same one where it was scrolled
    const forward = async () => { await page.goForward(); await page.waitForTimeout(300); return at(); };
    assert.deepEqual(await forward(), { depth: 1, pages: 1, sheets: 0, entries: 1 }, 'the tab');
    assert.deepEqual(await forward(), { depth: 2, pages: 2, sheets: 0, entries: 2 }, 'the page');
    assert.deepEqual(await page.evaluate(() => [PL.touch.top().el === window.film, window.scrollY]), [true, 120]);
    // somewhere else after a Back: nothing ahead any more, and the page set aside is gone
    await back();
    await page.locator('.t-page:not([hidden]) .t-bw-grid .t-card').nth(1).tap();
    await page.waitForFunction(() => PL.touch.tab.stack.length === 2 && !document.contains(window.film));
    await page.goForward();
    assert.equal((await at()).pages, 2);
    await back();
    await back();

    // the app's own Back leaves nothing to swipe through
    await page.evaluate(() => PL.plex.get('/library/sections/1/all').then((mc) => PL.touch.open(mc.Metadata[0])));
    assert.equal((await at()).depth, 1);
    await page.evaluate(() => PL.touch.back());
    await page.goBack({ waitUntil: 'commit' });
    await page.waitForFunction(() => !window.PL);
    assert.equal(page.url(), 'about:blank', 'leaves in one');
    await page.done();
  });
});
