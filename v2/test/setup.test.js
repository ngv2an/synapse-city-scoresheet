// Contest Setup v2 against the v2 backend, both in fake-google.js: SETUP's UrlFetchApp calls
// reach the backend's doGet/doPost as the backend account. node v2/test/setup.test.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { backendSource } = require('../backend/sources');
const { createGoogle } = require('./fake-google');

let passed = 0;
const ok = (name) => { passed += 1; console.log('ok  ' + name); };
const URL_ = 'https://script.google.com/macros/s/AKfyTESTDEPLOYMENTxxxxxxxx/exec';

function world(editSetup) {
  const google = createGoogle();
  const be = vm.createContext(google.globals());
  vm.runInContext(backendSource().replace("const SETUP_KEY = 'FILL_FROM_VAULT';", "const SETUP_KEY = 'setup-key-test';")
    .replace("const SHARED_KEY = 'FILL_SHARED_KEY';", "const SHARED_KEY = 'shared-key-test';")
    .replace("'https://script.google.com/macros/s/FILL_DEPLOYMENT_ID/exec'", "'" + URL_ + "'")
    + '\n;logActivity_ = function () {};\nthis.B = { doGet, doPost, XxteaToken };', be);
  google.UrlFetchApp.fetch = (url, options) => google.as('backend', () => {
    const parameter = Object.fromEntries(new URL(url).searchParams);
    const out = options && options.method === 'post'
      ? be.B.doPost({ postData: { contents: options.payload } })
      : be.B.doGet({ parameter });
    const text = out.text !== undefined ? out.text : out.html;
    return { getContentText: () => text, getResponseCode: () => 200 };
  });

  const setupSource = ['Button.gs', 'Code.gs'].map((f) => fs.readFileSync(path.join(__dirname, '../contest-setup', f), 'utf8'))
    .join('\n').replace("const SETUP_KEY = 'FILL_FROM_VAULT';", "const SETUP_KEY = 'setup-key-test';")
    .replace("const BACKEND_KEY = 'FILL_SHARED_KEY';", "const BACKEND_KEY = 'shared-key-test';")
    .replace("'https://script.google.com/macros/s/FILL_DEPLOYMENT_ID/exec'", "'" + URL_ + "'");
  const sc = vm.createContext(google.globals());
  vm.runInContext((editSetup ? editSetup(setupSource) : setupSource) + '\n;this.S = { runSetup, initContestSetup, onEdit };', sc);
  return { google, B: be.B, S: sc.S };
}

/** A copy of the template in `parent`, laid out and filled in. */
function copyTemplate(w, parent, values) {
  const setup = w.google.addSheet('Copy of Contest Setup v2', parent);
  w.google.activeId = setup.getId();
  w.S.initContestSetup();
  const tab = setup.getSheetByName('Setup');
  const v = Object.assign({ name: 'Synapse Cup', date: TODAY, r1: '00:00', r2: '12:00:00', end: '23:59:59' }, values);
  [v.name, v.date, v.r1, v.r2, v.end].forEach((value, i) => tab.getRange(3 + i, 2).setValue(value));
  return { setup, tab, id: setup.getId() };
}
const status = (tab, row) => String(tab.getRange(row, 3).getValue());
const summary = (tab) => String(tab.getRange(2, 4).getValue());
const named = (google, parent, name) => Object.values(google.items).filter((it) => it.parents[0] === parent && it.name === name && !it.trashed);

const w0 = world();
const today = w0.B.XxteaToken.today();
const [yy, mm, dd] = today.split('-');
const TODAY = dd + '/' + mm + '/' + yy;
const HEADER = ['TEAM ID', 'CATEGORY', 'STATE', 'CODE', 'SCHOOL', 'STU1', 'STU2', 'STU3'];
const TEAMS = [['A1', 'Explorer', 'HN', '007', 'School A', 'An', '', ''], ['A2', 'Creator', 'HN', '008', 'S', 'B', '', ''],
  ['B01', 'Explorer', 'DN', '009', 'S', 'C', '', ''], ['AA3', 'Master', 'HCM', '010', 'S', 'D', '', '']];

// 1. Where the copy is: My Drive itself, a Shared Drive, or a folder used for something else.
{
  const w = world();
  const s = copyTemplate(w, w.google.ROOT);
  w.S.runSetup();
  assert.ok(/in My Drive itself/.test(status(s.tab, 9)), status(s.tab, 9));
  assert.ok(/SETUP not complete: fix the Contest Folder/.test(summary(s.tab)));
  assert.equal(named(w.google, w.google.ROOT, 'Team ID List').length, 0, 'nothing created');

  const shared = w.google.folder('Shared', w.google.ROOT, { ownerless: true }).id;
  const s2 = copyTemplate(w, shared);
  w.S.runSetup();
  assert.ok(/Shared Drive folders are not supported/.test(status(s2.tab, 9)));

  const used = w.google.folder('Old stuff').id;
  w.google.addSheet('Budget 2025', used);
  w.google.addSheet('Explorer', used);
  const s3 = copyTemplate(w, used);
  w.S.runSetup();
  assert.ok(/already holds other Google Sheets \("Budget 2025"\)/.test(status(s3.tab, 9)), status(s3.tab, 9));
  assert.equal(named(w.google, used, 'Team ID List').length, 0);
  ok('first SETUP refuses a copy in My Drive itself, in a Shared Drive, or in a folder with other Google Sheets');
}

// 2. A new contest: the first SETUP makes the files and starts the Team ID List.
const w = world();
const folder = w.google.folder('New folder').id;
const s = copyTemplate(w, folder);
w.google.items[folder].access = { FILL_BACKEND_ACCOUNT: 'EDIT' };
w.S.runSetup();
assert.ok(/Header written/.test(status(s.tab, 11)), status(s.tab, 11));
['Team ID List', 'Explorer', 'Creator', 'Innovator', 'Master', 'Photos'].forEach((name) =>
  assert.equal(named(w.google, folder, name).length, 1, name));
assert.equal(w.google.items[folder].name, 'Synapse Cup - ' + today, 'folder renamed');
assert.ok(String(s.tab.getRange(9, 2).getValue()).endsWith(folder));
const listId = named(w.google, folder, 'Team ID List')[0].id;
assert.deepStrictEqual(w.google.tab(listId).getRange(1, 1, 1, 8).getValues()[0], HEADER);
assert.ok(/SETUP not complete/.test(summary(s.tab)));
assert.equal(s.setup.getDeveloperMetadata().length, 0, 'no contest recorded yet');
assert.equal(s.tab.getRange(20, 2).getValue(), '', 'no link');
ok('first SETUP in a new folder: Team ID List (with its header), 4 Category files and Photos created and bound');

// 3. Teams in: SETUP checks, records, and the backend proves every used Category.
const list = w.google.tab(listId);
TEAMS.forEach((row, i) => list.getRange(2 + i, 1, 1, 8).setValues([row]));
w.google.addSheet('Notes', folder); // a sheet added after binding does not matter
w.S.runSetup();
assert.ok(/^SETUP successful: 3 Categories Ready/.test(summary(s.tab)), summary(s.tab) + ' | ' + [11, 12, 13, 14, 15, 16].map((r) => status(s.tab, r)).join(' | '));
assert.ok(/Ready: 4 teams in 3 Tracks; the backend read it/.test(status(s.tab, 11)), status(s.tab, 11));
assert.equal(status(s.tab, 12), 'Ready: 2 teams.');
assert.equal(status(s.tab, 14), 'Not used: no teams in this Category.');
const link = String(s.tab.getRange(20, 2).getValue());
assert.ok(link.indexOf('https://ngv2an.github.io/synapse-city-scoresheet/v2/?endpoint=AKfyTESTDEPLOYMENTxxxxxxxx&key=shared-key-test&link=') === 0, link);
assert.equal(s.tab.getRange(19, 1).getValue(), 'Scoring link for ' + TODAY);
assert.ok(/^Generated .* Valid on /.test(status(s.tab, 19)));
const record = JSON.parse(s.setup.getDeveloperMetadata()[0].getValue());
assert.equal(s.setup.getDeveloperMetadata()[0].getVisibility(), 'DOCUMENT');
assert.deepStrictEqual([record.name, record.date, record.round1, record.teamListId], ['Synapse Cup', TODAY, '00:00:00', listId]);
assert.deepStrictEqual(record.teams, { Explorer: 'A1 B01', Creator: 'A2', Innovator: '', Master: 'AA3' },
  'the checked list, each Category\'s Team IDs as written');
const explorerId = record.categories.Explorer;
const scores = w.google.tab(explorerId, 'Scores - Explorer');
assert.equal(scores.getRange(2, 5).getValue(), 'Submission Rehearsal');
assert.equal(scores.getRange(2, 6).getValue(), '', 'no Round');
assert.ok(w.google.tab(explorerId, 'Ranking - Explorer') && w.google.tab(explorerId, 'Result - Explorer'));
assert.equal(w.google.tab(record.categories.Innovator, 'Scores - Innovator'), null, 'a Category with no teams is left alone');
const photos = Object.values(w.google.items).filter((it) => it.parents[0] === record.photosId);
assert.equal(photos.length, 3, 'one Rehearsal photo per used Category, in Photos');
ok('SETUP with teams: contest recorded, Rehearsal + photo + Ranking per used Category, one link in B20');

// 4. The tablet's view of the same link.
const token = link.split('&link=')[1];
let got = JSON.parse(w.B.doGet({ parameter: { link: token } }).text);
assert.deepStrictEqual(got.tracks.map((t) => t.track), ['Track A', 'Track B', 'Track AA']);
ok('the link opens Config with Tracks A, B, AA');

// 5. Edits: a bad list stops SETUP before the backend; the link shown stays.
list.getRange(6, 1, 1, 3).setValues([['B1', 'Creator', 'HN']]);
w.S.runSetup();
assert.ok(/row 6: TEAM ID "B1" is the same team as row 4/.test(status(s.tab, 11)), status(s.tab, 11));
assert.ok(/SETUP made no new link .* still the one for /.test(status(s.tab, 19)), status(s.tab, 19));
assert.equal(String(s.tab.getRange(20, 2).getValue()), link);
list.getRange(6, 1, 1, 3).setValues([['a7', 'Creator', 'HN']]);
w.S.runSetup();
assert.ok(/TEAM ID "a7" must be one or two capital letters/.test(status(s.tab, 11)));
list.getRange(6, 1, 1, 3).setValues([['C5', 'Creator', 'HN']]);
w.S.runSetup();
assert.ok(/^SETUP successful/.test(summary(s.tab)), summary(s.tab));
got = JSON.parse(w.B.doGet({ parameter: { link: token } }).text);
assert.deepStrictEqual(got.tracks.map((t) => t.track), ['Track A', 'Track B', 'Track C', 'Track AA'], 'SETUP refreshed the backend');
ok('a duplicate (B1 = B01) or invalid ID stops SETUP with the link kept; after a fix, SETUP refreshes tablets');

// 6. A new Competition Date: C4 warns, SETUP makes a new link, the old one is refused.
s.tab.getRange(4, 2).setValue('01/01/2030');
w.S.onEdit({ range: s.tab.getRange(4, 2) });
assert.ok(/Competition Date changed: the scoring link below is for /.test(status(s.tab, 4)));
w.S.runSetup();
assert.notEqual(String(s.tab.getRange(20, 2).getValue()), link);
assert.equal(s.tab.getRange(19, 1).getValue(), 'Scoring link for 01/01/2030');
got = JSON.parse(w.B.doGet({ parameter: { link: token } }).text);
assert.ok(/link is for .*, but the Competition Date in Contest Setup is now 01\/01\/2030/.test(got.error), got.error);
s.tab.getRange(4, 2).setValue(TODAY);
w.S.runSetup();
assert.equal(String(s.tab.getRange(20, 2).getValue()), link, 'the same day gives the same link');
ok('date change: warning in C4, a new link, the old link refused until the date is set back');

// 7. The binding: moved Setup, trashed file, backend without access.
w.google.items[s.id].parents = [w.google.folder('Elsewhere').id];
w.S.runSetup();
assert.ok(/bound to the Contest Folder .* Move this Setup back into that folder, or use a new Setup copy/.test(status(s.tab, 9)));
w.google.items[s.id].parents = [folder];
w.google.items[explorerId].trashed = true;
w.S.runSetup();
assert.ok(/The Explorer file Setup uses is in the Trash/.test(status(s.tab, 12)), status(s.tab, 12));
w.google.items[explorerId].trashed = false;
w.google.deny('backend', s.id);
w.S.runSetup();
assert.ok(/cannot open this Contest Setup file.*Share the Contest Folder with/.test(status(s.tab, 11)), status(s.tab, 11));
w.google.allow('backend', s.id);
w.S.runSetup();
assert.ok(/^SETUP successful/.test(summary(s.tab)));
ok('bound for good: a moved Setup, a trashed Category file, a backend without access are refused, then recover');

// 8. A typo in the Team ID List during the contest: scoring goes on, cache or not; SETUP
// refuses the list and keeps the link and the record it had.
const submit = (team, level) => JSON.parse(w.google.as('backend', () => w.B.doPost({ postData: { contents: JSON.stringify({
  key: 'shared-key-test', link: token, submissionId: 'run-' + Math.random(), deviceId: 'd1', judge: 'Track A', team, level,
  round: 1, totalScore: 40, missionTime: '1:02.50', tryCount: 2, scores: {}, userAgent: 'test' }) } }).text));
const recorded = s.setup.getDeveloperMetadata()[0].getValue();
list.getRange(1, 1, 1, 2).setValues([['TEAM', 'CATEGORY']]);
list.getRange(2, 1, 1, 2).setValues([['a1', 'Explorr']]);
Object.keys(w.google.cacheStore).forEach((k) => delete w.google.cacheStore[k]);
got = JSON.parse(w.google.as('backend', () => w.B.doGet({ parameter: { link: token } }).text));
assert.equal(got.ok, true, got.error);
assert.equal(submit('A1', 'explorer').ok, true, 'A1 is still an Explorer team');
w.S.runSetup();
assert.ok(/Row 1 must have exactly these columns/.test(status(s.tab, 11)), status(s.tab, 11));
assert.equal(s.setup.getDeveloperMetadata()[0].getValue(), recorded, 'the record is kept');
assert.equal(String(s.tab.getRange(20, 2).getValue()), link, 'and the link');
assert.equal(submit('A1', 'explorer').ok, true);
list.getRange(1, 1, 1, 2).setValues([['TEAM ID', 'CATEGORY']]);
list.getRange(2, 1, 1, 2).setValues([['A1', 'Explorer']]);
w.S.runSetup();
assert.ok(/^SETUP successful/.test(summary(s.tab)), summary(s.tab));
ok('a typo in the Team ID List: Config and Submit go on after the cache expires; SETUP refuses it, record and link kept');

// 9. The backend cannot open the Team ID List: Config still reads, Result cannot; SETUP says so.
w.google.deny('backend', listId);
w.S.runSetup();
assert.ok(/SETUP not complete/.test(summary(s.tab)), summary(s.tab));
assert.ok(/cannot open the Team ID List.*Share the Contest Folder with/.test(status(s.tab, 12)), status(s.tab, 12));
w.google.allow('backend', listId);
w.S.runSetup();
assert.ok(/^SETUP successful/.test(summary(s.tab)), summary(s.tab));
ok('a backend that cannot open the Team ID List: SETUP not complete, with the sharing hint on the Category');

// 10. A record over RECORD_LIMIT is refused in words, before anything is recorded.
{
  const small = world((src) => src.replace('const RECORD_LIMIT = 25000;', 'const RECORD_LIMIT = 300;'));
  const f = small.google.folder('Big').id;
  const big = copyTemplate(small, f);
  small.google.items[f].access = { FILL_BACKEND_ACCOUNT: 'EDIT' };
  small.S.runSetup();
  const bigList = small.google.tab(named(small.google, f, 'Team ID List')[0].id);
  TEAMS.forEach((row, i) => bigList.getRange(2 + i, 1, 1, 8).setValues([row]));
  small.S.runSetup();
  assert.ok(/Too many teams for one contest: 4 teams need \d+ characters, and the limit is 300/.test(status(big.tab, 11)),
    status(big.tab, 11));
  assert.equal(big.setup.getDeveloperMetadata().length, 0, 'nothing recorded');
  assert.equal(big.tab.getRange(20, 2).getValue(), '', 'no link');
}
ok('a team list too long for the record is refused in words, nothing recorded');

// 11. A row of TEAM ID and CATEGORY alone is a slot, not a team: skipped unchecked, said in Status.
{
  const ws = world();
  const f = ws.google.folder('Slots').id;
  const st = copyTemplate(ws, f);
  ws.google.items[f].access = { FILL_BACKEND_ACCOUNT: 'EDIT' };
  ws.S.runSetup();
  const slotList = ws.google.tab(named(ws.google, f, 'Team ID List')[0].id);
  const blank = ['', '', '', '', '', ''];
  const rows = TEAMS.concat([
    ['C1', 'Explorer'].concat(blank),   // a slot: Track C never appears
    ['A1', 'Creator'].concat(blank),    // a slot with A1's ID: not a duplicate
    ['zz9', 'Senior'].concat(blank),    // a slot is not checked
    ['D4', ''].concat(blank)            // a TEAM ID alone
  ]);
  rows.forEach((row, i) => slotList.getRange(2 + i, 1, 1, 8).setValues([row]));
  ws.S.runSetup();
  assert.ok(/^SETUP successful/.test(summary(st.tab)), summary(st.tab) + ' | ' + status(st.tab, 11));
  assert.ok(/Ready: 4 teams in 3 Tracks; the backend read it\. 4 rows have no STATE, CODE, SCHOOL or STU: not counted as teams\./
    .test(status(st.tab, 11)), status(st.tab, 11));
  const rec = JSON.parse(st.setup.getDeveloperMetadata()[0].getValue());
  assert.deepStrictEqual(rec.teams, { Explorer: 'A1 B01', Creator: 'A2', Innovator: '', Master: 'AA3' });

  // Details on a row make it a team, checked like any other.
  slotList.getRange(7, 3).setValue('HN');
  ws.S.runSetup();
  assert.ok(/row 7: TEAM ID "A1" is the same team as row 2/.test(status(st.tab, 11)), status(st.tab, 11));
  slotList.getRange(7, 1, 1, 3).setValues([['A5', 'Creator', 'HN']]);
  ws.S.runSetup();
  assert.ok(/^SETUP successful/.test(summary(st.tab)), summary(st.tab));
  assert.deepStrictEqual(JSON.parse(st.setup.getDeveloperMetadata()[0].getValue()).teams.Creator, 'A2 A5');

  // Slots alone are no teams at all.
  const wz = world();
  const fz = wz.google.folder('Only slots').id;
  const sz = copyTemplate(wz, fz);
  wz.google.items[fz].access = { FILL_BACKEND_ACCOUNT: 'EDIT' };
  wz.S.runSetup();
  const onlySlots = wz.google.tab(named(wz.google, fz, 'Team ID List')[0].id);
  onlySlots.getRange(2, 1, 2, 2).setValues([['A1', 'Explorer'], ['A2', 'Creator']]);
  wz.S.runSetup();
  assert.ok(/No teams under the header\. 2 rows have no STATE, CODE, SCHOOL or STU: not counted as teams\. A team needs at least one of STATE, CODE, SCHOOL, STU1, STU2, STU3\./
    .test(status(sz.tab, 11)), status(sz.tab, 11));
  assert.equal(sz.setup.getDeveloperMetadata().length, 0, 'nothing recorded');
}
ok('a row of TEAM ID and CATEGORY alone is skipped and counted in Status; details make it a team; slots alone are no teams');

console.log(passed + ' groups passed');
