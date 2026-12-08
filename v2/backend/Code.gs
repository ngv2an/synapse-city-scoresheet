/**
 * Synapse City Scoresheet v2 — the backend: Config for the scoresheet, Submit, photos, Ranking.
 *
 * v2 is a new version, not an upgrade: it reads only contests made with Contest Setup v2
 * (v2/contest-setup) and is deployed as its own web app. Nothing of v1 is read or kept.
 *
 * One Apps Script project made of these files, one editor file each, same names:
 *
 *   Code.gs        this file: the values to fill in before a release, and shared helpers
 *   Contest.gs     a contest (its Setup file and Team ID List), link tokens, doGet
 *   XxteaToken.gs  the token module, copied unchanged from the v1 backend
 *   Submit.gs      doPost: Submit, dedupe, the per-file section, the Scores tab
 *   Photo.gs       photo upload into the contest's Photos folder
 *   Logs.gs        the log workbook and its dashboard
 *   Ranking.gs     Rebuild Ranking, the Ranking and Result tabs
 *
 * Apps Script loads every file into one global scope, so any function may call any other.
 * Top-level code (a constant's value) uses only its own file (backend.test.js checks it).
 *
 * Deploy (once):
 *   1. Create one standalone project at script.google.com and paste every file above into it.
 *   2. Fill in the values below. Run xxteaTokenInitSecret() once from the editor.
 *   3. Deploy › New deployment › Web app; Execute as: Me; Who has access: Anyone.
 *   4. Put the /exec URL into WEB_APP_URL, and the same URL and SETUP_KEY into
 *      v2/contest-setup/Code.gs (BACKEND_URL, BACKEND_KEY, SETUP_KEY).
 *   5. Deploy › Manage deployments › Edit › Version: New version. The /exec URL stays.
 *
 * The scoresheet page needs no change for a new backend: every link carries the deployment
 * and its key (SCORESHEET_URL_PREFIX).
 *
 * This repository is public. Only placeholders are kept here: fill the real values in the
 * Apps Script editor, never in a commit.
 */

// The scoresheet page that scoring links open.
const PAGE_URL = 'https://ngv2an.github.io/synapse-city-scoresheet/v2/';
// This deployment's /exec URL. Scoring links name it, and Ranking links call it.
const WEB_APP_URL = 'https://script.google.com/macros/s/FILL_DEPLOYMENT_ID/exec';
// The scoresheet's key. Not a secret (every link carries it); it keeps stray requests out.
const SHARED_KEY = 'FILL_SHARED_KEY';
// Contest Setup's key, the same value as SETUP_KEY in v2/contest-setup/Code.gs and different
// from SHARED_KEY. Shared only with trusted organisers. Empty disables Setup's way in.
const SETUP_KEY = 'FILL_FROM_VAULT';
// One log workbook for every contest, one tab per Category ('Logs - Explorer', ...).
const LOG_SHEET_ID = 'FILL_LOG_SHEET_ID';
// What GET ?action=ping answers. Change it with every release.
const BACKEND_BUILD = '2026-12-08 scoresheet v2';

const LEVEL_ORDER = ['Explorer', 'Creator', 'Innovator', 'Master'];
const SCORE_SHEET_PREFIX = 'Scores - ';
const SUBMISSION_TIME_FORMAT = 'HH:mm:ss';
const SHEET_URL_PREFIX = 'https://docs.google.com/spreadsheets/d/';

/** The deployment ID inside WEB_APP_URL: what a scoring link names as its endpoint. */
const DEPLOYMENT_ID = (/\/macros\/s\/([A-Za-z0-9_-]+)\/exec/.exec(WEB_APP_URL) || ['', ''])[1];
/**
 * Every scoring link: the page, this backend and its key, then the token. Made here only, so
 * one scoresheet page serves any number of backends.
 */
const SCORESHEET_URL_PREFIX = PAGE_URL + '?endpoint=' + DEPLOYMENT_ID
  + '&key=' + encodeURIComponent(SHARED_KEY) + '&link=';

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function secondsBetween_(from, to) {
  return Number(((to - from) / 1000).toFixed(2));
}

function secondsSince_(from) {
  return secondsBetween_(from, Date.now());
}

function cellText_(value) {
  return String(value === null || value === undefined ? '' : value).trim();
}

function errorText_(err) {
  return err && err.message ? err.message : String(err);
}

/** The ID in a Google URL, or the input itself when it is already an ID. */
function rawSheetId_(input) {
  const str = String(input || '').trim();
  const match = str.match(/\/d\/([a-zA-Z0-9-_]+)/);
  return match ? match[1] : str;
}

/** 'explorer', 'EXPLORER ' ... as 'Explorer'; '' for anything that is not a Category. */
function levelTitle_(value) {
  const text = cellText_(value).toLowerCase();
  return LEVEL_ORDER.filter(function (level) { return level.toLowerCase() === text; })[0] || '';
}
