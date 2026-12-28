// "Report a problem": a Seerr issue → blocklist the release, delete the file, search again (or a
// Bazarr search for missing subtitles), then comment on the issue and resolve it. The Seerr
// webhook is only a trigger: the issue is always re-read from Seerr (spec: notes 09 §5–6).
import {
  basename, EVENT, episodes, isEvent, movieByTmdb, queue, rootFolders, seriesByTvdb, underRoot,
} from './arr.mjs';
import { HttpError, UpstreamError } from './http.mjs';
import { currentCopy, pickRelease } from './replace.mjs';

const DAY = 24 * 3600 * 1000;
// an import record belongs to the current file only if it was written when the file was added
const IMPORT_WINDOW_MS = 10 * 60 * 1000;
const SEE_LOG = 'see the helper\'s log';
const PERM = { ADMIN: 2, MANAGE_ISSUES: 1048576, CREATE_ISSUES: 4194304 };
export const DRY_PREFIX = 'Dry run (nothing changed): ';

export const REASONS = {
  'video-quality': 'poor video quality',
  'audio-language': 'wrong audio language',
  'out-of-sync': 'audio out of sync',
  corrupt: 'stutters or looks corrupt',
  'wrong-item': 'the wrong film or episode',
  'subs-missing': 'subtitles missing',
  'subs-burned': 'burned-in subtitles',
  subtitles: 'subtitles missing or burned in',
  other: 'something else',
};
// Seerr's own issue types, for issues made in Seerr's web UI (no plexlite: line). A "Subtitles"
// issue there is treated as subtitles missing (Bazarr, nothing deleted): deletes only when sure.
const FROM_TYPE = { 1: 'video-quality', 2: 'audio-language', 3: 'subs-missing', 4: 'other' };
// The current copy is still watchable: keep it until a replacement has imported (KEEP_FILE=1).
// wrong-item and corrupt (and other, with OTHER_ACTION=regrab) still delete first.
export const KEEP_REASONS = new Set(['video-quality', 'audio-language', 'out-of-sync', 'subs-burned', 'subtitles']);

// "plexlite: reason=…; scope=…; season=1; …" → {reason, scope, season, episode, plex, file, versions}
export function parseTail(message) {
  const line = String(message || '').split(/\r?\n/).map((l) => l.trim()).reverse().find((l) => /^plexlite:/i.test(l));
  if (!line) return null;
  const out = {};
  for (const part of line.replace(/^plexlite:\s*/i, '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

const sortComments = (list) => [...(list || [])].sort((a, b) => (a.id || 0) - (b.id || 0) || Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0));
const isDryComment = (c) => String((c && c.message) || '').startsWith(DRY_PREFIX);
const epLabel = (s, e) => (e ? `S${s} E${e}` : `Season ${s}`);
const nameForPlex = (s) => basename(s).replace(/;/g, ',');
const ticks = (list) => list.map((r) => `\`${r}\``).join(', ');

// the comment for a live fix that a crash or restart cut short (state.setStep records how far it got)
function interruptedText(r) {
  const arr = r.arr || 'Sonarr/Radarr';
  const rel = ticks(r.releases || []) || 'the release';
  const pre = 'Not fixed automatically: the helper was interrupted (a restart or crash)';
  if (r.noHistory) {
    const none = '(it had no download history, so nothing was blocklisted)';
    switch (r.step) {
      case 'deleting': return `${pre} while deleting the file ${none}: check ${arr} for the file, then search. Left for a person.`;
      case 'deleted':
      case 'searching': return `${pre} after deleting the file ${none}, before the search started: search for it in ${arr}. Left for a person.`;
      case 'searched': return `${pre} after deleting the file ${none} and starting a search: check ${arr} → Queue. Left for a person.`;
      default: break;
    }
  }
  switch (r.step) {
    case 'blocklisting': return `${pre} while blocklisting ${rel}: some may be blocklisted, nothing was deleted. Check ${arr}'s blocklist and the file. Left for a person.`;
    case 'blocklisted': return `${pre} after blocklisting ${rel}, before deleting the file: check ${arr} (delete the file, then search). Left for a person.`;
    case 'deleting': return `${pre} after blocklisting ${rel}, while deleting the file: check ${arr} for the file, then search. Left for a person.`;
    case 'deleted':
    case 'searching': return `${pre} after blocklisting ${rel} and deleting the file, before the search started: search for it in ${arr}. Left for a person.`;
    case 'searched': return `${pre} after blocklisting ${rel}, deleting the file and starting a search: check ${arr} → Queue. Left for a person.`;
    case 'subtitles': return `${pre} while Bazarr was searching for subtitles. Left for a person.`;
    case 'releases': return `${pre} while looking for a replacement, before changing anything. Left for a person: report it again if it's still wrong.`;
    case 'grabbing': return `${pre} while asking ${arr} to download \`${r.replacement || 'a replacement'}\`: check ${arr} → Queue. The current file wasn't touched. Left for a person.`;
    case 'grabbed':
    case 'replace-blocklisting': return `${pre} after starting the download of \`${r.replacement || 'a replacement'}\`, while blocklisting ${rel}: check ${arr}'s blocklist. The current file wasn't touched; ` +
      'the new copy still replaces it when it finishes.';
    default: return `${pre} while looking at this report, before changing anything. Left for a person: report it again if it's still wrong.`;
  }
}

export function makeReports({ cfg, svc, state, plex, subs, now, log, isPaused }) {
  let chain = Promise.resolve();
  // set on SIGTERM/close: nothing new starts; a destructive sequence already under way finishes
  let stopping = false;

  function enqueue(id, source, opts) {
    const run = chain.then(() => processIssue(id, source, opts)).catch((e) => {
      log(`issue #${id}: unexpected error ${e && e.stack ? e.stack : e}`);
      return { outcome: 'error' };
    });
    chain = run;
    return run;
  }

  async function comment(id, text, dry) {
    const message = (dry ? DRY_PREFIX : '') + text;
    try {
      await svc.seerr.post(`/issue/${id}/comment`, { message });
      return true;
    } catch (e) {
      log(`issue #${id}: comment failed: ${e.message}`);
      return false;
    }
  }

  async function resolve(id) {
    try { await svc.seerr.post(`/issue/${id}/resolved`); } catch (e) { log(`issue #${id}: resolve failed: ${e.message}`); }
  }

  // ---------------------------------------------------------------------------------------------
  async function processIssue(rawId, source = 'webhook', opts = {}) {
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0) return { outcome: 'bad_id' };
    if (stopping) { log(`issue #${id}: not started (the helper is stopping)`); return { outcome: 'stopping' }; }
    if (!svc.seerr) { log(`issue #${id}: Seerr is not configured`); return { outcome: 'unavailable' }; }
    const dry = cfg.dryRun;
    if (state.isHandled(id, dry)) { log(`issue #${id}: already handled`); return { outcome: 'already_handled' }; }

    let issue;
    try {
      issue = await svc.seerr.get(`/issue/${id}`);
      // the webhook can arrive a moment before the report's comment is readable: look once more
      if (source === 'webhook' && !(issue.comments || []).length) {
        await new Promise((r) => setTimeout(r, cfg.pollMs));
        issue = await svc.seerr.get(`/issue/${id}`);
      }
    } catch (e) {
      log(`issue #${id}: can't read it from Seerr: ${e.message}`);
      return { outcome: e.status === 404 ? 'not_found' : 'error' };
    }

    // ---- only untouched, open, recent reports (spec 09 §6) ----
    const comments = sortComments(issue.comments);
    const reporterComments = comments.filter((c) => !isDryComment(c));
    const first = reporterComments[0];
    const tail = first ? parseTail(first.message) : null;
    const age = now() - Date.parse(issue.createdAt);
    const backfillDays = opts.days || cfg.backfillDays;
    const maxAge = source === 'backfill' ? backfillDays * DAY : cfg.maxIssueAgeMinutes * 60000;
    const skip = (outcome, why) => { log(`issue #${id}: skipped (${why})`); return { outcome }; };
    if (Number(issue.status) !== 1) return skip('not_open', 'not open');
    if (reporterComments.length !== 1) return skip('touched', `${reporterComments.length} comments`);
    if (source === 'backfill' && !tail) return skip('no_tail', 'not from Plex Lite');
    // paused: not recorded, so it is handled once the helper is unpaused (by a backfill)
    if (isPaused()) return skip('paused', 'paused');
    if (!(age <= maxAge)) {
      // say so, once: a report that waited too long (a long queue, the helper down) isn't silent
      state.markHandled(id, dry, 'too_old');
      log(`issue #${id}: too old (created ${Math.round(age / 60000)} min ago)`);
      await comment(id, source === 'backfill'
        ? `Not fixed automatically: this report is older than the ${backfillDays} days the helper looked back. Left for a person.`
        : `Not fixed automatically: the helper only acts on reports in their first ${cfg.maxIssueAgeMinutes} minutes, and this one was older than ${cfg.maxIssueAgeMinutes} minutes when its turn came. Left for a person.`, dry);
      return { outcome: 'too_old' };
    }

    // recorded before any comment or change: an issue is processed once, even across restarts
    state.markHandled(id, dry, 'started');
    const done = (outcome, extra = {}) => { state.setOutcome(id, dry, outcome); return { outcome, ...extra }; };
    const media = issue.media || {};
    const userId = issue.createdBy && issue.createdBy.id;
    const ctx = { id, dry, issue, media, userId, tail: tail || {}, source };

    try {
      // ---- the report ----
      let reason = tail && tail.reason ? tail.reason : FROM_TYPE[issue.issueType] || 'other';
      if (!REASONS[reason]) reason = 'other';
      const season = Number(issue.problemSeason) || 0;
      const episode = Number(issue.problemEpisode) || 0;
      const isMovie = media.mediaType === 'movie';
      const scope = isMovie ? 'movie' : episode ? 'episode' : season ? 'season' : 'show';
      Object.assign(ctx, { reason, season, episode, scope });
      log(`issue #${id}: user ${userId}, ${media.mediaType} tmdb ${media.tmdbId || '-'} tvdb ${media.tvdbId || '-'}, ` +
        `${scope}${season ? ` S${season}` : ''}${episode ? ` E${episode}` : ''}, reason ${reason}, ${source}${dry ? ', dry run' : ''}`);

      if (tail && ((tail.scope && tail.scope !== scope) || (Number(tail.season) || 0) !== season || (Number(tail.episode) || 0) !== episode)) {
        await comment(id, 'Not fixed automatically: the report\'s details don\'t match the issue\'s season and episode. Left for a person.', dry);
        return done('ambiguous');
      }

      // ---- who may trigger automatic fixes (re-checked now) ----
      let perms = 0;
      try {
        const user = await svc.seerr.get(`/user/${userId}`);
        perms = Number(user && user.permissions) || 0;
      } catch (e) { log(`issue #${id}: user ${userId} lookup failed: ${e.message}`); }
      const allowed = (perms & (PERM.ADMIN | PERM.MANAGE_ISSUES | PERM.CREATE_ISSUES)) && !cfg.denyUsers.includes(Number(userId));
      if (!allowed) {
        await comment(id, 'Not fixed automatically: this account can\'t trigger automatic fixes. Left for a person.', dry);
        return done('not_allowed');
      }

      if (reason === 'other' && cfg.otherAction === 'manual') {
        await comment(id, 'A person will look at this.', dry);
        return done('manual');
      }
      if (scope === 'show') {
        await comment(id, 'Whole-show reports need a person: report a season or an episode.', dry);
        return done('manual');
      }
      if (reason === 'subs-missing') return done(...(await subtitleFlow(ctx)));
      if (cfg.keepFile && KEEP_REASONS.has(reason)) return done(...(await replaceFlow(ctx)));
      return done(...(await regrabFlow(ctx)));
    } catch (e) {
      // viewers read Seerr comments: the detail goes to the log only
      log(`issue #${id}: error: ${e.message}`);
      await comment(id, `Not fixed automatically: the helper hit an error (${SEE_LOG}). Left for a person.`, dry);
      return done('error');
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Missing subtitles → Bazarr (no delete)
  async function subtitleFlow(ctx) {
    const { id, dry, media, scope, season, episode } = ctx;
    if (!svc.bazarr) {
      await comment(id, 'Bazarr isn\'t set up on the home server helper, so missing subtitles need a person.', dry);
      return ['manual'];
    }
    // the movie or episodes in scope
    let targets = [];
    if (scope === 'movie') {
      targets = [await subs.target({ type: 'movie', tmdbId: media.tmdbId })];
    } else {
      const tvdbId = await tvdbFor(media);
      const series = tvdbId ? await seriesByTvdb(svc.sonarr, tvdbId) : null;
      if (!series || series.ambiguous) throw new Error('Sonarr doesn\'t have exactly one show for this title');
      const eps = (await episodes(svc.sonarr, series.id, season))
        .filter((e) => e.hasFile && (scope === 'season' || e.episodeNumber === episode));
      if (!eps.length) {
        await comment(id, `Not fixed automatically: Sonarr has no file for ${epLabel(season, episode)}. Left for a person.`, dry);
        return ['no_file'];
      }
      if (eps.length > cfg.maxFilesPerIssue) {
        await comment(id, `Not fixed automatically: ${eps.length} episodes is more than this helper handles at once (${cfg.maxFilesPerIssue}). Left for a person.`, dry);
        return ['limit'];
      }
      targets = eps.map((e) => ({ type: 'episode', tvdbId, tmdbId: Number(series.tmdbId) || 0, season: e.seasonNumber, episode: e.episodeNumber, seriesId: series.id, episodeId: e.id, title: series.title }));
    }
    const plan = [];
    const have = new Set();
    for (const t of targets) {
      let rec;
      try { rec = (await subs.item(t)).rec; } catch (e) {
        if (e instanceof HttpError && e.status === 404) continue;
        throw e;
      }
      for (const m of rec.missing_subtitles || []) plan.push({ t, code: m.code2, name: m.name || m.code2, forced: !!m.forced, hi: !!m.hi });
      for (const s of rec.subtitles || []) have.add(s.name || s.code2);
    }
    const where = (t) => (t.type === 'movie' ? '' : ` for ${epLabel(t.season, t.episode)}`);
    const refreshKey = scope === 'movie' || scope === 'episode' ? ctx.tail.plex : media.ratingKey;
    const refreshTarget = scope === 'season' ? { ...targets[0], type: 'show' } : targets[0];

    if (!plan.length) {
      if (!dry) await plex.refresh(refreshTarget, refreshKey);
      const list = [...have].join(', ');
      await comment(id, `${list ? `Bazarr already has ${list} subtitles for this` : 'Bazarr lists no missing subtitles for this'}` +
        `${plex.canRefresh() ? '; asked Plex to refresh' : ''}. If they still don't show, a person will look.`, dry);
      return ['nothing_missing'];
    }
    if (dry) {
      await comment(id, `would ask Bazarr for ${plan.map((p) => `${p.name}${p.forced ? ' (forced)' : ''}${where(p.t)}`).join(', ')}.`, true);
      return ['dry_run', { plan: plan.length }];
    }
    const found = [];
    const notFound = [];
    const skipped = [];
    // one report can't hold the queue for long: later reports would age out
    const deadline = now() + cfg.subtitleRunMaxSeconds * 1000;
    state.setStep(id, false, 'subtitles');
    for (const p of plan) {
      if (stopping || now() >= deadline) { skipped.push(`${p.name}${where(p.t)}`); continue; }
      const r = await subs.search(p.t, p.code, p.forced, p.hi);
      (r.status === 'downloaded' ? found : notFound).push(`${p.name}${where(p.t)}${r.provider ? ` (${r.provider})` : ''}`);
    }
    log(`issue #${id}: subtitles found ${found.length}, not found ${notFound.length}, not searched ${skipped.length}`);
    const notSearched = skipped.length ? ` Not searched (time limit): ${skipped.join(', ')}.` : '';
    if (!found.length) {
      await comment(id, `Bazarr searched for ${notFound.join(', ') || 'nothing'} but found nothing.${notSearched} Left open for a person.`, false);
      return ['subs_not_found'];
    }
    const refreshed = await plex.refresh(refreshTarget, refreshKey);
    await comment(id, `Fixed automatically: Bazarr downloaded ${found.join(', ')}.` +
      `${notFound.length ? ` Still missing: ${notFound.join(', ')}.` : ''}${notSearched}` +
      `${refreshed ? ' Plex is refreshing, so they show in a minute.' : ''} If they're wrong, report it again.`, false);
    await resolve(id);
    return ['subs_fixed', { found: found.length }];
  }

  async function tvdbFor(media) {
    if (Number(media.tvdbId)) return Number(media.tvdbId);
    if (!media.tmdbId) return 0;
    const tv = await svc.seerr.get(`/tv/${media.tmdbId}`);
    return Number(tv && tv.externalIds && tv.externalIds.tvdbId) || 0;
  }

  // ---------------------------------------------------------------------------------------------
  // What both re-grab flows check first: the instance, the limits, and the plan (which file, which
  // grab). Returns {arr, titleKey, itemKey, plan} or {stop: [outcome]}.
  async function prepare(ctx) {
    const { id, dry, media, scope, season, episode, reason, userId } = ctx;
    const arr = scope === 'movie' ? svc.radarr : svc.sonarr;
    if (!arr) {
      await comment(id, `Not fixed automatically: ${scope === 'movie' ? 'Radarr' : 'Sonarr'} isn't set up on the helper. Left for a person.`, dry);
      return { stop: ['unavailable'] };
    }
    const tvdbId = scope === 'movie' ? 0 : await tvdbFor(media);
    const titleKey = scope === 'movie' ? `movie:${media.tmdbId}` : `tv:${tvdbId}:s${season}`;
    const itemKey = scope === 'episode' ? `${titleKey}e${episode}` : titleKey;

    if (reason === 'wrong-item' && state.priorReports('wrong-item', itemKey).length) {
      await comment(id, 'Not fixed automatically: this is the second "wrong film/episode" report for it within 7 days, which usually means a numbering or mapping problem in ' +
        `${scope === 'movie' ? 'Radarr' : 'Sonarr'}. Left for a person.`, dry);
      return { stop: ['repeat_wrong_item'] };
    }
    const counts = state.regrabCounts(Number(userId), titleKey);
    const over = counts.user24h >= cfg.limitPerUser24h ? `${cfg.limitPerUser24h} automatic fixes per person per day`
      : counts.total24h >= cfg.limitTotal24h ? `${cfg.limitTotal24h} automatic fixes per day`
        : counts.title7d >= cfg.limitPerTitle7d ? `${cfg.limitPerTitle7d} automatic fixes per title per week` : null;
    if (over) {
      await comment(id, `Not fixed automatically: limit reached (${over}). Left for a person.`, dry);
      return { stop: ['limit'] };
    }

    // an older report (backfill) is acted on only when it names the file Plex played, and it is
    // still the file Sonarr/Radarr has
    if (ctx.source === 'backfill' && scope !== 'season' && !ctx.tail.file) {
      await comment(id, 'Not fixed automatically: this older report doesn\'t say which file Plex played, so the helper can\'t be sure it\'s the file ' +
        `${scope === 'movie' ? 'Radarr' : 'Sonarr'} has now. Nothing was changed; left for a person.`, dry);
      return { stop: ['ambiguous'] };
    }
    const plan = scope === 'movie' ? await planRadarr(ctx) : await planSonarr(ctx, tvdbId);
    if (!plan.ok) {
      log(`issue #${id}: stopped: ${plan.why}`);
      await comment(id, `Not fixed automatically: ${plan.why}. Nothing was changed; left for a person.`, dry);
      return { stop: ['ambiguous'] };
    }
    return { arr, titleKey, itemKey, plan };
  }

  // ---------------------------------------------------------------------------------------------
  // Blocklist → delete → search
  async function regrabFlow(ctx) {
    const { id, dry, scope, season, reason, userId } = ctx;
    const prep = await prepare(ctx);
    if (prep.stop) return prep.stop;
    const { arr, titleKey, itemKey, plan } = prep;
    const releases = plan.grabs.map((g) => `\`${g.release}\``).join(', ');
    const fileNames = plan.files.map((f) => `\`${basename(f.relativePath)}\``).join(', ');
    const searchWhat = plan.seasonSearch ? `a season search for Season ${season}` : 'a search for a new copy';
    log(`issue #${id}: plan: ${plan.noHistory ? 'no download history, no blocklist' : `blocklist ${plan.grabs.length} grab(s) [${plan.grabs.map((g) => g.grabbedId).join(',')}]`}, ` +
      `delete ${plan.files.length} file(s) [${plan.files.map((f) => f.id).join(',')}], ${searchWhat}`);
    if (dry) {
      await comment(id, plan.noHistory
        ? `would delete ${fileNames} and search for a new copy. It has no download history, so nothing can be blocklisted and the same release may come back.`
        : `would blocklist ${releases}, delete ${fileNames} and start ${searchWhat}.`, true);
      return ['dry_run', { plan }];
    }

    // the last look before changing anything: paused or stopping → not recorded, no comment
    const gate = stopping ? 'stopping' : isPaused() ? 'paused' : null;
    if (gate) {
      log(`issue #${id}: ${gate} before any change; left for later`);
      state.unmarkHandled(id, false);
      return [gate];
    }
    const arrName = scope === 'movie' ? 'Radarr' : 'Sonarr';

    // counted before the first destructive call
    state.recordRegrab(Number(userId), titleKey, id);
    const earlierLanguage = reason === 'audio-language' ? state.priorReports('audio-language', titleKey).length : 0;
    state.recordReport(reason, itemKey, id);
    if (reason === 'audio-language' && itemKey !== titleKey) state.recordReport(reason, titleKey, id);

    // From here the sequence runs to the end even if the helper is asked to stop; each step is
    // recorded first, so a crash leaves a trail that the next start reports on the issue.
    state.setStep(id, false, plan.noHistory ? 'deleting' : 'blocklisting', { arr: arrName, releases: plan.grabs.map((g) => g.release), noHistory: !!plan.noHistory });
    const blocklisted = [];
    for (const g of plan.grabs) {
      try {
        await arr.post(`/history/failed/${g.grabbedId}`);
        blocklisted.push(g.release);
      } catch (e) {
        log(`issue #${id}: blocklisting grab ${g.grabbedId} failed: ${e.message}`);
        await comment(id, `Not fixed automatically: ${blocklisted.length ? `blocklisted ${ticks(blocklisted)}, but ` : ''}blocklisting \`${g.release}\` failed (${SEE_LOG}). ` +
          `Nothing was deleted; left for a person${blocklisted.length ? ` (check ${arrName}'s blocklist)` : ''}.`, false);
        return ['error'];
      }
    }
    state.setStep(id, false, 'deleting');
    try {
      if (scope === 'movie') await arr.del(`/moviefile/${plan.files[0].id}`);
      else if (plan.files.length === 1) await arr.del(`/episodefile/${plan.files[0].id}`);
      else await arr.call('DELETE', '/episodefile/bulk', { body: { episodeFileIds: plan.files.map((f) => f.id) } });
    } catch (e) {
      log(`issue #${id}: delete failed: ${e.message}`);
      await comment(id, plan.noHistory
        ? `Not fixed automatically: deleting ${fileNames} failed (${SEE_LOG}). Nothing was changed; left for a person.`
        : `Not fixed automatically: blocklisted ${releases}, but deleting the file failed (${SEE_LOG}), so no search was started. Left for a person.`, false);
      return ['error'];
    }
    state.setStep(id, false, 'deleted');
    // "Unmonitor deleted …" would stop the search finding anything
    try {
      if (scope === 'movie') {
        const m = await arr.get(`/movie/${plan.movieId}`);
        if (m && m.monitored === false) await arr.put('/movie/editor', { movieIds: [plan.movieId], monitored: true });
      } else {
        await arr.put('/episode/monitor', { episodeIds: plan.episodeIds, monitored: true });
      }
    } catch (e) { log(`issue #${id}: re-monitoring failed: ${e.message}`); }
    state.setStep(id, false, 'searching');
    try {
      if (scope === 'movie') await arr.post('/command', { name: 'MoviesSearch', movieIds: [plan.movieId] });
      else if (plan.seasonSearch) await arr.post('/command', { name: 'SeasonSearch', seriesId: plan.seriesId, seasonNumber: season });
      else await arr.post('/command', { name: 'EpisodeSearch', episodeIds: plan.episodeIds });
    } catch (e) {
      log(`issue #${id}: search failed: ${e.message}`);
      await comment(id, `${plan.noHistory ? `Deleted ${fileNames} (it had no download history, so nothing was blocklisted)` : `Blocklisted ${releases} and deleted the file`}, ` +
        `but starting the search failed (${SEE_LOG}). Left open: search for it in ${arrName}.`, false);
      return ['search_failed'];
    }
    state.setStep(id, false, 'searched');
    let text = plan.noHistory
      ? `Fixed automatically: this file had no download history, so nothing could be blocklisted. Deleted ${fileNames} and searched for a new copy; the same release may come back. It shows in Plex Lite → Downloading. If the new one is wrong too, report it again.`
      : `Fixed automatically: blocklisted ${releases}, deleted the file and searched for a new copy. It shows in Plex Lite → Downloading. If the new one is wrong too, report it again.`;
    if (earlierLanguage) text += ' This title was reported for the wrong language before: if every release is in that language, the next copy may be too.';
    await comment(id, text, false);
    await resolve(id);
    log(`issue #${id}: fixed`);
    return ['fixed'];
  }

  // ---------------------------------------------------------------------------------------------
  // Keep the file → interactive search → grab a better (poor quality) or no worse (the rest) release
  // → blocklist the old one. Nothing is deleted: Sonarr/Radarr swap the file when the new copy
  // imports, and watch() resolves the report then (or leaves it for a person if it never does).
  async function replaceFlow(ctx) {
    const { id, dry, scope, season, reason, userId } = ctx;
    ctx.keep = true;
    const prep = await prepare(ctx);
    if (prep.stop) return prep.stop;
    const { arr, titleKey, itemKey, plan } = prep;
    const arrName = scope === 'movie' ? 'Radarr' : 'Sonarr';
    if (scope === 'episode' && plan.episodeIds.length > 1) {
      await comment(id, `Not fixed automatically: this episode's file also holds ${plan.episodeIds.length - 1} other episode(s), so a single-episode copy can't replace it. ` +
        'Nothing was changed; left for a person.', dry);
      return ['ambiguous'];
    }
    // the files with their quality and custom format score (Radarr's /movie leaves the score out)
    let files = plan.files;
    if (scope === 'movie') {
      const list = await arr.get('/moviefile', { movieId: plan.movieId });
      files = [(Array.isArray(list) ? list : []).find((f) => f.id === plan.files[0].id) || plan.files[0]];
    }
    const profile = ctx.profileId ? await arr.get(`/qualityprofile/${ctx.profileId}`) : null;
    if (!profile || !Array.isArray(profile.items)) {
      await comment(id, `Not fixed automatically: the title's quality profile in ${arrName} couldn't be read. Nothing was changed; left for a person.`, dry);
      return ['ambiguous'];
    }
    if (!dry) state.setStep(id, false, 'releases');
    const query = scope === 'movie' ? { movieId: plan.movieId }
      : scope === 'episode' ? { episodeId: plan.episodeIds[0] } : { seriesId: plan.seriesId, seasonNumber: season };
    // an interactive search asks every indexer: much slower than an ordinary call
    const releases = await arr.get('/release', query, { timeout: cfg.releaseSearchSeconds * 1000 });
    const current = currentCopy(profile, files);
    // not this release again, under any indexer's spelling of its name
    const exclude = [...plan.grabs.map((g) => g.release), ...files.map((f) => f.sceneName || basename(f.originalFilePath || ''))].filter(Boolean);
    const pick = pickRelease({ reason, releases, profile, current, exclude, scope, language: ctx.language });
    log(`issue #${id}: current ${current.name}; ${pick.release ? `picked ${pick.release.title} (${pick.quality}, indexer ${pick.release.indexerId})` : `nothing to grab: ${pick.why}`}`);
    if (!pick.release) {
      await comment(id, `Not fixed automatically: kept your current copy (${current.name}), because ` +
        `${reason === 'video-quality' ? 'no better copy' : 'no other copy at least as good'} is available right now (${pick.why}). Nothing was changed; left for a person.`, dry);
      return ['no_better'];
    }
    const rel = pick.release;
    const gb = Number(rel.size) > 0 ? `, ${(Number(rel.size) / 2 ** 30).toFixed(1)} GB` : '';
    const what = `\`${rel.title}\` (${pick.quality}${gb})`;
    const old = ticks(plan.grabs.map((g) => g.release));
    if (dry) {
      await comment(id, `would keep the current file (${current.name}) and download ${what} to replace it${plan.grabs.length ? `, and blocklist ${old}` : ''}.` +
        `${plan.historyNote ? ` Nothing to blocklist for ${plan.grabs.length ? 'some files' : 'it'}: ${plan.historyNote}.` : ''}`, true);
      return ['dry_run', { plan, pick: rel.title }];
    }

    const gate = stopping ? 'stopping' : isPaused() ? 'paused' : null;
    if (gate) {
      log(`issue #${id}: ${gate} before any change; left for later`);
      state.unmarkHandled(id, false);
      return [gate];
    }
    state.recordRegrab(Number(userId), titleKey, id);
    const earlierLanguage = reason === 'audio-language' ? state.priorReports('audio-language', titleKey).length : 0;
    state.recordReport(reason, itemKey, id);
    if (reason === 'audio-language' && itemKey !== titleKey) state.recordReport(reason, titleKey, id);

    state.setStep(id, false, 'grabbing', { arr: arrName, replacement: rel.title, releases: plan.grabs.map((g) => g.release) });
    try {
      await arr.post('/release', { guid: rel.guid, indexerId: rel.indexerId }, { timeout: cfg.releaseSearchSeconds * 1000 });
    } catch (e) {
      log(`issue #${id}: grabbing ${rel.title} failed: ${e.message}`);
      await comment(id, `Not fixed automatically: ${arrName} couldn't start the download of ${what} (${SEE_LOG}). The current file wasn't touched; left for a person.`, false);
      return ['error'];
    }
    state.setStep(id, false, 'grabbed');
    state.addPending({
      id, arr: scope === 'movie' ? 'radarr' : 'sonarr', movieId: plan.movieId || null, seriesId: plan.seriesId || null, season,
      episodeIds: plan.episodeIds || [], oldFileIds: files.map((f) => f.id), replacement: rel.title, quality: pick.quality, at: now(),
      reason, scope, attempts: 1, tried: [rel.title],
    });
    // after the grab: "mark as failed" makes Sonarr/Radarr search again, and that search now sees
    // the replacement in the queue instead of grabbing a second copy
    state.setStep(id, false, 'replace-blocklisting');
    const blocklisted = [];
    const notBlocklisted = [];
    for (const g of plan.grabs) {
      try {
        await arr.post(`/history/failed/${g.grabbedId}`);
        blocklisted.push(g.release);
      } catch (e) {
        log(`issue #${id}: blocklisting grab ${g.grabbedId} failed: ${e.message}`);
        notBlocklisted.push(g.release);
      }
    }
    let text = `Kept your current copy for now and started downloading ${what}` +
      `${blocklisted.length ? `; blocklisted ${ticks(blocklisted)}` : ''}. ${arrName} swaps it in when it finishes (it shows in Plex Lite → Downloading), ` +
      'and this report is closed then.';
    if (plan.historyNote) text += ` ${plan.grabs.length ? 'Not everything' : 'Nothing'} could be blocklisted: ${plan.historyNote}.`;
    if (notBlocklisted.length) text += ` Blocklisting ${ticks(notBlocklisted)} failed (${SEE_LOG}), so it could come back later.`;
    if (earlierLanguage) text += ' This title was reported for the wrong language before: if every release is in that language, the next copy may be too.';
    await comment(id, text, false);
    log(`issue #${id}: replacing`);
    return ['replacing'];
  }

  // ---------------------------------------------------------------------------------------------
  // Replacements under way (every REPLACE_CHECK_MINUTES, and on start): resolved once the new file
  // is in; left for a person, with a comment, when the download sticks in the queue, disappears, or
  // takes longer than REPLACE_WAIT_HOURS. A report a person closed meanwhile is just dropped.
  const STUCK = new Set(['importBlocked', 'failedPending', 'failed', 'ignored']);
  let watching = false;
  async function watch() {
    if (watching || stopping || !svc.seerr) return [];
    watching = true;
    const out = [];
    try {
      for (const p of state.pending()) {
        if (stopping) break;
        try {
          const r = await checkPending(p);
          if (r) out.push({ id: p.id, outcome: r });
        } catch (e) { log(`issue #${p.id}: replacement check failed: ${e.message}`); }
      }
    } finally { watching = false; }
    return out;
  }

  async function checkPending(p) {
    const arr = svc[p.arr];
    if (!arr) return null;
    const name = p.arr === 'radarr' ? 'Radarr' : 'Sonarr';
    const finish = async (outcome, text, fixed) => {
      if (text && !(await comment(p.id, text, false))) return null; // try again next time
      if (fixed) await resolve(p.id);
      state.removePending(p.id);
      state.setOutcome(p.id, false, outcome);
      log(`issue #${p.id}: ${outcome}`);
      return outcome;
    };
    let issue;
    try { issue = await svc.seerr.get(`/issue/${p.id}`); } catch (e) {
      if (e.status === 404) return finish('replace_dropped');
      throw e;
    }
    if (Number(issue.status) !== 1) return finish('replace_dropped');

    // the files now
    let total = 1;
    let replaced = 0;
    let newName = null;
    let newQuality = null;
    const qualityOf = (f) => (f && f.quality && f.quality.quality && f.quality.quality.name) || null;
    if (p.arr === 'radarr') {
      const m = await arr.get(`/movie/${p.movieId}`);
      if (m && m.hasFile && m.movieFile && m.movieFile.id && !p.oldFileIds.includes(m.movieFile.id)) {
        replaced = 1;
        newName = basename(m.movieFile.relativePath);
        newQuality = qualityOf(m.movieFile);
      }
    } else {
      const mine = (await episodes(arr, p.seriesId, p.season)).filter((e) => p.episodeIds.includes(e.id));
      total = mine.length || p.episodeIds.length;
      const fresh = mine.filter((e) => e.hasFile && e.episodeFileId && !p.oldFileIds.includes(e.episodeFileId));
      replaced = fresh.length;
      if (replaced && total === 1) {
        const f = (await arr.get('/episodefile', { seriesId: p.seriesId }) || []).find((x) => x.id === fresh[0].episodeFileId);
        newName = f ? basename(f.relativePath) : null;
        newQuality = qualityOf(f);
      }
    }
    if (total && replaced === total) {
      // what arrived, not what was grabbed: Sonarr/Radarr may have fetched another copy themselves
      // (a dead torrent removed by a queue cleaner, then their own search)
      return finish('replaced', `Fixed automatically: ${total > 1 ? `all ${total} episodes now have a new copy` : `the file is now ${newName ? `\`${newName}\`` : 'a new copy'}`}` +
        `${newQuality ? ` (${newQuality})` : ''}. If it's still wrong, report it again.`, true);
    }
    const partly = replaced ? ` ${replaced} of ${total} episodes were replaced.` : '';
    if (now() - p.at > cfg.replaceWaitHours * 3600000) {
      return finish('replace_timeout', `Not fixed automatically: the new copy \`${p.replacement}\` still hadn't replaced the file after ${cfg.replaceWaitHours} hours.${partly} ` +
        `Your current copy is still there. Left for a person: ${name} → Activity → Queue.`);
    }
    const q = await queue(arr, p.arr === 'radarr' ? { movieIds: p.movieId } : { seriesIds: p.seriesId });
    const mineQ = q.filter((x) => (p.arr === 'radarr' ? x.movieId === p.movieId : p.episodeIds.includes(x.episodeId)));
    const stuck = mineQ.find((x) => STUCK.has(x.trackedDownloadState));
    if (stuck) {
      // seen twice in a row: a blocked import isn't a moment's state between two checks
      if (!p.stuckSeen) { state.updatePending(p.id, { stuckSeen: true }); return null; }
      const msgs = [stuck.errorMessage, ...(stuck.statusMessages || []).flatMap((s) => (s && s.messages) || [])].filter(Boolean);
      const why = msgs.length ? ` (${name} says: ${[...new Set(msgs)].join('; ').slice(0, 300)})` : '';
      return finish('replace_blocked', `Not fixed automatically: the new copy \`${stuck.title || p.replacement}\` downloaded, but ${name} won't swap it in${why}.${partly} ` +
        `Your current copy is still there. Left for a person: ${name} → Activity → Queue.`);
    }
    if (mineQ.length) {
      if (p.stuckSeen || p.goneSeen) state.updatePending(p.id, { stuckSeen: false, goneSeen: false });
      return null;
    }
    // not in the queue and not replaced: give the queue a moment after the grab, then look twice
    if (now() - p.at < 10 * 60000) return null;
    if (!p.goneSeen) { state.updatePending(p.id, { goneSeen: true }); return null; }
    // try the next best copy (a dead torrent, a fake seeder count…), up to REPLACE_RETRIES times
    const retry = replaced ? { why: 'some episodes were already replaced' } : await retryPending(p);
    if (retry.grabbed) return 'replace_retry';
    const tried = p.tried || [p.replacement];
    log(`issue #${p.id}: no retry: ${retry.why}`);
    return finish('replace_gone', `Not fixed automatically: ${tried.length > 1 ? `tried ${ticks(tried)}, and none of them arrived` : `the new copy \`${p.replacement}\` never arrived`}` +
      ` (the download was removed or failed).${partly}${retry.noCopy ? ` No other copy to try: ${retry.noCopy}.` : ''} Your current copy is still there. Left for a person.`);
  }

  // The replacement never arrived: search again without the copies already tried and grab the next
  // best. Everything is read again from Sonarr/Radarr (the old file must still be the file).
  // Returns {grabbed: true} or {why, noCopy?}.
  async function retryPending(p) {
    const arr = svc[p.arr];
    const tried = p.tried || [p.replacement];
    if ((p.attempts || 1) > cfg.replaceRetries) return { why: `${p.attempts || 1} copies tried (REPLACE_RETRIES=${cfg.replaceRetries})` };
    const rec = (state.data.reports || []).find((r) => r.issue === p.id);
    const reason = p.reason || (rec && rec.reason);
    if (!reason) return { why: 'the report\'s reason isn\'t known' };
    let owner;
    let files;
    let scope;
    let query;
    if (p.arr === 'radarr') {
      owner = await arr.get(`/movie/${p.movieId}`);
      files = ((await arr.get('/moviefile', { movieId: p.movieId })) || []).filter((f) => p.oldFileIds.includes(f.id));
      scope = 'movie';
      query = { movieId: p.movieId };
    } else {
      owner = await arr.get(`/series/${p.seriesId}`);
      files = ((await arr.get('/episodefile', { seriesId: p.seriesId })) || []).filter((f) => p.oldFileIds.includes(f.id));
      scope = p.scope || (p.episodeIds.length === 1 ? 'episode' : 'season');
      query = scope === 'episode' ? { episodeId: p.episodeIds[0] } : { seriesId: p.seriesId, seasonNumber: p.season };
    }
    if (!owner || files.length !== p.oldFileIds.length) return { why: 'the files changed meanwhile' };
    const profile = await arr.get(`/qualityprofile/${owner.qualityProfileId}`);
    if (!profile || !Array.isArray(profile.items)) return { why: 'the quality profile couldn\'t be read' };
    const releases = await arr.get('/release', query, { timeout: cfg.releaseSearchSeconds * 1000 });
    const pick = pickRelease({
      reason, releases, profile, current: currentCopy(profile, files), scope,
      exclude: [...tried, ...files.map((f) => f.sceneName || basename(f.originalFilePath || ''))].filter(Boolean),
      language: (owner.originalLanguage && owner.originalLanguage.name) || null,
    });
    if (!pick.release) return { why: pick.why, noCopy: pick.why };
    const rel = pick.release;
    // before updatePending: p is the stored record itself
    const before = p.replacement;
    const attempt = p.attempts || 1;
    await arr.post('/release', { guid: rel.guid, indexerId: rel.indexerId }, { timeout: cfg.releaseSearchSeconds * 1000 });
    state.updatePending(p.id, {
      attempts: attempt + 1, tried: [...tried, rel.title], replacement: rel.title, quality: pick.quality,
      at: now(), stuckSeen: false, goneSeen: false, reason, scope,
    });
    const gb = Number(rel.size) > 0 ? `, ${(Number(rel.size) / 2 ** 30).toFixed(1)} GB` : '';
    log(`issue #${p.id}: ${before} never arrived; retry ${attempt}: grabbed ${rel.title} (${pick.quality}, indexer ${rel.indexerId})`);
    await comment(p.id, `\`${before}\` never arrived (the download was removed or failed), so now downloading \`${rel.title}\` (${pick.quality}${gb}) instead. ` +
      'Your current copy stays until it finishes.', false);
    return { grabbed: true };
  }

  // the import of `file` and the one grab that brought it, or a reason to stop
  // The grab that brought the *current* file, or a reason to stop. target: {movieId} (Radarr) or
  // {seriesId, episodeIds} (Sonarr: the episodes the file holds).
  // - the newest import whose path ends with the file, and only if it was written when the file was
  //   added (a same-name re-grab leaves older imports behind; a hand import has none of its own);
  // - every grab of that download (history by downloadId isn't filtered by title) must be this
  //   title's; Radarr has exactly one; Sonarr one per episode of a pack.
  async function grabFor(arr, importRecords, file, target) {
    const name = basename(file.relativePath);
    const mine = (r) => (target.movieId != null ? r.movieId == null || r.movieId === target.movieId
      : (r.seriesId == null || r.seriesId === target.seriesId) && (r.episodeId == null || target.episodeIds.includes(r.episodeId)));
    // "no history at all": not one download import and not one grab for this film / these episodes
    // (an import that points to another file, or a lone grab, is history that doesn't match)
    if (!importRecords.some((r) => (isEvent(r, 'downloadFolderImported') || isEvent(r, 'grabbed')) && mine(r))) {
      return { none: true, why: `\`${name}\` has no download history` };
    }
    const imports = importRecords
      .filter((r) => isEvent(r, 'downloadFolderImported') && r.data && String(r.data.importedPath || '').endsWith(file.relativePath) && mine(r))
      .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
    if (!imports.length) return { why: `no import record for \`${name}\` (imported by hand?)` };
    const newest = imports[0];
    const added = Date.parse(file.dateAdded);
    if (!Number.isFinite(added) || !(Math.abs(Date.parse(newest.date) - added) <= IMPORT_WINDOW_MS)) {
      return { why: `no import record from when \`${name}\` was added (imported by hand, or replaced since?)` };
    }
    if (!newest.downloadId) return { why: `the import of \`${name}\` has no download id (imported by hand?)` };
    const r = await arr.get('/history', { downloadId: newest.downloadId, eventType: EVENT.grabbed, page: 1, pageSize: 100 });
    const all = ((r && r.records) || []).filter((x) => isEvent(x, 'grabbed') && x.downloadId === newest.downloadId);
    if (!all.length) return { why: `no grab record for the download of \`${name}\`` };
    const foreign = all.filter((x) => (target.movieId != null ? x.movieId !== target.movieId : x.seriesId !== target.seriesId));
    if (foreign.length) return { why: `the download of \`${name}\` has grab records for another title` };
    if (target.movieId != null && all.length !== 1) return { why: `${all.length} grab records for the download of \`${name}\`` };
    const ours = target.movieId != null ? all : all.filter((x) => target.episodeIds.includes(x.episodeId));
    if (!ours.length) return { why: `no grab record of the download of \`${name}\` for its episode` };
    return { grab: { grabbedId: ours[0].id, downloadId: newest.downloadId, release: ours[0].sourceTitle || name } };
  }

  // A file with no download history may be deleted and searched again without a blocklist (owner's
  // option B) only for a film or a single episode whose report names exactly this file (the
  // mismatch check has already run). Returns why it must wait, or null.
  function noHistoryStop(ctx, why) {
    const none = `${why}, so nothing can be blocklisted`;
    if (ctx.scope !== 'movie' && ctx.scope !== 'episode') return `${none}; a season with no download history needs a person`;
    if (cfg.noHistoryAction !== 'redownload') return `${none} (NO_HISTORY_ACTION=manual)`;
    if (!ctx.tail.file) return `${none}, and the report doesn't name the file Plex played`;
    return null;
  }

  function fileMismatch(tail, names) {
    if (!tail.file) return false;
    return !names.filter(Boolean).map(nameForPlex).includes(tail.file);
  }

  async function planRadarr(ctx) {
    const { media, tail } = ctx;
    const movie = await movieByTmdb(svc.radarr, media.tmdbId);
    if (!movie || movie.ambiguous) return { why: `Radarr doesn't have exactly one film with TMDB id ${media.tmdbId}` };
    if (!movie.hasFile) return { why: `Radarr has no file for ${movie.title}` };
    ctx.profileId = movie.qualityProfileId;
    ctx.language = (movie.originalLanguage && movie.originalLanguage.name) || null;
    let file = movie.movieFile;
    if (!file || !file.id) file = ((await svc.radarr.get('/moviefile', { movieId: movie.id })) || [])[0];
    if (!file) return { why: `Radarr has no file for ${movie.title}` };
    if (fileMismatch(tail, [file.relativePath, file.originalFilePath])) {
      return { why: `the file Plex played (\`${tail.file}\`) isn't Radarr's file (\`${basename(file.relativePath)}\`): probably another version` };
    }
    const roots = await rootFolders(svc.radarr);
    if (!underRoot(file.path, roots)) return { why: `Radarr's file isn't under one of its root folders` };
    const q = await queue(svc.radarr, { movieIds: movie.id });
    if (q.some((x) => x.movieId === movie.id)) return { why: `a download for ${movie.title} is already in Radarr's queue` };
    // every event type: "no history" needs to see grabs too
    const hist = await svc.radarr.get('/history/movie', { movieId: movie.id });
    const g = await grabFor(svc.radarr, Array.isArray(hist) ? hist : [], file, { movieId: movie.id });
    ctx.title = movie.title;
    // keeping the file: unclear history only means nothing is blocklisted (nothing is deleted)
    if (ctx.keep && (g.none || !g.grab)) return { ok: true, noHistory: true, historyNote: g.why, grabs: [], files: [file], movieId: movie.id };
    if (g.none) {
      const why = noHistoryStop(ctx, g.why);
      return why ? { why } : { ok: true, noHistory: true, grabs: [], files: [file], movieId: movie.id };
    }
    if (!g.grab) return { why: g.why };
    return { ok: true, grabs: [g.grab], files: [file], movieId: movie.id };
  }

  async function planSonarr(ctx, tvdbId) {
    const { scope, season, episode, tail } = ctx;
    if (!tvdbId) return { why: 'the issue has no TVDB id' };
    const series = await seriesByTvdb(svc.sonarr, tvdbId);
    if (!series || series.ambiguous) return { why: `Sonarr doesn't have exactly one show with TVDB id ${tvdbId}` };
    ctx.profileId = series.qualityProfileId;
    ctx.language = (series.originalLanguage && series.originalLanguage.name) || null;
    const eps = await episodes(svc.sonarr, series.id, season);
    let inScope;
    if (scope === 'episode') {
      const ep = eps.find((e) => e.episodeNumber === episode);
      if (!ep) return { why: `Sonarr has no ${epLabel(season, episode)}` };
      if (!ep.hasFile || !ep.episodeFileId) return { why: `Sonarr has no file for ${epLabel(season, episode)}` };
      inScope = [ep];
    } else {
      inScope = eps.filter((e) => e.hasFile && e.episodeFileId);
      if (!inScope.length) return { why: `Sonarr has no files in Season ${season}` };
    }
    const fileIds = [...new Set(inScope.map((e) => e.episodeFileId))];
    if (fileIds.length > cfg.maxFilesPerIssue) return { why: `${fileIds.length} files is more than this helper handles at once (${cfg.maxFilesPerIssue})` };
    const allFiles = await svc.sonarr.get('/episodefile', { seriesId: series.id });
    const files = fileIds.map((fid) => (allFiles || []).find((f) => f.id === fid));
    if (files.some((f) => !f)) return { why: 'Sonarr\'s file list doesn\'t match its episodes' };
    if (scope === 'episode' && fileMismatch(tail, [files[0].relativePath])) {
      return { why: `the file Plex played (\`${tail.file}\`) isn't Sonarr's file (\`${basename(files[0].relativePath)}\`): probably another version` };
    }
    const roots = await rootFolders(svc.sonarr);
    if (files.some((f) => !underRoot(f.path, roots))) return { why: 'a file isn\'t under one of Sonarr\'s root folders' };
    // A season is deleted only when Plex's season is Sonarr's season: same number of episodes, and
    // every file Sonarr would delete is in that Plex season (catches aired vs DVD order, absolute
    // numbering, specials mapped into a season…).
    if (scope === 'season') {
      if (!plex.canRefresh()) return { why: 'a season report is only acted on when the helper has PLEX_TOKEN, so it can check Plex\'s season is Sonarr\'s' };
      const key = await plex.showKey({ tvdbId, tmdbId: Number(series.tmdbId) || 0 }, ctx.media.ratingKey);
      if (!key) return { why: 'the show isn\'t in Plex under its TVDB id, so its season can\'t be checked against Sonarr\'s' };
      const plexEps = await plex.seasonEpisodes(key, season);
      const plexFiles = new Set(plexEps.flatMap((e) => e.files));
      const notInPlex = files.map((f) => basename(f.relativePath)).filter((n) => !plexFiles.has(n));
      if (plexEps.length !== inScope.length || notInPlex.length) {
        return { why: `Plex's Season ${season} doesn't match Sonarr's (${plexEps.length} episodes in Plex, ${inScope.length} with files in Sonarr` +
          `${notInPlex.length ? `, ${notInPlex.length} of Sonarr's files not in it` : ''}): probably a numbering difference` };
      }
    }
    // every episode those files hold (a multi-episode file covers several)
    const affected = eps.filter((e) => fileIds.includes(e.episodeFileId));
    const q = await queue(svc.sonarr, { seriesIds: series.id });
    const affectedIds = new Set(affected.map((e) => e.id));
    if (q.some((x) => affectedIds.has(x.episodeId) || (scope === 'season' && x.seriesId === series.id && x.seasonNumber === season))) {
      return { why: `a download for ${scope === 'season' ? `Season ${season}` : epLabel(season, episode)} is already in Sonarr's queue` };
    }
    const grabs = new Map();
    let noHistory = false;
    let historyNote = null;
    ctx.title = series.title;
    for (const f of files) {
      const held = affected.filter((e) => e.episodeFileId === f.id);
      // imports and grabs of every episode the file holds
      let records = [];
      for (const ep of held) {
        const r = await svc.sonarr.get('/history', {
          episodeId: ep.id, eventType: [EVENT.grabbed, EVENT.downloadFolderImported], page: 1, pageSize: 100, sortKey: 'date', sortDirection: 'descending',
        });
        records = records.concat((r && r.records) || []);
      }
      const g = await grabFor(svc.sonarr, records, f, { seriesId: series.id, episodeIds: held.map((e) => e.id) });
      if (ctx.keep && (g.none || !g.grab)) {
        noHistory = true;
        historyNote = historyNote || g.why;
        continue;
      }
      if (g.none) {
        const why = noHistoryStop(ctx, g.why);
        if (why) return { why };
        noHistory = true;
        continue;
      }
      // one ambiguous file stops the whole issue
      if (!g.grab) return { why: g.why };
      if (!grabs.has(g.grab.downloadId)) grabs.set(g.grab.downloadId, g.grab);
    }
    return {
      ok: true, noHistory, historyNote, grabs: [...grabs.values()], files, seriesId: series.id,
      episodeIds: affected.map((e) => e.id), seasonSearch: scope === 'season',
    };
  }

  // ---------------------------------------------------------------------------------------------
  // On start: open Plex Lite reports from the last BACKFILL_DAYS that predate the helper (or a
  // restart) are processed once.
  async function backfill(days = cfg.backfillDays) {
    if (!days || !svc.seerr) return [];
    if (isPaused()) { log('backfill skipped: paused'); return []; }
    const since = now() - days * DAY;
    const ids = [];
    try {
      for (let skip = 0; skip < 2000; skip += 50) {
        const r = await svc.seerr.get('/issue', { take: 50, skip, sort: 'added', filter: 'open' });
        const list = (r && r.results) || [];
        let older = false;
        for (const i of list) {
          if (Date.parse(i.createdAt) < since) { older = true; continue; }
          const plexlite = (i.comments || []).some((c) => parseTail(c.message));
          if (plexlite && !state.isHandled(i.id, cfg.dryRun)) ids.push(i.id);
        }
        if (older || list.length < 50) break;
      }
    } catch (e) {
      log(`backfill: can't list Seerr issues: ${e.message}`);
      return null;
    }
    ids.sort((a, b) => a - b);
    log(`backfill: ${ids.length} open Plex Lite report(s) from the last ${days} days to look at`);
    const results = [];
    for (const id of ids) results.push({ id, ...(await enqueue(id, 'backfill', { days })) });
    return results;
  }

  // On start: a live fix that a crash or kill cut short gets a comment saying how far it got, and
  // stays open. Dry-run ones changed nothing and are just closed.
  async function recoverInterrupted() {
    for (const [id, r] of Object.entries(state.data.dryRunHandled)) if (r.outcome === 'started') state.setOutcome(id, true, 'interrupted');
    const left = state.interrupted();
    if (!left.length || !svc.seerr) return [];
    for (const r of left) {
      log(`issue #${r.id}: interrupted at step "${r.step || 'checking'}" by a restart or crash: commenting and leaving it open`);
      if (await comment(r.id, interruptedText(r), false)) state.setOutcome(r.id, false, 'interrupted');
    }
    return left.map((r) => r.id);
  }

  return { enqueue, processIssue, backfill, recoverInterrupted, watch, stop: () => { stopping = true; }, idle: () => chain };
}

export { UpstreamError };
