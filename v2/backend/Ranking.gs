// Scoresheet v2 backend: Rebuild Ranking and the Ranking and Result tabs.
// One file of the AppScript project: the file list and what to fill in are in Code.gs.

/**
 * Ranking layout, five rows of preamble and then the table:
 *
 *   1  Last Updated at ...            2  Click here to update Ranking
 *   3  (blank, and the tab's one guaranteed-empty cell)
 *   4  group row:   Overall Result | Round 1 | Round 2
 *   5  header row:  Team ID, then each block's own column names
 *   6+ one row per team, best placed first
 *
 * Each of the first two rows carries one thing, in column A, with the whole width to spill
 * across. They used to share row 1 and had to be spaced apart by hand so neither clipped
 * the other; a row each costs nothing and ends that arithmetic.
 *
 * Overall Result comes first because it is the answer. Round 1 and Round 2 are the working
 * behind it, and a reader who wants only the standings should not have to cross ten columns
 * of it to arrive. The two round blocks keep their order, separated by a blank column each,
 * so the three blocks read as three.
 *
 * Every column is written by a rebuild, Normalized included. It was left alone for as
 * long as nothing here defined what normalising meant; Base Top Score defines it, so the
 * column stopped being somebody else's.
 */
const RANKING_SHEET_PREFIX = 'Ranking - ';
// The Result tab: the same standings, flat, with the roster details that a results
// announcement needs and the two round blocks that only a judge needs left off. Built by
// reading the Ranking tab back rather than by working the placings out again, so the two
// can never disagree about who came where.
const RESULT_SHEET_PREFIX = 'Result - ';
// Joined on Team ID, from the contest's Team ID List. A column the list does not carry comes
// out blank rather than stopping the rebuild.
const RESULT_TEAM_DATA_COLUMNS = ['State', 'Code', 'School', 'Stu1', 'Stu2', 'Stu3'];
const RESULT_COLUMNS = ['Rank', 'Team ID', 'Category']
  .concat(RESULT_TEAM_DATA_COLUMNS)
  .concat(['Best Score', 'Variation', 'Try', 'Time']);
// Row 1 is the rebuild time, as on the Ranking tab; row 2 is blank; the table starts on row 3.
const RESULT_UPDATED_ROW = 1;
const RESULT_HEADER_ROW = 3;
const RESULT_FIRST_DATA_ROW = RESULT_HEADER_ROW + 1;
// Named, because the offset below is found by looking this exact string up in the list. A
// rename that touched only one of the two would leave indexOf at -1, and -1 does not throw:
// it quietly writes the column one to the left of Raw Score.
const RANKING_NORMALIZED_LABEL = 'Normalized';
// Try before Time, the order rulebook 10.3 breaks a tie in and the order the Overall
// Result block below already reads in. The two blocks describe the same pair of numbers, so
// a judge glancing from a round across to Overall should not have to swap them over in
// their head. Everything downstream is addressed by these names rather than by position -
// see the offsets below - so this line is where the layout is decided.
const RANKING_ROUND_COLUMNS = [
  'Submission', 'Raw Score', RANKING_NORMALIZED_LABEL, 'Try', 'Time'
];
const RANKING_OVERALL_GROUP = 'Overall Result';
// Rank, then which round earned it, then rulebook 10.3 in its own order: Best Score, then
// Variation, then Try, then Time. Reading left to right is reading the tiebreak - where two
// teams draw level, the next column along is the one that separated them.
//
// Try and Time lose their "of Best Round" suffix here because Best Round is sitting two
// columns to the left; inside this block there is no other round to mean.
const RANKING_OVERALL_COLUMNS = [
  'Rank', 'Best Round', 'Best Score', 'Variation', 'Try', 'Time'
];
const RANKING_LINK_LABEL = 'Click here to update Ranking';
const RANKING_UPDATED_LABEL = 'Last Updated at ';
const RANKING_UPDATED_FORMAT = 'HH:mm:ss dd/MM/yyyy';

// Rows, top to bottom. Row 3 stays empty by design and is the one cell on the tab that can
// be borrowed for a moment without asking what is in it - see the separator probe.
const RANKING_UPDATED_ROW = 1;
const RANKING_LINK_ROW = 2;
const RANKING_BLANK_ROW = 3;
const RANKING_GROUP_ROW = 4;
const RANKING_HEADER_ROW = 5;
const RANKING_FIRST_DATA_ROW = 6;

// Columns, left to right: A, then three blocks with a blank column between them.
const RANKING_OVERALL_COLUMN = 2;
const RANKING_OVERALL_END = RANKING_OVERALL_COLUMN + RANKING_OVERALL_COLUMNS.length - 1;
const RANKING_SPACER1_COLUMN = RANKING_OVERALL_END + 1;
const RANKING_ROUND1_COLUMN = RANKING_SPACER1_COLUMN + 1;
const RANKING_SPACER2_COLUMN = RANKING_ROUND1_COLUMN + RANKING_ROUND_COLUMNS.length;
const RANKING_ROUND2_COLUMN = RANKING_SPACER2_COLUMN + 1;
const RANKING_LAST_COLUMN = RANKING_ROUND2_COLUMN + RANKING_ROUND_COLUMNS.length - 1;
// The blank columns are a gap, not a column, so they are the one width nothing measures.
const RANKING_SPACER_WIDTH = 24;
// Right of the rebuild time, on the same row, far enough that neither clips the other.
// Where Round 1 starts is geometry, not meaning.
const RANKING_INVALID_COLUMN = RANKING_ROUND1_COLUMN;
const RANKING_INVALID_NOTE = 'A submission is ranked only if it landed between Round 1 Time and '
  + 'End Time of Contest Setup, on any day. Both ends count as inside. Submission Rehearsal is never ranked.';
// Must match TEST_TEAM in script.js: it is what the app writes into the Team column, and
// the two sides have to agree on the spelling for the exemption below to mean anything.
const RANKING_TEST_TEAM = 'Submission Rehearsal';
// The top five is read off Raw Score, the column the app actually produces. Normalized
// Score beside it is derived from that same five, so ranking on it would be circular.
const RANKING_SCORE_OFFSET = RANKING_ROUND_COLUMNS.indexOf('Raw Score');
// Rulebook 10.2: Normalized Score = (Raw Score / Base Top Score) x 1000. A run level with
// the average of its round's top five reads 1000.0, and everything else reads against that.
//
// One decimal at this scale is what two were at a scale of 100, and the shown value is also
// the compared one - see rankTeams_. Carrying more precision than the tab displays would
// mean two teams reading 1000.0 taking different places for a difference nobody can see,
// and it would keep the tiebreakers in 10.3 from ever being reached.
//
// One exception: a level with no Round 2 score at all is a one-round contest, and its Round 1
// Normalized is the Raw Score itself (see writeNormalizedColumn_).
const RANKING_NORMALIZED_SCALE = 1000;
const RANKING_NORMALIZED_DIGITS = '0.0';
const RANKING_TIE_DECIMALS = (RANKING_NORMALIZED_DIGITS.split('.')[1] || '').length;
const RANKING_NORMALIZED_OFFSET = RANKING_ROUND_COLUMNS.indexOf(RANKING_NORMALIZED_LABEL);
// Every column of the Overall Result block, addressed by the name it carries in the header
// so the two can never drift apart. All six come off the pair of Normalized values, which
// sit on one scale by construction - each already measured against its own round's top five
// - and that is the whole reason a team's two rounds can be compared to each other at all.
const RANKING_RANK_COLUMN = overallColumn_('Rank');
const RANKING_BEST_ROUND_COLUMN = overallColumn_('Best Round');
const RANKING_BEST_SCORE_COLUMN = overallColumn_('Best Score');
const RANKING_VARIATION_COLUMN = overallColumn_('Variation');
const RANKING_BEST_TIME_COLUMN = overallColumn_('Time');
const RANKING_BEST_TRY_COLUMN = overallColumn_('Try');
// Variation runs the opposite direction to every other number on this tab: low is steady.
// Time and Try are copied off whichever round produced the Best Score, not off the better
// time and the better try picked separately, which would describe a run nobody made.
const RANKING_TIME_OFFSET = RANKING_ROUND_COLUMNS.indexOf('Time');
const RANKING_TRY_OFFSET = RANKING_ROUND_COLUMNS.indexOf('Try');
// Stands in for a Try or a Time the tab does not have, and only inside the Best Round
// tiebreak. Larger than any count of tries and any time in hundredths that a real run
// could produce, so a figure nobody recorded loses its criterion rather than winning it
// on a zero - the reading Variation already takes two paragraphs down.
const RANKING_TIEBREAK_LAST = 999999999;
// Whole numbers, all three of them: a count of submissions, a score summed from missions
// that are worth whole points each, and a count of tries. Named and set outright, because a
// column nobody formats keeps the format some earlier layout left on it.
const RANKING_INTEGER_DIGITS = '0';
const RANKING_INTEGER_OFFSETS = [
  RANKING_ROUND_COLUMNS.indexOf('Submission'), RANKING_SCORE_OFFSET, RANKING_TRY_OFFSET
];
const RANKING_TOP_COUNT = 5;
const RANKING_TOP_BACKGROUND = '#e6f4ea';
// Base Top Score: the mean of those top five, written into the group row directly above the
// Raw Score column of its own round.
const RANKING_BASE_NOTE = 'Base Top Score: the average of the top '
  + RANKING_TOP_COUNT + ' Raw Scores in this round (all available scores if fewer). '
  + 'Equal scores are highlighted from top to bottom, up to that limit. '
  + 'When Round 2 has no scores, Round 1 Normalized is the Raw Score and this base is not used.';

/**
 * A column of the Overall Result block, by its header name.
 *
 * Loud on the spot, because the quiet failure is worse than a broken load: indexOf answers
 * -1 for a name that is not there, -1 does not throw, and the block start minus one is the
 * Team ID column - a whole column of formulas written over the roster. A name that is not
 * in the list is a typo in this file, and the first execution should say so.
 */
function overallColumn_(label) {
  const at = RANKING_OVERALL_COLUMNS.indexOf(label);
  if (at === -1) throw new Error('Ranking: no Overall column named "' + label + '".');
  return RANKING_OVERALL_COLUMN + at;
}

/**
 * Rebuilds one Category's Ranking and Result tabs on request and answers with a page a person
 * can read: the thing clicking this is a browser tab, not the scoresheet.
 */
function handleRankingRequest_(params, startTime) {
  let setupId = '';
  let level = '';
  try {
    const target = rankingRequest_(params || {});
    setupId = target.setupId;
    level = target.level;
    const sheet = buildRankingSheet_(loadContest_(setupId, false), level);
    const seconds = secondsSince_(startTime);
    logActivity_({ action: 'Ranking', setupId: setupId, level: level, total: seconds, status: 'OK' });
    return rankingPage_('Rebuilt "' + sheet.getName() + '" in ' + seconds + ' s.', true);
  } catch (err) {
    logActivity_({ action: 'Ranking', setupId: setupId, level: level, total: secondsSince_(startTime),
      status: 'ERROR', error: String(err) });
    return rankingPage_(String(err), false);
  }
}

const RANKING_LINK_INVALID = 'This Ranking link is not valid. Ask the contest organiser to refresh it.';

/**
 * Which contest and Category a Rebuild Ranking request is for: { setupId, level }. Never a
 * link token, so it works on any day.
 *
 *   - Setup's way in: SETUP_KEY, setupId and level.
 *   - The link on a Ranking tab: setupId, level, SHARED_KEY and sig, the Ranking signature over
 *     "<setupId>:<level>" (rankingLinkUrl_), which only this backend can make.
 */
function rankingRequest_(p) {
  const level = levelTitle_(p.level);
  if (SETUP_KEY && p.setupKey) {
    const target = resolveRequest_(p);
    if (!level) throw new Error('Missing level.');
    return { setupId: target.setupId, level: level };
  }
  if (p.key !== SHARED_KEY) throw new Error('Wrong or missing key.');
  const setupId = rawSheetId_(p.setupId);
  if (!setupId || !level || !p.sig) throw new Error(RANKING_LINK_INVALID);
  if (!XxteaToken.checkSignature('ranking', setupId + ':' + level, p.sig)) throw new Error(RANKING_LINK_INVALID);
  return { setupId: setupId, level: level };
}

/** The Rebuild Ranking link of one Category of a contest. Throws when the secret is not set. */
function rankingLinkUrl_(setupId, level) {
  return WEB_APP_URL + '?action=ranking&key=' + encodeURIComponent(SHARED_KEY)
    + '&setupId=' + encodeURIComponent(setupId) + '&level=' + encodeURIComponent(level)
    + '&sig=' + encodeURIComponent(XxteaToken.signature('ranking', setupId + ':' + level));
}

function rankingPage_(message, ok) {
  const colour = ok ? '#15803d' : '#b91c1c';

  return HtmlService.createHtmlOutput(
    '<div style="font:16px/1.5 system-ui,sans-serif;padding:24px;color:' + colour + '">'
    + '<strong>' + (ok ? 'Ranking updated' : 'Ranking failed') + '</strong>'
    + '<p style="color:#334155">' + message.replace(/[<>&]/g, ' ') + '</p>'
    + '<p style="color:#64748b;font-size:14px">Close this tab and go back to the Sheet.</p>'
    + '</div>'
  );
}

/**
 * One row per team of this Category (Team ID List order, then the standings), one block of
 * five columns per round, in a 'Ranking - <Category>' tab beside the Scores tab it is built
 * from; then the Result tab. Rebuilt on demand. Normalized is a formula against the Base Top
 * Score, so it follows a hand-edited Raw Score without waiting for the next rebuild.
 */
function buildRankingSheet_(contest, levelTitle) {
  const ss = SpreadsheetApp.openById(contest.categories[levelTitle]);
  const scores = ss.getSheetByName(SCORE_SHEET_PREFIX + levelTitle);
  if (!scores) throw new Error('No "' + SCORE_SHEET_PREFIX + levelTitle + '" tab in this file.');
  // Before anything is written: it needs the token secret, and a missing one stops here.
  const rankingUrl = rankingLinkUrl_(contest.setupId, levelTitle);

  const tally = readLatestRuns_(scores, contest, contest.zone);
  // Exactly the Team ID List's teams of this Category: a team with no run yet still gets its
  // row, and nothing else gets one.
  const teams = contest.teams.filter(function (entry) { return entry[1] === levelTitle; })
    .map(function (entry) { return entry[0]; });
  const name = RANKING_SHEET_PREFIX + levelTitle;
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);

  ensureRankingLayout_(sheet);
  writeRankingHeaders_(sheet);
  // A3 is the blank row: the one cell guaranteed to have nothing to put back.
  const sep = argumentSeparator_(sheet.getRange(RANKING_BLANK_ROW, 1));

  // Written twice by design: the standings are formulas, read back once evaluated, and the
  // second pass puts the same rows down in the order that read produced.
  writeRankingRows_(sheet, teams, tally.runs, sep);
  applyTopScores_(sheet, sep);
  const order = rankRankingRows_(sheet, teams.length);
  writeRankingRows_(sheet, order.map(function (entry) { return teams[entry.at]; }), tally.runs, sep);
  writeRankPlaces_(sheet, order);

  autoSizeRankingColumns_(sheet);
  writeRankingLink_(sheet, rankingUrl);
  writeInvalidNotice_(sheet, tally);
  // Last, so the stamp means "this tab was rebuilt" and not "a rebuild was attempted".
  writeUpdatedStamp_(sheet, RANKING_UPDATED_ROW);

  const result = buildResultSheet_(ss, sheet, levelTitle, teams.length, contest.teamListId);
  orderCompetitionTabs_(ss, scores, sheet, result);
  return sheet;
}

/** Scores, Ranking, Result, in that order along the bottom of the window. Checked before it is done. */
function orderCompetitionTabs_(ss, scores, ranking, result) {
  const wanted = [scores, ranking, result];
  const names = ss.getSheets().map(function (sheet) { return sheet.getName(); });
  if (wanted.every(function (sheet, i) { return names[i] === sheet.getName(); })) return;
  const before = ss.getActiveSheet();
  wanted.forEach(function (sheet, i) {
    ss.setActiveSheet(sheet);
    ss.moveActiveSheet(i + 1);
  });
  if (before) ss.setActiveSheet(before);
}

/**
 * "Result - <Category>": the standings in one flat table, in the order the Ranking tab put
 * them, with each team's details from the Team ID List beside them. Read off the Ranking tab,
 * not worked out again, so the two can never name two different champions. Values, not
 * formulas: a record of what the standings said when it was made.
 */
function buildResultSheet_(ss, ranking, levelTitle, rows, teamListId) {
  const name = RESULT_SHEET_PREFIX + levelTitle;
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);

  sheet.clear();
  sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getMaxColumns()).clearNote();
  sheet.getRange(RESULT_HEADER_ROW, 1, 1, RESULT_COLUMNS.length)
    .setValues([RESULT_COLUMNS])
    .setFontWeight('bold');
  sheet.setFrozenRows(RESULT_HEADER_ROW);

  if (rows) {
    // The Ranking tab was written by this same execution and half of it is formulas.
    SpreadsheetApp.flush();
    const standings = ranking.getRange(RANKING_FIRST_DATA_ROW, 1, rows, RANKING_OVERALL_END).getValues();
    const details = readTeamData_(teamListTab_(teamListId), levelTitle);
    const blank = RESULT_TEAM_DATA_COLUMNS.map(function () { return ''; });

    const values = standings.map(function (row) {
      const team = cellText_(row[0]);
      return [row[RANKING_RANK_COLUMN - 1], team, levelTitle]
        .concat(details[teamKey_(team)] || blank)
        .concat([
          row[RANKING_BEST_SCORE_COLUMN - 1],
          row[RANKING_VARIATION_COLUMN - 1],
          row[RANKING_BEST_TRY_COLUMN - 1],
          row[RANKING_BEST_TIME_COLUMN - 1]
        ]);
    });

    // Text format before the values: a Code of "007" written into a General cell is 7.
    ['Team ID'].concat(RESULT_TEAM_DATA_COLUMNS).concat(['Time']).forEach(function (label) {
      sheet.getRange(RESULT_FIRST_DATA_ROW, resultColumn_(label), rows, 1).setNumberFormat('@');
    });
    sheet.getRange(RESULT_FIRST_DATA_ROW, 1, rows, RESULT_COLUMNS.length).setValues(values);
    sheet.getRange(RESULT_FIRST_DATA_ROW, resultColumn_('Rank'), rows, 1).setNumberFormat(RANKING_INTEGER_DIGITS);
    sheet.getRange(RESULT_FIRST_DATA_ROW, resultColumn_('Try'), rows, 1).setNumberFormat(RANKING_INTEGER_DIGITS);
    ['Best Score', 'Variation'].forEach(function (label) {
      sheet.getRange(RESULT_FIRST_DATA_ROW, resultColumn_(label), rows, 1).setNumberFormat(RANKING_NORMALIZED_DIGITS);
    });
  }

  sheet.autoResizeColumns(1, RESULT_COLUMNS.length);
  writeUpdatedStamp_(sheet, RESULT_UPDATED_ROW);
  return sheet;
}

/** A column of the Result tab, by name. Loud for the same reason overallColumn_ is. */
function resultColumn_(label) {
  const at = RESULT_COLUMNS.indexOf(label);
  if (at === -1) throw new Error('Result: no column named "' + label + '".');
  return at + 1;
}

/**
 * A Team ID as a join key, upper-cased. The Scores tab and the Team ID List are written apart, and a
 * lone difference of case between them would blank the roster half of every result row
 * without anything anywhere saying why.
 */
function teamKey_(value) {
  return cellText_(value).toUpperCase();
}

/**
 * The Team ID List tab, keyed by Team ID.
 *
 * Optional at every step. No tab, no Team ID column on it, or a column named something this
 * does not recognise, and those cells come out blank. That tab is kept by hand and is not
 * what the competition runs on; refusing to publish a result because a school name is
 * missing would be the wrong trade during an event. Which tab this is was settled by
 * resolveTeamDataSheet_, which is where a URL that names nothing real is reported.
 *
 * Headers and the tab name are matched without regard to case or spacing, for the same
 * reason: they are typed by a person, not written by this script - "TEAM ID" and "Team ID"
 * are the same column.
 *
 * One tab holds every category, so a Team ID could in principle appear twice under two of
 * them. A row carrying this file's own Category wins; a row under any other is kept only as
 * a fallback, so a Category column spelt in some way this cannot read narrows nothing and
 * the join is never worse than matching on Team ID alone.
 */
function readTeamData_(sheet, levelTitle) {
  if (!sheet) return {};

  const data = sheet.getDataRange().getValues();
  if (data.length < 2) return {};

  const header = data[0].map(function (value) { return cellText_(value).toLowerCase(); });
  const columnOf = function (names) {
    for (let i = 0; i < names.length; i++) {
      const at = header.indexOf(names[i].toLowerCase());
      if (at !== -1) return at;
    }
    return -1;
  };

  const teamAt = columnOf(['Team ID', 'Team', 'Team Name']);
  if (teamAt === -1) return {};

  const wanted = RESULT_TEAM_DATA_COLUMNS.map(function (label) { return columnOf([label]); });
  const categoryAt = columnOf(['Category', 'Level']);
  const level = cellText_(levelTitle).toUpperCase();

  const own = {};
  const other = {};

  for (let r = 1; r < data.length; r++) {
    const key = teamKey_(data[r][teamAt]);
    if (!key) continue;
    const details = wanted.map(function (at) {
      return at === -1 ? '' : cellText_(data[r][at]);
    });
    // A row with no details is a slot, not a team (Contest Setup skips it the same way): it
    // must not blank the details of the team's own row further down.
    if (details.every(function (value) { return value === ''; })) continue;

    const mine = categoryAt === -1 || !level
      || cellText_(data[r][categoryAt]).toUpperCase() === level;
    const into = mine ? own : other;

    // First row for an ID wins within its half. A duplicate under one category is a fault
    // on that tab, and picking the later one over the earlier would not make it less so.
    if (!into[key]) into[key] = details;
  }

  Object.keys(other).forEach(function (key) {
    if (!own[key]) own[key] = other[key];
  });

  return own;
}

/**
 * When a tab was last rebuilt, in column A of the row given.
 *
 * Text, and deliberately not a Date carrying the wording in its number format. Sheets only
 * spills TEXT into the empty cells beside it - a number or a date too wide for its column
 * renders as ###### instead - and this stamp is about 220px against a 100px column. Writing
 * it as a string is what buys it the same overflow the link gets out of A1.
 *
 * The cost is that the cell no longer holds a sortable moment, which nothing here wanted:
 * this is a banner, not data. Formatting against the file's timezone rather than the
 * script's keeps it honest, since the two need not agree.
 *
 * NOW() would be wrong for a different reason - it re-evaluates on every open and would
 * report a rebuild that never happened.
 */
function writeUpdatedStamp_(sheet, row) {
  const when = Utilities.formatDate(
    new Date(), sheet.getParent().getSpreadsheetTimeZone(), RANKING_UPDATED_FORMAT
  );

  // Plain-text format first, so a tab rebuilt by the previous version - which left a date
  // format on this cell - does not try to read the string back as a date.
  sheet.getRange(row, 1)
    .setNumberFormat('@')
    .setValue(RANKING_UPDATED_LABEL + when)
    .setHorizontalAlignment('left')
    .setFontColor('#5f6368')
    .setFontStyle('italic');
}

/** Column number to letter: a custom formula is handed to Sheets as text, not as a Range. */
function columnLetter_(column) {
  let letter = '';
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) {
    letter = String.fromCharCode(65 + (n - 1) % 26) + letter;
  }
  return letter;
}

/**
 * The top five Raw Scores of each round: light green behind them, and their mean written
 * into the header cell above them as the Base Top Score.
 *
 * Both are formulas rather than values written during a rebuild. Between two rebuilds the
 * numbers here get edited by hand, and a painted cell - or a stored average - would still
 * be describing the run that used to be there.
 *
 * Average exactly five values, or all numeric scores if fewer exist. Equal values still
 * occupy separate places. For highlighting, row order breaks a tie: count equal scores
 * from the first data row through this row, in addition to all strictly higher scores.
 * This selects the same five values without colouring extra rows tied at the cutoff.
 */
function applyTopScores_(sheet, sep) {
  const first = RANKING_FIRST_DATA_ROW;
  const height = Math.max(sheet.getMaxRows() - first + 1, 1);

  const rules = [RANKING_ROUND1_COLUMN, RANKING_ROUND2_COLUMN].map(function (round) {
    const column = round + RANKING_SCORE_OFFSET;
    const at = columnLetter_(column);
    const cell = at + first;
    const down = '$' + at + '$' + first + ':$' + at;
    const through = '$' + at + '$' + first + ':' + cell;
    const scores = at + first + ':' + at;

    // Ask LARGE for positions 1..N, preserving duplicates but never exceeding five.
    // With no numeric scores, IFERROR leaves the base blank. Zero is a valid score.
    const positions = 'SEQUENCE(MIN(' + RANKING_TOP_COUNT + sep + 'COUNT(' + scores + ')))';
    sheet.getRange(RANKING_GROUP_ROW, column)
      .setFormula('=IFERROR(AVERAGE(ARRAYFORMULA(LARGE(' + scores + sep + positions
        + ')))' + sep + '"")')
      .setNumberFormat('0.00')
      .setNote(RANKING_BASE_NOTE);

    return SpreadsheetApp.newConditionalFormatRule()
      // The end of "through" follows this row; the beginning stays fixed at the first.
      // Exclude empty cells explicitly so they cannot take a place when the score is zero.
      .whenFormulaSatisfied('=AND(ISNUMBER(' + cell + ')' + sep + 'COUNTIF(' + down + sep
        + '">"&' + cell + ')+COUNTIFS(' + through + sep + '"="&' + cell + sep
        + through + sep + '"<>")<='
        + RANKING_TOP_COUNT + ')')
      .setBackground(RANKING_TOP_BACKGROUND)
      .setRanges([sheet.getRange(first, column, height, 1)])
      .build();
  });

  sheet.setConditionalFormatRules(rules);
}

/**
 * The last run each team made in each round, how many they made, and how many submissions
 * were thrown out for landing outside the contest schedule.
 *
 * Latest is decided by the timestamp in column A rather than by position, so a Scores tab
 * somebody sorted by hand still reports the right run; position only breaks ties.
 *
 * Columns are found by header name, not by number. This tab has been widened twice already
 * and reading it by position is how a migration turns into wrong standings.
 *
 * An off-schedule submission is dropped before it is counted, so the Submission column
 * counts what was ranked rather than what was sent. The two numbers differ, and the cell on
 * row 1 is where the difference is reported.
 */
function readLatestRuns_(sheet, contest, zone) {
  const data = sheet.getDataRange().getValues();
  const runs = {};
  const tally = { runs: runs, invalid: 0, checked: 0 };
  if (data.length < 2) return tally;

  const schedule = rankingSchedule_(contest);

  const header = data[0].map(function (value) { return cellText_(value); });
  const columnOf = function (names) {
    for (let i = 0; i < names.length; i++) {
      const at = header.indexOf(names[i]);
      if (at !== -1) return at;
    }
    return -1;
  };

  const teamAt = columnOf(['Team ID', 'Team']);
  const roundAt = columnOf(['Round']);
  const scoreAt = columnOf(['Score']);
  const stampAt = columnOf(['Submission Time']);
  const missionAt = columnOf(['Time']);
  const tryAt = columnOf(['Try']);

  if (teamAt === -1 || roundAt === -1) {
    throw new Error('The Scores tab needs a Team and a Round column to rank by.');
  }

  for (let r = 1; r < data.length; r++) {
    const team = cellText_(data[r][teamAt]);
    const round = cellText_(data[r][roundAt]);
    // A run with no round belongs in neither block - a test sent before Round 1 opened.
    if (!team || !round) continue;

    const when = stampAt === -1 ? null : data[r][stampAt];

    // No timestamp column at all means there is nothing to check against, and the whole
    // schedule quietly stands down rather than voiding every row on the tab.
    if (stampAt !== -1) {
      tally.checked += 1;
      if (!onSchedule_(when, team, schedule, zone)) {
        tally.invalid += 1;
        continue;
      }
    }

    const key = team + '\t' + round;
    const entry = runs[key] || (runs[key] = { count: 0, stamp: -1, order: -1 });
    entry.count += 1;

    const stamp = Object.prototype.toString.call(when) === '[object Date]' ? when.getTime() : 0;
    if (stamp < entry.stamp || (stamp === entry.stamp && r < entry.order)) continue;

    entry.stamp = stamp;
    entry.order = r;
    entry.score = scoreAt === -1 ? '' : Number(data[r][scoreAt]) || 0;
    entry.mission = missionAt === -1 ? '' : cellText_(data[r][missionAt]);
    entry.tries = tryCount_(tryAt === -1 ? '' : data[r][tryAt]);
  }

  return tally;
}

/**
 * A try count as a number.
 *
 * Mission Time beside it stays text - "1:23.45" is not a number and must not become one -
 * but Try is a count, and left as text it sits left-aligned beside the numbers and ignores
 * the integer format on its column. Anything that will not read as a number is handed back
 * untouched rather than turned into a 0 that looks like a real answer.
 */
function tryCount_(value) {
  const text = cellText_(value);
  return text !== '' && isFinite(Number(text)) ? Number(text) : text;
}

/**
 * The one window a submission must land in to count, every day of the contest: Round 1 Time
 * to End Time of Contest Setup. Not one window per round (judges submit late, or in a batch),
 * and no day: a contest of several days ranks every day's runs, the latest of each team and
 * round winning, so a Category file is never reused for another contest.
 */
function rankingSchedule_(contest) {
  return {
    open: parseConfigClock_(contest.round1),
    close: parseConfigClock_(contest.end)
  };
}

/**
 * Whether one submission is allowed to count.
 *
 * The round it belongs to does not come into it: which round a run was is the judge's
 * declaration, not something to be inferred from the clock. Both ends of the window are
 * inside it, because being lenient at a boundary costs less than dropping a real score.
 *
 * A test run always passes, matching what the app allows. It exists to prove the pipeline
 * works, which is worth doing before Round 1 opens and after End Time has passed, and it is
 * never ranked either way - ranking rows come from the Team ID List, and no Team ID can be this
 * name.
 */
function onSchedule_(when, team, schedule, zone) {
  if (Object.prototype.toString.call(when) !== '[object Date]') return false;

  if (team === RANKING_TEST_TEAM) return true;

  // Read through the file's timezone, the same one the date was read through. getHours()
  // would answer in the script's zone, and the two need not be the same zone.
  const at = parseConfigClock_(Utilities.formatDate(when, zone, 'HH:mm:ss'));

  if (schedule.open !== null && at < schedule.open) return false;
  if (schedule.close !== null && at > schedule.close) return false;
  return true;
}

/** 'HH:mm' or 'HH:mm:ss' to seconds since midnight. null when it is neither. */
function parseConfigClock_(text) {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(text || '').trim());
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3] || 0);
  if (hours > 23 || minutes > 59 || seconds > 59) return null;

  return hours * 3600 + minutes * 60 + seconds;
}

/**
 * How many submissions the schedule threw out, on row 1 where the rebuild link is.
 *
 * Red and bold only when the number is not zero: a count that changes nothing should not
 * look like a warning, and a count that does should not have to be hunted for.
 */
function writeInvalidNotice_(sheet, tally) {
  const bad = tally.invalid;
  const text = 'Invalid submissions: ' + bad + ' of ' + tally.checked
    + (bad ? ' (outside Round 1 Time to End Time, not ranked)' : '');

  sheet.getRange(RANKING_UPDATED_ROW, RANKING_INVALID_COLUMN)
    .setNumberFormat('@')
    .setValue(text)
    .setHorizontalAlignment('left')
    .setFontWeight(bad ? 'bold' : 'normal')
    .setFontStyle(bad ? 'normal' : 'italic')
    .setFontColor(bad ? '#b3261e' : '#5f6368')
    .setNote(RANKING_INVALID_NOTE);
}

/**
 * A tab left over from an older layout is cleared rather than migrated.
 *
 * Everything on this tab is written by the rebuild below - values, formulas, formats and
 * notes alike - so a wipe loses nothing that the next few lines do not put back. Migrating
 * would mean moving three column blocks and three rows, in an order that depends on which
 * previous layout it happens to be, to arrive at precisely what a clear and a rebuild give
 * for free.
 *
 * Recognised by comparing the whole header row against the one this version writes, rather
 * than by a single marker cell. A marker only catches the changes that happen to move it:
 * the block heading stayed "Overall Result" through a rewrite of every column beneath it,
 * and a tab that had already been rebuilt once would have kept the old columns for good.
 * Conditional formatting survives a clear(), which is why applyTopScores_ replaces the whole
 * rule set rather than adding to it.
 */
function ensureRankingLayout_(sheet) {
  const want = rankingHeaderLabels_();
  // A tab too small to hold this layout cannot be this layout, and asking for the range
  // would throw rather than answer.
  const roomy = sheet.getMaxColumns() >= want.length && sheet.getMaxRows() >= RANKING_HEADER_ROW;
  const have = roomy ? sheet.getRange(RANKING_HEADER_ROW, 1, 1, want.length).getValues()[0] : [];

  if (!roomy || want.some(function (label, i) { return cellText_(have[i]) !== label; })) {
    sheet.clear();
  }

  // Notes go on every rebuild, not only on a layout change. clear() takes content and
  // formatting and leaves notes precisely where they were, so a note written by an older
  // layout outlives both the value it described and the wipe meant to remove it. It also
  // outlives the marker above - one rebuild sets that, and from then on the check passes
  // and the stale notes are never reached - which is why this cannot sit behind it.
  //
  // The notes this version wants are written back a few lines below, so what a reader hovers
  // over is always what this version had to say.
  sheet.getRange(1, 1, sheet.getMaxRows(), sheet.getMaxColumns()).clearNote();

  // The two preamble rows go back at the end of the rebuild, and they have to be gone while
  // the columns are being sized. Each holds one long line meant to spill across the empty
  // cells beside it; left in place, they would set the width of column A instead.
  sheet.getRange(RANKING_UPDATED_ROW, 1,
      RANKING_LINK_ROW - RANKING_UPDATED_ROW + 1, sheet.getMaxColumns())
    .clearContent();
}

/**
 * The rebuild link, written as rich text rather than a HYPERLINK formula: a formula is
 * parsed in the file's own locale and would need the argument separator probed first,
 * which is a round trip and a write for something that never changes.
 *
 * The key is in the URL, and it is not a secret - submit.js ships it to every browser that
 * opens the scoresheet. It is here to keep the endpoint from being fired by accident, not
 * to keep anyone out.
 */
function writeRankingLink_(sheet, url) {
  // The file's own ID and its Ranking signature, not a link token: Rebuild Ranking works on
  // any day. See rankingLinkUrl_ and rankingRequestSheet_.
  sheet.getRange(RANKING_LINK_ROW, 1).setRichTextValue(
    SpreadsheetApp.newRichTextValue().setText(RANKING_LINK_LABEL).setLinkUrl(url).build()
  );
}

/**
 * The header row as one array, built once and used twice: written here, and compared
 * against the tab by ensureRankingLayout_ to decide whether the tab is still this layout.
 * One source means a column added to either block is a rebuild the next run does by itself.
 */
function rankingHeaderLabels_() {
  const labels = new Array(RANKING_LAST_COLUMN).fill('');
  labels[0] = 'Team ID';
  RANKING_OVERALL_COLUMNS.forEach(function (label, i) {
    labels[RANKING_OVERALL_COLUMN - 1 + i] = label;
  });
  RANKING_ROUND_COLUMNS.forEach(function (label, i) {
    labels[RANKING_ROUND1_COLUMN - 1 + i] = label;
    labels[RANKING_ROUND2_COLUMN - 1 + i] = label;
  });
  return labels;
}

function writeRankingHeaders_(sheet) {
  const width = RANKING_LAST_COLUMN;
  if (sheet.getMaxColumns() < width) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), width - sheet.getMaxColumns());
  }

  // A block is named on the column it starts at and nowhere else, so the group row reads as
  // three headings over three stretches rather than as a row of repeated words.
  const group = new Array(width).fill('');
  group[RANKING_OVERALL_COLUMN - 1] = RANKING_OVERALL_GROUP;
  group[RANKING_ROUND1_COLUMN - 1] = 'Round 1';
  group[RANKING_ROUND2_COLUMN - 1] = 'Round 2';

  sheet.getRange(RANKING_GROUP_ROW, 1, 2, width)
    .setValues([group, rankingHeaderLabels_()])
    .setFontWeight('bold');
  // Through the header row, so the two preamble rows and both headings stay on screen while
  // the standings scroll. The blank row is inside that and is what separates the two.
  sheet.setFrozenRows(RANKING_HEADER_ROW);

}

/**
 * Column widths, fitted to what is in them.
 *
 * Every width on the tab is set here and nowhere else. A column keeps its width through a
 * clear(), so a column this never names goes on wearing whatever size an earlier layout
 * gave it - which is how the old "Time of Best Round" left two round columns at 140px.
 *
 * Run after the table is written and before the two preamble rows are. Auto-fit measures
 * every cell in a column, and those rows hold one long line each: with them in place,
 * column A comes out as wide as "Click here to update Ranking" and the whole point of a
 * line that spills is lost.
 *
 * The blank columns are set by hand afterwards, because auto-fitting an empty column gives
 * it a default width and being narrow is the only thing they do.
 */
function autoSizeRankingColumns_(sheet) {
  sheet.autoResizeColumns(1, RANKING_OVERALL_END);
  sheet.autoResizeColumns(RANKING_ROUND1_COLUMN, RANKING_ROUND_COLUMNS.length);
  sheet.autoResizeColumns(RANKING_ROUND2_COLUMN, RANKING_ROUND_COLUMNS.length);

  sheet.setColumnWidth(RANKING_SPACER1_COLUMN, RANKING_SPACER_WIDTH);
  sheet.setColumnWidth(RANKING_SPACER2_COLUMN, RANKING_SPACER_WIDTH);
}

function writeRankingRows_(sheet, teams, runs, sep) {
  const height = Math.max(sheet.getLastRow() - RANKING_HEADER_ROW, teams.length, 0);
  const needed = RANKING_HEADER_ROW + height;
  if (height > 0 && sheet.getMaxRows() < needed) {
    sheet.insertRowsAfter(sheet.getMaxRows(), needed - sheet.getMaxRows());
  }

  // One block per round, all five columns of it. This used to skip Normalized, back
  // when that column held a formula nobody here had written; it holds one written below now.
  if (height > 0) {
    sheet.getRange(RANKING_FIRST_DATA_ROW, 1, height, 1).clearContent();
    sheet.getRange(RANKING_FIRST_DATA_ROW, RANKING_OVERALL_COLUMN, height,
      RANKING_OVERALL_COLUMNS.length).clearContent();
    [RANKING_ROUND1_COLUMN, RANKING_ROUND2_COLUMN].forEach(function (column) {
      sheet.getRange(RANKING_FIRST_DATA_ROW, column, height, RANKING_ROUND_COLUMNS.length)
        .clearContent();
    });
  }

  if (!teams.length) return;

  sheet.getRange(RANKING_FIRST_DATA_ROW, 1, teams.length, 1)
    .setValues(teams.map(function (team) { return [team]; }));

  [['1', RANKING_ROUND1_COLUMN], ['2', RANKING_ROUND2_COLUMN]].forEach(function (round) {
    // Laid out by column name, not by counting places along the block. Two writes fixed
    // at offsets 0-1 and 3-4 were this same layout said a second time in arithmetic, and
    // the two sayings could disagree: moving Try ahead of Time in RANKING_ROUND_COLUMNS
    // would move the header and leave the values where they were, filing every round's
    // mission time under Try.
    //
    // Normalized goes out blank and picks up its formula from writeNormalizedColumn_
    // below, which is what lets the whole block go in as one write.
    const rows = teams.map(function (team) {
      const entry = runs[team + '\t' + round[0]] || {};
      const byLabel = {
        'Submission': entry.count,
        'Raw Score': entry.score,
        'Try': entry.tries,
        'Time': entry.mission
      };
      return RANKING_ROUND_COLUMNS.map(function (label) {
        return byLabel[label] === undefined ? '' : byLabel[label];
      });
    });

    sheet.getRange(RANKING_FIRST_DATA_ROW, round[1], teams.length,
      RANKING_ROUND_COLUMNS.length).setValues(rows);

    // Time is deliberately not among these: it is the judge's own "1:23.45" and a number
    // format is how that turns into something else.
    RANKING_INTEGER_OFFSETS.forEach(function (offset) {
      sheet.getRange(RANKING_FIRST_DATA_ROW, round[1] + offset, teams.length, 1)
        .setNumberFormat(RANKING_INTEGER_DIGITS);
    });

    writeNormalizedColumn_(sheet, round[1], teams.length, sep);
  });

  writeOverallColumns_(sheet, teams.length, sep);
}

/**
 * The six Overall Result columns, all read off the same pair of Normalized values.
 *
 * Best Score is the better of the two. Variation is how far apart they were - the same
 * pair, asked how steady rather than how high. Best Round names the round that won, and
 * Time and Try are lifted off it, so the block describes one actual run of one team. Rank
 * is not here - it needs all six of these settled first, and rankRankingRows_ reads them
 * back once Sheets has worked them out.
 *
 * They are comparable across rounds because each side is already a ratio against its own
 * round's top five, so a hard Round 2 does not quietly outrank an easy Round 1, and a gap
 * between the rounds means the team moved rather than the course.
 *
 * The COUNT guards differ on purpose, and that is the whole design here. Best Score needs
 * one run: a team that ran only Round 1 is judged on Round 1, which MAX gives for free, and
 * only a team that never went out has no best score - =0 rather than an empty MAX, which
 * would read 0 and rank them below the worst real run. Consistency needs both: with one
 * round missing ABS would return that round's own score, and a team that has run once would
 * show up as wildly inconsistent for no reason but the schedule. So =2, and blank until the
 * second run lands.
 *
 * Which round won is asked the way the rulebook asks it, one criterion at a time and in
 * order:
 *
 *   a round the team never ran cannot win it,
 *   then the higher score,
 *   then the fewer Tries,
 *   then the faster Time,
 *   then Round 1.
 *
 * Two rounds that read the same on the tab have to be treated as the same, so the scores
 * are rounded to the decimal the column displays before they are compared. At full
 * precision the two sides are ratios against different Base Top Scores and would hardly
 * ever land on one number, so every criterion under this one would go unread and a tie a
 * judge can see on the screen would be settled by a difference nobody can. That is the
 * reading rankingNumber_ already takes for Rank, and the two must not disagree.
 *
 * A round the team did not run is kept out by COUNT rather than by comparing scores. N()
 * reads an empty Normalized cell as 0, which is fine for a comparison of scores and wrong
 * for everything under it: a team that ran Round 2 alone and scored 0 there would tie
 * itself 0 to 0, and then win the Try criterion with the no tries it never took.
 *
 * Best Time and Best Try read the Best Round cell rather than working the winner out a
 * second time. There is one answer to which round it was and three columns that need it,
 * and a row naming Round 1 beside Round 2's time would be a run that never happened.
 */
function writeOverallColumns_(sheet, rows, sep) {
  const first = columnLetter_(RANKING_ROUND1_COLUMN + RANKING_NORMALIZED_OFFSET);
  const second = columnLetter_(RANKING_ROUND2_COLUMN + RANKING_NORMALIZED_OFFSET);
  const time1 = columnLetter_(RANKING_ROUND1_COLUMN + RANKING_TIME_OFFSET);
  const time2 = columnLetter_(RANKING_ROUND2_COLUMN + RANKING_TIME_OFFSET);
  const try1 = columnLetter_(RANKING_ROUND1_COLUMN + RANKING_TRY_OFFSET);
  const try2 = columnLetter_(RANKING_ROUND2_COLUMN + RANKING_TRY_OFFSET);
  const won = columnLetter_(RANKING_BEST_ROUND_COLUMN);
  const bestRound = [];
  const best = [];
  const gap = [];
  const bestTime = [];
  const bestTry = [];

  for (let i = 0; i < rows; i++) {
    const row = RANKING_FIRST_DATA_ROW + i;
    const a = first + row;
    const b = second + row;
    const pair = a + sep + b;
    const ran = 'COUNT(' + pair + ')';

    const shownA = 'ROUND(' + a + sep + RANKING_TIE_DECIMALS + ')';
    const shownB = 'ROUND(' + b + sep + RANKING_TIE_DECIMALS + ')';
    const tryA = rankingTryFormula_(try1 + row, sep);
    const tryB = rankingTryFormula_(try2 + row, sep);
    const timeA = missionTimeFormula_(time1 + row, sep);
    const timeB = missionTimeFormula_(time2 + row, sep);

    // One IF per criterion, in the order set out above, each reached only where the one
    // before it came out level. The last has no test left to make and hands the tie to
    // Round 1, which is the only line of this a rulebook does not decide.
    bestRound.push(['=IF(' + ran + '=0' + sep + '""' + sep
      + 'IF(COUNT(' + b + ')=0' + sep + '1' + sep
      + 'IF(COUNT(' + a + ')=0' + sep + '2' + sep
      + 'IF(' + shownA + '<>' + shownB + sep
        + 'IF(' + shownA + '>' + shownB + sep + '1' + sep + '2)' + sep
      + 'IF(' + tryA + '<>' + tryB + sep
        + 'IF(' + tryA + '<' + tryB + sep + '1' + sep + '2)' + sep
      + 'IF(' + timeA + '<=' + timeB + sep + '1' + sep + '2))))))']);

    // Off the Best Round cell beside them, so the winner is settled once and copied twice.
    const offBestRound = function (one, two) {
      return ['=IF(' + won + row + '=""' + sep + '""' + sep
        + 'IF(' + won + row + '=1' + sep + one + sep + two + '))'];
    };

    // A reference to an empty cell is 0 to Sheets, and 0 is a real count of tries. Left as
    // it comes, a round that recorded none would show up here as the most efficient run on
    // the tab and rankRankingRows_ would rank it that way. Blank is what it is.
    const kept1 = 'IF(COUNT(' + try1 + row + ')=1' + sep + try1 + row + sep + '"")';
    const kept2 = 'IF(COUNT(' + try2 + row + ')=1' + sep + try2 + row + sep + '"")';

    best.push(['=IF(' + ran + '=0' + sep + '""' + sep + 'MAX(' + pair + '))']);
    gap.push(['=IF(' + ran + '=2' + sep + 'ABS(' + a + '-' + b + ')' + sep + '"")']);
    bestTime.push(offBestRound(time1 + row, time2 + row));
    bestTry.push(offBestRound(kept1, kept2));
  }

  // First of the five, because the two at the bottom read the cells it writes.
  sheet.getRange(RANKING_FIRST_DATA_ROW, RANKING_BEST_ROUND_COLUMN, rows, 1)
    .setFormulas(bestRound)
    .setNumberFormat(RANKING_INTEGER_DIGITS);

  // The same format as the columns they are read from: one number must not read two ways
  // depending on which column it is sitting in.
  sheet.getRange(RANKING_FIRST_DATA_ROW, RANKING_BEST_SCORE_COLUMN, rows, 1)
    .setFormulas(best)
    .setNumberFormat(RANKING_NORMALIZED_DIGITS);
  sheet.getRange(RANKING_FIRST_DATA_ROW, RANKING_VARIATION_COLUMN, rows, 1)
    .setFormulas(gap)
    .setNumberFormat(RANKING_NORMALIZED_DIGITS);

  // Copies, and each takes the format of the column it copies: a count of tries reads the
  // same here as it does over in its round.
  sheet.getRange(RANKING_FIRST_DATA_ROW, RANKING_BEST_TRY_COLUMN, rows, 1)
    .setFormulas(bestTry)
    .setNumberFormat(RANKING_INTEGER_DIGITS);

  // Time is the one column on the tab that must carry no number format at all. It holds the
  // judge's own "1:23.45", and a number format is how that turns into something else.
  sheet.getRange(RANKING_FIRST_DATA_ROW, RANKING_BEST_TIME_COLUMN, rows, 1)
    .setFormulas(bestTime);
}

/**
 * A Try count as something the Best Round tiebreak can compare.
 *
 * A cell holding anything but a number - a blank, or the text tryCount_ hands back when the
 * Scores tab has something in that column it cannot read - comes out as the sentinel and
 * loses the criterion. The alternative is N(), which reads a missing count as zero tries
 * and would hand the round nobody has the figures for a win on the fewest of them.
 */
function rankingTryFormula_(cell, sep) {
  return 'IF(COUNT(' + cell + ')=1' + sep + cell + sep + RANKING_TIEBREAK_LAST + ')';
}

/**
 * A mission time cell as a number a formula can compare - hundredths of a second, so that
 * every step of it is a whole one.
 *
 * The column holds the judge's own "1:23.45" as text on purpose, and text compares the
 * wrong way round the moment a run passes ten minutes, so this takes it apart: the minutes
 * before the colon, the seconds after it, the hundredths after the dot. ".5" is five tenths
 * and so fifty hundredths, padded on the right - the reading missionTimeMs_ applies on the
 * script side, and the two cannot be allowed to disagree about what half a second is.
 *
 * Every VALUE() here is handed a run of digits and never a decimal, and that is what keeps
 * this off the locale. On a sheet that writes 560,00 where another writes 560.00 - and the
 * tabs this builds are the first kind - VALUE("23.45") is an error, so a tiebreak that
 * parsed the seconds in one piece would quietly lose them.
 *
 * Anything that will not read - a blank, an unfinished run, a note someone typed into the
 * cell - comes out as the sentinel and sorts last, which is where a time nobody recorded
 * belongs. Two of those compare equal and fall through to Round 1.
 */
function missionTimeFormula_(cell, sep) {
  const colon = 'FIND(":"' + sep + cell + ')';
  const rest = 'MID(' + cell + sep + colon + '+1' + sep + '9)';
  const dot = 'FIND("."' + sep + rest + ')';

  const minutes = 'VALUE(LEFT(' + cell + sep + colon + '-1))*6000';
  // A time written without a fraction is a whole number of seconds, not an error.
  const seconds = 'VALUE(IFERROR(LEFT(' + rest + sep + dot + '-1)' + sep + rest + '))*100';
  const hundredths = 'IFERROR(VALUE(LEFT(MID(' + rest + sep + dot + '+1' + sep + '2)&"00"'
    + sep + '2))' + sep + '0)';

  return 'IFERROR(' + minutes + '+' + seconds + '+' + hundredths + sep
    + RANKING_TIEBREAK_LAST + ')';
}

/**
 * Where every team came, and therefore what order the rows belong in.
 *
 * Rulebook 10.3 is four criteria deep, and a formula spelling all four out is one nobody
 * could read, let alone check against the rulebook during an event. In script it is a
 * comparison function that can be set beside 10.3 and matched line for line.
 *
 * The price is that Rank is a snapshot where the five columns beside it are live. Correct a
 * Raw Score by hand and Best Score follows at once while Rank, and the row order with it,
 * waits for the next rebuild. The link on row 2 is the fix.
 *
 * Read back rather than recomputed. Normalized, Best Score and Variation are already
 * decided by formulas a few lines above, and working them out a second time in JavaScript
 * would be two definitions of the same number waiting to disagree.
 *
 * Returns one entry per row, in the order the rows should be written: placed teams first by
 * 10.3, then everyone with no run at all. Each carries `at`, its index in the Team ID List.
 */
function rankRankingRows_(sheet, rows) {
  if (!rows) return [];

  // Those formulas were written by this same execution and have not been evaluated yet.
  // Without this the read below comes back empty and every team ranks nowhere.
  SpreadsheetApp.flush();

  const values = sheet
    .getRange(RANKING_FIRST_DATA_ROW, 1, rows, RANKING_LAST_COLUMN)
    .getValues();

  const entries = values.map(function (row, at) {
    return {
      at: at,
      best: rankingNumber_(row[RANKING_BEST_SCORE_COLUMN - 1], null),
      // A team that ran one round has no gap to show and has not shown it is steady, so it
      // loses this criterion rather than winning it with a gap of nothing. 10.3 assumes two
      // rounds; this is the reading that does not reward the missing one.
      variation: rankingNumber_(row[RANKING_VARIATION_COLUMN - 1], Infinity),
      // The best round's Tries, not the two rounds added together. Criteria 1 and 4 both
      // describe that one run, and a total drawn from both would let a team's other round -
      // the one already set aside for being worse - decide a placing this one has won.
      //
      // It is also the figure in the Try column beside this, which is the point: reading the
      // block left to right is meant to be reading the tiebreak, and a criterion settled on
      // a number the tab never shows cannot be checked against the rulebook during an event.
      //
      // Absent rather than 0 when there is no count to read, the reading Variation takes
      // above: a team whose tries nobody wrote down loses this criterion instead of winning
      // it outright on the fewest of them.
      tries: rankingNumber_(row[RANKING_BEST_TRY_COLUMN - 1], Infinity),
      time: missionTimeMs_(row[RANKING_BEST_TIME_COLUMN - 1])
    };
  });

  const placed = entries.filter(function (entry) { return entry.best !== null; });
  // V8's sort is stable, so teams alike on all four of 10.3 stay in the order the Team ID List lists
  // them. Something has to break that last tie, and the roster is at least a reason.
  placed.sort(rankingOrder_);

  let place = 0;
  placed.forEach(function (entry, i) {
    // Alike on all four criteria means the same place, and the next one is skipped: 1, 2, 2, 4.
    if (i === 0 || rankingOrder_(placed[i - 1], entry) !== 0) place = i + 1;
    entry.place = place;
  });

  // A team with no run at all is not last, it is unplaced. They go under the standings in
  // Team ID List order, because a placing invented for them would put them in a race they never
  // entered.
  return placed.concat(entries.filter(function (entry) { return entry.best === null; }));
}

/** The placings, once the rows below have been put in this order. */
function writeRankPlaces_(sheet, order) {
  if (!order.length) return;

  sheet.getRange(RANKING_FIRST_DATA_ROW, RANKING_RANK_COLUMN, order.length, 1)
    .setValues(order.map(function (entry) { return [entry.place || '']; }))
    .setNumberFormat(RANKING_INTEGER_DIGITS);
}

/**
 * Rulebook 10.3, in its own order:
 *
 *   1. Highest Normalized Score of the best round.
 *   2. Consistency: smallest difference in Normalized Scores between the two rounds.
 *   3. Efficiency: fewest Tries in the best round.
 *   4. Speed: fastest completion time in the best round.
 *
 * Negative when a places above b. Each line falls through to the next only on an exact tie,
 * which is what "in case of a tie" asks for.
 */
function rankingOrder_(a, b) {
  return compareRanked_(b.best, a.best)
    || compareRanked_(a.variation, b.variation)
    || compareRanked_(a.tries, b.tries)
    || compareRanked_(a.time, b.time);
}

/**
 * -1, 0 or 1.
 *
 * Not x - y: two absent values are both Infinity, Infinity - Infinity is NaN, and a sort
 * fed NaN orders those rows however it likes and differently each run.
 */
function compareRanked_(x, y) {
  if (x === y) return 0;
  return x < y ? -1 : 1;
}

/**
 * A cell that should hold a number, rounded to the precision the tab displays.
 *
 * Rounding is what makes a tie a tie. Two teams both showing 1000.0 must place level and go
 * on to criterion 2; comparing the unrounded values would separate them by a millionth
 * nobody can see and leave the rest of 10.3 unreachable.
 */
function rankingNumber_(value, absent) {
  if (typeof value !== 'number' || !isFinite(value)) return absent;

  const factor = Math.pow(10, RANKING_TIE_DECIMALS);
  return Math.round(value * factor) / factor;
}

/**
 * 'm:ss.ss' to milliseconds, and Infinity for anything unreadable - blank, an unfinished
 * run, a cell someone typed into. Infinity sorts last under every comparison above, which
 * is where a time nobody recorded belongs.
 */
function missionTimeMs_(value) {
  const match = /^(\d{1,2}):(\d{2})(?:\.(\d{1,2}))?$/.exec(cellText_(value));
  if (!match) return Infinity;

  // '.5' is five tenths, so half a second - the reading the app applies on entry.
  const hundredths = Number((match[3] || '0').padEnd(2, '0'));
  return Number(match[1]) * 60000 + Number(match[2]) * 1000 + hundredths * 10;
}

/**
 * Normalized, one formula per team row: this team's Raw Score over the Base Top Score
 * sitting in the header of the same column block, on a scale where the top five average is
 * 100 rather than 1. The same ranking either way - it is one constant factor - so this is
 * about reading two-digit differences off the column without counting leading zeros.
 *
 * A formula and not a number, because Raw Score gets corrected by hand between rebuilds and
 * a stored ratio would go on describing the score it replaced. It also means the whole
 * column moves the moment the Base Top Score above it does.
 *
 * The empty test comes first and the divide-by-zero guard second, because they mean
 * different things: a team with no run has no ratio, and a round whose top five is still
 * empty has no scale to measure against. Both read as blank, neither as zero.
 *
 * A one-round contest: while no team has a Round 2 score, Round 1 Normalized is the Raw
 * Score (as a number) instead. Decided for the whole level, never per team, so every team
 * stays on one scale - the first Round 2 score, a 0 included, puts all of Round 1 back on the
 * Base Top Score. The count runs over the same open range from the first team row down that
 * the Base Top Score reads, written absolute so a sorted or copied row still counts the same
 * cells. Round 2's own formula is unchanged.
 */
function writeNormalizedColumn_(sheet, roundColumn, rows, sep) {
  const raw = columnLetter_(roundColumn + RANKING_SCORE_OFFSET);
  const base = '$' + raw + '$' + RANKING_GROUP_ROW;
  const column = roundColumn + RANKING_NORMALIZED_OFFSET;
  const round2 = columnLetter_(RANKING_ROUND2_COLUMN + RANKING_SCORE_OFFSET);
  const round2Scores = '$' + round2 + '$' + RANKING_FIRST_DATA_ROW + ':$' + round2;

  const formulas = [];
  for (let i = 0; i < rows; i++) {
    const cell = raw + (RANKING_FIRST_DATA_ROW + i);
    const normalized = 'IFERROR(' + RANKING_NORMALIZED_SCALE + '*' + cell + '/' + base + sep + '"")';
    const value = roundColumn === RANKING_ROUND1_COLUMN
      ? 'IF(COUNT(' + round2Scores + ')=0' + sep + 'IFERROR(1*' + cell + sep + '"")' + sep + normalized + ')'
      : normalized;
    formulas.push(['=IF(' + cell + '=""' + sep + '""' + sep + value + ')']);
  }

  sheet.getRange(RANKING_FIRST_DATA_ROW, column, rows, 1)
    .setFormulas(formulas)
    .setNumberFormat(RANKING_NORMALIZED_DIGITS);
}
