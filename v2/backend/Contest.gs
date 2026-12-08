// Scoresheet v2 backend: a contest, link tokens and doGet.
// One file of the AppScript project: the file list and what to fill in are in Code.gs.

// ---------------------------------------------------------------------------------------
// A contest
//
// A contest is its Contest Setup file. SETUP records on that spreadsheet, as developer
// metadata (CONTEST_METADATA, visible to scripts, not in any cell), the contest settings and
// the files it bound in the Contest Folder:
//
//   { name, date: 'dd/MM/yyyy', round1, round2, end: 'HH:mm:ss', zone,
//     teamListId, categories: { Explorer: id, Creator: id, Innovator: id, Master: id }, photosId }
//
// The teams come from the Team ID List (its first tab: TEAM ID, CATEGORY, ...). A Team ID is
// one or two capital letters and a number 1-99 (A1, B02, M12, AA1); the letters name its
// Track ("Track A"), and its CATEGORY says which Category file its runs go to.
//
// Read once and kept in the cache for an hour (CONTEST_CACHE_PREFIX + Setup ID): Config,
// Submit, photos and Ranking all use that copy. Setup's own GET Config always reads afresh
// and replaces it, so pressing SETUP is how an edit reaches the backend. A contest that does
// not read cleanly is refused whole: no request ever runs on part of one.

const CONTEST_METADATA = 'contest';
const CONTEST_CACHE_PREFIX = 'contest:';
const CONTEST_CACHE_TTL = 3600;
// One or two capital letters, then 1-99 written with at most one leading zero: A1, B02, M12, AA1.
const TEAM_ID_PATTERN = /^([A-Z]{1,2})([1-9][0-9]?|0[1-9])$/;
const TEAM_ID_RULE = 'one or two capital letters and a number from 1 to 99 (A1, B02, M12, AA1)';
const CONTEST_NOT_SET_UP = 'This contest is not set up yet: press SETUP in its Contest Setup file.';

// Every token parse() refuses gets this one message (the scoresheet matches it word for word).
const LINK_NOT_VALID_TODAY = 'This scoresheet link is not valid today. Ask the contest organiser for the link.';
const LINK_MISSING = 'Missing scoresheet link.';

/** { letters, number } of a valid Team ID, or null. */
function teamIdParts_(team) {
  const m = TEAM_ID_PATTERN.exec(String(team));
  return m ? { letters: m[1], number: Number(m[2]) } : null;
}

/** What makes two Team IDs the same team: B2 and B02 are one. '' for an invalid ID. */
function teamIdKey_(team) {
  const parts = teamIdParts_(team);
  return parts ? parts.letters + ':' + parts.number : '';
}

/** The contest of this Setup file, from the cache unless `fresh`. Throws when it cannot be read. */
function loadContest_(setupId, fresh) {
  const cache = CacheService.getScriptCache();
  const key = CONTEST_CACHE_PREFIX + setupId;
  if (!fresh) {
    const cached = cache.get(key);
    if (cached) return JSON.parse(cached);
  }
  const contest = readContest_(setupId);
  try {
    cache.put(key, JSON.stringify(contest), CONTEST_CACHE_TTL);
  } catch (err) {
    // Over the cache's 100 KB: every request then reads the contest itself, slower but right.
    console.warn('Contest ' + setupId + ' not cached: ' + errorText_(err));
  }
  return contest;
}

/** Reads the contest record and its Team ID List. Throws with a line for the organiser. */
function readContest_(setupId) {
  let ss;
  try {
    ss = SpreadsheetApp.openById(setupId);
  } catch (err) {
    throw new Error('The backend cannot open this Contest Setup file: ' + errorText_(err));
  }
  const item = ss.getDeveloperMetadata().filter(function (entry) {
    return entry.getKey() === CONTEST_METADATA;
  })[0];
  if (!item) throw new Error(CONTEST_NOT_SET_UP);

  let meta;
  try {
    meta = JSON.parse(item.getValue());
  } catch (err) {
    meta = null;
  }
  const id = function (value) { return /^[A-Za-z0-9_-]{20,}$/.test(String(value || '')); };
  const clock = function (value) { return /^\d{2}:\d{2}:\d{2}$/.test(String(value || '')); };
  const problems = [];
  if (!meta || typeof meta !== 'object') {
    problems.push('record');
  } else {
    if (!cellText_(meta.name)) problems.push('name');
    if (!XxteaToken.isoFromConfigDate(meta.date)) problems.push('date');
    ['round1', 'round2', 'end'].forEach(function (k) { if (!clock(meta[k])) problems.push(k); });
    if (!cellText_(meta.zone)) problems.push('zone');
    if (!id(meta.teamListId)) problems.push('teamListId');
    if (!id(meta.photosId)) problems.push('photosId');
    LEVEL_ORDER.forEach(function (level) {
      if (!meta.categories || !id(meta.categories[level])) problems.push(level);
    });
  }
  if (problems.length) {
    throw new Error('This contest\'s Setup record is incomplete (' + problems.join(', ') + '). '
      + 'Press SETUP in its Contest Setup file.');
  }

  const categories = {};
  LEVEL_ORDER.forEach(function (level) { categories[level] = meta.categories[level]; });
  return {
    setupId: setupId,
    name: cellText_(meta.name),
    date: meta.date,
    round1: meta.round1,
    round2: meta.round2,
    end: meta.end,
    zone: meta.zone,
    teamListId: meta.teamListId,
    photosId: meta.photosId,
    categories: categories,
    teams: readTeamList_(meta.teamListId)
  };
}

/** The Team ID List's first tab, opened as the backend. */
function teamListTab_(teamListId) {
  try {
    return SpreadsheetApp.openById(teamListId).getSheets()[0];
  } catch (err) {
    throw new Error('The backend cannot open the Team ID List: ' + errorText_(err));
  }
}

/**
 * [[team, Category], ...] in list order, from the Team ID List. Any row that is not a valid
 * team refuses the whole list: Contest Setup reports the same problems before it records it.
 */
function readTeamList_(teamListId) {
  const data = teamListTab_(teamListId).getDataRange().getValues();
  const header = (data[0] || []).map(function (cell) { return cellText_(cell).toLowerCase(); });
  const teamAt = header.indexOf('team id');
  const categoryAt = header.indexOf('category');
  if (teamAt === -1 || categoryAt === -1) {
    throw new Error('The Team ID List has no TEAM ID or CATEGORY header in row 1. Fix it, then press SETUP.');
  }

  const teams = [];
  const seen = {};
  const errors = [];
  for (let r = 1; r < data.length; r++) {
    if (data[r].every(function (cell) { return cellText_(cell) === ''; })) continue;
    const team = cellText_(data[r][teamAt]);
    const level = levelTitle_(data[r][categoryAt]);
    const key = teamIdKey_(team);
    if (!key) errors.push('row ' + (r + 1) + ': TEAM ID "' + team + '" is not ' + TEAM_ID_RULE);
    else if (seen[key]) errors.push('row ' + (r + 1) + ': TEAM ID "' + team + '" is the same team as row ' + seen[key]);
    if (!level) errors.push('row ' + (r + 1) + ': CATEGORY "' + cellText_(data[r][categoryAt]) + '" is not '
      + LEVEL_ORDER.join('/'));
    if (!key || !level || seen[key]) continue;
    seen[key] = r + 1;
    teams.push([team, level]);
  }
  if (errors.length) {
    throw new Error('The Team ID List has errors: ' + errors.slice(0, 3).join('; ')
      + (errors.length > 3 ? ' (+' + (errors.length - 3) + ' more)' : '') + '. Fix it, then press SETUP.');
  }
  return teams;
}

/** { team, level } as the Team ID List writes it, for a Team ID sent in any of its forms; or null. */
function findTeam_(contest, team) {
  const key = teamIdKey_(cellText_(team));
  if (!key) return null;
  const found = contest.teams.filter(function (entry) { return teamIdKey_(entry[0]) === key; })[0];
  return found ? { team: found[0], level: found[1] } : null;
}

/** Track name of a Team ID: 'Track ' and its letters. */
function trackName_(team) {
  return 'Track ' + teamIdParts_(team).letters;
}

/**
 * The Tracks of the contest, in order (A..Z, then AA..), each with its teams by number:
 * [{ track: 'Track A', teams: [{ team: 'A1', level: 'explorer' }, ...] }, ...]. A Track may
 * hold teams of several Categories.
 */
function contestTracks_(contest) {
  const byTrack = {};
  contest.teams.forEach(function (entry) {
    const parts = teamIdParts_(entry[0]);
    (byTrack[parts.letters] = byTrack[parts.letters] || []).push({ team: entry[0], level: entry[1], number: parts.number });
  });
  return Object.keys(byTrack).sort(function (a, b) {
    return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
  }).map(function (letters) {
    const teams = byTrack[letters].sort(function (a, b) { return a.number - b.number; });
    return {
      track: 'Track ' + letters,
      teams: teams.map(function (entry) { return { team: entry.team, level: entry.level.toLowerCase() }; })
    };
  });
}

// ---------------------------------------------------------------------------------------
// Link tokens
//
// One scoring link per contest and day: SCORESHEET_URL_PREFIX and a token of the Setup
// file's ID and the Competition Date, encrypted under a key made from that date and the
// secret (XxteaToken). A token works on its own day only (00:00 to 00:00 in
// XXTEA_TOKEN_TIMEZONE), and only while the contest's Competition Date is still that day.
//
// Contest Setup's checks run before the day, so they take a second way in: SETUP_KEY plus
// the Setup file's ID. That key is not in any page.

/**
 * Which contest a request is for: { setupId, setup: true } through Setup's way in, or
 * { setupId, setup: false, tokenDate } from the link's token (sent as link, or as sheetId by
 * the scoresheet). Throws on anything else.
 */
function resolveRequest_(params) {
  const p = params || {};
  if (SETUP_KEY && p.setupKey) {
    if (p.setupKey !== SETUP_KEY) throw new Error('Wrong setup key.');
    const id = rawSheetId_(p.setupId);
    if (!id) throw new Error('Missing setupId.');
    return { setupId: id, setup: true };
  }
  const text = String(p.link || p.sheetId || '').trim();
  if (!text) throw new Error(LINK_MISSING);
  const parsed = XxteaToken.parse(text);
  if (!parsed.ok) throw new Error(LINK_NOT_VALID_TODAY);
  return { setupId: parsed.sheetId, setup: false, tokenDate: parsed.date };
}

/** A token's day against the contest's Competition Date. Setup's way in is not checked. */
function checkLinkDay_(contest, target) {
  if (target.setup) return;
  const verdict = XxteaToken.checkConfigDate({ date: target.tokenDate }, contest.date);
  if (verdict.ok) return;
  throw new Error('This scoresheet link is for ' + configDateFromIso_(target.tokenDate)
    + ', but the Competition Date in Contest Setup is now ' + contest.date
    + '. Ask the contest organiser for the new link.');
}

/** The contest a request names, checked for today when it came with a link. */
function contestFor_(target, fresh) {
  const contest = loadContest_(target.setupId, fresh);
  checkLinkDay_(contest, target);
  return contest;
}

/** yyyy-MM-dd as dd/MM/yyyy. */
function configDateFromIso_(iso) {
  const p = String(iso).split('-');
  return p[2] + '/' + p[1] + '/' + p[0];
}

/** 'dd/MM/yyyy' in a timezone as the instants its day starts and ends. */
function dayWindow_(date, timezone) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(date || ''));
  if (!m) throw new Error('Competition Date must be dd/MM/yyyy; got "' + date + '".');
  const next = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]) + 1));
  const nextText = next.getUTCFullYear() + '-' + ('0' + (next.getUTCMonth() + 1)).slice(-2)
    + '-' + ('0' + next.getUTCDate()).slice(-2);
  const from = Utilities.parseDate(m[3] + '-' + m[2] + '-' + m[1] + ' 00:00:00', timezone, 'yyyy-MM-dd HH:mm:ss');
  const until = Utilities.parseDate(nextText + ' 00:00:00', timezone, 'yyyy-MM-dd HH:mm:ss');
  return { from: from.getTime(), until: until.getTime() };
}

// ---------------------------------------------------------------------------------------
// doGet

/** What the scoresheet loads: the contest, its schedule and its Tracks. No file IDs. */
function configReply_(contest) {
  return {
    ok: true,
    competition: contest.name,
    competitionDate: contest.date,
    rounds: [{ round: 1, time: contest.round1 }, { round: 2, time: contest.round2 }],
    endTime: contest.end,
    tracks: contestTracks_(contest)
  };
}

/**
 * Setup's GET: the Config reply, plus the day's scoring link and the teams per Category, for
 * Setup to check against what it recorded. The contest's timezone must give the Competition
 * Date the same hours as the token's.
 */
function setupReply_(contest) {
  const own = dayWindow_(contest.date, contest.zone);
  const links = dayWindow_(contest.date, XXTEA_TOKEN_TIMEZONE);
  if (own.from !== links.from || own.until !== links.until) {
    throw new Error('The Contest Setup timezone is ' + contest.zone + ', but scoring links follow '
      + XXTEA_TOKEN_TIMEZONE + '. Set it to ' + XXTEA_TOKEN_TIMEZONE + ' (File > Settings), then press SETUP.');
  }
  const counts = {};
  LEVEL_ORDER.forEach(function (level) { counts[level] = 0; });
  contest.teams.forEach(function (entry) { counts[entry[1]] += 1; });
  return Object.assign(configReply_(contest), {
    setupId: contest.setupId,
    teamCounts: counts,
    link: SCORESHEET_URL_PREFIX + XxteaToken.make(contest.setupId, XxteaToken.isoFromConfigDate(contest.date))
  });
}

/**
 * GET: ?action=ping (which build is live; opens nothing), ?action=ranking (Rebuild Ranking),
 * otherwise Config: from a scoring link, or from Contest Setup (setupKey + setupId), which
 * also reads the contest afresh.
 */
function doGet(e) {
  const startTime = Date.now();
  const p = (e && e.parameter) || {};
  if (p.action === 'ping') {
    return json({ ok: true, action: 'ping', build: BACKEND_BUILD, version: 2,
      submitLockScope: SUBMIT_LOCK_SCOPE, submitLockWaitMs: SUBMIT_LOCK_WAIT_MS });
  }
  if (p.action === 'ranking') return handleRankingRequest_(p, startTime);

  let setupId = '';
  try {
    const target = resolveRequest_(p);
    setupId = target.setupId;
    const contest = contestFor_(target, target.setup);
    const reply = target.setup ? setupReply_(contest) : configReply_(contest);
    logActivity_({ action: 'Config', setupId: setupId, total: secondsSince_(startTime), status: 'OK',
      error: target.setup ? 'Contest Setup' : '' });
    return json(reply);
  } catch (err) {
    logActivity_({ action: 'Config', setupId: setupId, total: secondsSince_(startTime), status: 'ERROR',
      error: String(err) });
    return json({ ok: false, error: String(err) });
  }
}
