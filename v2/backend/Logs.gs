// Scoresheet v2 backend: the log workbook and its dashboard.
// One file of the AppScript project: the file list and what to fill in are in Code.gs.

const LOG_SHEET_PREFIX = 'Logs - ';
// Everything not tied to one Category: Config loads (one per contest), Ranking requests
// without a Category, and runs refused before their Category was known.
const LOG_SHEET_OTHER = 'Logs - Contest';

/**
 * The dashboard sits on top of the log rows in the one Logs tab, so the header is no
 * longer row 1. Above the rows rather than beside them on purpose: appendRow() looks at
 * the last used row of the whole sheet, and a block off to the right would push the first
 * log rows down past it. Everything that reads or writes the log derives its position
 * from these, and the tab is frozen through the header so the dashboard stays on screen
 * while the log scrolls underneath it.
 */
const LOG_DASHBOARD_ROWS = 15;
const LOG_HEADER_ROW = LOG_DASHBOARD_ROWS + 2;   // one blank row between the two
const LOG_FIRST_DATA_ROW = LOG_HEADER_ROW + 1;
// #14 A3: a log tab whose header was checked within the hour is appended to without a read.
const LOG_CHECKED_PREFIX = 'logChecked:';
// Photos are created one Drive file at a time, and file creation is the quota that could
// bite. Storage is not: this counts files, not megabytes.
const PHOTO_QUOTA_PER_DAY = 1500;
/**
 * Column order of the system Logs tab for monitoring performance and usage.
 *
 * Total is what the judge waited. It splits into Wait, the time this run spent queued
 * behind other runs on the script lock, and Work, the time it held the lock itself. Only
 * Work says how many runs a minute the deployment can take; Total mixes in the queue and
 * would read worse the busier things get, which is the opposite of what it has to measure.
 */
const HEADERS_LOGS = [
  'Timestamp', 'Action', 'Level', 'Judge', 'Team',
  'Total (s)', 'Wait (s)', 'Work (s)', 'Photo Size (KB)',
  'Status', 'Submission ID', 'Error / Notes'
];

/** A number the sheet can chart, or a blank cell when the step did not happen. */
function logNumber_(value) {
  return value === undefined || value === null || value === '' ? '' : Number(value);
}

/** Which tab in the log workbook this entry belongs on: its Category's, or the contest tab. */
function logSheetName_(entry) {
  const level = levelTitle_(entry.level);
  return level ? LOG_SHEET_PREFIX + level : LOG_SHEET_OTHER;
}

/**
 * Returns one level's tab in the log workbook, creating it when missing. A tab left over
 * from an older column order is renamed rather than appended to: the two orders cannot
 * share one sheet, and charting a column that means two different things is worse than
 * losing the old rows.
 */
function ensureLogSheet_(logSs, name) {
  let sheet = logSs.getSheetByName(name);
  const cache = CacheService.getScriptCache();
  const checkedKey = LOG_CHECKED_PREFIX + name;

  if (sheet) {
    // #14 A3: the header is read once an hour per tab, not on every logged run.
    if (cache.get(checkedKey)) return sheet;
    const header = sheet.getRange(LOG_HEADER_ROW, 1, 1, HEADERS_LOGS.length).getValues()[0].join('|');
    if (header === HEADERS_LOGS.join('|')) {
      formatLogTimeColumn_(sheet);
      cache.put(checkedKey, '1', SCHEMA_CACHE_TTL);
      return sheet;
    }

    const stamp = Utilities.formatDate(new Date(), logSs.getSpreadsheetTimeZone(), 'yyyy-MM-dd HHmm');
    sheet.setName(name + ' (old ' + stamp + ')');
  }

  sheet = logSs.insertSheet(name);
  sheet.getRange(LOG_HEADER_ROW, 1, 1, HEADERS_LOGS.length)
    .setValues([HEADERS_LOGS])
    .setFontWeight('bold');

  const widths = [160, 90, 100, 140, 160, 90, 90, 90, 130, 100, 220, 260];
  widths.forEach(function (width, i) {
    sheet.setColumnWidth(i + 1, width);
  });

  buildLogDashboard_(sheet);
  formatLogTimeColumn_(sheet);
  cache.put(checkedKey, '1', SCHEMA_CACHE_TTL);
  return sheet;
}

/**
 * The log rows' time column, formatted as a whole once the tab is checked, so a logged run
 * no longer reads its row back and formats that one cell (two Sheets calls per execution).
 * appendRow may still show a new Date in the file's default date-time format; the value,
 * which the dashboard formulas read, is the same either way.
 */
function formatLogTimeColumn_(sheet) {
  sheet.getRange(LOG_FIRST_DATA_ROW, 1, Math.max(sheet.getMaxRows() - LOG_HEADER_ROW, 1), 1)
    .setNumberFormat('yyyy-MM-dd HH:mm:ss');
}

/**
 * Records system usage metrics into the log workbook for live monitoring.
 *
 * Call this outside the script lock. It opens a second spreadsheet and writes to it, so
 * holding the lock across it would add that whole round trip to the one section every
 * submit queues behind - and the durations it records would then be measuring its own cost.
 */
function logActivity_(entry) {
  try {
    if (!entry) return;
    const sheet = ensureLogSheet_(SpreadsheetApp.openById(LOG_SHEET_ID), logSheetName_(entry));

    sheet.appendRow([
      new Date(),
      entry.action || 'Submit',
      levelTitle_(entry.level) || '',
      entry.judge || '',
      entry.team || '',
      logNumber_(entry.total),
      logNumber_(entry.wait),
      logNumber_(entry.work),
      entry.photoSizeKb !== undefined ? Number(entry.photoSizeKb) : 0,
      entry.status || 'OK',
      entry.submissionId || '',
      entry.error || ''
    ]);
  } catch (err) {
    // Non-blocking: failure in logging must never disrupt normal scoring
    console.error('System log error:', err);
  }
}

/**
 * Sheets parses a formula in the file's own locale. A file set to Vietnam - or Germany, or
 * France - separates arguments with ';' and reads ',' as a decimal point, so US-style
 * formulas written into it come back as #ERROR! in every single cell.
 *
 * Asking the file which separator it takes beats keeping a table of locales: write one
 * formula whose answer is known and read it back. A ';' file makes the probe either a
 * parse error or SUM(1.1), and neither of those is 2, so both land on the right answer.
 */
function argumentSeparator_(probe) {
  probe.setFormula('=SUM(1,1)');
  SpreadsheetApp.flush();
  const separator = probe.getValue() === 2 ? ',' : ';';
  probe.clearContent();

  return separator;
}

/**
 * Writes the dashboard that sits above the log rows in the Logs tab: a read-only block of
 * formulas over the rows underneath it, rebuilt in place and holding no data of its own.
 *
 * Only the numbers that map to a limit that actually exists are here. There is no daily
 * quota on web app executions, so nothing counts seconds against a budget; what does bind
 * is Drive file creation, and how long each run holds the script lock.
 *
 * The formulas read A18:A downward rather than whole columns, which keeps the dashboard's
 * own labels out of its own totals - text sorts above every number in a comparison, so a
 * whole-column FILTER would sweep these rows into the throughput figures.
 *
 * Which day they report on comes from B2, so any past day can be read without editing a
 * formula. The log rows themselves are never trimmed, so every day the event ran is still
 * down there to be looked at.
 */
function buildLogDashboard_(sheet) {
  const sep = argumentSeparator_(sheet.getRange(1, 26));  // Z1: clear of the layout below
  const first = LOG_FIRST_DATA_ROW;
  const col = (letter) => letter + first + ':' + letter;

  // Blank falls back to today rather than to 1899: an empty cell is zero to a date
  // comparison, and every dashboard number would read as the whole event so far.
  const day = 'IF($B$2=""' + sep + 'TODAY()' + sep + '$B$2)';
  // Both ends of the day now. '>=TODAY()' on its own was open-ended and only ever read as
  // one day because no row can be stamped in the future - which stops being true the
  // moment the day being asked about is not the last one.
  const onDay = col('A') + sep + '">="&' + day + sep + col('A') + sep + '"<"&' + day + '+1';
  const inDay = col('A') + '>=' + day + sep + col('A') + '<' + day + '+1';

  // Row numbers are referenced by the derived formulas below, so this layout is fixed.
  // Decimals are written as fractions on purpose: '0.95' is a parse error wherever ','
  // is the decimal point, while 95/100 reads the same in every locale.
  const rows = [
    [sheet.getName(), '', 'Dashboard above, log rows from ' + first
      + ' down. Rebuild with buildMonitorSheets().'],
    ['Show date', '=TODAY()',
      'Pick any past date here. Rebuilding the dashboard sets it back to today.'],
    ['ON DATE', 'Value', 'Watch'],
    ['Submissions',
      '=COUNTIFS(' + col('B') + sep + '"Submit"' + sep + col('J') + sep + '"OK"' + sep + onDay + ')',
      'Runs that reached the sheet, retries excluded'],
    ['Config loads', '=COUNTIFS(' + col('B') + sep + '"Config"' + sep + onDay + ')',
      'Metadata reads - no lock taken and no Drive file created'],
    ['Retries (duplicate)',
      '=COUNTIFS(' + col('B') + sep + '"Submit"' + sep + col('J') + sep + '"DUPLICATE"' + sep + onDay + ')',
      'Extra executions from replies the client lost'],
    ['Retry rate', '=IFERROR(B6/(B4+B6)' + sep + '0)', 'Over 10% - look at the venue network'],
    ['Errors', '=COUNTIFS(' + col('J') + sep + '"ERROR"' + sep + onDay + ')',
      'Any row below is worth reading'],
    ['Photos created', '=COUNTIFS(' + col('I') + sep + '">0"' + sep + onDay + ')',
      'One Drive file each - the only cap this app spends per day'],
    ['Quota used', '=IFERROR(B9/' + PHOTO_QUOTA_PER_DAY + sep + '0)',
      'Of ' + PHOTO_QUOTA_PER_DAY + '/day on Workspace; 250 on a consumer account'],
    ['Upload size (MB)', '=ROUND(SUMIFS(' + col('I') + sep + onDay + ')/1024' + sep + '1)',
      'Reference only - storage is not the limit'],
    ['p95 Work (s)',
      '=IFERROR(PERCENTILE(FILTER(' + col('H') + sep + col('B') + '="Submit"' + sep
        + col('J') + '="OK"' + sep + inDay + ')' + sep + '95/100)' + sep + '0)',
      'Time spent holding the script lock - photos upload before it is taken'],
    ['Capacity (submits/min)', '=IFERROR(60/B12' + sep + '0)',
      'For the whole deployment, every contest and Category'],
    ['Burst headroom (judges)', '=IFERROR(INT(30/B12)+1' + sep + '0)',
      'Submitting at once before one hits the 30s lock timeout'],
    ['Longest lock wait (s)',
      '=IFERROR(MAX(FILTER(' + col('G') + sep + inDay + '))' + sep + '0)',
      'Approaching 30 means the next judge gets refused']
  ];

  sheet.getRange(1, 1, LOG_DASHBOARD_ROWS, 3).clearContent();
  sheet.getRange(1, 1, rows.length, 3).setValues(rows);

  sheet.getRange('A1').setFontWeight('bold').setFontSize(13);
  sheet.getRange('A2').setFontWeight('bold');
  sheet.getRange('A3:C3').setFontWeight('bold');
  sheet.getRange('B4:B15').setHorizontalAlignment('right');
  sheet.getRange('C1:C15').setFontColor('#64748b');

  // Boxed because it is the one cell here meant to be typed in; everything else is output.
  // The pattern is written in the API's own tokens, which do not follow the file's locale.
  //
  // The date rule is what puts a calendar on a double click, which is the point of it. It
  // warns rather than refuses: refusing would also refuse the '=TODAY()' this very function
  // writes on the next rebuild, and a warning triangle already says enough.
  sheet.getRange('B2')
    .setNumberFormat('yyyy-mm-dd')
    .setHorizontalAlignment('right')
    .setFontWeight('bold')
    .setBackground('#fffbeb')
    .setBorder(true, true, true, true, false, false, '#d97706',
      SpreadsheetApp.BorderStyle.SOLID)
    .setDataValidation(
      SpreadsheetApp.newDataValidation()
        .requireDate()
        .setAllowInvalid(true)
        .setHelpText('Pick the day to report on. Clear the cell to fall back to today.')
        .build()
    );

  // Column C is narrow because the log's Level column shares it; the hints spill into the
  // empty cells to their right, which is why nothing else is written in D:L up here.
  const formats = ['0', '0', '0', '0.0%', '0', '0', '0.0%', '0.0', '0.00', '0.0', '0', '0.00'];
  formats.forEach(function (format, i) {
    sheet.getRange(i + 4, 2).setNumberFormat(format);
  });

  sheet.setFrozenRows(LOG_HEADER_ROW);

  // Amber says look, red says act. Only the four numbers that can warn before a failure.
  const amber = { background: '#fef7e0', color: '#b45309' };
  const red = { background: '#fce8e6', color: '#b91c1c' };
  // Sheets applies the first rule that matches, so each red threshold has to be listed
  // ahead of its amber one - the other way round, amber would swallow every red value.
  sheet.setConditionalFormatRules([
    threshold_(sheet.getRange('B8'), 1, red),
    threshold_(sheet.getRange('B7'), 0.1, amber),
    threshold_(sheet.getRange('B10'), 0.8, red),
    threshold_(sheet.getRange('B10'), 0.5, amber),
    threshold_(sheet.getRange('B15'), 20, red),
    threshold_(sheet.getRange('B15'), 10, amber)
  ]);

  return sheet;
}

function threshold_(range, atLeast, style) {
  return SpreadsheetApp.newConditionalFormatRule()
    .whenNumberGreaterThanOrEqualTo(atLeast)
    .setBackground(style.background)
    .setFontColor(style.color)
    .setRanges([range])
    .build();
}


/**
 * Creates or rebuilds the four Category tabs in the log workbook. Safe to re-run: the
 * dashboard block holds formulas only. Run from the editor's function dropdown.
 */
function buildMonitorSheets() {
  const logSs = SpreadsheetApp.openById(LOG_SHEET_ID);
  LEVEL_ORDER.forEach(function (level) {
    buildLogDashboard_(ensureLogSheet_(logSs, LOG_SHEET_PREFIX + level));
  });
}
