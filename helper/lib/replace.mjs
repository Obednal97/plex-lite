// "Keep the file, replace it": for reports where the current copy is still watchable (poor quality,
// wrong language, out of sync, burned-in subtitles) the helper doesn't delete first. It runs an
// interactive search in Sonarr/Radarr, picks a release that is better (poor quality) or at least as
// good (the rest), grabs it, and lets Sonarr/Radarr swap the file in when it imports. The report is
// resolved only once the new file is there (see watch() in report.mjs).

// Rejections that only say "you already have a file": the helper is replacing that file on
// purpose, so these don't count. Every other rejection (size, profile, custom format minimum,
// seeders, wrong episode, blocklisted…) does. Radarr 5–7 and Sonarr 4 phrase all of them
// "Existing file(s) …", e.g. "Existing file meets cutoff: Bluray-1080p",
// "Existing file on disk is of equal or higher preference: …".
export const SOFT_REJECTION = /^existing files? /i;

// A file of this size or bigger (same quality, custom format score no lower) counts as a better
// copy for a poor-quality report: a higher-bitrate encode of the same source.
export const BIGGER = 1.5;

// The rank of a quality in a profile, the way Radarr computes a release's qualityWeight: the
// position of its top-level item (a group's members share it) × 100, plus the revision.
export function rankIn(profile, quality) {
  const id = quality && quality.quality && quality.quality.id;
  const rev = (quality && quality.revision) || {};
  const items = (profile && profile.items) || [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const ids = it.items && it.items.length ? it.items.map((x) => x.quality && x.quality.id) : [it.quality && it.quality.id];
    if (ids.includes(id)) return { rank: i * 100 + (Number(rev.real) || 0) * 10 + (Number(rev.version) || 1), allowed: !!it.allowed || (it.items || []).some((x) => x.allowed && x.quality && x.quality.id === id) };
  }
  return { rank: -1, allowed: false };
}

// "Some.Release-GRP [eztv]" and "Some Release GRP" are the same release posted twice
export const sameRelease = (a, b) => {
  const n = (s) => String(s || '').toLowerCase().replace(/\.(mkv|mp4|avi)$/, '').replace(/\[[^\]]*\]/g, '').replace(/[^a-z0-9]+/g, '');
  return !!n(a) && n(a) === n(b);
};

const qName = (q) => (q && q.quality && q.quality.name) || 'unknown quality';

// What the current copy is: {rank, cf, size, name}. For several files (a season) the best of them,
// so whatever replaces the season is no worse than any of its files.
export function currentCopy(profile, files) {
  let best = null;
  let size = 0;
  for (const f of files) {
    const r = rankIn(profile, f.quality).rank;
    const cf = Number(f.customFormatScore) || 0;
    size += Number(f.size) || 0;
    if (!best || r > best.rank || (r === best.rank && cf > best.cf)) best = { rank: r, cf, name: qName(f.quality) };
  }
  return { ...(best || { rank: -1, cf: 0, name: 'unknown quality' }), size };
}

// Pick the release to grab, or null. `why` explains an empty result for the comment.
//   reason: the report's reason; current: currentCopy(); exclude: release titles not to grab again
//   scope: 'movie' | 'episode' | 'season'; language: the title's original language name, or null
export function pickRelease({ reason, releases, profile, current, exclude = [], scope, language }) {
  const seen = { total: 0, rejected: 0, same: 0, worse: 0, language: 0, pack: 0 };
  const ok = [];
  for (const r of Array.isArray(releases) ? releases : []) {
    seen.total++;
    const hard = (r.rejections || []).map(String).filter((x) => !SOFT_REJECTION.test(x));
    if (hard.length || r.downloadAllowed === false) { seen.rejected++; continue; }
    if (exclude.some((t) => sameRelease(t, r.title))) { seen.same++; continue; }
    // one episode is fixed with one episode, a season with a season pack
    if ((scope === 'episode' && r.fullSeason) || (scope === 'season' && !r.fullSeason)) { seen.pack++; continue; }
    const q = rankIn(profile, r.quality);
    if (!q.allowed) { seen.rejected++; continue; }
    const cf = Number(r.customFormatScore) || 0;
    const size = Number(r.size) || 0;
    let good;
    if (reason === 'video-quality') {
      good = q.rank > current.rank || (q.rank === current.rank && cf > current.cf)
        || (q.rank === current.rank && cf >= current.cf && current.size > 0 && size >= BIGGER * current.size);
    } else {
      // no worse, so Sonarr/Radarr will swap it in
      good = q.rank >= current.rank && cf >= current.cf;
    }
    if (!good) { seen.worse++; continue; }
    const langs = (r.languages || []).map((l) => l && l.name).filter(Boolean);
    if (reason === 'audio-language' && language && langs.length && !langs.includes(language)) { seen.language++; continue; }
    ok.push({ r, rank: q.rank, cf, size, seeders: Number(r.seeders) || 0, oneLanguage: langs.length === 1 && (!language || langs[0] === language) });
  }
  const weak = (x) => (x.r.protocol === 'torrent' && x.seeders < 3 ? 1 : 0);
  // a copy in the title's own language only, first: a dual-audio release often plays the other
  // language by default (every candidate here is already better, or no worse)
  ok.sort((a, b) => weak(a) - weak(b)
    || Number(b.oneLanguage) - Number(a.oneLanguage)
    || b.rank - a.rank || b.cf - a.cf
    || (reason === 'video-quality' ? b.size - a.size : 0)
    || b.seeders - a.seeders);
  if (ok.length) {
    const x = ok[0];
    return { release: x.r, quality: qName(x.r.quality), seen };
  }
  const parts = [];
  if (seen.worse) parts.push(`${seen.worse} not ${reason === 'video-quality' ? 'better than' : 'as good as'} this copy (${current.name})`);
  if (seen.same) parts.push(`${seen.same} the same release`);
  if (seen.language) parts.push(`${seen.language} not in ${language}`);
  if (seen.rejected) parts.push(`${seen.rejected} turned down by ${scope === 'movie' ? 'Radarr' : 'Sonarr'}'s rules`);
  if (seen.pack) parts.push(`${seen.pack} ${scope === 'episode' ? 'whole-season packs' : 'single episodes'}`);
  return { release: null, seen, why: seen.total ? `${seen.total} releases found: ${parts.join(', ')}` : 'no releases found' };
}
