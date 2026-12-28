// Files whose length is far from the title's runtime (js/runtime.js).
//   node --test test/runtime.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { domEnv } from './fixtures/mini-dom.mjs';

const MIN = 60000;
const ep = (k, min, more) => ({ ratingKey: String(k), guid: 'plex://episode/' + k, type: 'episode', parentIndex: 1, index: k, title: 'Ep ' + k, duration: min * MIN,
  Media: [{ duration: min * MIN, Part: [{ file: `/tv/Show/Show S01E0${k}.mkv` }] }], ...more });
function env(runtimes) {
  const { PL } = domEnv(['js/plex.js', 'js/runtime.js']);
  PL.asked = [];
  PL.plex.discover = (path) => {
    PL.asked.push(path);
    return runtimes ? Promise.resolve({ Metadata: path.split('/').pop().split(',').filter((k) => runtimes[k]).map((k) => ({ guid: 'plex://episode/' + k, duration: runtimes[k] * MIN })) }) : Promise.reject(new Error('offline'));
  };
  return PL;
}

test('runtime: only a clear miss is marked, short or long', async () => {
  const PL = env({ 1: 45, 2: 45, 3: 60, 4: 60, 5: 11, 6: 42 });
  const eps = [ep(1, 24), ep(2, 43), ep(3, 120), ep(4, 48), ep(5, 8), ep(6, 40), ep(7, 20)];
  const off = await PL.markRuntimes(eps);
  assert.deepEqual(eps.map((e) => e.offRuntime), ['File 24m, expected 45m', undefined, 'File 2h 0m, expected 1h 0m', undefined, undefined, undefined, undefined]);
  assert.equal(off.length, 2);
});
test('runtime: one request for a season, none again, and nothing newly marked twice', async () => {
  const PL = env({ 1: 45 });
  const eps = [ep(1, 24), ep(2, 24)];
  await PL.markRuntimes(eps);
  assert.deepEqual(Array.from(PL.asked), ['/library/metadata/1,2']);
  assert.equal((await PL.markRuntimes(eps)).length, 0);
  assert.equal((await PL.markRuntimes([ep(1, 24)])).length, 1, 'a fresh copy of the item');
  assert.equal(PL.asked.length, 1);
});
test('runtime: a file with two episodes, another agent\'s title, a show, and no connection mark nothing', async () => {
  const PL = env({ 1: 22, 2: 22, 3: 22, 4: 22 });
  const file = (f) => ({ Media: [{ duration: 44 * MIN, Part: [{ file: f }] }] });
  const eps = [ep(1, 44, file('/tv/S01E01-E02.mkv')), ep(2, 44, file('/tv/s01e01e02.mkv')), ep(3, 44, file('/tv/S01E01-02.mkv')), ep(4, 44, { guid: 'local://4' }), ep(4, 44, { type: 'show' })];
  assert.equal((await PL.markRuntimes(eps)).length, 0);
  assert.equal((await PL.markRuntimes([ep(4, 44, file('/tv/S01E04-1080p.mkv'))])).length, 1);
  assert.equal((await env(null).markRuntimes([ep(1, 24)])).length, 0);
});
test('runtime: of several versions, the one furthest off is named', async () => {
  const PL = env({ 1: 100 });
  const item = ep(1, 100, { Media: [{ duration: 100 * MIN }, { duration: 60 * MIN }, { duration: 75 * MIN }] });
  await PL.markRuntimes([item]);
  assert.equal(item.offRuntime, 'File 1h 0m, expected 1h 40m');
});
