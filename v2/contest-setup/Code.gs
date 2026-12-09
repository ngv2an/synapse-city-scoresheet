/**
 * Contest Setup v2: the script bound to the Contest Setup template of Scoresheet v2.
 *
 * A contest is one folder. The organiser makes a copy of the template straight into a new,
 * empty Google Drive folder (the template's .../copy link, then choose the folder): that folder
 * is the Contest Folder, and nothing is copied into it from outside. SETUP finds or creates
 * in it, and binds to this Setup for good:
 *
 *   Team ID List                the teams: TEAM ID, CATEGORY, STATE, CODE, SCHOOL, STU1..STU3
 *   Explorer, Creator,          one Category file each: Scores, Ranking and Result tabs,
 *   Innovator, Master           written by the backend
 *   Photos                      every Category's photos
 *
 * A Team ID is one or two capital letters and a number 1-99 (A1, B02, M12, AA1). Its letters
 * are its Track ("Track A"): tablets choose a Track, then a team, and the team's CATEGORY
 * picks the score table and the file its runs go to. There are no judges to set up.
 *
 * SETUP records the contest on this spreadsheet as developer metadata (CONTEST_METADATA, not
 * in any cell), with the Team ID List as it checked it: the backend scores from that copy, so
 * an edit to the list, typo or not, changes nothing until SETUP. It then proves the backend
 * can run it, through the endpoints the scoresheet itself uses, each with SETUP_KEY:
 *
 *   GET Config        the backend reads the contest afresh (and replaces its cached copy),
 *                     and answers with the day's one scoring link
 *   POST Rehearsal    per Category with teams: a run with a tiny photo, written to Scores;
 *                     the photo must then be found in Photos
 *   GET ranking       per Category with teams: Ranking and Result, which reads the Team ID List
 *
 * Only then is the link written under the file table (B20). An edit to this file or to the
 * Team ID List reaches the scoresheet only when SETUP is pressed.
 *
 * Run initContestSetup() once from the editor to lay out the Setup tab and place the button.
 *
 * This repository is public: only placeholders are kept here. Fill the real values in the
 * template's script editor, never in a commit.
 */

const VERSION_LABEL = 'Scoresheet v2';
// The v2 backend's /exec URL, its SHARED_KEY, and its SETUP_KEY (v2/backend/Code.gs).
const BACKEND_URL = 'https://script.google.com/macros/s/FILL_DEPLOYMENT_ID/exec';
const BACKEND_KEY = 'FILL_SHARED_KEY';
const SETUP_KEY = 'FILL_FROM_VAULT';
// The account the backend runs as. The Contest Folder is shared with it as Editor.
const BACKEND_ACCOUNT = 'FILL_BACKEND_ACCOUNT';

const LEVELS = ['Explorer', 'Creator', 'Innovator', 'Master'];
const TEST_TEAM = 'Submission Rehearsal';
const TEAM_LIST_FILE = 'Team ID List';
const PHOTOS_FOLDER = 'Photos';
const TEAM_LIST_HEADERS = ['TEAM ID', 'CATEGORY', 'STATE', 'CODE', 'SCHOOL', 'STU1', 'STU2', 'STU3'];
// The backend's rule (TEAM_ID_PATTERN): B2 and B02 are the same team.
const TEAM_ID_PATTERN = /^([A-Z]{1,2})([1-9][0-9]?|0[1-9])$/;
const TEAM_ID_RULE = 'one or two capital letters and a number from 1 to 99 (A1, B02, M12, AA1)';
// The backend's Scores header (HEADERS_SCORES); Judge holds the Track.
const SCORES_HEADERS = [
  'Submission Time', 'Device ID', 'Level', 'Judge', 'Team', 'Round', 'Score', 'Time', 'Try',
  '', 'Green', 'Blue', 'Purple', 'Mystery', 'Red', 'Yellow 1', 'Yellow 2', 'Leanbot 1', 'Leanbot 2',
  'Photo URL', 'Photo Size (KB)', 'Submission ID', 'User Agent'
];
const CONTEST_METADATA = 'contest';
// Google keeps at most 30,000 characters of developer metadata per spreadsheet; the record
// stays under this, so a long team list is refused here in words rather than by Google.
const RECORD_LIMIT = 25000;
// Document Properties: the Contest Folder and the files bound in it, written together.
const BINDING_KEY = 'contestBinding';
// Document Properties: the Competition Date the link in B20 was made for.
const LINKS_DATE_KEY = 'linksDate';
const SHEET_URL_PREFIX = 'https://docs.google.com/spreadsheets/d/';
const FOLDER_URL_PREFIX = 'https://drive.google.com/drive/folders/';
const WRITE_ACCESS = ['OWNER', 'ORGANIZER', 'FILE_ORGANIZER', 'EDIT'];

// ---------------------------------------------------------------------------------------
// Setup tab layout

const SETUP_SHEET = 'Setup';
const NAME_ROW = 3;
const DATE_ROW = 4;
const ROUND1_ROW = 5;
const ROUND2_ROW = 6;
const END_ROW = 7;
const ZONE_ROW = 8;
const FOLDER_ROW = 9;
const HEADER_ROW = 10;
const TEAM_LIST_ROW = 11;
const FIRST_LEVEL_ROW = 12;
const PHOTO_ROW = FIRST_LEVEL_ROW + LEVELS.length;
const SCHEDULE_ROWS = [ROUND1_ROW, ROUND2_ROW, END_ROW];
const SCHEDULE_LABELS = ['Round 1 Time', 'Round 2 Time', 'End Time'];
const LINKS_NAME_ROW = 18;
const LINKS_TITLE_ROW = 19;
const LINK_ROW = 20;
const VALUE_COLUMN = 2;
const STATUS_COLUMN = 3;
const SUMMARY_ROW = 2;
const LAST_SUCCESS_ROW = 3;
const SUMMARY_COLUMN = 4;

const INPUT_BACKGROUND = '#b6d7a8';
const MANAGED_BACKGROUND = '#f1f3f4';
const LINKS_BACKGROUND = '#d0e0e3';
const LINK_COLOR = '#1155cc';
const MUTED_COLOR = '#5f6368';
const PLACEHOLDER_STYLE = { color: '#9aa0a6', fontStyle: 'italic' };
const STATUS_STYLES = {
  ok: { color: '#137333', background: '#e6f4ea' },
  error: { color: '#b3261e', background: '#fce8e6' },
  warn: { color: '#b45309', background: '#fef7e0' },
  info: { color: '#5f6368', background: null }
};

const LINKS_TITLE = 'Scoring link';
const LINKS_PENDING = 'Press SETUP to create the link here.';
const LINK_INCOMPLETE = 'SETUP stopped while writing the link. Do not hand it out until SETUP succeeds.';
const FOLDER_NOTE = 'The folder this Setup file is in. To start a contest, make a copy of the template '
  + 'straight into a new, empty folder (File > Make a copy, choose the folder); share the folder with '
  + BACKEND_ACCOUNT + ' as Editor, and only with trusted organisers. SETUP renames it "<Competition Name> - '
  + '<yyyy-MM-dd>" and binds it to this Setup for good: one folder, one contest.';
const FILE_NOTE = 'Set by SETUP: the file it found or created in the Contest Folder, bound to this Setup. '
  + 'Editing this cell changes nothing.';
const TEAM_LIST_NOTE = 'The teams of the contest, one row each: ' + TEAM_LIST_HEADERS.join(', ') + '. TEAM ID is '
  + TEAM_ID_RULE + '; its letters are its Track. CATEGORY is Explorer, Creator, Innovator or Master. A row is a '
  + 'team only with at least one of ' + TEAM_LIST_HEADERS.slice(2).join(', ') + ' filled in; a row without any of them is '
  + 'skipped, whatever its TEAM ID and CATEGORY. An edit reaches the scoresheet only when SETUP is pressed.';
const DATE_NOTE = 'The day being scored, dd/MM/yyyy. SETUP makes that day\'s one scoring link, shown below '
  + 'the file table; it works on this day only. For a contest of several days, change it each morning, '
  + 'press SETUP and hand out the new link.';
const ZONE_NOTE = 'Read only: this file\'s File > Settings > Time zone, copied by SETUP. It must be the '
  + 'venue\'s local time; the Category files are set to it.';
const LINK_NOTE = 'One link for every Track and Category, for the Competition Date in the title. A leaked link '
  + 'lets anyone score any team of the contest on that day: hand it to judges only.';

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Contest Setup')
    .addItem('Run Setup', 'runSetup')
    .addItem('Rebuild layout', 'initContestSetup')
    .addToUi();
}

/** Every input cell, with the grey hint it shows when empty. */
function inputCells_() {
  return [
    { row: NAME_ROW, hint: 'Competition name' },
    { row: DATE_ROW, hint: 'dd/MM/yyyy' }
  ].concat(SCHEDULE_ROWS.map(function (row) { return { row: row, hint: 'HH:mm:ss' }; }));
}

function hintAt_(row, column) {
  if (column !== VALUE_COLUMN) return '';
  const cell = inputCells_().filter(function (c) { return c.row === row; })[0];
  return cell ? cell.hint : '';
}

function writeHints_(sheet) {
  inputCells_().forEach(function (cell) {
    const range = sheet.getRange(cell.row, VALUE_COLUMN);
    if (range.getValue() === '') {
      range.setValue(cell.hint).setFontColor(PLACEHOLDER_STYLE.color).setFontStyle(PLACEHOLDER_STYLE.fontStyle);
    }
  });
}

/** Simple trigger: typed text loses the hint's grey; a new date says whether the link still matches. */
function onEdit(e) {
  if (!e || !e.range || e.range.getSheet().getName() !== SETUP_SHEET) return;
  const range = e.range;
  if (range.getRow() <= DATE_ROW && range.getLastRow() >= DATE_ROW
      && range.getColumn() <= VALUE_COLUMN && range.getLastColumn() >= VALUE_COLUMN) {
    try {
      showDateWarning_(range.getSheet(), true);
    } catch (err) { /* SETUP checks again */ }
  }
  for (let r = 0; r < range.getNumRows(); r++) {
    for (let c = 0; c < range.getNumColumns(); c++) {
      const hint = hintAt_(range.getRow() + r, range.getColumn() + c);
      if (!hint) continue;
      const cell = range.getSheet().getRange(range.getRow() + r, range.getColumn() + c);
      if (cell.getValue() !== hint) cell.setFontColor(null).setFontStyle('normal');
    }
  }
}

/**
 * Lays out the Setup tab and places the SETUP button. Safe to re-run: the values typed in
 * are kept. A tab laid out by anything but Scoresheet v2 is refused, not rebuilt.
 */
function initContestSetup() {
  const ss = SpreadsheetApp.getActive();
  let sheet = ss.getSheetByName(SETUP_SHEET);
  if (sheet && sheet.getLastRow() > 0 && sheet.getRange('B1').getDisplayValue() !== VERSION_LABEL) {
    throw new Error('The "' + SETUP_SHEET + '" tab is not a ' + VERSION_LABEL + ' layout. Use a new copy of the '
      + VERSION_LABEL + ' template.');
  }
  if (!sheet) {
    const first = ss.getSheets()[0];
    sheet = ss.getSheets().length === 1 && first.getLastRow() === 0 ? first.setName(SETUP_SHEET) : ss.insertSheet(SETUP_SHEET, 0);
  }

  sheet.getRange('A1').setValue('Contest Setup').setFontSize(14).setFontWeight('bold');
  sheet.getRange('B1').setValue(VERSION_LABEL).setFontColor(MUTED_COLOR);
  sheet.setRowHeight(1, 56);

  const labels = ['Competition Name', 'Competition Date'].concat(SCHEDULE_LABELS, ['Timezone', 'Contest Folder']);
  sheet.getRange(NAME_ROW, 1, labels.length, 1).setValues(labels.map(function (l) { return [l]; })).setFontWeight('bold');
  sheet.getRange(DATE_ROW, 1).setNote(DATE_NOTE);
  sheet.getRange(ROUND1_ROW, 1).setNote('One schedule for every Category and every day: Ranking counts a run '
    + 'only between Round 1 Time and End Time.');
  sheet.getRange(HEADER_ROW, 1, 1, 3).setValues([['File', 'URL', 'Status']]).setFontWeight('bold')
    .setBackground(MANAGED_BACKGROUND);
  sheet.getRange(TEAM_LIST_ROW, 1, LEVELS.length + 2, 1)
    .setValues([[TEAM_LIST_FILE]].concat(LEVELS.map(function (l) { return [l]; }), [['Photo Folder']]))
    .setFontWeight('bold');
  // Plain text before anything is typed: Sheets would turn a date or time into a number.
  sheet.getRange(NAME_ROW, VALUE_COLUMN, END_ROW - NAME_ROW + 1, 1).setNumberFormat('@').setBackground(INPUT_BACKGROUND);
  sheet.getRange(NAME_ROW, STATUS_COLUMN, PHOTO_ROW - NAME_ROW + 1, 1).setWrap(true);
  writeHints_(sheet);
  writeZoneRow_(sheet, ss.getSpreadsheetTimeZone());
  writeManagedRows_(sheet);
  writeLinksLayout_(sheet);

  [150, 380, 380, 320].forEach(function (width, i) { sheet.setColumnWidth(i + 1, width); });
  sheet.getImages().forEach(function (image) { if (image.getScript() === 'runSetup') image.remove(); });
  const blob = Utilities.newBlob(Utilities.base64Decode(SETUP_BUTTON_PNG), 'image/png', 'setup.png');
  sheet.insertImage(blob, 4, 1, 0, 4).assignScript('runSetup');
  ss.setActiveSheet(sheet);
}

function writeZoneRow_(sheet, zone) {
  sheet.getRange(ZONE_ROW, VALUE_COLUMN).setValue(zone).setFontColor(MUTED_COLOR).setBackground(MANAGED_BACKGROUND)
    .setNote(ZONE_NOTE);
  sheet.getRange(ZONE_ROW, STATUS_COLUMN).setValue('Read only - set in File -> Settings.')
    .setFontColor(MUTED_COLOR).setFontStyle('italic').setBackground(null);
}

/** The rows SETUP writes: Contest Folder and the file table, grey, with their notes. */
function writeManagedRows_(sheet) {
  sheet.getRange(FOLDER_ROW, VALUE_COLUMN).setNote(FOLDER_NOTE).setBackground(MANAGED_BACKGROUND);
  sheet.getRange(TEAM_LIST_ROW, VALUE_COLUMN, LEVELS.length + 2, 1).setNote(FILE_NOTE).setBackground(MANAGED_BACKGROUND);
  sheet.getRange(TEAM_LIST_ROW, 1).setNote(TEAM_LIST_NOTE);
}

function writeLinksLayout_(sheet) {
  sheet.getRange(LINKS_NAME_ROW, 1, LINK_ROW - LINKS_NAME_ROW + 1, 2).setBackground(LINKS_BACKGROUND);
  sheet.getRange(LINKS_NAME_ROW, 1, LINK_ROW - LINKS_NAME_ROW + 1, 1).setFontWeight('bold');
  sheet.getRange(LINK_ROW, 1).setValue('- All categories');
  const title = sheet.getRange(LINKS_TITLE_ROW, 1).setNote(LINK_NOTE);
  if (!cellText_(title.getValue())) {
    title.setValue(LINKS_TITLE);
    setStatusAt_(sheet, LINKS_TITLE_ROW, STATUS_COLUMN, LINKS_PENDING, 'info');
  }
  sheet.getRange(LINKS_TITLE_ROW, STATUS_COLUMN).setWrap(true);
}

// ---------------------------------------------------------------------------------------
// SETUP

/** The SETUP button. */
function runSetup() {
  const ss = SpreadsheetApp.getActive();
  const sheet = ss.getSheetByName(SETUP_SHEET);
  if (!sheet || sheet.getRange('B1').getDisplayValue() !== VERSION_LABEL) {
    ss.toast('No ' + VERSION_LABEL + ' "' + SETUP_SHEET + '" tab. Run Contest Setup → Rebuild layout.', 'Contest Setup', 10);
    return;
  }
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(1000)) {
    ss.toast('Setup is already running in another window. Wait for it to finish, then press again.', 'Contest Setup', 10);
    return;
  }

  const zone = ss.getSpreadsheetTimeZone();
  let contest = null;
  // Set once the contest record on this file may hold this run's settings.
  let recorded = false;
  let linkDone = false;
  try {
    writeRunSummary_(sheet, 'Setting up… Started: ' + setupTime_(zone), 'info');
    if (!SETUP_KEY) throw new Error('SETUP_KEY is not set in the Code.gs of this Setup file.');
    clearStatuses_(sheet);
    writeZoneRow_(sheet, zone);
    writeManagedRows_(sheet);
    writeLinksLayout_(sheet);

    // 1. The contest settings: with any of them wrong nothing else is touched.
    contest = checkContest_(sheet, readInput_(sheet));
    const fileRows = [TEAM_LIST_ROW].concat(LEVELS.map(function (l, i) { return FIRST_LEVEL_ROW + i; }), [PHOTO_ROW]);
    const notRun = function (what) {
      fileRows.forEach(function (row) { setStatus_(sheet, row, 'Not run: fix ' + what + ' first.', 'error'); });
    };
    if (!contest) {
      setStatus_(sheet, FOLDER_ROW, 'Not run: fix the contest settings above first.', 'error');
      notRun('the contest settings above');
      return finish_(sheet, false, 'SETUP not complete: fix the contest settings. See Status.', zone);
    }

    // 2. The Contest Folder: the folder this file is in.
    const place = contestFolder_(sheet, ss.getId(), contest);
    if (!place) {
      notRun('the Contest Folder');
      return finish_(sheet, false, 'SETUP not complete: fix the Contest Folder. See Status.', zone);
    }

    // 3. Its files, found or created and bound; their URLs written before anything reads them.
    const files = bindFiles_(sheet, place);
    SpreadsheetApp.flush();

    // 4. The Team ID List, read as the user.
    const teamList = files.teamListId ? checkTeamList_(sheet, files.teamListId) : null;
    // Every Category file is checked and reported, not only up to the first that fails.
    const categoriesOk = LEVELS.map(function (level, i) {
      return !!files.categories[level] && prepareCategory_(sheet, FIRST_LEVEL_ROW + i, level, files.categories[level], zone);
    }).every(Boolean);
    if (!teamList || !categoriesOk || !files.photosId) {
      return finish_(sheet, false, 'SETUP not complete: see Status.', zone);
    }

    // 5. The contest record, with the checked team list, then the backend reads it afresh.
    const record = JSON.stringify({
      name: contest.name, date: contest.date, round1: contest.schedule.round1, round2: contest.schedule.round2,
      end: contest.schedule.end, zone: zone, teamListId: files.teamListId, categories: files.categories,
      photosId: files.photosId, teams: teamList.teams
    });
    if (record.length > RECORD_LIMIT) {
      setStatus_(sheet, TEAM_LIST_ROW, 'Too many teams for one contest: ' + teamList.total + ' teams need '
        + record.length + ' characters, and the limit is ' + RECORD_LIMIT + ' (about 4,800 teams).');
      return finish_(sheet, false, 'SETUP not complete: see Status.', zone);
    }
    writeContestRecord_(ss, record);
    recorded = true;
    SpreadsheetApp.flush();

    const got = callBackend_({ setupId: ss.getId() });
    const readProblem = !got.ok ? backendReadError_(got.error)
      : got.competitionDate !== contest.date ? 'the backend read the Competition Date as ' + got.competitionDate
        : !got.link || !got.teamCounts ? 'the backend sent no scoring link (is it the v2 backend?)'
          : LEVELS.filter(function (level) { return got.teamCounts[level] !== teamList.counts[level]; }).length
            ? 'the backend read other team counts: ' + JSON.stringify(got.teamCounts) : '';
    if (readProblem) {
      setStatus_(sheet, TEAM_LIST_ROW, 'Format OK, but ' + readProblem, 'error');
      return finish_(sheet, false, 'SETUP not complete: the backend could not read this contest. See Status.', zone,
        contest, recorded);
    }
    setStatus_(sheet, TEAM_LIST_ROW, 'Ready: ' + teamList.total + ' teams in ' + got.tracks.length
      + (got.tracks.length === 1 ? ' Track' : ' Tracks') + '; the backend read it.' + teamList.slotText + teamList.note,
    teamList.note ? 'warn' : 'ok');

    // 6. Each Category with teams: Rehearsal, its photo, Ranking and Result.
    let ready = 0;
    let failed = 0;
    LEVELS.forEach(function (level, i) {
      const row = FIRST_LEVEL_ROW + i;
      const count = teamList.counts[level];
      if (!count) {
        setStatus_(sheet, row, 'Not used: no teams in this Category.', 'info');
        return;
      }
      setStatus_(sheet, row, 'Setting up…', 'info');
      try {
        rehearse_(ss.getId(), level, files.categories[level], files.photosId);
        setStatus_(sheet, row, 'Ready: ' + count + ' teams.', 'ok');
        ready += 1;
      } catch (err) {
        setStatus_(sheet, row, errorText_(err), 'error');
        failed += 1;
      }
    });
    if (!ready || failed) {
      return finish_(sheet, false, 'SETUP not complete: ' + ready + ' Ready, ' + failed + ' failed. See Status.', zone,
        contest, recorded);
    }

    // 7. The one link.
    writeLink_(sheet, contest, got.link, zone);
    linkDone = true;
    return finish_(sheet, true, 'SETUP successful: ' + ready + ' ' + (ready === 1 ? 'Category' : 'Categories')
      + ' Ready. The scoring link for ' + contest.date + ' is in B' + LINK_ROW + '. Reload Config on every tablet.', zone);
  } catch (err) {
    try {
      writeRunSummary_(sheet, 'SETUP stopped: ' + errorText_(err), 'error');
      if (!linkDone) linkNotMade_(sheet, contest, recorded, zone);
      showDateWarning_(sheet, false);
    } catch (e) { /* the original error is the one worth showing */ }
    throw err;
  } finally {
    lock.releaseLock();
  }
}

/** D2 (and D3 on success), the link block when no new link was made, and a toast. */
function finish_(sheet, success, text, zone, contest, recorded) {
  if (!success) linkNotMade_(sheet, contest, recorded, zone);
  showDateWarning_(sheet, false);
  writeRunSummary_(sheet, text, success ? 'ok' : 'error');
  if (success) writeLastSuccess_(sheet, zone);
  sheet.getParent().toast(text, 'Contest Setup', 10);
  return success;
}

// ---------------------------------------------------------------------------------------
// Contest settings

function readInput_(sheet) {
  const values = sheet.getRange(1, VALUE_COLUMN, END_ROW, 1).getDisplayValues().map(function (r) { return r[0].trim(); });
  inputCells_().forEach(function (cell) { if (values[cell.row - 1] === cell.hint) values[cell.row - 1] = ''; });
  return {
    name: values[NAME_ROW - 1],
    date: values[DATE_ROW - 1],
    times: SCHEDULE_ROWS.map(function (row) { return values[row - 1]; })
  };
}

/** The contest settings, or null after reporting each problem beside its cell. */
function checkContest_(sheet, input) {
  let ok = true;
  if (!input.name) {
    setStatus_(sheet, NAME_ROW, 'Competition name is missing.', 'error');
    ok = false;
  }
  const date = normalizeDate_(input.date);
  if (!input.date) {
    setStatus_(sheet, DATE_ROW, 'Competition Date is missing (dd/MM/yyyy).', 'error');
    ok = false;
  } else if (!date) {
    setStatus_(sheet, DATE_ROW, 'Competition Date must be dd/MM/yyyy with a four-digit year (got "' + input.date
      + '"). If Sheets changed the cell, set it back to Plain text and type it again.', 'error');
    ok = false;
  }
  const normalized = input.times.map(normalizeTime_);
  let previous = -1;
  normalized.forEach(function (time, i) {
    const row = SCHEDULE_ROWS[i];
    if (!input.times[i]) { setStatus_(sheet, row, SCHEDULE_LABELS[i] + ' is missing.', 'error'); ok = false; return; }
    if (!time) {
      setStatus_(sheet, row, SCHEDULE_LABELS[i] + ' must be HH:mm:ss (got "' + input.times[i] + '").', 'error');
      ok = false;
      return;
    }
    if (previous !== -1 && time <= normalized[previous]) {
      setStatus_(sheet, row, SCHEDULE_LABELS[i] + ' must be after ' + SCHEDULE_LABELS[previous] + ' ('
        + normalized[previous] + ').', 'error');
      ok = false;
    }
    previous = i;
  });
  if (!ok) return null;
  return { name: input.name, date: date, schedule: { round1: normalized[0], round2: normalized[1], end: normalized[2] } };
}

// ---------------------------------------------------------------------------------------
// Contest Folder and its files

/**
 * The Contest Folder: the folder this Setup file is in. Refused when the file is in My Drive
 * itself, in a Shared Drive, or - once bound - in another folder than the bound one. The first
 * SETUP also refuses a folder that holds any Google Sheet but this file and the ones SETUP
 * makes, so the template cannot be set up in a folder used for something else. Returns
 * { folder, binding, props } with the folder bound, or null after reporting why in C9.
 */
function contestFolder_(sheet, ownId, contest) {
  const fail = function (text) {
    setStatus_(sheet, FOLDER_ROW, text, 'error');
    return null;
  };
  let folder;
  try {
    const parents = DriveApp.getFileById(ownId).getParents();
    if (!parents.hasNext()) {
      return fail('This Setup file is in no folder you can open. Make a copy of the template into the contest\'s own folder.');
    }
    folder = parents.next();
    if (folder.getId() === DriveApp.getRootFolder().getId()) {
      return fail('This Setup file is in My Drive itself. Make a copy of the template into a new, empty folder for this '
        + 'contest (File > Make a copy, choose the folder), and use that copy.');
    }
    // A folder in a Shared Drive has no owner.
    if (folder.getOwner() === null) {
      return fail('ERROR: Shared Drive folders are not supported. Copy the template into a folder in My Drive.');
    }
  } catch (err) {
    return fail('Could not open the folder this Setup file is in: ' + errorText_(err));
  }

  const props = PropertiesService.getDocumentProperties();
  const binding = readBinding_(props);
  if (binding.folderId && binding.folderId !== folder.getId()) {
    return fail('This Setup is bound to the Contest Folder ' + FOLDER_URL_PREFIX + binding.folderId + '. Move this Setup '
      + 'back into that folder, or use a new Setup copy for a new contest.');
  }
  if (!binding.folderId) {
    const allowed = [TEAM_LIST_FILE].concat(LEVELS);
    const others = [];
    const sheets = folder.getFilesByType(MimeType.GOOGLE_SHEETS);
    while (sheets.hasNext()) {
      const file = sheets.next();
      if (file.isTrashed() || file.getId() === ownId || allowed.indexOf(file.getName()) !== -1) continue;
      others.push('"' + file.getName() + '"');
    }
    if (others.length) {
      return fail('This folder already holds other Google Sheets (' + others.slice(0, 3).join(', ')
        + (others.length > 3 ? ', …' : '') + '). Each contest needs its own new, empty folder: make a copy of the '
        + 'template into one (File > Make a copy, choose the folder).');
    }
    binding.folderId = folder.getId();
    props.setProperty(BINDING_KEY, JSON.stringify(binding));
  }

  const url = FOLDER_URL_PREFIX + folder.getId();
  sheet.getRange(FOLDER_ROW, VALUE_COLUMN).setValue(url).setFontColor(null).setFontStyle('normal');
  const notes = [];
  const wanted = contest.name + ' - ' + isoDate_(contest.date);
  try {
    if (folder.getName() !== wanted) {
      folder.setName(wanted);
      notes.push('Renamed to "' + wanted + '".');
    }
  } catch (err) {
    notes.push('Could not rename it to "' + wanted + '": ' + errorText_(err) + '.');
  }
  const access = folderBackendAccess_(folder);
  const warning = access && WRITE_ACCESS.indexOf(access) === -1
    ? ' Could not confirm Editor access for ' + BACKEND_ACCOUNT + ' (Drive reports ' + access + ').' : '';
  setStatus_(sheet, FOLDER_ROW, ('Folder OK. ' + notes.join(' ') + warning).trim(), warning ? 'warn' : 'ok');
  return { folder: folder, binding: binding, props: props };
}

/** { folderId, teamListId, categories: { Level: id }, photosId }; empty when nothing is bound. */
function readBinding_(props) {
  const raw = props.getProperty(BINDING_KEY);
  const parsed = raw ? JSON.parse(raw) : {};
  return { folderId: parsed.folderId || '', teamListId: parsed.teamListId || '', categories: parsed.categories || {},
    photosId: parsed.photosId || '' };
}

/**
 * The Team ID List, the four Category files and Photos: each the bound one, or - not bound
 * yet - the one of its name in the folder, created there if missing, then bound. Returns their
 * IDs, '' for any that failed (reported on its row).
 */
function bindFiles_(sheet, place) {
  const found = { teamListId: '', categories: {}, photosId: '' };
  const each = [{ row: TEAM_LIST_ROW, name: TEAM_LIST_FILE, key: 'teamListId' }].concat(LEVELS.map(function (level, i) {
    return { row: FIRST_LEVEL_ROW + i, name: level, level: level };
  }));
  each.forEach(function (entry) {
    const id = bindSheet_(sheet, entry, place);
    if (entry.level) found.categories[entry.level] = id; else found.teamListId = id;
  });
  found.photosId = bindPhotos_(sheet, place);
  return found;
}

function boundId_(binding, entry) {
  return entry.level ? binding.categories[entry.level] || '' : binding[entry.key] || '';
}

/** Records `id` for this entry in the binding, before anything else uses it. */
function saveBinding_(place, entry, id) {
  const next = JSON.parse(JSON.stringify(place.binding));
  if (entry.level) next.categories[entry.level] = id; else next[entry.key] = id;
  place.props.setProperty(BINDING_KEY, JSON.stringify(next));
  place.binding = next;
}

/** One Google Sheet of the file table. Its ID, or '' after reporting the problem on its row. */
function bindSheet_(sheet, entry, place) {
  const fail = function (text) {
    setStatus_(sheet, entry.row, text, 'error');
    return '';
  };
  const folderId = place.folder.getId();
  let id = boundId_(place.binding, entry);
  let how = '';
  if (id) {
    const state = fileState_(id, folderId);
    const url = SHEET_URL_PREFIX + id + '/edit';
    if (state === 'trashed') return fail('The ' + entry.name + ' file Setup uses is in the Trash (' + url + '). Restore it, then press SETUP again.');
    if (state === 'moved') return fail('The ' + entry.name + ' file Setup uses is no longer in the Contest Folder (' + url + '). Move it back, then press SETUP again.');
    if (state !== 'ok') return fail('Could not open the ' + entry.name + ' file Setup uses (' + url + '): ' + state);
  } else {
    const matches = sheetsNamed_(place.folder, entry.name);
    if (matches.length > 1) return fail('The Contest Folder has ' + matches.length + ' Google Sheets named "' + entry.name + '". Keep one.');
    try {
      id = matches.length ? matches[0].getId()
        : Drive.Files.create({ name: entry.name, mimeType: MimeType.GOOGLE_SHEETS, parents: [folderId] }).id;
    } catch (err) {
      return fail('Could not create "' + entry.name + '" in the Contest Folder: ' + errorText_(err));
    }
    how = matches.length ? ' Found in the folder.' : ' Created in the folder.';
    try {
      saveBinding_(place, entry, id);
    } catch (err) {
      return fail('Could not record the ' + entry.name + ' file for this Setup: ' + errorText_(err) + '. Press SETUP again.');
    }
  }
  sheet.getRange(entry.row, VALUE_COLUMN).setValue(SHEET_URL_PREFIX + id + '/edit').setFontColor(null).setFontStyle('normal');
  if (how) setStatus_(sheet, entry.row, how.trim(), 'info');
  return id;
}

/** The Photos folder: bound, or found or created in the Contest Folder and bound. Its ID or ''. */
function bindPhotos_(sheet, place) {
  const fail = function (text) {
    setStatus_(sheet, PHOTO_ROW, text, 'error');
    return '';
  };
  let id = place.binding.photosId;
  if (id) {
    try {
      const bound = DriveApp.getFolderById(id);
      if (bound.isTrashed()) return fail('The Photo Folder Setup uses is in the Trash. Restore it, then press SETUP again.');
      if (!isInFolder_(bound, place.folder.getId())) {
        return fail('The Photo Folder Setup uses is no longer in the Contest Folder (' + FOLDER_URL_PREFIX + id + '). Move it back.');
      }
    } catch (err) {
      return fail('Could not open the Photo Folder Setup uses (' + FOLDER_URL_PREFIX + id + '): ' + errorText_(err));
    }
  } else {
    const matches = [];
    const found = place.folder.getFoldersByName(PHOTOS_FOLDER);
    while (found.hasNext()) {
      const each = found.next();
      if (!each.isTrashed()) matches.push(each);
    }
    if (matches.length > 1) return fail('The Contest Folder has ' + matches.length + ' folders named "' + PHOTOS_FOLDER + '". Keep one.');
    try {
      id = matches.length ? matches[0].getId() : place.folder.createFolder(PHOTOS_FOLDER).getId();
    } catch (err) {
      return fail('Could not create "' + PHOTOS_FOLDER + '" in the Contest Folder: ' + errorText_(err));
    }
    try {
      saveBinding_(place, { key: 'photosId' }, id);
    } catch (err) {
      return fail('Could not record the Photo Folder for this Setup: ' + errorText_(err) + '. Press SETUP again.');
    }
  }
  sheet.getRange(PHOTO_ROW, VALUE_COLUMN).setValue(FOLDER_URL_PREFIX + id).setFontColor(null).setFontStyle('normal');
  setStatus_(sheet, PHOTO_ROW, 'Photo Folder OK. Photos of every Category go here.', 'ok');
  return id;
}

/** 'ok' for a Google Sheet in the folder and not in the Trash; else 'trashed', 'moved', or why it could not be checked. */
function fileState_(id, folderId) {
  try {
    const file = DriveApp.getFileById(id);
    if (file.isTrashed()) return 'trashed';
    if (file.getMimeType() !== MimeType.GOOGLE_SHEETS) return 'not a Google Sheet';
    if (!isInFolder_(file, folderId)) return 'moved';
    return 'ok';
  } catch (err) {
    return errorText_(err);
  }
}

function sheetsNamed_(folder, name) {
  const matches = [];
  const files = folder.getFilesByName(name);
  while (files.hasNext()) {
    const file = files.next();
    if (!file.isTrashed() && file.getMimeType() === MimeType.GOOGLE_SHEETS) matches.push(file);
  }
  return matches;
}

function isInFolder_(file, folderId) {
  const parents = file.getParents();
  while (parents.hasNext()) {
    if (parents.next().getId() === folderId) return true;
  }
  return false;
}

function folderBackendAccess_(folder) {
  try {
    return String(folder.getAccess(BACKEND_ACCOUNT));
  } catch (err) {
    return '';
  }
}

// ---------------------------------------------------------------------------------------
// Team ID List

/**
 * Reads and checks the Team ID List's first tab with the backend's rules. A blank tab gets the
 * header, so the first SETUP is also how the list is started. Returns { counts: { Level: n },
 * total, note }, or null after reporting the problem on its row.
 */
function checkTeamList_(sheet, id) {
  const fail = function (text, kind) {
    setStatus_(sheet, TEAM_LIST_ROW, text, kind || 'error');
    return null;
  };
  let tab;
  try {
    tab = SpreadsheetApp.openById(id).getSheets()[0];
  } catch (err) {
    return fail('Could not open the Team ID List: ' + errorText_(err));
  }
  if (tab.getLastRow() === 0) {
    tab.getRange(1, 1, 1, TEAM_LIST_HEADERS.length).setValues([TEAM_LIST_HEADERS]).setFontWeight('bold');
    tab.getRange('A:H').setNumberFormat('@');
    tab.setFrozenRows(1);
    return fail('Header written. Enter the teams (' + TEAM_LIST_HEADERS.join(', ') + '), then press SETUP again.', 'warn');
  }

  const range = tab.getDataRange();
  const data = range.getValues().map(function (line) { return line.map(cellText_); });
  const shown = range.getDisplayValues();
  const headerProblem = teamListHeaderProblem_(data);
  if (headerProblem) return fail(headerProblem);

  const counts = {};
  const byLevel = {};
  LEVELS.forEach(function (level) { counts[level] = 0; byLevel[level] = []; });
  const seen = {};
  const errors = [];
  const reformatted = {};
  let total = 0;
  let slots = 0;
  for (let r = 1; r < data.length; r++) {
    const line = r + 1;
    if (data[r].every(function (cell) { return cell === ''; })) continue;
    // A team has something besides its TEAM ID and CATEGORY. A row of those two alone is a
    // slot kept for a team not yet registered: not a team, and not checked.
    if (data[r].slice(2, TEAM_LIST_HEADERS.length).every(function (cell) { return cell === ''; })) {
      slots += 1;
      continue;
    }
    const team = data[r][0];
    const category = data[r][1];
    const disguised = [0, 1].filter(function (c) { return shown[r][c].trim() !== data[r][c]; });
    if (disguised.length) {
      disguised.forEach(function (c) {
        errors.push('row ' + line + ': ' + TEAM_LIST_HEADERS[c] + ' shows "' + shown[r][c].trim() + '" but its value is "'
          + data[r][c] + '"; re-enter it as Plain text');
      });
      continue;
    }
    for (let c = 2; c < TEAM_LIST_HEADERS.length; c++) {
      if (shown[r][c] !== undefined && shown[r][c].trim() !== data[r][c]) reformatted[TEAM_LIST_HEADERS[c]] = true;
    }
    const m = TEAM_ID_PATTERN.exec(team);
    const level = LEVELS.filter(function (name) { return name.toLowerCase() === category.toLowerCase(); })[0];
    if (!team) errors.push('row ' + line + ': TEAM ID missing');
    else if (!m) errors.push('row ' + line + ': TEAM ID "' + team + '" must be ' + TEAM_ID_RULE);
    if (!level) errors.push('row ' + line + ': CATEGORY "' + category + '" is not Explorer/Creator/Innovator/Master');
    if (!m || !level) continue;
    const key = m[1] + ':' + Number(m[2]);
    if (seen[key]) {
      errors.push('row ' + line + ': TEAM ID "' + team + '" is the same team as row ' + seen[key]);
      continue;
    }
    seen[key] = line;
    counts[level] += 1;
    byLevel[level].push(team);
    total += 1;
  }
  if (errors.length) {
    return fail(errors.slice(0, 3).join('; ') + (errors.length > 3 ? ' (+' + (errors.length - 3) + ' more)' : '') + '.');
  }
  const slotText = slots ? ' ' + slots + (slots === 1 ? ' row has' : ' rows have') + ' no STATE, CODE, SCHOOL or STU: '
    + 'not counted as ' + (slots === 1 ? 'a team' : 'teams') + '.' : '';
  if (!total) return fail('No teams under the header.' + slotText + ' A team needs at least one of '
    + TEAM_LIST_HEADERS.slice(2).join(', ') + '.');
  const changed = Object.keys(reformatted);
  const note = changed.length ? ' Column ' + changed.join(', ') + ' has cells that display differently from their '
    + 'values; Result shows the values.' : '';
  setStatus_(sheet, TEAM_LIST_ROW, 'Format OK: ' + total + ' teams.' + slotText + ' Waiting for the backend…', 'info');
  // The record's copy of the list (CONTEST_METADATA): each Category's Team IDs, as written.
  const teams = {};
  LEVELS.forEach(function (level) { teams[level] = byLevel[level].join(' '); });
  return { counts: counts, total: total, note: note, slotText: slotText, teams: teams };
}

/** '' when row 1 is exactly TEAM_LIST_HEADERS from column A (any case); otherwise what is wrong. */
function teamListHeaderProblem_(data) {
  const header = data[0];
  let width = 0;
  header.forEach(function (cell, c) {
    if (cell || data.some(function (line) { return line[c] !== ''; })) width = c + 1;
  });
  const got = header.slice(0, width);
  const same = got.length === TEAM_LIST_HEADERS.length && got.every(function (cell, i) {
    return cell.toLowerCase() === TEAM_LIST_HEADERS[i].toLowerCase();
  });
  if (same) return '';
  return 'Row 1 must have exactly these columns, in this order: ' + TEAM_LIST_HEADERS.join(' | ') + '. Found: '
    + (got.length ? got.map(function (cell, i) { return cell || '(column ' + String.fromCharCode(65 + i % 26) + ': no header)'; })
      .join(' | ') : 'nothing') + '.';
}

// ---------------------------------------------------------------------------------------
// Category files

/**
 * A Category file before the backend writes to it: no Scores tab, or exactly 'Scores - <Level>'
 * with the v2 header; its timezone set to this file's. True, or false after reporting why.
 */
function prepareCategory_(sheet, row, level, id, zone) {
  try {
    const ss = SpreadsheetApp.openById(id);
    const expected = 'Scores - ' + level;
    const tabs = ss.getSheets().filter(function (s) { return /^Scores\b/.test(s.getName()); });
    if (tabs.length > 1 || (tabs.length === 1 && tabs[0].getName() !== expected)) {
      throw new Error('Conflict: the file has tab ' + tabs.map(function (s) { return '"' + s.getName() + '"'; }).join(', ')
        + '; only "' + expected + '" or no Scores tab is allowed.');
    }
    if (tabs.length && tabs[0].getLastRow() > 0) {
      const header = tabs[0].getRange(1, 1, 1, SCORES_HEADERS.length).getDisplayValues()[0];
      const at = SCORES_HEADERS.filter(function (label, i) { return header[i].trim() !== label; })[0];
      if (at !== undefined) throw new Error('Tab "' + expected + '" has a different header ("' + at + '" expected).');
    }
    if (ss.getSpreadsheetTimeZone() !== zone) ss.setSpreadsheetTimeZone(zone);
    setStatus_(sheet, row, 'File OK.', 'info');
    return true;
  } catch (err) {
    setStatus_(sheet, row, errorText_(err), 'error');
    return false;
  }
}

/** The contest record the backend reads, on this spreadsheet, out of sight. */
function writeContestRecord_(ss, value) {
  const found = ss.getDeveloperMetadata().filter(function (item) { return item.getKey() === CONTEST_METADATA; });
  if (found.length) {
    found[0].setValue(value);
    found.slice(1).forEach(function (item) { item.remove(); });
  } else {
    ss.addDeveloperMetadata(CONTEST_METADATA, value, SpreadsheetApp.DeveloperMetadataVisibility.DOCUMENT);
  }
}

// The Rehearsal's photo: a 1x1 PNG padded to 600 bytes, so the backend logs it as 1 KB.
const REHEARSAL_PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAACCHRFWHRDb21tZW50AENvbnRlc3'
  + 'QgU2V0dXAgUmVoZWFyc2FsIHBob3RvOiBwcm92ZXMgdGhlIGJhY2tlbmQgY2FuIHNhdmUgcGhvdG9zIGluIHRoZSBQaG90by'
  + 'BGb2xkZXIuIENvbnRlc3QgU2V0dXAgUmVoZWFyc2FsIHBob3RvOiBwcm92ZXMgdGhlIGJhY2tlbmQgY2FuIHNhdmUgcGhvdG'
  + '9zIGluIHRoZSBQaG90byBGb2xkZXIuIENvbnRlc3QgU2V0dXAgUmVoZWFyc2FsIHBob3RvOiBwcm92ZXMgdGhlIGJhY2tlbm'
  + 'QgY2FuIHNhdmUgcGhvdG9zIGluIHRoZSBQaG90byBGb2xkZXIuIENvbnRlc3QgU2V0dXAgUmVoZWFyc2FsIHBob3RvOiBwcm'
  + '92ZXMgdGhlIGJhY2tlbmQgY2FuIHNhdmUgcGhvdG9zIGluIHRoZSBQaG90byBGb2xkZXIuIENvbnRlc3QgU2V0dXAgUmVoZW'
  + 'Fyc2FsIHBob3RvOiBwcm92ZXMgdGhlIGJhY2tlbmQgY2FuIHNhdmUgcGhvdG9zIGluIHRoZSBQaG90byBGb2xkZXIuIENvbn'
  + 'Rlc3QgU2V0dXAgUmVoZWFyc2FsIHBob3RvOiBwcm92ZXMgdGhlIGJhY2tlbmQgY2FuIHNhdmUgcGhvdG9zIGluIHRoZSBQaG'
  + '9065dWHAAAAAtJREFUeNpjZGAAAAAGAAIwgdAvAAAAAElFTkSuQmCC';

/**
 * One Category with teams: a Submission Rehearsal with no Round and a tiny photo (Ranking
 * never ranks it), its row and photo checked as the user, then Ranking and Result rebuilt.
 */
function rehearse_(setupId, level, categoryId, photosId) {
  const submissionId = 'contest-setup-' + Utilities.getUuid();
  const posted = callBackend_(null, {
    setupId: setupId, level: level, submissionId: submissionId, photoBase64: REHEARSAL_PHOTO,
    deviceId: 'contest-setup', judge: 'Contest Setup', team: TEST_TEAM, round: '', totalScore: 0,
    missionTime: '', tryCount: '', scores: {}, userAgent: 'Contest Setup ' + VERSION_LABEL
  });
  if (!posted.ok) throw new Error('The backend could not write Scores: ' + (posted.error || 'unknown error'));
  if (posted.duplicate) throw new Error('The backend could not write Scores: answered as a duplicate.');
  checkRehearsalPhoto_(SpreadsheetApp.openById(categoryId), level, posted.row, submissionId, photosId);
  const outcome = rebuildRanking_(setupId, level);
  if (!outcome.ok) throw new Error('Ranking/Result rebuild failed: ' + backendReadError_(outcome.message));
}

function checkRehearsalPhoto_(ss, level, row, submissionId, photosId) {
  const fail = function (text) { return new Error('Photo check failed: ' + text); };
  const tabName = 'Scores - ' + level;
  const tab = ss.getSheetByName(tabName);
  if (!tab || !(Number(row) >= 2)) throw fail('could not find the Rehearsal row ' + row + ' in "' + tabName + '".');
  const values = tab.getRange(Number(row), 1, 1, SCORES_HEADERS.length).getDisplayValues()[0];
  if (String(values[SCORES_HEADERS.indexOf('Submission ID')]).trim() !== submissionId) {
    throw fail('row ' + row + ' of "' + tabName + '" is not this Rehearsal\'s.');
  }
  const url = String(values[SCORES_HEADERS.indexOf('Photo URL')]).trim();
  const m = /\/d\/([A-Za-z0-9_-]+)/.exec(url) || /[?&]id=([A-Za-z0-9_-]+)/.exec(url);
  if (!m) throw fail('the backend saved no photo for the Rehearsal.');
  let file;
  try {
    file = DriveApp.getFileById(m[1]);
  } catch (err) {
    throw fail('could not open the Rehearsal photo (' + url + '): ' + errorText_(err));
  }
  if (!isInFolder_(file, photosId)) throw fail('the Rehearsal photo (' + url + ') is not in the Photo Folder.');
}

// ---------------------------------------------------------------------------------------
// The scoring link

/**
 * B20 and its title. C19 says "stopped while writing" until the last step, and the date of the
 * link is forgotten until the new link is in: a run cut short leaves nothing to hand out.
 */
function writeLink_(sheet, contest, link, zone) {
  const props = PropertiesService.getDocumentProperties();
  props.deleteProperty(LINKS_DATE_KEY);
  setStatusAt_(sheet, LINKS_TITLE_ROW, STATUS_COLUMN, LINK_INCOMPLETE, 'error');
  sheet.getRange(LINKS_TITLE_ROW, 1).setValue(LINKS_TITLE);
  sheet.getRange(LINK_ROW, VALUE_COLUMN).clearContent()
    .setRichTextValue(SpreadsheetApp.newRichTextValue().setText(link).setLinkUrl(link).build())
    .setFontColor(LINK_COLOR).setFontLine('underline');
  SpreadsheetApp.flush();
  props.setProperty(LINKS_DATE_KEY, contest.date);
  sheet.getRange(LINKS_NAME_ROW, 1).setValue(contest.name);
  sheet.getRange(LINKS_TITLE_ROW, 1).setValue(LINKS_TITLE + ' for ' + contest.date);
  setStatusAt_(sheet, LINKS_TITLE_ROW, STATUS_COLUMN, 'Generated ' + setupTime_(zone) + '. Valid on ' + contest.date
    + ' only, for every Track and Category.', 'ok');
  sheet.getRange(LINKS_TITLE_ROW, STATUS_COLUMN).setBackground(null);
}

/**
 * C19 after a run that made no new link: a link cut short stays marked; none yet says to press
 * SETUP; otherwise the link shown is kept, and when this run already recorded another date the
 * backend has read, C19 says that link is now refused.
 */
function linkNotMade_(sheet, contest, recorded, zone) {
  const status = cellText_(sheet.getRange(LINKS_TITLE_ROW, STATUS_COLUMN).getValue());
  if (status.indexOf(LINK_INCOMPLETE) === 0) return;
  const made = PropertiesService.getDocumentProperties().getProperty(LINKS_DATE_KEY);
  if (!made || !cellText_(sheet.getRange(LINK_ROW, VALUE_COLUMN).getValue())) {
    setStatusAt_(sheet, LINKS_TITLE_ROW, STATUS_COLUMN, LINKS_PENDING, 'info');
    return;
  }
  const moved = recorded && contest && contest.date !== made;
  setStatusAt_(sheet, LINKS_TITLE_ROW, STATUS_COLUMN, 'SETUP made no new link (' + setupTime_(zone) + '). '
    + (moved ? 'The link below is for ' + made + ', but the contest is now set to ' + contest.date
      + ': tablets with it may be refused. Press SETUP again.'
      : 'The link below is still the one for ' + made + '.'), moved ? 'error' : 'warn');
  sheet.getRange(LINKS_TITLE_ROW, STATUS_COLUMN).setBackground(null);
}

/** C4 when B4 holds a valid date other than the one the link was made for. */
function showDateWarning_(sheet, edited) {
  const cell = sheet.getRange(DATE_ROW, STATUS_COLUMN);
  const current = cellText_(cell.getValue());
  const marker = 'Competition Date changed';
  if (edited || current.indexOf(marker) === 0) cell.clearContent().setFontColor(null).setBackground(null);
  else if (current) return;
  const date = normalizeDate_(cellText_(sheet.getRange(DATE_ROW, VALUE_COLUMN).getDisplayValue()));
  const made = PropertiesService.getDocumentProperties().getProperty(LINKS_DATE_KEY);
  if (date && made && date !== made) {
    setStatus_(sheet, DATE_ROW, marker + ': the scoring link below is for ' + made + '. Press SETUP to create the link for '
      + date + '.', 'warn');
  }
}

// ---------------------------------------------------------------------------------------
// Backend

/** GET with `params`, or POST `payload` as JSON; Setup's key on both. The parsed JSON reply. */
function callBackend_(params, payload) {
  if (params) params = Object.assign({ setupKey: SETUP_KEY }, params);
  const query = params ? '?' + Object.keys(params).map(function (key) {
    return encodeURIComponent(key) + '=' + encodeURIComponent(params[key]);
  }).join('&') : '';
  const options = { muteHttpExceptions: true, followRedirects: true };
  if (payload) {
    options.method = 'post';
    options.contentType = 'text/plain';
    options.payload = JSON.stringify(Object.assign({ key: BACKEND_KEY, setupKey: SETUP_KEY }, payload));
  }
  const res = UrlFetchApp.fetch(BACKEND_URL + query, options);
  try {
    return JSON.parse(res.getContentText());
  } catch (err) {
    return { ok: false, error: 'reply is not JSON (HTTP ' + res.getResponseCode() + ')' };
  }
}

/** The ranking page says "Ranking updated", or "Ranking failed" with the reason. */
function rebuildRanking_(setupId, level) {
  const url = BACKEND_URL + '?action=ranking&setupKey=' + encodeURIComponent(SETUP_KEY)
    + '&setupId=' + encodeURIComponent(setupId) + '&level=' + encodeURIComponent(level);
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
  const page = res.getContentText()
    .replace(/\\x3c|\\u003c/gi, '<').replace(/\\x3e|\\u003e/gi, '>')
    .replace(/\\x26|\\u0026/gi, '&').replace(/\\x22|\\u0022/gi, '"').replace(/\\x27|\\u0027/gi, "'")
    .replace(/\\+(?=[<>"'\/&])/g, '');
  if (page.indexOf('Ranking updated') !== -1) return { ok: true };
  const reason = /Ranking failed<\/strong>\s*<p[^>]*>([\s\S]*?)<\/p>/.exec(page);
  return { ok: false, message: reason ? reason[1].trim() : 'could not read the result page (HTTP ' + res.getResponseCode() + ')' };
}

/** What to say when the backend's GET Config failed. */
function backendReadError_(error) {
  const text = String(error || 'no reply').replace(/^Error:\s*/, '');
  return /permission|do not have access|not found|cannot open|could not be found/i.test(text)
    ? text + ' Share the Contest Folder with ' + BACKEND_ACCOUNT + ' as Editor, then press SETUP again.'
    : text;
}

// ---------------------------------------------------------------------------------------
// Helpers

function errorText_(err) {
  return err && err.message ? err.message : String(err);
}

function cellText_(value) {
  return String(value === null || value === undefined ? '' : value).trim();
}

function pad2_(value) {
  return ('0' + value).slice(-2);
}

/** 'd/M/yyyy' to 'dd/MM/yyyy', or '' when it is not a real date. */
function normalizeDate_(text) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (!m) return '';
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return '';
  return pad2_(day) + '/' + pad2_(month) + '/' + year;
}

/** 'H:mm' or 'HH:mm:ss' to 'HH:mm:ss', or '' when it is not a time of day. */
function normalizeTime_(text) {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (!m) return '';
  const h = Number(m[1]);
  const min = Number(m[2]);
  const s = Number(m[3] || 0);
  if (h > 23 || min > 59 || s > 59) return '';
  return pad2_(h) + ':' + pad2_(min) + ':' + pad2_(s);
}

/** 'dd/MM/yyyy' to 'yyyy-MM-dd', which sorts by date in Drive. */
function isoDate_(date) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(date);
  return m ? m[3] + '-' + m[2] + '-' + m[1] : date;
}

function setupTime_(zone) {
  return Utilities.formatDate(new Date(), zone, 'dd/MM/yyyy HH:mm:ss') + ' (' + zone + ')';
}

function writeRunSummary_(sheet, text, kind) {
  sheet.getRange(SUMMARY_ROW, SUMMARY_COLUMN).setWrap(true);
  setStatusAt_(sheet, SUMMARY_ROW, SUMMARY_COLUMN, text, kind);
}

function writeLastSuccess_(sheet, zone) {
  sheet.getRange(LAST_SUCCESS_ROW, SUMMARY_COLUMN).setNumberFormat('@')
    .setValue('Last successful SETUP: ' + setupTime_(zone)).setWrap(true).setFontColor(STATUS_STYLES.ok.color)
    .setBackground(null);
}

function clearStatuses_(sheet) {
  sheet.getRange(NAME_ROW, STATUS_COLUMN, END_ROW - NAME_ROW + 1, 1).clearContent().setFontColor(null).setBackground(null);
  sheet.getRange(FOLDER_ROW, STATUS_COLUMN).clearContent().setFontColor(null).setBackground(null);
  sheet.getRange(TEAM_LIST_ROW, STATUS_COLUMN, PHOTO_ROW - TEAM_LIST_ROW + 1, 1).clearContent().setFontColor(null)
    .setBackground(null);
}

function setStatus_(sheet, row, text, kind) {
  setStatusAt_(sheet, row, STATUS_COLUMN, text, kind);
}

function setStatusAt_(sheet, row, column, text, kind) {
  const style = STATUS_STYLES[kind] || STATUS_STYLES.info;
  sheet.getRange(row, column).setValue(String(text).trim()).setFontColor(style.color).setBackground(style.background);
  SpreadsheetApp.flush();
}
