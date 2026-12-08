/**
 * Sends one scoring run to a Google Sheet through a Google Apps Script Web App.
 *
 * The key detail is in post(): do NOT set a 'Content-Type: application/json' header.
 * A string body is tagged text/plain, which makes this a simple request and skips the
 * preflight. Apps Script only exposes doGet/doPost and cannot answer OPTIONS.
 *
 * ENDPOINT is the single central deployment used by every spreadsheet copy. Each request
 * includes a sheetId, so copied spreadsheets never need their own Apps Script deployment.
 * Fill in ENDPOINT and SHARED_KEY to match Code.gs in the Leanbot-Team repo,
 * under SynapseCity/Scoresheet/AppScript/.
 *
 * Scoresheet Option B: Submit alone may go to scoresheet-inbox (BACKEND_SUBMIT) instead,
 * when Apps Script's ?action=route says so (see route()). Config, photos and the route
 * itself always stay on ENDPOINT.
 */
const SheetSubmit = (() => {
  // TEST page: the backend comes with the link, so one page serves any number of test backends:
  //   ?endpoint=<deployment ID>&key=<that backend's SHARED_KEY>&link=<token>
  // The deployment ID is the part of the web app URL between /macros/s/ and /exec; the whole URL
  // works too. A backend puts all of it in its SCORESHEET_URL_PREFIX ('…/test/?endpoint=…&key=…&link='),
  // and every link it makes carries it. Only an Apps Script web app is taken: anything else (or
  // ?link= alone) and the page uses DEFAULT_ENDPOINT and DEFAULT_SHARED_KEY below.
  const DEFAULT_ENDPOINT = 'https://script.google.com/macros/s/AKfycbyejSPMev4C4oUB_rDWabIMHUJRDtFFmS7qhL_PCn0kNOHIE3vA7dT6eOqdgLyTJV9jWw/exec';
  const DEFAULT_SHARED_KEY = 'Vruw_Ye0X4QHSrNPwtE9Ap2VJhGG5AhG';
  const PAGE_PARAMS = new URLSearchParams(typeof window !== 'undefined' && window.location ? window.location.search : '');
  const ENDPOINT_PATTERN = /^(?:https:\/\/script\.google\.com\/macros\/s\/)?([A-Za-z0-9_-]{20,})(?:\/exec)?$/;
  const ENDPOINT_MATCH = (PAGE_PARAMS.get('endpoint') || '').trim().match(ENDPOINT_PATTERN);
  // Either form makes one URL, so a backend keeps one queue whichever way its links name it.
  const ENDPOINT_FROM_LINK = ENDPOINT_MATCH ? 'https://script.google.com/macros/s/' + ENDPOINT_MATCH[1] + '/exec' : '';
  const ENDPOINT = ENDPOINT_FROM_LINK || DEFAULT_ENDPOINT;
  const SHARED_KEY = (ENDPOINT_FROM_LINK && PAGE_PARAMS.get('key')) || DEFAULT_SHARED_KEY;
  // One queue per backend (backendScope hashes ENDPOINT), apart from every other page on ngv2an.github.io:
  // a run waiting to be sent is only ever sent to the backend it was scored on.
  const QUEUE_KEY = 'scoresheet.test.pendingSubmissions.' + backendScope();
  // Which contest backend this page talks to, for the messages a judge sees: 'LIVE' here, 'TEST' on the TEST page
  // copy. Keep it on one line (the TEST page copy swaps it by text).
  const BACKEND_LABEL = 'TEST';

  // Scoresheet Option B: where Submit goes when the route is 'backend'. The QA build sets
  // https://scoresheet-qa.pythaverse.space/v1/submit here. Keep each on one line: the load
  // test swaps them by text.
  const BACKEND_SUBMIT = 'https://scoresheet.pythaverse.space/v1/submit';
  // The hard kill (rollback L3): false sends every Submit to ENDPOINT, whatever the route says.
  // Off on the TEST page: the inbox takes LIVE links only, so a test run always goes to its own backend.
  const BACKEND_ENABLED = false;
  // The route this tablet sends Submit on, 'gas' (ENDPOINT) or 'backend' (BACKEND_SUBMIT).
  // Kept across reloads; Apps Script's Script Property SUBMIT_ROUTE is what sets it.
  const ROUTE_KEY = 'scoresheet.test.route.' + backendScope();
  const ROUTE_TIMEOUT_MS = 5000;
  // Asked again every 5 min, plus or minus a minute so 200 tablets do not ask together.
  const ROUTE_REFRESH_MS = 5 * 60 * 1000;
  const ROUTE_REFRESH_JITTER_MS = 60 * 1000;
  // Backend failures in a row (overload or a dropped connection, while online) before this
  // tablet asks for the route again rather than waiting for the timer.
  const ROUTE_FAILURES_BEFORE_REFRESH = 3;
  // Photo uploads keep their own policy: up to three tries, no timeout.
  const RETRIES = 2;
  const RETRY_DELAY = 900;

  // Submit policy (see SUBMISSION-TIMEOUT.md). Every Submit OK in the logs took under 10 s
  // on the server; 45 s clears the 30 s the server used to wait for its lock (4 s since
  // Leanbot-Team#14), with room for the rest. It does not promise the first request has
  // stopped running on the server.
  const SUBMIT_TIMEOUT_MS = 45000;
  // The backend answers within 5 s or says busy (503), so a request still open at 15 s is
  // treated as an overload there: queued and resent with the same id, like a busy reply.
  const BACKEND_SUBMIT_TIMEOUT_MS = 15000;
  // Review round 4: a run whose photo pre-upload failed carries the photo itself (0.4-1.3 MB
  // of base64), which a 200-500 kbit/s venue link cannot send in 15 s. Its timeout grows by
  // the bytes at 200 kbit/s (25 bytes per ms), up to 90 s. The edge buffers the body before
  // it reaches the inbox, so only this timer limits a slow upload. Runs without photo bytes
  // (the pre-upload worked) keep 15 s. See submitTimeoutFor().
  const BACKEND_MIN_BYTES_PER_MS = 25;
  const BACKEND_SUBMIT_TIMEOUT_MAX_MS = 90000;
  // Outside a busy server, a send is still at most two requests, the same id on both, as
  // before #14: one more after a timeout or a dropped connection while offline, then the
  // run waits for a person (timeout) or for the network (offline queue).
  const SUBMIT_MAX_ATTEMPTS = 2;

  // Leanbot-Team#14: a busy or overloaded server (its { busy: true } reply, a lock timeout,
  // "too many simultaneous" executions, an answer that was not JSON, an HTTP 5xx/429, or a
  // dropped connection while the device says it is online) is not an error the judge has to
  // act on. The run stays queued and is sent again with the same Submission ID after a
  // random pause that grows each time: 1-4 s, 2-8 s, 4-16 s, then 3.75-15 s from there on,
  // until the server confirms it. Random, so 40 tablets turned away together do not all
  // come back together. Past SUBMIT_QUEUE_LIMIT_MS of that it stops and is set aside like
  // any other server error, for Retry / Resubmit - a backend that is broken rather than busy
  // must not look like a queue for ever.
  const SUBMIT_BACKOFF_BASE_MS = 1000;
  const SUBMIT_BACKOFF_CAP_MS = 15000;
  const SUBMIT_QUEUE_LIMIT_MS = 10 * 60 * 1000;
  // A photo sent ahead of its run: an overloaded Apps Script is tried again with the same
  // backoff for this long, so the run that follows can still carry a Drive URL.
  const PHOTO_QUEUE_LIMIT_MS = 90 * 1000;
  // What the server says when it ran out of executions or lock time, in the words Apps
  // Script and Code.gs use. Only errors raised before anything is written use these words
  // without the row being on the Sheet; Code.gs answers ok for a run whose row is written.
  const OVERLOAD_PATTERN = /busy|lock timeout|another process was holding the lock|too many simultaneous|service invoked too many times|try again later|rate limit/i;
  // Review round 4: the inbox's link refusals, exactly as Inbox/contract.js (and Code.gs) word
  // them: LINK_NOT_VALID_TODAY (a bad or old token, or a file missing from the inbox's
  // allowlist) and MISSING_LINK. Apps Script is the authority on links, so a run the inbox
  // refuses for its link is sent there once instead of being set aside (postSubmit).
  const LINK_REFUSED_ERRORS = [
    'This scoresheet link is not valid today. Ask the contest organiser for the link.',
    'Missing scoresheet link.'
  ];

  /**
   * The backend part of every Config cache key (Leanbot-Team#14, 07/11): a short hash of ENDPOINT, so a link opened on
   * the TEST page never shows Config cached from the LIVE backend, and the reverse, even with the same token.
   */
  function backendScope() {
    let h = 0x811c9dc5;
    for (let i = 0; i < ENDPOINT.length; i += 1) h = Math.imul(h ^ ENDPOINT.charCodeAt(i), 0x01000193) >>> 0;
    return 'b' + h.toString(16).padStart(8, '0');
  }

  function configCacheKey(prefix, scope) {
    return prefix + backendScope() + '.' + scope;
  }

  /**
   * A Config answer that refuses the link itself (the backend cannot read the token: a link from the other contest's
   * Setup, or not for today), as opposed to a transport failure. null when it is not a refusal. A refusal must not
   * leave a stored Config on screen; a transport failure (no signal at the venue) keeps it, so a phone can still score.
   */
  function configRefusal(data) {
    if (!data || data.ok) return null;
    const error = String(data.error || '').replace(/^Error:\s*/, '');
    if (LINK_REFUSED_ERRORS.indexOf(error) === -1 && !/not valid today|Missing scoresheet link|link is for /i.test(error)) return null;
    const hint = BACKEND_LABEL === 'TEST'
      ? ' This is the TEST page: use only links from "TEST Contest Setup v6".'
      : ' This is the LIVE contest page: use the link from your contest Setup file, for today.';
    return { error, message: 'This link does not belong to the ' + BACKEND_LABEL + ' scoresheet, or it is not for today.' + hint };
  }

  function isConfigured() {
    return ENDPOINT.indexOf('https://script.google.com/') === 0;
  }

  // crypto.randomUUID only exists in a secure context, and a competition venue often
  // serves over plain http on a LAN IP. The id still has to be stable to block duplicates.
  function newId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'sub-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  // Same prefix Code.gs checks before it trusts a photoUrl sent by the client.
  const PHOTO_URL_PREFIX = 'https://drive.google.com/';

  // One Submit request per tablet on the wire at a time (#14), whichever run it carries:
  // first Submit, flush, Resubmit and every queued resend wait their turn here. A run that is
  // pausing between resends does not hold it. Photo uploads keep their own path.
  let wire = Promise.resolve();
  function onWire(send) {
    const turn = wire.then(() => send());
    wire = turn.then(() => {}, () => {});
    return turn;
  }

  // One promise per submissionId while it is on the wire. Submit, flush and Resubmit all
  // send through deliver(), so a second caller for the same run waits on the first request
  // instead of starting another one.
  const inFlight = new Map();

  function hasPhotoUrl(item) {
    return !!item && String(item.photoUrl || '').indexOf(PHOTO_URL_PREFIX) === 0;
  }

  // The route held for this page, for a browser whose storage throws (private mode, blocked
  // site data). Storage, when it works, is shared with other tabs and wins.
  let routeInMemory = 'gas';
  let backendFailures = 0;
  let routeRefreshing = null;
  let routeTimer = null;

  function isRoute(value) {
    return value === 'gas' || value === 'backend';
  }

  /** 'backend' or 'gas'. 'gas' until Apps Script says otherwise, and always with the kill on. */
  function route() {
    if (!BACKEND_ENABLED) return 'gas';
    try {
      const stored = localStorage.getItem(ROUTE_KEY);
      if (isRoute(stored)) return stored;
    } catch (err) { /* fall back to this page's copy */ }
    return routeInMemory;
  }

  function setRoute(value) {
    if (!isRoute(value)) return;
    routeInMemory = value;
    try {
      localStorage.setItem(ROUTE_KEY, value);
    } catch (err) { /* this page still follows it */ }
  }

  /**
   * Asks Apps Script which route Submit should take (GET ?action=route, no sheet opened) and
   * follows the answer. Never rejects: a route request that fails, times out or answers
   * anything but backend or gas leaves the route as it was. One request at a time.
   */
  function refreshRoute() {
    if (routeRefreshing) return routeRefreshing;
    if (!isConfigured()) return Promise.resolve(route());

    routeRefreshing = (async () => {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => { controller.abort(); }, ROUTE_TIMEOUT_MS) : null;
      try {
        const res = await fetch(ENDPOINT + '?action=route', { signal: controller ? controller.signal : undefined });
        if (res.ok) {
          const data = JSON.parse(await res.text());
          if (data && data.ok && isRoute(data.route)) setRoute(data.route);
        }
      } catch (err) {
        /* keep the route this tablet has */
      } finally {
        if (timer) clearTimeout(timer);
      }
      return route();
    })().finally(() => { routeRefreshing = null; });
    return routeRefreshing;
  }

  /** Asks for the route every ROUTE_REFRESH_MS, give or take ROUTE_REFRESH_JITTER_MS. */
  function startRouteRefresh() {
    if (routeTimer) return;
    const delay = ROUTE_REFRESH_MS + Math.round((Math.random() * 2 - 1) * ROUTE_REFRESH_JITTER_MS);
    routeTimer = setTimeout(() => {
      routeTimer = null;
      refreshRoute();
      startRouteRefresh();
    }, delay);
  }

  /**
   * Counts backend failures in a row and, at ROUTE_FAILURES_BEFORE_REFRESH while the device
   * is online, asks for the route again. Returns that request (or null), so the next request
   * of the send can wait for the answer and go where it says.
   */
  function noteBackendResult(err) {
    if (!err) { backendFailures = 0; return null; }
    if (isOffline() || !(isOverload(err) || err.kind === 'transport')) return null;
    backendFailures += 1;
    if (backendFailures < ROUTE_FAILURES_BEFORE_REFRESH) return null;
    backendFailures = 0;
    return refreshRoute();
  }

  function readQueue() {
    try {
      const raw = JSON.parse(localStorage.getItem(QUEUE_KEY));
      return Array.isArray(raw) ? raw.filter((item) => item && item.submissionId) : [];
    } catch (err) {
      return [];
    }
  }

  /**
   * 'full' when every item was stored as given, 'lite' when room was made by dropping base64
   * that an item no longer needs (it already has a Drive URL), false when nothing was
   * written. A photo another run still depends on is never dropped to make room.
   */
  function writeQueue(queue) {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
      return 'full';
    } catch (err) {
      const lighter = queue.map((item) => (
        item.photoBase64 && hasPhotoUrl(item) ? Object.assign({}, item, { photoBase64: '' }) : item
      ));
      try {
        localStorage.setItem(QUEUE_KEY, JSON.stringify(lighter));
        return 'lite';
      } catch (err2) {
        return false;
      }
    }
  }

  // Every change below is read, edit by id, write - with no await in between - so two paths
  // in this tab can never write back a copy of the queue that is missing the other's item.

  /** Adds or replaces the run with this submissionId. Returns what writeQueue returned. */
  function saveItem(item) {
    const queue = readQueue().filter((entry) => entry.submissionId !== item.submissionId);
    queue.push(item);
    return writeQueue(queue);
  }

  function getItem(id) {
    return readQueue().find((entry) => entry.submissionId === id) || null;
  }

  function updateItem(id, patch) {
    const queue = readQueue();
    const index = queue.findIndex((entry) => entry.submissionId === id);
    if (index < 0) return false;

    queue[index] = Object.assign({}, queue[index], patch);
    return writeQueue(queue);
  }

  function removeItem(id) {
    const queue = readQueue();
    const kept = queue.filter((entry) => entry.submissionId !== id);
    if (kept.length === queue.length) return true;
    return !!writeQueue(kept);
  }

  /**
   * Apps Script answers a POST with a 302 to a one-shot script.googleusercontent.com URL
   * carrying the reply. Safari on iOS reaches that URL and gets a 404 every time, while
   * Chrome on desktop reads it fine — but the sheet gets the row either way, because the
   * key in that URL is only minted after doPost has finished. Landing there at all proves
   * the run executed. Losing the reply is not losing the write.
   *
   * A 404 straight from script.google.com/macros/s/.../exec is a different matter — that
   * is a wrong or undeployed endpoint and must stay an error. res.url tells them apart
   * because it holds the final URL after redirects.
   */
  function isLostReply(res) {
    return res.url.indexOf('googleusercontent.com') !== -1;
  }

  /**
   * An Error that says what kind of failure it was, because the retry rules depend on it:
   *   'timeout'   - our own timer gave up on the request
   *   'transport' - fetch rejected: offline, DNS, CORS
   *   'http'      - an HTTP error status (err.status)
   *   'not-json'  - an answer that was not the JSON reply
   *   'busy'      - the server answered ok: false, busy: true (#14): nothing was written
   *   'server'    - the server answered ok: false
   * err.route carries a route the server's ok: false reply named (the backend draining), and
   * err.timeoutMs the timeout of a request that timed out.
   */
  function sendError(kind, message, extra) {
    const err = new Error(message);
    err.kind = kind;
    return Object.assign(err, extra || {});
  }

  /**
   * The server refused this run's link (LINK_REFUSED_ERRORS); never an overload. The inbox
   * sends the bare contract text, so a backend answer must match it exactly. Apps Script's
   * doPost replies String(err), so its text carries a leading 'Error: ', dropped before the
   * lookup.
   */
  function isLinkRefusal(err) {
    if (!err || err.kind !== 'server') return false;
    const text = err.backend ? String(err.message) : String(err.message).replace(/^Error:\s*/, '');
    return LINK_REFUSED_ERRORS.indexOf(text) >= 0;
  }

  /**
   * The timeout of one Submit request: SUBMIT_TIMEOUT_MS on Apps Script; on the backend
   * BACKEND_SUBMIT_TIMEOUT_MS, plus the photo bytes the run carries at
   * BACKEND_MIN_BYTES_PER_MS, at most BACKEND_SUBMIT_TIMEOUT_MAX_MS.
   */
  function submitTimeoutFor(item, backend) {
    if (!backend) return SUBMIT_TIMEOUT_MS;
    const bytes = item && typeof item.photoBase64 === 'string' ? item.photoBase64.length : 0;
    return Math.min(BACKEND_SUBMIT_TIMEOUT_MAX_MS,
      BACKEND_SUBMIT_TIMEOUT_MS + Math.ceil(bytes / BACKEND_MIN_BYTES_PER_MS));
  }

  /** Worth a second request: the server may well answer next time. */
  function isRetryable(err) {
    if (!err) return false;
    if (err.kind === 'timeout' || err.kind === 'transport' || err.kind === 'not-json') return true;
    return err.kind === 'http' && (err.status >= 500 || err.status === 429);
  }

  /**
   * One request. With timeoutMs, the timer covers the whole of it - the POST, the redirect
   * and reading the body - and marks the request as timed out itself before aborting, so a
   * timeout is never mistaken for a dropped connection, which fetch also reports by
   * rejecting.
   *
   * url defaults to ENDPOINT. A lost Apps Script reply (isLostReply) is recognised there
   * only, never on BACKEND_SUBMIT.
   */
  async function post(payload, timeoutMs, url) {
    const target = url || ENDPOINT;
    const gas = target !== BACKEND_SUBMIT;
    const controller = timeoutMs && typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    const timer = controller
      ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs)
      : null;
    const timeoutError = () => sendError('timeout',
      'no reply after ' + Math.round(timeoutMs / 1000) + 's', { timeoutMs: timeoutMs });

    try {
      let res;
      try {
        res = await fetch(target, {
          method: 'POST',
          body: JSON.stringify(Object.assign({ key: SHARED_KEY }, payload)),
          signal: controller ? controller.signal : undefined,
        });
      } catch (err) {
        if (timedOut) throw timeoutError();
        // fetch only rejects at the transport layer: offline, DNS, or a CORS block.
        // Opening the page over file:// lands here too.
        throw sendError('transport',
          'cannot reach server (offline, or page not served over http) — ' + err.message);
      }

      if (!res.ok) {
        if (gas && isLostReply(res)) return { ok: true, unconfirmed: true };
        throw sendError('http', 'server returned HTTP ' + res.status, { status: res.status });
      }

      // Read as text first: Apps Script sometimes answers with an HTML error page, and
      // res.json() would then fail with a parse error that hides what actually came back.
      let raw;
      try {
        raw = await res.text();
      } catch (err) {
        if (timedOut) throw timeoutError();
        throw sendError('transport', 'connection lost while reading the reply — ' + err.message);
      }

      let data;
      try {
        data = JSON.parse(raw);
      } catch (err) {
        if (gas && isLostReply(res)) return { ok: true, unconfirmed: true };
        throw sendError('not-json', 'reply was not JSON — ' + raw.slice(0, 60).replace(/\s+/g, ' '));
      }

      // { busy: true }: Code.gs could not get into the section in time and wrote nothing.
      // A route the reply names (the backend draining) goes with the error to postSubmit.
      if (!data.ok) {
        throw sendError(data.busy ? 'busy' : 'server', data.error || 'unknown',
          isRoute(data.route) ? { route: data.route } : null);
      }
      return data;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** The device says it has no network: the offline queue's case, not a busy server. */
  function isOffline() {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  }

  /**
   * The server is busy or overloaded, and the same id sent again later will go through.
   * A dropped connection counts only while the device says it is online; offline, the run
   * is left to the offline queue as before, which sends it when the network is back.
   */
  function isOverload(err) {
    if (!err) return false;
    if (err.kind === 'busy' || err.kind === 'not-json') return true;
    // Option B: the backend says busy within seconds, so silence for 15 s is load too. On
    // Apps Script a timeout keeps its old rule: one more request, then a person looks.
    if (err.kind === 'timeout') return !!err.backend;
    if (err.kind === 'transport') return !isOffline();
    if (err.kind === 'http') return err.status >= 500 || err.status === 429;
    if (err.kind === 'server') return OVERLOAD_PATTERN.test(String(err.message || ''));
    return false;
  }

  /**
   * The pause before resend number `retry` (1, 2, ...): a random point in [b, 4b], where b
   * starts at SUBMIT_BACKOFF_BASE_MS, doubles each time, and stops growing once 4b reaches
   * SUBMIT_BACKOFF_CAP_MS. So 1-4 s, 2-8 s, 4-16 s capped to 3.75-15 s, and so on.
   */
  function backoffDelay(retry, random) {
    const roll = typeof random === 'number' ? random : Math.random();
    const low = Math.min(SUBMIT_BACKOFF_BASE_MS * Math.pow(2, Math.max(retry, 1) - 1), SUBMIT_BACKOFF_CAP_MS / 4);
    return Math.round(low + roll * 3 * low);
  }

  /**
   * Apps Script answers a POST with a 302 to a one-shot user_content_key URL, and that
   * second hop intermittently 404s — the row is already written by then, so the write
   * succeeded while the reply is lost. Retrying the same submissionId is free: the server
   * dedupes it and answers from cache instead of appending, which is both fast and
   * reliable. So a retry is really a confirmation that the row landed.
   */
  async function postWithRetry(item) {
    const startedAt = Date.now();
    let plainFailures = 0;

    for (let attempt = 1; ; attempt += 1) {
      try {
        const data = await post(item);
        if (attempt > 1) data.viaRetry = true;
        return data;
      } catch (err) {
        // An overloaded Apps Script (the Submit burst) is waited out with backoff for up to
        // PHOTO_QUEUE_LIMIT_MS; anything else keeps the old three tries, 0.9 s and 1.8 s apart.
        if (isOverload(err)) {
          if (Date.now() - startedAt >= PHOTO_QUEUE_LIMIT_MS) throw err;
          await sleep(backoffDelay(attempt));
        } else {
          plainFailures += 1;
          if (plainFailures > RETRIES) throw err;
          await sleep(RETRY_DELAY * plainFailures);
        }
      }
    }
  }

  /**
   * One send of a run under the Submit policy. Each request has its own timeout and goes
   * out through onWire(), so this tablet never has two Submits on the wire.
   *
   *   - busy / overloaded (isOverload): sent again after backoffDelay(), the same id, until
   *     the server confirms or SUBMIT_QUEUE_LIMIT_MS has passed;
   *   - a timeout, or a dropped connection while the device is offline: sent once more, as
   *     before #14 - SUBMIT_MAX_ATTEMPTS such requests at most;
   *   - an answer the server gave on purpose (ok: false for any other reason, an HTTP 4xx):
   *     not sent again here.
   *
   * Resolves the reply, or rejects with the last error. Either way it carries attempts -
   * the length of each request in ms, body read included - and timedOut, set when any
   * request in this send timed out. A rejection also carries gasTimedOut, set when a request
   * to Apps Script timed out, for blockReasonFor.
   *
   * onRetry, if given, is told before every resend: { attempt, of, error, queued, delayMs }.
   * queued is true for a busy/overload resend - the "Queued, sending…" case - and of is 0
   * then, because the number of resends is not fixed.
   *
   * Option B: the route is read again for every request, so a run follows a switch at once
   * - the backend's drain reply, or a refresh after ROUTE_FAILURES_BEFORE_REFRESH failures -
   * with the same id. On the backend each request gets submitTimeoutFor() (15 s, more for a
   * run carrying photo bytes) and a timeout counts as an overload.
   *
   * A link the backend refuses (isLinkRefusal: not allowlisted there, or not valid today) is
   * sent to Apps Script at once, the same id, and the rest of this send stays there; the
   * tablet's route is not changed. Apps Script's answer then decides: ok, or a refusal that
   * sets the run aside for a person (err.linkRefused), like any other server answer.
   */
  async function postSubmit(item, onRetry) {
    const attempts = [];
    const startedAt = Date.now();
    let timedOut = false;
    let gasTimedOut = false;
    let plainFailures = 0;
    let lastErr = null;
    let gasOnly = false;

    for (let attempt = 1; ; attempt += 1) {
      const sentAt = Date.now();
      let backend = false;
      try {
        const data = await onWire(() => {
          // Timed from when it really goes out, not from when it joined the line. The route
          // is read here too, so a run that waited its turn goes where the tablet now sends.
          const onWireAt = Date.now();
          backend = !gasOnly && route() === 'backend';
          return post(item, submitTimeoutFor(item, backend),
            backend ? BACKEND_SUBMIT : ENDPOINT).finally(() => attempts.push(Date.now() - onWireAt));
        });
        if (backend) noteBackendResult(null);
        if (isRoute(data.route)) setRoute(data.route);
        if (attempt > 1) data.viaRetry = true;
        // backend: the inbox took it, so the Sheet row follows within about a minute.
        return Object.assign(data, { attempts: attempts, timedOut: timedOut, backend: backend });
      } catch (err) {
        if (attempts.length < attempt) attempts.push(Date.now() - sentAt);
        lastErr = err;
        if (err.kind === 'timeout') timedOut = true;
        if (err.kind === 'timeout' && !backend) gasTimedOut = true;
        if (backend) err.backend = true;
        // The backend draining: this tablet goes to Apps Script from the next request on.
        if (err.route) setRoute(err.route);
        // The inbox refused the link: Apps Script decides, at once, for this run only.
        if (backend && isLinkRefusal(err)) {
          gasOnly = true;
          continue;
        }
        const asking = backend ? noteBackendResult(err) : null;
        if (asking) await asking;

        const queued = isOverload(err);
        if (!queued && isRetryable(err)) plainFailures += 1;
        const again = queued
          ? Date.now() - startedAt < SUBMIT_QUEUE_LIMIT_MS
          : isRetryable(err) && plainFailures < SUBMIT_MAX_ATTEMPTS;
        if (!again) break;

        const delayMs = backoffDelay(attempt);
        if (typeof onRetry === 'function') {
          try {
            onRetry({
              // Queued: the request number of this send. Otherwise "2/2", as before.
              attempt: queued ? attempt + 1 : plainFailures + 1,
              of: queued ? 0 : SUBMIT_MAX_ATTEMPTS,
              error: err,
              queued: queued,
              delayMs: delayMs
            });
          } catch (e) { /* a status line must never stop the send */ }
        }
        await sleep(delayMs);
      }
    }

    throw Object.assign(lastErr || new Error('unknown'), {
      attempts: attempts, timedOut: timedOut, gasTimedOut: gasTimedOut,
      // The inbox refused the link first, and Apps Script's last answer refused it too.
      linkRefused: gasOnly && isLinkRefusal(lastErr)
    });
  }

  /**
   * What a failed send leaves on the queue item, so flush knows whether to try it again.
   *
   *   - A send in which any request to Apps Script timed out is set aside ('timeout')
   *     whatever the retry ended with: the server may still have recorded it, and its dedupe
   *     is best effort, so it waits for a person. A backend timeout sets it aside only when
   *     it was the last error (the queue limit ran out on it); earlier in the send the last
   *     error decides, because the inbox dedupes on the id and a resend there is safe.
   *   - An answer the server gave (ok: false, an HTTP error, a reply that was not JSON) is
   *     set aside too ('server-error'): sending it again unattended would get the same. A
   *     busy server only gets here after SUBMIT_QUEUE_LIMIT_MS of resends (#14).
   *   - A dropped connection with no timeout is the offline case the queue exists for: any
   *     flag is cleared and flush carries it once the device is online.
   *
   * Each send is judged on its own, so a Resubmit starts clean.
   */
  function blockReasonFor(err) {
    if (err.gasTimedOut || err.kind === 'timeout') return 'timeout';
    if (err.kind === 'transport') return '';
    return 'server-error';
  }

  /**
   * Leaves the queue item of a failed send in a state flush reads correctly, and says which:
   *
   *   'none'          - it was never on the queue
   *   'kept'          - on the queue with no flag: flush will send it
   *   'flagged'       - on the queue, set aside: flush skips it, also after a reload
   *   'removed'       - the flag could not be written (storage full), so the run was taken
   *                     off the queue instead - only this id, the rest stay. Nothing sends it
   *                     by itself; Resubmit works from the copy kept in History.
   *   'storage-error' - neither write went through. Whether flush skips it after a reload
   *                     cannot be promised; the payload is still held in memory for Retry.
   */
  function settleQueueItem(id, reason) {
    const current = getItem(id);
    if (!current) return 'none';

    if (!reason) {
      if (!current.blocked) return 'kept';
      // A fresh send that only lost the connection lifts an earlier flag. If that write
      // fails the old flag stays, and the run is still set aside.
      return updateItem(id, { blocked: undefined }) ? 'kept' : 'flagged';
    }

    if (current.blocked === reason || updateItem(id, { blocked: reason })) return 'flagged';
    return removeItem(id) && !getItem(id) ? 'removed' : 'storage-error';
  }

  /**
   * The one way a run is sent. The item keeps its submissionId on every attempt, so the
   * server can answer a repeat from its cache - best effort: that cache can be evicted
   * early, so it is not a guarantee against a second row.
   *
   * On success the run leaves the queue by id. On failure an item that was saved stays
   * saved, flagged per blockReasonFor; one that never was stays only in memory.
   *
   * A reply with unconfirmed: true means the server ran doPost but its answer was lost. It
   * is treated as sent, but nothing here has confirmed that a row was written.
   *
   * onRetry, if given, is told before the second request. Only the caller that starts the
   * send is told; a second caller for the same id just waits on it.
   */
  function deliver(item, onRetry) {
    if (!isConfigured()) return Promise.reject(new Error('ENDPOINT is not set in submit.js'));

    const id = item.submissionId;
    if (!id) return Promise.reject(new Error('Run has no submissionId'));
    if (inFlight.has(id)) return inFlight.get(id);

    const sending = postSubmit(item, onRetry)
      .then((data) => {
        removeItem(id);
        return data;
      }, (err) => {
        const reason = blockReasonFor(err);
        err.blockReason = reason;
        err.queue = settleQueueItem(id, reason);
        throw err;
      })
      .finally(() => {
        inFlight.delete(id);
      });

    inFlight.set(id, sending);
    return sending;
  }

  /** Items flush may try: saved, and not set aside for a person to look at. */
  function sendable() {
    return readQueue().filter((item) => !item.blocked);
  }

  /**
   * Sends one photo on its own, as soon as it is taken, so the run that follows carries an
   * id instead of half a megabyte of base64 and never waits on Drive.
   *
   * The id is minted here rather than read out of the reply, because the reply is the part
   * that can go missing: Apps Script answers through a redirect, and where that second hop
   * fails the file is still stored and the server can still find it by id.
   */
  async function uploadPhoto(sheetId, photoBase64) {
    if (!isConfigured()) throw new Error('ENDPOINT is not set in submit.js');

    const photoId = newId();
    const data = await postWithRetry({
      action: 'photo',
      photoId: photoId,
      sheetId: sheetId,
      photoBase64: photoBase64,
    });

    return {
      photoId: photoId,
      photoUrl: data.photoUrl || '',
      photoSizeKb: data.photoSizeKb || 0,
    };
  }

  /** Fetches Config from the target copy through the shared central Apps Script deployment. */
  async function fetchMetadata(sheetId) {
    if (!isConfigured()) return { ok: false, error: 'Endpoint not configured' };
    const query = sheetId ? `?sheetId=${encodeURIComponent(sheetId)}` : '';
    const res = await fetch(ENDPOINT + query);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const raw = await res.text();
    return JSON.parse(raw);
  }

  return {
    newId,
    route,
    refreshRoute,
    startRouteRefresh,
    deliver,
    isOverload,
    backoffDelay,
    saveItem,
    getItem,
    updateItem,
    sendable,
    hasPhotoUrl,
    isInFlight: (id) => inFlight.has(id),
    uploadPhoto,
    fetchMetadata,
    isConfigured,
    BACKEND_LABEL,
    backendScope,
    configCacheKey,
    configRefusal,
    SUBMIT_TIMEOUT_MS,
    BACKEND_SUBMIT_TIMEOUT_MS,
    BACKEND_MIN_BYTES_PER_MS,
    BACKEND_SUBMIT_TIMEOUT_MAX_MS,
    LINK_REFUSED_ERRORS,
    submitTimeoutFor,
    ENDPOINT,
    BACKEND_SUBMIT,
    SUBMIT_BACKOFF_BASE_MS,
    SUBMIT_BACKOFF_CAP_MS,
    SUBMIT_QUEUE_LIMIT_MS,
    // Waiting for a connection, and set aside for a person (timeout, server error, missing
    // photo) - two different answers to "why has this not gone", never added together.
    pending: () => sendable().length,
    blocked: () => readQueue().filter((item) => item.blocked).length,
  };
})();
