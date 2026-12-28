// Configuration, read only from the environment (systemd's EnvironmentFile, or `--env <file>`).
// See helper.env.example for every setting. No defaults point at a real server.
import { readFileSync } from 'node:fs';

// KEY=value lines, '#' comment lines, optional single or double quotes, read the way systemd's
// EnvironmentFile= reads them: a '#' after a value is part of the value (so the example file has no
// inline comments). Values already in the environment win, so `DRY_RUN=0 node helper.mjs --env …`
// works for a one-off.
export function loadEnvFile(path, env = process.env) {
  const text = readFileSync(path, 'utf8');
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2];
    if (/^".*"$/.test(value) || /^'.*'$/.test(value)) value = value.slice(1, -1);
    if (!(m[1] in env)) env[m[1]] = value;
  }
  return env;
}

const OFF = /^(0|false|no|off)$/i;
const ON = /^(1|true|yes|on)$/i;
// Fail safe: dry run stays on unless DRY_RUN is exactly 0/false/no/off ("0 # live" is not).
const dryRunFlag = (v) => !OFF.test(String(v == null ? '' : v).trim());
// Fail safe the other way: PAUSED is off only when unset or exactly 0/false/no/off.
const pausedFlag = (v) => {
  const s = String(v == null ? '' : v).trim();
  return s !== '' && !OFF.test(s);
};
const recognised = (v) => v == null || String(v).trim() === '' || OFF.test(String(v).trim()) || ON.test(String(v).trim());
const int = (v, dflt, min = 0, max = Number.MAX_SAFE_INTEGER) => {
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, n));
};
const url = (v) => {
  const s = String(v || '').trim().replace(/\/+$/, '');
  return s || null;
};

export function readConfig(env = process.env) {
  const svc = (name) => {
    const u = url(env[`${name}_URL`]);
    const key = String(env[`${name}_API_KEY`] || '').trim();
    return u && key ? { url: u, key } : null;
  };
  const plexUrl = url(env.PLEX_URL);
  return {
    port: int(env.PORT, 8787, 1, 65535),
    host: String(env.BIND || env.HOST || '0.0.0.0'),
    stateDir: String(env.STATE_DIR || env.STATE_DIRECTORY || '/var/lib/plexlite-helper').split(':')[0],
    seerr: svc('SEERR'),
    sonarr: svc('SONARR'),
    radarr: svc('RADARR'),
    bazarr: svc('BAZARR'),
    plex: plexUrl ? { url: plexUrl, token: String(env.PLEX_TOKEN || '').trim() || null } : null,
    webhookSecret: String(env.WEBHOOK_SECRET || ''),
    // dry-run is the default: changing anything needs an explicit DRY_RUN=0
    dryRun: dryRunFlag(env.DRY_RUN),
    paused: pausedFlag(env.PAUSED),
    // for the start-up log: values that weren't understood (never secrets: just these two)
    unrecognised: [
      ...['DRY_RUN', 'PAUSED'].filter((k) => !recognised(env[k])),
      ...(env.NO_HISTORY_ACTION != null && !/^\s*(redownload|manual)?\s*$/i.test(String(env.NO_HISTORY_ACTION)) ? ['NO_HISTORY_ACTION'] : []),
    ].map((k) => `${k}=${JSON.stringify(String(env[k]))}`),
    otherAction: String(env.OTHER_ACTION || 'manual').trim().toLowerCase() === 'regrab' ? 'regrab' : 'manual',
    // poor quality, wrong language, out of sync, burned-in subtitles: keep the file until a better
    // (or no worse) copy has imported. 0 = delete first, as for wrong film/episode and corrupt.
    keepFile: !/^\s*(0|false|no|off)\s*$/i.test(String(env.KEEP_FILE == null ? '1' : env.KEEP_FILE)),
    // an interactive search (every indexer) and the grab after it may take this long
    releaseSearchSeconds: int(env.RELEASE_SEARCH_SECONDS, 120, 10, 600),
    // a replacement not in after this long is left for a person; checked every N minutes
    replaceWaitHours: int(env.REPLACE_WAIT_HOURS, 48, 1, 24 * 30),
    replaceCheckMinutes: int(env.REPLACE_CHECK_MINUTES, 5, 1, 1440),
    // a replacement that never arrived: grab the next best copy this many more times
    replaceRetries: int(env.REPLACE_RETRIES, 2, 0, 5),
    // a film or episode whose file has no download history at all: delete + search without a
    // blocklist (the owner's choice), or leave it for a person. Unset = redownload; a value that
    // isn't understood = manual.
    noHistoryAction: (() => {
      const v = String(env.NO_HISTORY_ACTION == null ? '' : env.NO_HISTORY_ACTION).trim().toLowerCase();
      return v === '' || v === 'redownload' ? 'redownload' : 'manual';
    })(),
    // 0 by default: a backfill is a deliberate one-off (--backfill-days N, or the BACKFILL_DAYS file)
    backfillDays: int(env.BACKFILL_DAYS, 0, 0, 365),
    maxIssueAgeMinutes: int(env.MAX_ISSUE_AGE_MINUTES, 15, 1, 24 * 60),
    maxFilesPerIssue: int(env.MAX_FILES_PER_ISSUE, 25, 1, 500),
    limitPerUser24h: int(env.LIMIT_PER_USER_24H, 3, 0, 1000),
    limitTotal24h: int(env.LIMIT_TOTAL_24H, 10, 0, 10000),
    limitPerTitle7d: int(env.LIMIT_PER_TITLE_7D, 2, 0, 1000),
    denyUsers: String(env.DENY_USERS || '').split(/[\s,]+/).filter(Boolean).map(Number).filter(Number.isFinite),
    actionsPer10Min: int(env.ACTIONS_PER_10_MIN, 20, 1, 10000),
    // Plex token checks: failed ones per client address, and uncached ones in total, per 10 min
    authFailsPerIp10Min: int(env.AUTH_FAILS_PER_IP_10_MIN, 10, 1, 10000),
    tokenChecksPer10Min: int(env.TOKEN_CHECKS_PER_10_MIN, 60, 1, 100000),
    subtitleWaitSeconds: int(env.SUBTITLE_WAIT_SECONDS, 45, 1, 600),
    // a subtitles-missing report never holds the queue longer than this
    subtitleRunMaxSeconds: int(env.SUBTITLE_RUN_MAX_SECONDS, 180, 1, 3600),
    // upstream request timeout (ms); tests shorten it
    timeoutMs: int(env.UPSTREAM_TIMEOUT_MS, 15000, 100, 120000),
    pollMs: int(env.POLL_MS, 2000, 10, 60000),
  };
}

// What the start-up log says about the configuration: never keys or tokens.
export function describeConfig(c) {
  const on = (s) => (s ? 'configured' : 'not configured');
  return [
    `seerr ${on(c.seerr)}, sonarr ${on(c.sonarr)}, radarr ${on(c.radarr)}, bazarr ${on(c.bazarr)}, ` +
      `plex ${c.plex ? 'configured' + (c.plex.token ? ' (with PLEX_TOKEN)' : ' (no PLEX_TOKEN: no refresh after subtitles)') : 'not configured (actions disabled)'}`,
    ...(c.unrecognised && c.unrecognised.length ? [`WARNING: ${c.unrecognised.join(', ')} not understood (use 0 or 1, no comments on the line): treated as ` +
      [c.unrecognised.some((u) => u.startsWith('DRY_RUN')) && 'dry run ON', c.unrecognised.some((u) => u.startsWith('PAUSED')) && 'PAUSED',
        c.unrecognised.some((u) => u.startsWith('NO_HISTORY_ACTION')) && 'NO_HISTORY_ACTION=manual'].filter(Boolean).join(' and ')] : []),
    `dry run ${c.dryRun ? 'ON (nothing is changed)' : 'off'}, paused ${c.paused ? 'yes' : 'no'}, other=${c.otherAction}, no-history=${c.noHistoryAction}, ` +
      `keep file ${c.keepFile ? `on (replacements checked every ${c.replaceCheckMinutes} min, up to ${c.replaceWaitHours} h, ${c.replaceRetries} retries)` : 'off (every re-grab deletes first)'}, ` +
      `backfill ${c.backfillDays} days, webhook secret ${c.webhookSecret ? 'set' : 'NOT SET (webhook refuses everything)'}`,
    `limits: ${c.limitPerUser24h}/user/24h, ${c.limitTotal24h}/24h, ${c.limitPerTitle7d}/title/7d, ` +
      `${c.maxFilesPerIssue} files/issue, issues younger than ${c.maxIssueAgeMinutes} min, ${c.actionsPer10Min} actions/token/10 min`,
  ];
}
