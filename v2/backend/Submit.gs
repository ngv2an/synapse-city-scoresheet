// Scoresheet v2 backend: doPost: Submit and the Scores tab.
// One file of the AppScript project: the file list and what to fill in are in Code.gs.

/**
 * Submit under load (Leanbot-Team#14): every execution of this deployment runs as one
 * Google account, which Google allows 30 executions at once, and an execution waiting for a
 * lock still holds one. So a Submit that cannot get into its file's section within
 * SUBMIT_LOCK_WAIT_MS answers { ok: false, busy: true } and ends; the tablet keeps the run
 * queued and sends it again, with the same Submission ID, after a random, growing pause.
 *
 * The section is one per Category file (SUBMIT_LOCK_SCOPE 'file'): a lease in CacheService
 * keyed by that file's ID, taken and checked under the script lock, which is then held only
 * for one cache read and write. 'script' is the rollback: the script lock for the whole append.
 */
const SUBMIT_LOCK_WAIT_MS = 10000;
const SUBMIT_LOCK_SCOPE = 'file';
const SUBMIT_LEASE_PREFIX = 'lease:';
const SUBMIT_LEASE_TTL_S = 20;
// A holder that has spent this long inside leaves before appending and answers busy, so it
// never appends close to the lease expiring.
const SUBMIT_LEASE_SAFE_MS = 10000;
const SUBMIT_LEASE_POLL_MS = 250;
// The dedupe entry written straight after appendRow, before anything else can fail.
const SUBMIT_APPENDED_MARK = 'appended';
const SUBMIT_DEDUPE_TTL_S = 21600; // 6 hours
const SUBMIT_BUSY_ERROR = 'Server busy: too many Submits at once. The run was not recorded yet; send it again.';
// A Scores tab whose header was checked within the hour is appended to without a read.
const SCHEMA_CACHE_PREFIX = 'schema:';
const SCHEMA_CACHE_TTL = 3600;

/**
 * Column order of the Scores tab, one per Category file. Judge holds the Track the run was
 * scored on ('Track A'); Team the Team ID as the Team ID List writes it.
 */
const HEADERS_SCORES = [
  'Submission Time', 'Device ID', 'Level', 'Judge', 'Team', 'Round', 'Score', 'Time', 'Try',
  '', 'Green', 'Blue', 'Purple', 'Mystery', 'Red', 'Yellow 1', 'Yellow 2', 'Leanbot 1', 'Leanbot 2',
  'Photo URL', 'Photo Size (KB)', 'Submission ID', 'User Agent'
];

/** POST: a photo sent ahead of its run (action 'photo'), or a scoring run. */
function doPost(e) {
  const startTime = Date.now();
  let body = null;
  let id = '';
  let sheetId = '';
  let levelTitle = '';
  let photoSizeKb = 0;
  let waitStart = 0;
  let lockedAt = 0;
  // The critical section this run holds, if any: released first thing on the way out.
  let section = null;
  // Set once appendRow has returned: from then on the run is recorded, whatever fails next.
  let appended = false;
  let row = 0;
  let after = null;
  // Written to the log once the section is released, never while holding it.
  let pending = null;

  try {
    body = JSON.parse(e.postData.contents);
    if (body.key !== SHARED_KEY) return json({ ok: false, error: 'unauthorized' });
    if (body.action === 'photo') return handlePhotoUpload_(body, startTime);

    id = String(body.submissionId || Utilities.getUuid());
    const target = resolveRequest_(body);
    const contest = contestFor_(target, false);
    // Before the run is checked against the Team ID List: a run already recorded stays
    // recorded, even if the list has changed since.
    const cache = CacheService.getScriptCache();
    const cachedRow = cache.get(id);
    if (cachedRow) {
      pending = submitLog_(body, id, levelTitle_(body.level), startTime, 'DUPLICATE', 'Answered from cache, row ' + cachedRow);
      return json(duplicateReply_(id, cachedRow));
    }

    const run = submitTarget_(contest, body, target.setup);
    sheetId = run.sheetId;
    levelTitle = run.level;
    const ss = SpreadsheetApp.openById(sheetId);

    // Found before the section when its header is known to be right: read-only.
    let sheet = warmScoreSheet_(ss, sheetId, levelTitle);
    const photo = resolvePhoto_(body, id, contest);
    // Only a file this execution created spends the day's Drive allowance.
    photoSizeKb = photo.created ? photo.sizeKb : 0;

    waitStart = Date.now();
    section = enterSubmitSection_(sheetId, SUBMIT_LOCK_WAIT_MS);
    if (!section) {
      console.warn('Submit BUSY ' + id + ' sheet ' + sheetId + ' after ' + secondsSince_(waitStart) + ' s');
      return json({ ok: false, busy: true, submissionId: id, error: SUBMIT_BUSY_ERROR });
    }
    lockedAt = Date.now();

    // Asked again inside: a resend of the same id may have been written meanwhile.
    const lockedRow = cache.get(id);
    if (lockedRow) {
      pending = submitLog_(body, id, levelTitle, startTime, 'DUPLICATE', 'Answered from cache inside the lock, row ' + lockedRow);
      pending.wait = secondsBetween_(waitStart, lockedAt);
      return json(duplicateReply_(id, lockedRow));
    }

    if (!sheet) sheet = prepareScoreSheet_(ss, levelTitle, sheetId);
    if (!section.mayAppend()) {
      console.warn('Submit BUSY ' + id + ' sheet ' + sheetId + ': ' + secondsSince_(lockedAt) + ' s inside the section');
      return json({ ok: false, busy: true, submissionId: id, error: SUBMIT_BUSY_ERROR });
    }

    const s = body.scores || {};
    sheet.appendRow([
      new Date(),
      body.deviceId || '',
      levelTitle,
      body.judge || '',
      run.team,
      body.round !== undefined && body.round !== '' ? Number(body.round) : '',
      Number(body.totalScore) || 0,
      body.missionTime || '',
      body.tryCount !== undefined && body.tryCount !== '' ? Number(body.tryCount) : '',
      '',
      s.green || '',
      s.blue || '',
      s.purple || '',
      s.mystery || '',
      s.red || '',
      s.yellow1 || '',
      s.yellow2 || '',
      s.leanbot1 ? 'CRL' : '',
      s.leanbot2 ? 'CRL' : '',
      photo.url || (body.noPhoto === 'unreadable' ? 'NO PHOTO (unreadable after 2 tries)' : ''),
      photo.sizeKb || '',
      id,
      String(body.userAgent || '').slice(0, 200)
    ]);
    appended = true;
    // First, before anything that can throw: a repeat of this id is now a duplicate.
    cache.put(id, SUBMIT_APPENDED_MARK, SUBMIT_DEDUPE_TTL_S);
    row = sheet.getLastRow();
    after = { sheet: sheet, row: row };

    pending = submitLog_(body, id, levelTitle, startTime, 'OK', photo.note);
    pending.wait = secondsBetween_(waitStart, lockedAt);
    pending.work = secondsSince_(lockedAt);
    pending.photoSizeKb = photoSizeKb;
    return json({ ok: true, submissionId: id, row: row });

  } catch (err) {
    pending = submitLog_(body, id, levelTitle, startTime, appended ? 'OK' : 'ERROR',
      appended ? 'Row written; then: ' + String(err) : String(err));
    pending.wait = waitStart ? secondsBetween_(waitStart, lockedAt || Date.now()) : '';
    pending.work = lockedAt ? secondsSince_(lockedAt) : '';
    pending.photoSizeKb = photoSizeKb;
    // The row is on the Sheet, so the run is recorded: say so, rather than send the tablet
    // back for a second copy.
    if (appended) return json(row ? { ok: true, submissionId: id, row: row } : { ok: true, submissionId: id });
    return json({ ok: false, error: String(err) });

  } finally {
    if (section) section.leave();
    if (after) finishSubmitRow_(after.sheet, after.row, id);
    if (pending) logActivity_(pending);
  }
}

/**
 * Where a run goes: { level, team, sheetId }. A team must be in the Team ID List, and its
 * Category there decides the file; a run scored on another Category's table (the list changed
 * since the tablet loaded Config) is refused. Submission Rehearsal names its Category in
 * `level`, and is the only run Setup's way in may send, with no Round.
 */
function submitTarget_(contest, body, setup) {
  const sent = levelTitle_(body.level);
  if (body.team === RANKING_TEST_TEAM) {
    if (!sent) {
      throw new Error('A ' + RANKING_TEST_TEAM + ' run must name its Category (Explorer, Creator, Innovator or Master).');
    }
    if (setup && body.round !== '' && body.round !== undefined) {
      throw new Error('The setup key only sends a ' + RANKING_TEST_TEAM + ' run with no Round.');
    }
    return { level: sent, team: RANKING_TEST_TEAM, sheetId: contest.categories[sent] };
  }
  if (setup) throw new Error('The setup key only sends a ' + RANKING_TEST_TEAM + ' run with no Round.');

  const found = findTeam_(contest, body.team);
  if (!found) {
    throw new Error('Team "' + cellText_(body.team) + '" is not in this contest\'s Team ID List. Reload Config.');
  }
  if (sent && sent !== found.level) {
    throw new Error('Team ' + found.team + ' is in Category ' + found.level + ', not ' + sent
      + '. Reload Config and score the run again.');
  }
  return { level: found.level, team: found.team, sheetId: contest.categories[found.level] };
}

/** The log entry of a Submit; the caller adds the timings it has. */
function submitLog_(body, id, level, startTime, status, note) {
  return {
    action: 'Submit',
    level: level,
    judge: body ? body.judge || '' : '',
    team: body ? body.team || '' : '',
    total: secondsSince_(startTime),
    status: status,
    submissionId: id,
    error: note || ''
  };
}

/** The reply to a run already recorded: its row, when the dedupe entry holds one. */
function duplicateReply_(id, cachedRow) {
  const reply = { ok: true, duplicate: true, submissionId: id };
  if (/^\d+$/.test(String(cachedRow))) reply.row = Number(cachedRow);
  return reply;
}

/** The Scores tab, found without the section when its header was checked lately; else null. */
function warmScoreSheet_(ss, sheetId, levelTitle) {
  if (!CacheService.getScriptCache().get(SCHEMA_CACHE_PREFIX + sheetId)) return null;
  return ss.getSheetByName(SCORE_SHEET_PREFIX + levelTitle) || null;
}

/**
 * 'Scores - <Category>', created with its header when missing. A tab with rows must have
 * exactly this header: nothing is migrated in v2.
 */
function prepareScoreSheet_(ss, levelTitle, sheetId) {
  const name = SCORE_SHEET_PREFIX + levelTitle;
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    writeScoreHeaders_(sheet);
  } else {
    const header = sheet.getRange(1, 1, 1, HEADERS_SCORES.length).getValues()[0].map(cellText_);
    if (header.join('|') !== HEADERS_SCORES.join('|')) {
      throw new Error('Unexpected Scores layout: row 1 of "' + name + '" is not the scoresheet v2 header.');
    }
  }
  CacheService.getScriptCache().put(SCHEMA_CACHE_PREFIX + sheetId, '1', SCHEMA_CACHE_TTL);
  return sheet;
}

function writeScoreHeaders_(sheet) {
  sheet.getRange(1, 1, 1, HEADERS_SCORES.length).setValues([HEADERS_SCORES]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  // A full timestamp is kept so sorting works across days; only the display drops the date.
  sheet.getRange('A:A').setNumberFormat(SUBMISSION_TIME_FORMAT);
}

/**
 * What is left of a recorded run once its section is released: the new cell's time format,
 * then the dedupe entry with the row number. A failure here is logged and ignored.
 */
function finishSubmitRow_(sheet, row, id) {
  try {
    if (row) sheet.getRange(row, 1).setNumberFormat(SUBMISSION_TIME_FORMAT);
    if (row) CacheService.getScriptCache().put(id, String(row), SUBMIT_DEDUPE_TTL_S);
  } catch (err) {
    console.error('Submit bookkeeping after row ' + row + ' failed: ' + err);
  }
}

/**
 * Enters the Submit critical section for one file, waiting at most waitMs. Returns
 * { mayAppend(), leave() }, or null when the wait ran out - the caller then answers busy.
 */
function enterSubmitSection_(sheetId, waitMs) {
  const deadline = Date.now() + waitMs;
  const lock = LockService.getScriptLock();

  if (SUBMIT_LOCK_SCOPE === 'script' || !sheetId) {
    try {
      lock.waitLock(waitMs);
    } catch (err) {
      return null;
    }
    return { mayAppend: function () { return true; }, leave: function () { lock.releaseLock(); } };
  }

  const cache = CacheService.getScriptCache();
  const key = SUBMIT_LEASE_PREFIX + sheetId;
  const token = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);

  for (;;) {
    const left = deadline - Date.now();
    if (left <= 0) return null;
    try {
      lock.waitLock(left);
    } catch (err) {
      return null;
    }

    let taken = false;
    try {
      if (!cache.get(key)) {
        cache.put(key, token, SUBMIT_LEASE_TTL_S);
        taken = true;
      }
    } finally {
      lock.releaseLock();
    }

    if (taken) {
      const takenAt = Date.now();
      return {
        mayAppend: function () { return Date.now() - takenAt < SUBMIT_LEASE_SAFE_MS; },
        leave: function () {
          try {
            if (cache.get(key) === token) cache.removeAll([key]);
          } catch (err) {
            console.error('Submit lease release failed (expires by itself): ' + err);
          }
        }
      };
    }

    const pause = Math.min(SUBMIT_LEASE_POLL_MS + Math.floor(Math.random() * SUBMIT_LEASE_POLL_MS),
      deadline - Date.now());
    if (pause <= 0) return null;
    Utilities.sleep(pause);
  }
}
