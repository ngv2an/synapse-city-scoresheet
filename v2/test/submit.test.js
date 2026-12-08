// Tests for v2/submit.js: the backend comes only from the page link, every request carries
// the link's key, photos and runs carry the Category, busy runs are resent with the same id,
// and the link refusals match the backend's wording.
// Run with Node 18+:   node v2/test/submit.test.js
// submit.js runs in a small browser stand-in (fetch, localStorage, timers, a fake clock).
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'submit.js'), 'utf8');
const DEPLOYMENT = 'AKfyc' + 'x'.repeat(40);
const EXEC = 'https://script.google.com/macros/s/' + DEPLOYMENT + '/exec';

let passed = 0;
let failed = 0;
async function group(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('ok   ' + name);
  } catch (err) {
    failed += 1;
    console.log('FAIL ' + name + '\n     ' + String(err && err.message ? err.message : err).split(/\r?\n/)[0]);
  }
}

/**
 * A fresh submit.js opened with `search` (the page's query string). `server(body, n)` answers
 * the n-th POST: { json } | { html } | { status } | { drop: true }; null means ok.
 * Pauses resolve at once and move the clock.
 */
function load(search, server) {
  let now = Date.UTC(2026, 11, 8, 2, 0, 0);
  const store = {};
  const posts = [];
  const postUrls = [];
  const gets = [];
  const pauses = [];
  let seq = 0;

  class FakeDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(now); }
    static now() { return now; }
  }
  const fakeMath = Object.create(Math);
  fakeMath.random = () => 0.5;

  function reply(answer, url) {
    return new Promise((resolve, reject) => setImmediate(() => {
      if (answer.drop) { reject(new TypeError('Failed to fetch')); return; }
      const text = answer.html !== undefined ? answer.html : JSON.stringify(answer.json);
      resolve({ ok: !answer.status, status: answer.status || 200, url, text: async () => text });
    }));
  }

  function fetchFake(url, opts) {
    if (!opts || opts.method !== 'POST') {
      gets.push(url);
      return reply({ json: { ok: true, tracks: [] } }, url);
    }
    const body = JSON.parse(opts.body);
    posts.push(body);
    postUrls.push(url);
    const answer = (server && server(body, posts.length)) || { json: { ok: true, row: posts.length + 1, photoUrl: 'https://drive.google.com/file/d/p/view' } };
    return reply(answer, url);
  }

  const context = vm.createContext({
    window: { location: { search }, crypto: { randomUUID: () => 'uuid-' + (++seq) } },
    navigator: { onLine: true },
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    },
    fetch: fetchFake,
    AbortController,
    URLSearchParams,
    setTimeout: (fn, ms) => {
      if (String(fn).indexOf('abort()') !== -1) return ++seq;
      pauses.push(ms);
      now += ms;
      setImmediate(fn);
      return ++seq;
    },
    clearTimeout: () => {},
    Date: FakeDate, Math: fakeMath, JSON, Promise, Map, Array, Object, String, Number, Error, TypeError, RegExp,
    encodeURIComponent,
  });
  vm.runInContext(SOURCE + '\n;this.SheetSubmit = SheetSubmit;', context);
  return { S: context.SheetSubmit, store, posts, postUrls, gets, pauses };
}

const LINK = '?endpoint=' + DEPLOYMENT + '&key=k-123&link=TOKEN';
const run = (id, extra) => Object.assign({
  submissionId: id, sheetId: 'TOKEN', judge: 'Track B', team: 'B02', level: 'creator', round: 1,
  totalScore: 10, photoUrl: 'https://drive.google.com/file/d/p/view',
}, extra || {});

async function main() {
  await group('no endpoint or no key in the link: not configured, nothing is sent', async () => {
    for (const search of ['', '?link=TOKEN', '?endpoint=short&key=k', '?key=k-123&link=TOKEN',
      '?endpoint=' + DEPLOYMENT + '&link=TOKEN', '?endpoint=' + DEPLOYMENT + '&key=&link=TOKEN',
      '?endpoint=https://evil.example/macros/s/' + DEPLOYMENT + '/exec&key=k']) {
      const t = load(search);
      assert.equal(t.S.isConfigured(), false, search);
      const meta = await t.S.fetchMetadata('TOKEN');
      assert.equal(meta.ok, false);
      await assert.rejects(t.S.uploadPhoto('TOKEN', 'data:image/jpeg;base64,AA', 'creator'), /link is incomplete/);
      await assert.rejects(t.S.deliver(run('r0')), /link is incomplete/);
      assert.equal(t.gets.length + t.posts.length, 0, search);
    }
  });

  await group('endpoint from the link: a bare deployment id or the full /exec URL', async () => {
    assert.equal(load(LINK).S.ENDPOINT, EXEC);
    assert.equal(load('?endpoint=' + encodeURIComponent(EXEC) + '&key=k').S.ENDPOINT, EXEC);
    assert.equal(load(LINK).S.isConfigured(), true);
  });

  await group('queue key is v2 and per backend', async () => {
    const a = load(LINK);
    a.S.saveItem(run('q1'));
    const keys = Object.keys(a.store);
    assert.deepEqual(keys, ['scoresheet.v2.pendingSubmissions.' + a.S.backendScope()]);
    const b = load('?endpoint=AKfyc' + 'y'.repeat(40) + '&key=k');
    assert.notEqual(b.S.backendScope(), a.S.backendScope());
    assert.equal(a.S.configCacheKey('scoresheet.v2.config.', 'TOKEN'),
      'scoresheet.v2.config.' + a.S.backendScope() + '.TOKEN');
    assert.equal(a.S.pending(), 1);
  });

  await group('fetchMetadata: GET on the endpoint with the link', async () => {
    const t = load(LINK);
    await t.S.fetchMetadata('A/B+C');
    assert.deepEqual(t.gets, [EXEC + '?sheetId=A%2FB%2BC']);
  });

  await group('uploadPhoto: key, link, Category and a fresh photo id', async () => {
    const t = load(LINK);
    const got = await t.S.uploadPhoto('TOKEN', 'data:image/jpeg;base64,AA', 'innovator');
    assert.equal(t.posts.length, 1);
    const body = t.posts[0];
    assert.equal(t.postUrls[0], EXEC);
    assert.equal(body.key, 'k-123');
    assert.equal(body.action, 'photo');
    assert.equal(body.sheetId, 'TOKEN');
    assert.equal(body.level, 'innovator');
    assert.equal(body.photoId, got.photoId);
    assert.equal(got.photoUrl, 'https://drive.google.com/file/d/p/view');
  });

  await group('deliver: the run goes out as given (level, Track) with the key; leaves the queue', async () => {
    const t = load(LINK);
    const item = run('r1');
    t.S.saveItem(item);
    const data = await t.S.deliver(item);
    assert.equal(data.ok, true);
    assert.equal(t.posts[0].key, 'k-123');
    assert.equal(t.posts[0].level, 'creator');
    assert.equal(t.posts[0].judge, 'Track B');
    assert.equal(t.S.getItem('r1'), null);
  });

  await group('deliver: busy is resent with the same Submission ID until confirmed', async () => {
    const busy = { json: { ok: false, busy: true, error: 'Server busy: too many Submits at once.' } };
    const t = load(LINK, (body, n) => (n <= 2 ? busy : null));
    const item = run('r2');
    t.S.saveItem(item);
    const notes = [];
    const data = await t.S.deliver(item, (info) => notes.push(info.queued));
    assert.equal(data.viaRetry, true);
    assert.deepEqual(t.posts.map((p) => p.submissionId), ['r2', 'r2', 'r2']);
    assert.deepEqual(t.pauses, [2500, 5000]);
    assert.deepEqual(notes, [true, true]);
    assert.equal(t.S.getItem('r2'), null);
  });

  await group('deliver: a link refusal is not resent; the run stays, flagged, linkRefused', async () => {
    const refusal = 'This scoresheet link is not valid today. Ask the contest organiser for the link.';
    const t = load(LINK, () => ({ json: { ok: false, error: 'Error: ' + refusal } }));
    const item = run('r3');
    t.S.saveItem(item);
    const err = await t.S.deliver(item).then(() => null, (e) => e);
    assert.ok(err);
    assert.equal(err.linkRefused, true);
    assert.equal(err.blockReason, 'server-error');
    assert.equal(t.posts.length, 1);
    assert.equal(t.S.getItem('r3').blocked, 'server-error');
    assert.equal(t.S.blocked(), 1);
  });

  await group('deliver: a Category refusal is an answer, not an overload', async () => {
    const t = load(LINK, () => ({ json: { ok: false, error: 'Team B02 is in Creator, not Explorer.' } }));
    const err = await t.S.deliver(run('r4', { level: 'explorer' })).then(() => null, (e) => e);
    assert.equal(err.linkRefused, false);
    assert.equal(t.posts.length, 1);
  });

  await group('link refusals and configRefusal match the backend wording', async () => {
    const contest = fs.readFileSync(path.join(ROOT, 'backend', 'Contest.gs'), 'utf8');
    const t = load(LINK);
    for (const text of t.S.LINK_REFUSED_ERRORS) assert.ok(contest.indexOf("'" + text + "'") !== -1, text);
    assert.ok(t.S.configRefusal({ ok: false, error: 'Error: Missing scoresheet link.' }));
    assert.ok(t.S.configRefusal({ ok: false, error: 'This scoresheet link is for 07/12/2026, but ...' }));
    assert.equal(t.S.configRefusal({ ok: false, error: 'HTTP 503' }), null);
    assert.equal(t.S.configRefusal({ ok: true }), null);
  });

  await group('no route, inbox or hard-coded backend left in the client', async () => {
    const script = fs.readFileSync(path.join(ROOT, 'script.js'), 'utf8');
    for (const text of [SOURCE, script]) {
      assert.ok(!/refreshRoute|startRouteRefresh|inbox|FALLBACK_ID/i.test(text));
      assert.ok(!/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,}/.test(text));
      assert.ok(!/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{20,}/.test(text));
    }
    // The Device ID is the tablet's, shared with v1 on purpose; every other key is v2's own.
    assert.ok(!/scoresheet\.(?!v2\.|deviceId)[a-z]/i.test(script.replace(/\/\/.*$/gm, '')), 'storage keys are scoresheet.v2.*');
  });

  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  if (failed) process.exitCode = 1;
}

main();
