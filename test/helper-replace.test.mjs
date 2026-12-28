// Plex Lite home helper: "keep the file" reports (poor quality, wrong language, out of sync, burned-in
// subtitles) grab a replacement and resolve once it has imported. Fake Seerr / Radarr / Sonarr.
//   node --test test/helper-replace.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { currentCopy, pickRelease, rankIn, sameRelease } from '../helper/lib/replace.mjs';
import { PROFILE, q, release, report, startWorld } from './helper-fakes.mjs';

const MOVIE_FILE = 'Example Film (2020)/Example.Film.2020.1080p.WEB.mkv';
const MIN = 60000;

async function movieWorld(opts = {}, movie = {}) {
  const t = await startWorld({ ...opts, env: { KEEP_FILE: '1', ...(opts.env || {}) } });
  t.w.addUser(5, 4194304);
  t.w.addMovie({ id: 7, title: 'Example Film', tmdbId: 1001, file: MOVIE_FILE, ...movie });
  return t;
}
const movieIssue = (t, o = {}) => t.w.addIssue({
  id: o.id || 1, mediaType: 'movie', tmdbId: 1001, issueType: 1,
  message: report(o.reason || 'video-quality', 'movie', { plex: 501, file: 'Example.Film.2020.1080p.WEB.mkv' }),
  ...o,
});
const rel = (o) => release({ extra: { movieId: 7 }, ...o });

async function showWorld(opts = {}) {
  const t = await startWorld({ ...opts, env: { KEEP_FILE: '1', ...(opts.env || {}) } });
  t.w.addUser(5, 4194304);
  t.w.addSeries({
    id: 300, title: 'Example Show', tvdbId: 9300, tmdbId: 7300,
    seasons: {
      1: [
        { episode: 1, file: 'Example.Show.S01E01.mkv', downloadId: 'PACK1', release: 'Example.Show.S01.1080p-GRP' },
        { episode: 2, file: 'Example.Show.S01E02.mkv', downloadId: 'PACK1', release: 'Example.Show.S01.1080p-GRP' },
      ],
    },
  });
  t.w.mirrorToPlex(300, 800);
  return t;
}
const epIssue = (t, o = {}) => t.w.addIssue({
  id: o.id || 1, mediaType: 'tv', tmdbId: 7300, tvdbId: 9300, issueType: 1, mediaRatingKey: '800',
  season: 1, episode: o.scope === 'season' ? 0 : 2,
  message: report(o.reason || 'video-quality', o.scope || 'episode', {
    season: 1, ...(o.scope === 'season' ? {} : { episode: 2, plex: 80012, file: 'Example.Show.S01E02.mkv' }),
  }),
  ...o,
});
const ep = (t, n) => t.w.episode(300, 1, n).id;

const untouched = (arr) => {
  assert.deepEqual(arr.deleted, [], 'nothing deleted');
  assert.deepEqual(arr.commands, [], 'no automatic search');
};

// ---- choosing a release -----------------------------------------------------------------------
test('replace: ranks follow the profile (a group shares a rank), revisions add to it', () => {
  assert.equal(rankIn(PROFILE, q('WEBDL-1080p')).rank, rankIn(PROFILE, q('WEBRip-1080p')).rank);
  assert.ok(rankIn(PROFILE, q('Bluray-1080p')).rank > rankIn(PROFILE, q('WEBDL-1080p')).rank);
  assert.ok(rankIn(PROFILE, q('WEBDL-1080p', 2)).rank > rankIn(PROFILE, q('WEBDL-1080p')).rank);
  assert.equal(rankIn(PROFILE, q('Bluray-2160p')).allowed, false);
  assert.ok(sameRelease('Some.Film.2020.1080p.WEB-GRP.mkv', 'Some Film 2020 1080p WEB GRP [eztv]'));
  assert.ok(!sameRelease('Some.Film.2020.1080p.WEB-GRP', 'Some.Film.2020.1080p.WEB-OTHER'));
});

test('replace: poor quality needs a better copy; "existing file" rejections are ignored, others are not', () => {
  const current = currentCopy(PROFILE, [{ quality: q('WEBDL-1080p'), size: 2 * 2 ** 30 }]);
  const releases = [
    release({ title: 'Same.Tier.Small', quality: 'WEBRip-1080p', size: 2 ** 30 }),
    release({ title: 'Too.Big.Bluray', quality: 'Bluray-1080p', rejections: ['20 GB is larger than maximum allowed 10 GB'] }),
    release({ title: 'Not.Wanted.2160p', quality: 'Bluray-2160p' }),
    release({ title: 'Good.Bluray', quality: 'Bluray-1080p', seeders: 40, rejections: ['Existing file meets cutoff: WEBDL-1080p'] }),
    release({ title: 'Good.Bluray.Dead', quality: 'Bluray-1080p', seeders: 1 }),
  ];
  const pick = pickRelease({ reason: 'video-quality', releases, profile: PROFILE, current, scope: 'movie' });
  assert.equal(pick.release.title, 'Good.Bluray', 'better quality, healthy seeders; the size rejection counts');
  const none = pickRelease({ reason: 'video-quality', releases: releases.slice(0, 3), profile: PROFILE, current, scope: 'movie' });
  assert.equal(none.release, null);
  assert.match(none.why, /3 releases found: 1 not better than this copy \(WEBDL-1080p\), 2 turned down/);
  // same tier, but a much bigger encode: better for a poor-quality report
  const big = pickRelease({ reason: 'video-quality', releases: [release({ title: 'Same.Tier.Big', quality: 'WEBRip-1080p', size: 4 * 2 ** 30 })], profile: PROFILE, current, scope: 'movie' });
  assert.equal(big.release.title, 'Same.Tier.Big');
});

test('replace: out of sync takes another copy no worse than this one, never the same release', () => {
  const current = currentCopy(PROFILE, [{ quality: q('WEBDL-1080p'), size: 2 * 2 ** 30 }]);
  const releases = [
    release({ title: 'Example.Film.2020.1080p.WEB-GRP', quality: 'WEBDL-1080p', seeders: 500 }),
    release({ title: 'Example Film 2020 1080p WEB GRP [eztv]', quality: 'WEBDL-1080p', seeders: 400 }),
    release({ title: 'Worse.720p', quality: 'WEBDL-720p', seeders: 300 }),
    release({ title: 'Other.Group.1080p', quality: 'WEBRip-1080p', seeders: 20 }),
  ];
  const pick = pickRelease({ reason: 'out-of-sync', releases, profile: PROFILE, current, exclude: ['Example.Film.2020.1080p.WEB-GRP'], scope: 'movie' });
  assert.equal(pick.release.title, 'Other.Group.1080p');
});

test('replace: wrong language prefers a copy in the original language only', () => {
  const current = currentCopy(PROFILE, [{ quality: q('WEBDL-1080p') }]);
  const releases = [
    release({ title: 'Dubbed', languages: ['Portuguese'], seeders: 900 }),
    release({ title: 'Dual', languages: ['Portuguese', 'English'], seeders: 800 }),
    release({ title: 'English.Only', languages: ['English'], seeders: 10 }),
  ];
  const pick = pickRelease({ reason: 'audio-language', releases, profile: PROFILE, current, scope: 'movie', language: 'English' });
  assert.equal(pick.release.title, 'English.Only');
  assert.equal(pickRelease({ reason: 'audio-language', releases: releases.slice(0, 1), profile: PROFILE, current, scope: 'movie', language: 'English' }).release, null);
});

// ---- a film -----------------------------------------------------------------------------------
test('replace: poor quality film → keep the file, grab the better copy, blocklist the old one; resolved once it imports', async () => {
  const t = await movieWorld();
  try {
    const R = t.w.radarr;
    R.releases = [rel({ title: 'Example.Film.2020.720p.WEB', quality: 'WEBDL-720p' }), rel({ guid: 'G-BD', indexerId: 9, title: 'Example.Film.2020.1080p.BluRay-GOOD', quality: 'Bluray-1080p' })];
    movieIssue(t);
    assert.equal((await t.helper.reports.processIssue(1)).outcome, 'replacing');
    assert.deepEqual(R.searches, [{ movieId: '7' }]);
    assert.deepEqual(R.grabbed, [{ guid: 'G-BD', indexerId: 9 }]);
    assert.deepEqual(R.failed, [72], 'the old grab is blocklisted');
    untouched(R);
    assert.equal(R.movies[0].movieFile.id, 700, 'the current file is still there');
    const [c] = t.w.comments(1);
    assert.match(c, /^Kept your current copy for now and started downloading `Example\.Film\.2020\.1080p\.BluRay-GOOD` \(Bluray-1080p, 4\.0 GB\); blocklisted `Example\.Film\.2020\.1080p\.WEB-GRP`\. Radarr swaps it in/);
    assert.equal(t.w.seerr.issues.get(1).status, 1, 'open until the new copy is in');
    assert.equal(t.helper.state.pending().length, 1);

    assert.deepEqual(await t.helper.reports.watch(), [], 'still downloading');
    t.w.importMovie(7, 'Example.Film.2020.1080p.BluRay-GOOD.mkv');
    assert.deepEqual(await t.helper.reports.watch(), [{ id: 1, outcome: 'replaced' }]);
    assert.equal(t.w.comments(1)[1], 'Fixed automatically: the file is now `Example.Film.2020.1080p.BluRay-GOOD.mkv` (Bluray-1080p). If it\'s still wrong, report it again.');
    assert.equal(t.w.seerr.issues.get(1).status, 2);
    assert.equal(t.helper.state.pending().length, 0);
    assert.equal(t.helper.state.data.handled[1].outcome, 'replaced');
  } finally { await t.close(); }
});

test('replace: nothing better → nothing changes, the report says why and stays open, no limit used', async () => {
  const t = await movieWorld();
  try {
    const R = t.w.radarr;
    R.releases = [rel({ title: 'Small', quality: 'WEBRip-1080p', size: 2 ** 30 }), rel({ title: 'Huge', quality: 'Bluray-1080p', rejections: ['60 GB is too big'] })];
    movieIssue(t);
    assert.equal((await t.helper.reports.processIssue(1)).outcome, 'no_better');
    assert.deepEqual(R.grabbed, []);
    assert.deepEqual(R.failed, []);
    untouched(R);
    assert.match(t.w.comments(1)[0], /^Not fixed automatically: kept your current copy \(WEBDL-1080p\), because no better copy is available right now \(2 releases found: 1 not better than this copy \(WEBDL-1080p\), 1 turned down by Radarr's rules\)/);
    assert.equal(t.w.seerr.issues.get(1).status, 1);
    assert.equal(t.helper.state.data.regrabs.length, 0);
  } finally { await t.close(); }
});

test('replace: dry run searches and says what it would grab, and changes nothing', async () => {
  const t = await movieWorld({ env: { DRY_RUN: '1' } });
  try {
    const R = t.w.radarr;
    R.releases = [rel({ title: 'Better.BluRay', quality: 'Bluray-1080p' })];
    movieIssue(t);
    assert.equal((await t.helper.reports.processIssue(1)).outcome, 'dry_run');
    assert.deepEqual(R.grabbed, []);
    assert.deepEqual(R.failed, []);
    untouched(R);
    assert.match(t.w.comments(1)[0], /^Dry run \(nothing changed\): would keep the current file \(WEBDL-1080p\) and download `Better\.BluRay` \(Bluray-1080p, 4\.0 GB\) to replace it, and blocklist `Example\.Film\.2020\.1080p\.WEB-GRP`\./);
  } finally { await t.close(); }
});

test('replace: wrong film and corrupt still delete first; KEEP_FILE=0 makes poor quality delete first too', async () => {
  for (const [env, reason, keep] of [[{}, 'wrong-item', false], [{}, 'corrupt', false], [{ KEEP_FILE: '0' }, 'video-quality', false], [{}, 'subs-burned', true]]) {
    const t = await movieWorld({ env });
    try {
      t.w.radarr.releases = [rel({ title: 'Better.BluRay', quality: 'Bluray-1080p' })];
      movieIssue(t, { reason });
      const r = await t.helper.reports.processIssue(1);
      if (keep) {
        assert.equal(r.outcome, 'replacing', reason);
        assert.deepEqual(t.w.radarr.deleted, []);
      } else {
        assert.equal(r.outcome, 'fixed', `${reason} ${JSON.stringify(env)}`);
        assert.deepEqual(t.w.radarr.deleted, [700]);
        assert.deepEqual(t.w.radarr.grabbed, []);
      }
    } finally { await t.close(); }
  }
});

test('replace: a failed grab touches nothing and says so', async () => {
  const t = await movieWorld();
  try {
    const R = t.w.radarr;
    R.releases = [rel({ title: 'Better.BluRay', quality: 'Bluray-1080p' })];
    R.failGrab = true;
    movieIssue(t);
    assert.equal((await t.helper.reports.processIssue(1)).outcome, 'error');
    assert.deepEqual(R.failed, [], 'nothing blocklisted');
    untouched(R);
    assert.match(t.w.comments(1)[0], /^Not fixed automatically: Radarr couldn't start the download of `Better\.BluRay`.*The current file wasn't touched/);
    assert.equal(t.helper.state.pending().length, 0);
  } finally { await t.close(); }
});

// ---- watching the replacement -----------------------------------------------------------------
async function replacing(t) {
  t.w.radarr.releases = [rel({ title: 'Better.BluRay', quality: 'Bluray-1080p' })];
  movieIssue(t);
  assert.equal((await t.helper.reports.processIssue(1)).outcome, 'replacing');
}

test('watch: an import Radarr blocks (seen twice) is left for a person with Radarr\'s reason', async () => {
  const t = await movieWorld();
  try {
    await replacing(t);
    Object.assign(t.w.radarr.queue[0], { status: 'completed', trackedDownloadState: 'importBlocked', trackedDownloadStatus: 'warning', statusMessages: [{ title: 'x', messages: ['Not an upgrade for existing movie file'] }] });
    assert.deepEqual(await t.helper.reports.watch(), [], 'once could be a moment between two states');
    assert.deepEqual(await t.helper.reports.watch(), [{ id: 1, outcome: 'replace_blocked' }]);
    assert.match(t.w.comments(1)[1], /^Not fixed automatically: the new copy `Better\.BluRay` downloaded, but Radarr won't swap it in \(Radarr says: Not an upgrade for existing movie file\)\. Your current copy is still there/);
    assert.equal(t.w.seerr.issues.get(1).status, 1);
    assert.equal(t.helper.state.pending().length, 0);
    assert.deepEqual(t.w.radarr.deleted, []);
  } finally { await t.close(); }
});

test('watch: a download that vanished is reported after 10 minutes and a second look', async () => {
  const t = await movieWorld();
  try {
    await replacing(t);
    t.w.radarr.queue = []; // removed (Cleanuparr, a failed torrent…)
    assert.deepEqual(await t.helper.reports.watch(), [], 'too soon after the grab');
    t.clock.advance(11 * MIN);
    assert.deepEqual(await t.helper.reports.watch(), []);
    assert.deepEqual(await t.helper.reports.watch(), [{ id: 1, outcome: 'replace_gone' }]);
    assert.match(t.w.comments(1)[1], /^Not fixed automatically: the new copy `Better\.BluRay` never arrived .* No other copy to try: 1 releases found: 1 the same release\./);
  } finally { await t.close(); }
});

test('watch: a report a person closed is dropped quietly; one past REPLACE_WAIT_HOURS is left for a person', async () => {
  let t = await movieWorld();
  try {
    await replacing(t);
    t.w.seerr.issues.get(1).status = 2;
    assert.deepEqual(await t.helper.reports.watch(), [{ id: 1, outcome: 'replace_dropped' }]);
    assert.equal(t.w.comments(1).length, 1, 'no comment');
  } finally { await t.close(); }
  t = await movieWorld({ env: { REPLACE_WAIT_HOURS: '2' } });
  try {
    await replacing(t);
    t.clock.advance(3 * 60 * MIN);
    assert.deepEqual(await t.helper.reports.watch(), [{ id: 1, outcome: 'replace_timeout' }]);
    assert.match(t.w.comments(1)[1], /still hadn't replaced the file after 2 hours/);
  } finally { await t.close(); }
});

test('watch: a replacement survives a restart, and an interruption after the grab is reported but still finished', async () => {
  let t = await movieWorld();
  try {
    await replacing(t);
    // as if the helper died while blocklisting
    Object.assign(t.helper.state.data.handled[1], { outcome: 'started', step: 'replace-blocklisting' });
    t.helper.state.save();
    t = await t.restart();
    t.w.importMovie(7, 'Better.BluRay.mkv');
    await t.helper.start();
    const c = t.w.comments(1);
    assert.match(c[1], /interrupted .* after starting the download of `Better\.BluRay`, while blocklisting/);
    assert.match(c[2], /^Fixed automatically: the file is now `Better\.BluRay\.mkv`/);
    assert.equal(t.w.seerr.issues.get(1).status, 2);
  } finally { await t.close(); }
});

// ---- a show -----------------------------------------------------------------------------------
test('replace: an episode is replaced with a single-episode copy, never a season pack', async () => {
  const t = await showWorld();
  try {
    const S = t.w.sonarr;
    S.releases = [
      release({ title: 'Example.Show.S01.1080p.BluRay-PACK', quality: 'Bluray-1080p', fullSeason: true, extra: { seriesId: 300, seasonNumber: 1, episodeIds: [ep(t, 1), ep(t, 2)] } }),
      release({ title: 'Example.Show.S01E02.1080p.BluRay-ONE', quality: 'Bluray-1080p', extra: { seriesId: 300, seasonNumber: 1, episodeIds: [ep(t, 2)] } }),
    ];
    epIssue(t);
    assert.equal((await t.helper.reports.processIssue(1)).outcome, 'replacing');
    assert.deepEqual(S.searches, [{ episodeId: String(ep(t, 2)) }]);
    assert.equal(S.grabbed.length, 1);
    assert.equal(S.releases.find((r) => r.guid === S.grabbed[0].guid).title, 'Example.Show.S01E02.1080p.BluRay-ONE');
    untouched(S);
    t.w.importEpisodes(300, [ep(t, 2)], 'Example.Show.S01E02.1080p.BluRay-ONE.mkv');
    assert.deepEqual(await t.helper.reports.watch(), [{ id: 1, outcome: 'replaced' }]);
    assert.match(t.w.comments(1)[1], /^Fixed automatically: the file is now `Example\.Show\.S01E02\.1080p\.BluRay-ONE\.mkv`/);
  } finally { await t.close(); }
});

test('replace: a season takes a season pack; a pack that replaced only some episodes is left for a person', async () => {
  const t = await showWorld();
  try {
    const S = t.w.sonarr;
    S.releases = [release({ title: 'Example.Show.S01.1080p.BluRay-PACK', quality: 'Bluray-1080p', fullSeason: true, extra: { seriesId: 300, seasonNumber: 1, episodeIds: [ep(t, 1), ep(t, 2)] } })];
    epIssue(t, { scope: 'season' });
    assert.equal((await t.helper.reports.processIssue(1)).outcome, 'replacing');
    assert.deepEqual(S.searches, [{ seriesId: '300', seasonNumber: '1' }]);
    assert.equal(S.failed.length, 1, 'the old pack is blocklisted once');
    untouched(S);
    t.w.importEpisodes(300, [ep(t, 1)], 'Example.Show.S01E01.BluRay.mkv');
    S.queue = [];
    t.clock.advance(11 * MIN);
    await t.helper.reports.watch();
    assert.deepEqual(await t.helper.reports.watch(), [{ id: 1, outcome: 'replace_gone' }]);
    assert.match(t.w.comments(1)[1], /1 of 2 episodes were replaced/);
  } finally { await t.close(); }
});

test('replace: unclear download history only means nothing is blocklisted; a different file Plex played still stops it', async () => {
  let t = await movieWorld({}, { importRecord: false });
  try {
    t.w.radarr.releases = [rel({ title: 'Better.BluRay', quality: 'Bluray-1080p' })];
    movieIssue(t);
    assert.equal((await t.helper.reports.processIssue(1)).outcome, 'replacing');
    assert.deepEqual(t.w.radarr.failed, []);
    assert.equal(t.w.radarr.grabbed.length, 1);
    assert.match(t.w.comments(1)[0], /Nothing could be blocklisted: no import record for `Example\.Film\.2020\.1080p\.WEB\.mkv`/);
  } finally { await t.close(); }
  t = await movieWorld();
  try {
    t.w.radarr.releases = [rel({ title: 'Better.BluRay', quality: 'Bluray-1080p' })];
    t.w.addIssue({ id: 1, mediaType: 'movie', tmdbId: 1001, message: report('video-quality', 'movie', { file: 'Another.Version.mkv' }) });
    assert.equal((await t.helper.reports.processIssue(1)).outcome, 'ambiguous');
    assert.deepEqual(t.w.radarr.grabbed, []);
  } finally { await t.close(); }
});

test('replace: among better copies, one in the title\'s language only comes before a dual-audio one', () => {
  const current = currentCopy(PROFILE, [{ quality: q('WEBDL-720p') }]);
  const releases = [
    release({ title: 'Dual.BluRay.1080p', quality: 'Bluray-1080p', languages: ['Italian', 'English'] }),
    release({ title: 'English.WEB.1080p', quality: 'WEBDL-1080p', languages: ['English'] }),
  ];
  assert.equal(pickRelease({ reason: 'video-quality', releases, profile: PROFILE, current, scope: 'movie', language: 'English' }).release.title, 'English.WEB.1080p');
  assert.equal(pickRelease({ reason: 'video-quality', releases: releases.slice(0, 1), profile: PROFILE, current, scope: 'movie', language: 'English' }).release.title, 'Dual.BluRay.1080p', 'still taken when it is the only better one');
});

test('watch: a replacement that never arrived is retried with the next best copy, and the comment names what arrived', async () => {
  const t = await movieWorld();
  try {
    const R = t.w.radarr;
    R.releases = [rel({ guid: 'A', title: 'Dead.Torrent.BluRay', quality: 'Bluray-1080p', seeders: 900 }), rel({ guid: 'B', title: 'Next.WEB.1080p.Repack', quality: 'WEBRip-1080p', extra: { movieId: 7, quality: q('WEBRip-1080p', 2) } })];
    movieIssue(t);
    assert.equal((await t.helper.reports.processIssue(1)).outcome, 'replacing');
    assert.deepEqual(R.grabbed.map((g) => g.guid), ['A']);
    R.queue = []; // the dead torrent was removed (Cleanuparr)
    t.clock.advance(11 * MIN);
    assert.deepEqual(await t.helper.reports.watch(), []);
    assert.deepEqual(await t.helper.reports.watch(), [{ id: 1, outcome: 'replace_retry' }]);
    assert.deepEqual(R.grabbed.map((g) => g.guid), ['A', 'B']);
    assert.deepEqual(R.searches.length, 2);
    assert.match(t.w.comments(1)[1], /^`Dead\.Torrent\.BluRay` never arrived .*, so now downloading `Next\.WEB\.1080p\.Repack` \(WEBRip-1080p, 4\.0 GB\) instead/);
    assert.equal(t.w.seerr.issues.get(1).status, 1);
    assert.deepEqual(R.deleted, []);
    t.w.importMovie(7, 'Example Film (2020) WEBRip-1080p.mkv', 'WEBRip-1080p');
    assert.deepEqual(await t.helper.reports.watch(), [{ id: 1, outcome: 'replaced' }]);
    assert.match(t.w.comments(1)[2], /^Fixed automatically: the file is now `Example Film \(2020\) WEBRip-1080p\.mkv` \(WEBRip-1080p\)\./);
  } finally { await t.close(); }
});

test('watch: retries stop after REPLACE_RETRIES, and the comment lists every copy tried', async () => {
  const t = await movieWorld({ env: { REPLACE_RETRIES: '1' } });
  try {
    const R = t.w.radarr;
    R.releases = ['A', 'B', 'C'].map((g, i) => rel({ guid: g, title: `Copy.${g}.BluRay`, quality: 'Bluray-1080p', seeders: 100 - i }));
    movieIssue(t);
    await t.helper.reports.processIssue(1);
    const vanish = async () => {
      R.queue = [];
      t.clock.advance(11 * MIN);
      await t.helper.reports.watch();
      return t.helper.reports.watch();
    };
    assert.deepEqual(await vanish(), [{ id: 1, outcome: 'replace_retry' }]);
    assert.deepEqual(await vanish(), [{ id: 1, outcome: 'replace_gone' }]);
    assert.deepEqual(R.grabbed.map((g) => g.guid), ['A', 'B'], 'no third copy');
    assert.match(t.w.comments(1)[2], /^Not fixed automatically: tried `Copy\.A\.BluRay`, `Copy\.B\.BluRay`, and none of them arrived/);
    assert.equal(t.helper.state.pending().length, 0);
  } finally { await t.close(); }
});

test('watch: a replacement Radarr fetched itself (after the first one died) still resolves the report', async () => {
  const t = await movieWorld();
  try {
    await replacing(t);
    t.w.radarr.queue = [{ id: 950, movieId: 7, title: 'Radarr.Picked.This.1080p', trackedDownloadState: 'downloading', statusMessages: [] }];
    t.clock.advance(30 * MIN);
    assert.deepEqual(await t.helper.reports.watch(), [], 'something is downloading: wait, no retry');
    t.w.importMovie(7, 'Radarr.Picked.This.1080p.mkv', 'WEBRip-1080p');
    assert.deepEqual(await t.helper.reports.watch(), [{ id: 1, outcome: 'replaced' }]);
    assert.match(t.w.comments(1)[1], /^Fixed automatically: the file is now `Radarr\.Picked\.This\.1080p\.mkv` \(WEBRip-1080p\)\./);
    assert.equal(t.w.radarr.grabbed.length, 1);
  } finally { await t.close(); }
});
