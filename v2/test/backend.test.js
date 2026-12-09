// Tests for the v2 backend (v2/backend), run in fake-google.js: node v2/test/backend.test.js
'use strict';
const assert = require('assert');
const vm = require('vm');
const { FILES, read, backendSource } = require('../backend/sources');
const { createGoogle } = require('./fake-google');

let passed = 0;
const ok = (name) => { passed += 1; console.log('ok  ' + name); };

// --- The project loads like Apps Script loads it.
FILES.forEach((file) => assert.doesNotThrow(() => vm.runInNewContext(read(file), { encodeURIComponent }), file));
const reversed = vm.createContext({ encodeURIComponent });
FILES.slice().reverse().forEach((file) => vm.runInContext(read(file), reversed, { filename: file }));
const declared = {};
FILES.forEach((file) => {
  for (const m of read(file).matchAll(/^function\s+([A-Za-z_$][\w$]*)\s*\(/gm)) (declared[m[1]] = declared[m[1]] || []).push(file);
});
assert.deepStrictEqual(Object.keys(declared).filter((k) => declared[k].length > 1), []);
ok('each file loads on its own and in reverse order; no function is declared twice');

function backend(google) {
  const LOGS = [];
  const context = vm.createContext(Object.assign(google.globals(), { LOGS }));
  vm.runInContext(backendSource().replace("const SETUP_KEY = 'FILL_FROM_VAULT';", "const SETUP_KEY = 'setup-key-test';")
    .replace("const SHARED_KEY = 'FILL_SHARED_KEY';", "const SHARED_KEY = 'shared-key-test';")
    .replace("'https://script.google.com/macros/s/FILL_DEPLOYMENT_ID/exec'", "'https://script.google.com/macros/s/AKfyTESTDEPLOYMENTxxxxxxxx/exec'")
    + '\n;logActivity_ = function (entry) { LOGS.push(JSON.parse(JSON.stringify(entry))); };'
    + '\nthis.B = { doGet, doPost, XxteaToken, SCORESHEET_URL_PREFIX, HEADERS_SCORES, TEAM_ID_PATTERN, teamIdKey_,'
    + ' CONTEST_CACHE_PREFIX, LINK_NOT_VALID_TODAY, CONTEST_NOT_SET_UP, RESULT_HEADER_ROW };', context);
  const B = context.B;
  const call = (fn) => google.as('backend', fn);
  return {
    B, LOGS,
    get: (parameter) => call(() => {
      const out = B.doGet({ parameter });
      return out.text ? JSON.parse(out.text) : out.html;
    }),
    post: (body) => call(() => JSON.parse(B.doPost({ postData: { contents: JSON.stringify(Object.assign({ key: 'shared-key-test' }, body)) } }).text))
  };
}

const LEVELS = ['Explorer', 'Creator', 'Innovator', 'Master'];
const HEADER = ['TEAM ID', 'CATEGORY', 'STATE', 'CODE', 'SCHOOL', 'STU1', 'STU2', 'STU3'];

/** The record's `teams`, as SETUP writes it: each Category's Team IDs, in list order. */
function snapshot(teams) {
  const out = {};
  LEVELS.forEach((level) => { out[level] = teams.filter((t) => t[1] === level).map((t) => t[0]).join(' '); });
  return out;
}

/** A contest as SETUP leaves it: the folder, its files, and the record on the Setup file. */
function contest(google, teams, date) {
  const folder = google.folder('Contest').id;
  const setup = google.addSheet('Contest Setup', folder);
  const list = google.addSheet('Team ID List', folder, [HEADER].concat(teams));
  const categories = {};
  LEVELS.forEach((level) => { categories[level] = google.addSheet(level, folder).getId(); });
  const photos = google.addItem('Photos', google.FOLDER, folder).id;
  const meta = { name: 'Test Cup', date, round1: '00:00:00', round2: '12:00:00', end: '23:59:59',
    zone: 'Asia/Ho_Chi_Minh', teamListId: list.getId(), categories, photosId: photos, teams: snapshot(teams) };
  setup.addDeveloperMetadata('contest', JSON.stringify(meta), 'DOCUMENT');
  return { folder, setupId: setup.getId(), setup, list, categories, photos, meta };
}

const google = createGoogle();
const be = backend(google);
const T = be.B.XxteaToken;
const today = T.today();
const [y, m, d] = today.split('-');
const TODAY = d + '/' + m + '/' + y;
const teams = [
  ['B02', 'Creator', 'HN', '001', 'School B', 'Bao', '', ''],
  ['A1', 'Explorer', 'HN', '007', 'School A', 'An', 'Anh', ''],
  ['AA1', 'Master', 'HCM', '010', 'School AA', 'Ha', '', ''],
  ['A10', 'Explorer', 'HN', '008', 'School A2', 'Binh', '', ''],
  ['A2', 'Creator', 'DN', '009', 'School A3', 'Chi', '', ''],
  ['M12', 'Innovator', 'HCM', '011', 'School M', 'Dung', '', '']
];
const c = contest(google, teams, TODAY);
const SETUP = { setupKey: 'setup-key-test', setupId: c.setupId };

// 1. Team ID rule.
const valid = ['A1', 'B02', 'M12', 'AA1', 'Z99', 'ZZ09'];
const invalid = ['A0', 'B00', 'A012', 'A001', 'a1', 'A100', 'AAA1', '1A', 'A', 'A 1', 'Submission Rehearsal'];
valid.forEach((t) => assert.ok(be.B.TEAM_ID_PATTERN.test(t), t));
invalid.forEach((t) => assert.ok(!be.B.TEAM_ID_PATTERN.test(t), t));
assert.equal(be.B.teamIdKey_('B2'), be.B.teamIdKey_('B02'));
assert.notEqual(be.B.teamIdKey_('B2'), be.B.teamIdKey_('B20'));
ok('Team ID: ' + valid.join(', ') + ' valid; ' + invalid.join(', ') + ' not; B2 and B02 are one team');

// 2. Setup's GET: read afresh, the contest, Tracks in order, the counts and the one link.
let got = be.get(SETUP);
assert.equal(got.ok, true, got.error);
assert.equal(got.competition, 'Test Cup');
assert.equal(got.competitionDate, TODAY);
assert.deepStrictEqual(got.rounds, [{ round: 1, time: '00:00:00' }, { round: 2, time: '12:00:00' }]);
assert.deepStrictEqual(got.tracks.map((t) => t.track), ['Track A', 'Track B', 'Track M', 'Track AA']);
assert.deepStrictEqual(got.tracks[0].teams, [
  { team: 'A1', level: 'explorer' }, { team: 'A2', level: 'creator' }, { team: 'A10', level: 'explorer' }]);
assert.deepStrictEqual(got.teamCounts, { Explorer: 2, Creator: 2, Innovator: 1, Master: 1 });
assert.ok(got.link.indexOf('https://ngv2an.github.io/synapse-city-scoresheet/v2/?endpoint=AKfyTESTDEPLOYMENTxxxxxxxx&key=shared-key-test&link=') === 0, got.link);
const token = got.link.split('&link=')[1];
assert.equal(T.parse(token).sheetId, c.setupId, 'the link names the Setup file');
assert.ok(google.cacheStore['contest:' + c.setupId], 'and the contest is cached');
ok('Setup GET: contest, Tracks A, B, M, AA with mixed Categories, teams by number, counts, one link per contest');

// 3. The scoresheet's GET with the link: the same Config, nothing Setup-only, no file IDs.
got = be.get({ link: token });
assert.equal(got.ok, true, got.error);
assert.equal(got.link, undefined);
assert.equal(got.setupId, undefined);
assert.ok(JSON.stringify(got).indexOf(c.categories.Explorer) === -1, 'no file ID goes to a tablet');
assert.equal(be.get({ sheetId: token }).ok, true, 'the scoresheet sends the token as sheetId');
assert.equal(be.get({ link: T.make(c.setupId, '2020-01-01') }).error, 'Error: ' + be.B.LINK_NOT_VALID_TODAY);
assert.equal(be.get({}).error, 'Error: Missing scoresheet link.');
assert.equal(be.get({ setupKey: 'wrong', setupId: c.setupId }).error, 'Error: Wrong setup key.');
ok('link GET: Config without Setup fields or file IDs; another day, no link, a wrong setup key refused');

// 4. Teams come from the record SETUP wrote, never from the list itself; a new record reaches
// tablets once Setup has read it afresh.
const record = () => c.setup.getDeveloperMetadata()[0].setValue(JSON.stringify(c.meta));
const listTab = google.tab(c.list.getId());
listTab.getRange(8, 1, 1, 2).setValues([['B3', 'Explorer']]);
assert.equal(be.get(SETUP).tracks[1].teams.length, 1, 'an edit to the list alone changes nothing');
c.meta.teams.Explorer += ' B3';
record();
assert.equal(be.get({ link: token }).tracks[1].teams.length, 1, 'cached: B3 not yet');
assert.equal(be.get(SETUP).tracks[1].teams.length, 2, 'Setup reads afresh');
assert.equal(be.get({ link: token }).tracks[1].teams.length, 2, 'and replaces the cache');
listTab.getRange(8, 1, 1, 2).clearContent();
c.meta.teams = snapshot(teams);
record();
be.get(SETUP);
ok('teams: from the record only; tablets see a new record once Setup has read it afresh');

// 5. A typo in the list during the contest breaks nothing, even once the cache has expired;
// a record with a bad or missing team list (not written by SETUP) is refused whole.
const bad = [['A0', 'Explorer'], ['B2', 'Explorer'], ['C1', 'Senior'], ['a1', 'Explorer']];
bad.forEach((row, i) => listTab.getRange(8 + i, 1, 1, 2).setValues([row]));
listTab.getRange(1, 1, 1, 2).setValues([['TEAM', 'CAT']]);
delete google.cacheStore['contest:' + c.setupId];
got = be.get({ link: token });
assert.equal(got.ok, true, got.error);
assert.deepStrictEqual(got.tracks.map((t) => t.teams.length), [3, 1, 1, 1]);
assert.equal(be.get(SETUP).ok, true);
listTab.getRange(8, 1, 4, 2).clearContent();
listTab.getRange(1, 1, 1, 2).setValues([['TEAM ID', 'CATEGORY']]);
for (const wrong of ['A1 A0', 'A1 A01', 'A1 a2']) {
  c.meta.teams.Explorer = wrong;
  record();
  got = be.get(SETUP);
  assert.ok(/Setup record has a bad team \("(A0|A01|a2)"\)/.test(got.error), got.error);
}
c.meta.teams = { Explorer: 'A1' };
record();
got = be.get(SETUP);
assert.ok(/record is incomplete \(teams Creator, teams Innovator, teams Master\)/.test(got.error), got.error);
c.meta.teams = snapshot(teams);
record();
assert.equal(be.get(SETUP).ok, true);
ok('a typo in the Team ID List changes nothing, cache or not; a record with a bad or missing team list is refused');

// 6. Submit: the team's Category decides the file; Judge holds the Track.
const run = (extra) => Object.assign({ link: token, submissionId: 'run-' + Math.random(), deviceId: 'd1', judge: 'Track A',
  round: 1, totalScore: 40, missionTime: '1:02.50', tryCount: 2, scores: { green: 1 }, userAgent: 'test' }, extra);
got = be.post(run({ team: 'A1', level: 'explorer', submissionId: 'run-1' }));
assert.equal(got.ok, true, got.error);
const explorerScores = google.tab(c.categories.Explorer, 'Scores - Explorer');
assert.deepStrictEqual(explorerScores.getRange(1, 1, 1, 23).getValues()[0], Array.from(be.B.HEADERS_SCORES));
const row = explorerScores.getRange(got.row, 1, 1, 23).getValues()[0];
assert.deepStrictEqual([row[2], row[3], row[4], row[5], row[6], row[21]], ['Explorer', 'Track A', 'A1', 1, 40, 'run-1']);
assert.equal(be.post(run({ team: 'A1', level: 'explorer', submissionId: 'run-1' })).duplicate, true);
assert.ok(google.cacheStore['schema:' + c.categories.Explorer], 'the header check is kept per Category file');
assert.ok(!Object.keys(google.cacheStore).some((k) => k.indexOf('lease:') === 0), 'the lease is released');

got = be.post(run({ team: 'B2', level: 'creator', judge: 'Track B' }));
assert.equal(got.ok, true, got.error);
assert.equal(google.tab(c.categories.Creator, 'Scores - Creator').getRange(got.row, 5).getValue(), 'B02',
  'B2 is written as the list writes it');
assert.ok(/not in this contest's Team ID List/.test(be.post(run({ team: 'C9', level: 'explorer' })).error));
assert.ok(/is in Category Explorer, not Creator/.test(be.post(run({ team: 'A1', level: 'creator' })).error));
assert.equal(be.post(run({ team: 'A1', level: 'explorer', link: T.make(c.setupId, '2020-01-01') })).ok, false);
assert.equal(be.post(Object.assign(run({ team: 'A1' }), { key: 'wrong' })).error, 'unauthorized');
assert.equal(google.tab(c.categories.Innovator, 'Scores - Innovator'), null, 'no other file was touched');
ok('Submit: written to its Category file, Track in Judge, B2 stored as B02; unknown team, wrong Category refused');

// 7. Submission Rehearsal names its Category; Setup sends only that, with no Round.
got = be.post(run({ team: 'Submission Rehearsal', level: 'master', round: 1 }));
assert.equal(got.ok, true, got.error);
assert.equal(google.tab(c.categories.Master, 'Scores - Master').getRange(got.row, 5).getValue(), 'Submission Rehearsal');
assert.ok(/must name its Category/.test(be.post(run({ team: 'Submission Rehearsal' })).error));
const setupRun = (extra) => Object.assign({ setupKey: 'setup-key-test', setupId: c.setupId, submissionId: 'setup-' + Math.random(),
  team: 'Submission Rehearsal', level: 'Innovator', round: '' }, extra);
assert.equal(be.post(setupRun()).ok, true);
assert.ok(/only sends a Submission Rehearsal run with no Round/.test(be.post(setupRun({ round: 1 })).error));
assert.ok(/only sends a Submission Rehearsal run/.test(be.post(setupRun({ team: 'M12' })).error));
ok('Rehearsal: goes to the Category it names; refused without one; Setup sends only a Rehearsal with no Round');

// 8. Photos go to the contest's Photos folder; a run finds its photo by id.
const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
got = be.post({ action: 'photo', link: token, photoId: 'p1', level: 'explorer', photoBase64: photo });
assert.equal(got.ok, true, got.error);
const saved = Object.values(google.items).filter((it) => it.parents[0] === c.photos);
assert.deepStrictEqual(saved.map((it) => it.name), ['p1.png']);
got = be.post(run({ team: 'A10', level: 'explorer', photoId: 'p1' }));
assert.ok(/^https:\/\/drive\.google\.com\//.test(explorerScores.getRange(got.row, 20).getValue()));
assert.equal(be.LOGS.filter((l) => l.action === 'Photo').pop().level, 'Explorer', 'logged under its Category');
got = be.post(run({ team: 'A10', level: 'explorer', photoBase64: photo }));
assert.equal(Object.values(google.items).filter((it) => it.parents[0] === c.photos).length, 2, 'carried bytes are saved there too');
ok('photos: saved in the Photos folder, found by id, carried bytes saved there too, logged under the Category');

// 9. Ranking and Result: by Setup, then by the signed link on the Ranking tab.
let page = be.get({ action: 'ranking', setupKey: 'setup-key-test', setupId: c.setupId, level: 'Explorer' });
assert.ok(/Ranking updated/.test(page), page);
const ranking = google.tab(c.categories.Explorer, 'Ranking - Explorer');
assert.deepStrictEqual([ranking.getRange(6, 1).getValue(), ranking.getRange(7, 1).getValue()].sort(), ['A1', 'A10']);
const rankingUrl = ranking.links['2,1'];
const q = Object.fromEntries(new URL(rankingUrl).searchParams);
assert.deepStrictEqual([q.action, q.setupId, q.level, q.key], ['ranking', c.setupId, 'Explorer', 'shared-key-test']);
assert.ok(/Ranking updated/.test(be.get(q)));
assert.ok(/Ranking link is not valid/.test(be.get(Object.assign({}, q, { level: 'Creator' }))), 'a signature is for one Category');
assert.ok(/Ranking link is not valid/.test(be.get(Object.assign({}, q, { sig: 'x' + q.sig.slice(1) }))));
const result = google.tab(c.categories.Explorer, 'Result - Explorer');
const H = be.B.RESULT_HEADER_ROW;
assert.equal(result.getRange(H, 2).getValue(), 'Team ID');
const resultRows = result.getRange(H + 1, 1, 2, 9).getValues().map((r) => r.slice(1, 9)).sort();
assert.deepStrictEqual(resultRows[0], ['A1', 'Explorer', 'HN', '007', 'School A', 'An', 'Anh', '']);
assert.deepStrictEqual(google.books[c.categories.Explorer].tabs.map((t) => t.getName()).slice(0, 3),
  ['Scores - Explorer', 'Ranking - Explorer', 'Result - Explorer']);
// A slot row (TEAM ID and CATEGORY alone) above the team's own row does not blank its details.
const B02_ROW = listTab.getRange(2, 1, 1, 8).getValues()[0];
listTab.getRange(8, 1, 1, 8).setValues([B02_ROW]);
listTab.getRange(2, 1, 1, 8).setValues([['A1', 'Explorer', '', '', '', '', '', '']]);
assert.ok(/Ranking updated/.test(be.get(q)));
const withSlot = result.getRange(H + 1, 1, 2, 9).getValues().map((r) => r.slice(1, 9)).sort();
assert.deepStrictEqual(withSlot[0], ['A1', 'Explorer', 'HN', '007', 'School A', 'An', 'Anh', '']);
listTab.getRange(2, 1, 1, 8).setValues([B02_ROW]);
listTab.getRange(8, 1, 1, 8).clearContent();
ok('Ranking: Setup and the signed link rebuild one Category; Result reads STATE..STU3 from the Team ID List, a slot row above a team ignored');

// 10. A contest SETUP never recorded, a list the backend cannot open (Result only), ping.
const bare = google.addSheet('Contest Setup', google.folder('Other').id);
assert.equal(be.get({ setupKey: 'setup-key-test', setupId: bare.getId() }).error, 'Error: ' + be.B.CONTEST_NOT_SET_UP);
bare.addDeveloperMetadata('contest', '{"name":"x"}', 'DOCUMENT');
assert.ok(/record is incomplete \(date, round1/.test(be.get({ setupKey: 'setup-key-test', setupId: bare.getId() }).error));
google.deny('backend', c.list.getId());
assert.equal(be.get(SETUP).ok, true, 'Config does not open the list');
assert.ok(/cannot open the Team ID List/.test(be.get(q)), 'Result does');
google.allow('backend', c.list.getId());
const ping = be.get({ action: 'ping' });
assert.equal(ping.ok, true);
assert.equal(ping.version, 2);
ok('refused: a Setup never set up, an incomplete record; a Team ID List the backend cannot open stops Result only; ping');

// 11. The timezone must give the Competition Date the token's hours.
c.meta.zone = 'Europe/London';
c.setup.getDeveloperMetadata()[0].setValue(JSON.stringify(c.meta));
assert.ok(/timezone is Europe\/London, but scoring links follow Asia\/Ho_Chi_Minh/.test(be.get(SETUP).error));
c.meta.zone = 'Asia/Bangkok';
c.setup.getDeveloperMetadata()[0].setValue(JSON.stringify(c.meta));
assert.equal(be.get(SETUP).ok, true, 'another name for the same hours is fine');
ok('Setup GET refuses a timezone whose day differs from the token zone');

console.log(passed + ' groups passed');
