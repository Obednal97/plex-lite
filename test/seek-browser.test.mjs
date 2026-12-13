// End to end in a real browser, on the demo server (tools/demo): seeking with Left/Right.
// - A converted (server) stream: taps keep counting while the stream loads (as during a restart for
//   the last tap) and restart it once at their sum (before, they were dropped). Back while it loads
//   hides the controls instead of leaving.
// - Holding Left with the controls hidden scrubs back, faster the longer it's held; letting go plays
//   from there.
// The demo direct-plays everything: for the converted case the test turns its answer into a
// conversion and holds the stream back, so the player stays loading as during a restart.
//
// Needs playwright-core and Chrome (as test/playback-browser.test.mjs):
//   PLEXLITE_BROWSER_TESTS=1 [CHROMIUM=/path/to/chrome] node --test test/seek-browser.test.mjs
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

test('browser: taps add up during a restart; a hold scrubs and plays on release', { skip: !RUN && 'set PLEXLITE_BROWSER_TESTS=1', timeout: 180000 }, async () => {
  const require = createRequire(join(expand(process.env.PLAYWRIGHT_DIR || '~/.cache/plexlite-shots-tools'), 'node_modules/'));
  const { chromium } = require('playwright-core');
  const exe = expand(process.env.CHROMIUM) || (existsSync(MAC_CHROME) ? MAC_CHROME : undefined);
  const PORT = await freePort();
  const demo = spawn(process.execPath, [join(ROOT, 'tools/demo/server.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((ok, fail) => { demo.stdout.once('data', ok); demo.once('exit', (code) => fail(new Error('the demo server stopped: ' + code))); });
  const browser = await chromium.launch({ executablePath: exe, args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    await ctx.addInitScript(() => {
      localStorage.setItem('pl.tip.holdOk', 'true');
      localStorage.setItem('pl.autoplayNext', 'false');
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    let convert = true;
    const offsets = []; // each stream decision's start offset (s), converted part only
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.pathname.endsWith('/transcode/universal/decision') && convert) offsets.push(Number(u.searchParams.get('offset')));
    });
    await page.goto(`http://127.0.0.1:${PORT}/`);
    await page.waitForFunction(() => window.PL && PL.app && PL.app.ready, null, { timeout: 30000 });
    const top = (fn, arg) => page.evaluate(fn, arg);
    const waitPlaying = () => page.waitForFunction(() => { const p = PL.app.top(); return p.video && p.state === 'playing' && p.video.currentTime > 0.3; }, null, { timeout: 90000, polling: 200 });
    const open = () => top(() => PL.plex.get('/library/sections/1/all').then((mc) => PL.app.push(PL.screens.player(mc.Metadata.find((m) => m.title === 'Sintel'), { offset: 200000 }))));

    // ---- converted: while the server stream loads (start.m3u8 held back, as a slow restart), three
    // taps of +30 s count and restart it once, at their sum; Back puts the controls away
    await page.route('**/video/:/transcode/universal/decision**', async (route) => {
      const res = await route.fetch();
      const json = await res.json();
      if (convert) await new Promise((r) => setTimeout(r, 1000)); // a server takes its time to answer
      const part = json.MediaContainer.Metadata[0].Media[0].Part[0];
      if (convert) part.decision = 'transcode';
      await route.fulfill({ response: res, json });
    });
    await page.route('**/video/:/transcode/universal/start.m3u8**', () => {}); // never answers
    await open();
    await page.waitForFunction(() => PL.app.top().mode === 'transcode' && PL.app.top().state === 'loading', null, { timeout: 15000, polling: 50 });
    await page.waitForTimeout(200);
    assert.deepEqual(offsets, [195]); // resume starts 5 s back
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Escape');
    assert.equal(await top(() => typeof PL.app.top().showOsd), 'function', 'Back during the restart stays in the player');
    await page.waitForTimeout(1500);
    assert.deepEqual(offsets, [195, 285], 'one restart, at 195 s + 3 x 30 s');
    // back 3 x 10 s, then once more while that restart waits for the server: counts from 255, not
    // from the old stream's start
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => PL.app.top().jumpTarget == null, null, { timeout: 3000, polling: 20 });
    await page.keyboard.press('ArrowLeft');
    await page.waitForTimeout(1500);
    assert.deepEqual(offsets, [195, 285, 255, 245]);
    await top(() => PL.app.top().exit());
    convert = false;
    await page.unroute('**/video/:/transcode/universal/start.m3u8**');

    // ---- direct play: hold Left with the controls hidden, then let go: plays from further back
    await page.waitForFunction(() => !PL.app.top().video, null, { timeout: 10000 });
    await open();
    await waitPlaying();
    await top(() => PL.app.top().hideOsd());
    const before = await top(() => PL.app.top().position());
    await page.keyboard.down('ArrowLeft');
    for (let i = 0; i < 30; i++) { await page.waitForTimeout(50); await page.keyboard.down('ArrowLeft'); } // the remote's auto-repeat
    assert.ok(await top(() => !!PL.app.top().scrubState), 'a hold scrubs');
    await page.keyboard.up('ArrowLeft');
    assert.equal(await top(() => PL.app.top().scrubState), null);
    await waitPlaying();
    const after = await top(() => PL.app.top().position());
    assert.ok(after < before - 20, `played from further back: ${before} -> ${after}`);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    demo.kill();
  }
});
