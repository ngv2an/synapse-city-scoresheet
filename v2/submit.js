/**
 * Scoresheet v2: sends scoring runs, photos and Config requests to the v2 Apps Script backend.
 *
 * The backend comes with the link: every scoring link Contest Setup hands out is
 *   …/v2/?endpoint=<deployment ID>&key=<that backend's SHARED_KEY>&link=<token>
 * so this page serves any v2 backend and keeps no endpoint or key of its own. The deployment
 * ID is the part of the web app URL between /macros/s/ and /exec; the whole URL works too.
 *
 * The key detail is in post(): do NOT set a 'Content-Type: application/json' header. A string
 * body is tagged text/plain, which makes this a simple request and skips the preflight that
 * Apps Script cannot answer.
 */
const SheetSubmit = (() => {
  // Empty on purpose: a page opened without endpoint and key has no backend (demo mode).
  const DEFAULT_ENDPOINT = '';
  const DEFAULT_SHARED_KEY = '';
  const PAGE_PARAMS = new URLSearchParams(typeof window !== 'undefined' && window.location ? window.location.search : '');
  const ENDPOINT_PATTERN = /^(?:https:\/\/script\.google\.com\/macros\/s\/)?([A-Za-z0-9_-]{20,})(?:\/exec)?$/;
  const ENDPOINT_MATCH = (PAGE_PARAMS.get('endpoint') || '').trim().match(ENDPOINT_PATTERN);
  // Either form makes one URL, so a backend keeps one queue whichever way its links name it.
  const ENDPOINT_FROM_LINK = ENDPOINT_MATCH ? 'https://script.google.com/macros/s/' + ENDPOINT_MATCH[1] + '/exec' : '';
  const ENDPOINT = ENDPOINT_FROM_LINK || DEFAULT_ENDPOINT;
  const SHARED_KEY = (ENDPOINT_FROM_LINK && PAGE_PARAMS.get('key')) || DEFAULT_SHARED_KEY;
  // One queue per backend (backendScope hashes ENDPOINT), apart from the v1 pages on this origin:
  // a run waiting to be sent is only ever sent to the backend it was scored on.
  const QUEUE_KEY = 'scoresheet.v2.pendingSubmissions.' + backendScope();

  // Photo uploads: up to three tries, no timeout.
  const RETRIES = 2;
  const RETRY_DELAY = 900;
  // Submit: every Submit OK in the logs took under 10 s on the server; 45 s clears the
  // backend's 10 s wait for its section, with room for the rest.
  const SUBMIT_TIMEOUT_MS = 45000;
  // Outside a busy server, a send is at most two requests with the same id: one more after a
  // timeout or a dropped connection, then the run waits for a person or for the network.
  const SUBMIT_MAX_ATTEMPTS = 2;
  // Leanbot-Team#14: a busy or overloaded server is sent the run again with the same id after
  // a random pause that grows each time (1-4 s, 2-8 s, then 3.75-15 s), for up to 10 min.
  const SUBMIT_BACKOFF_BASE_MS = 1000;
  const SUBMIT_BACKOFF_CAP_MS = 15000;
  const SUBMIT_QUEUE_LIMIT_MS = 10 * 60 * 1000;
  // A photo sent ahead of its run waits out an overloaded server this long.
  const PHOTO_QUEUE_LIMIT_MS = 90 * 1000;
  // What the server says when it ran out of executions or lock time.
  const OVERLOAD_PATTERN = /busy|lock timeout|another process was holding the lock|too many simultaneous|service invoked too many times|try again later|rate limit/i;
  // The backend's link refusals, word for word (Contest.gs).
  const LINK_REFUSED_ERRORS = [
    'This scoresheet link is not valid today. Ask the contest organiser for the link.',
    'Missing scoresheet link.'
  ];
  // Same prefix the backend checks before it trusts a photoUrl sent by the client.
  const PHOTO_URL_PREFIX = 'https://drive.google.com/';

  /** A short hash of ENDPOINT: the backend part of every queue and Config cache key. */
  function backendScope() {
    let h = 0x811c9dc5;
    for (let i = 0; i < ENDPOINT.length; i += 1) h = Math.imul(h ^ ENDPOINT.charCodeAt(i), 0x01000193) >>> 0;
    return 'b' + h.toString(16).padStart(8, '0');
  }

  function configCacheKey(prefix, scope) {
    return prefix + backendScope() + '.' + scope;
  }

  /**
   * A Config answer that refuses the link itself (another backend's link, or not for today),
   * as opposed to a transport failure; null when it is not one. A refusal must not leave a
   * stored Config on screen; a transport failure keeps it, so a phone can still score.
   */
  function configRefusal(data) {
    if (!data || data.ok) return null;
    const error = String(data.error || '').replace(/^Error:\s*/, '');
    if (LINK_REFUSED_ERRORS.indexOf(error) === -1 && !/not valid today|Missing scoresheet link|link is for /i.test(error)) return null;
    return { error, message: 'This link is not for today, or not for this scoresheet. Use the link from your '
      + 'Contest Setup file, for today.' };
  }

  // A link that lost its endpoint or key (cut short when copied): Config would load, and
  // every Submit would then be refused.
  const NOT_CONFIGURED = 'This link is incomplete. Use the scoring link from the Contest Setup file.';

  function isConfigured() {
    return ENDPOINT.indexOf('https://script.google.com/') === 0 && !!SHARED_KEY;
  }

  // crypto.randomUUID only exists in a secure context; the id still has to be stable.
  function newId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'sub-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  // One Submit request per tablet on the wire at a time (#14); photo uploads keep their own path.
  let wire = Promise.resolve();
  function onWire(send) {
    const turn = wire.then(() => send());
    wire = turn.then(() => {}, () => {});
    return turn;
  }

  // One promise per submissionId while it is on the wire: a second caller waits on the first.
  const inFlight = new Map();

  function hasPhotoUrl(item) {
    return !!item && String(item.photoUrl || '').indexOf(PHOTO_URL_PREFIX) === 0;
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
   * an item no longer needs (it has a Drive URL), false when nothing was written.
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

  // Every change is read, edit by id, write - with no await in between.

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
   * Apps Script answers a POST with a 302 to a one-shot script.googleusercontent.com URL.
   * Safari on iOS gets a 404 there every time, but the key in that URL is only minted after
   * doPost has finished: landing there at all proves the run executed.
   */
  function isLostReply(res) {
    return res.url.indexOf('googleusercontent.com') !== -1;
  }

  /**
   * An Error that says what kind of failure it was: 'timeout', 'transport' (fetch rejected),
   * 'http' (err.status), 'not-json', 'busy' (nothing was written) or 'server' (ok: false).
   */
  function sendError(kind, message, extra) {
    const err = new Error(message);
    err.kind = kind;
    return Object.assign(err, extra || {});
  }

  /** The backend refused this run's link; never an overload. */
  function isLinkRefusal(err) {
    if (!err || err.kind !== 'server') return false;
    return LINK_REFUSED_ERRORS.indexOf(String(err.message).replace(/^Error:\s*/, '')) >= 0;
  }

  /** Worth a second request: the server may well answer next time. */
  function isRetryable(err) {
    if (!err) return false;
    if (err.kind === 'timeout' || err.kind === 'transport' || err.kind === 'not-json') return true;
    return err.kind === 'http' && (err.status >= 500 || err.status === 429);
  }

  /** One request; with timeoutMs, the timer covers the POST, the redirect and the body. */
  async function post(payload, timeoutMs) {
    const controller = timeoutMs && typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    const timer = controller ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs) : null;
    const timeoutError = () => sendError('timeout', 'no reply after ' + Math.round(timeoutMs / 1000) + 's',
      { timeoutMs: timeoutMs });

    try {
      let res;
      try {
        res = await fetch(ENDPOINT, {
          method: 'POST',
          body: JSON.stringify(Object.assign({ key: SHARED_KEY }, payload)),
          signal: controller ? controller.signal : undefined,
        });
      } catch (err) {
        if (timedOut) throw timeoutError();
        throw sendError('transport', 'cannot reach server (offline, or page not served over http) - ' + err.message);
      }

      if (!res.ok) {
        if (isLostReply(res)) return { ok: true, unconfirmed: true };
        throw sendError('http', 'server returned HTTP ' + res.status, { status: res.status });
      }

      let raw;
      try {
        raw = await res.text();
      } catch (err) {
        if (timedOut) throw timeoutError();
        throw sendError('transport', 'connection lost while reading the reply - ' + err.message);
      }

      let data;
      try {
        data = JSON.parse(raw);
      } catch (err) {
        if (isLostReply(res)) return { ok: true, unconfirmed: true };
        throw sendError('not-json', 'reply was not JSON - ' + raw.slice(0, 60).replace(/\s+/g, ' '));
      }

      if (!data.ok) throw sendError(data.busy ? 'busy' : 'server', data.error || 'unknown');
      return data;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function isOffline() {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  }

  /** Busy or overloaded: the same id sent again later will go through. */
  function isOverload(err) {
    if (!err) return false;
    if (err.kind === 'busy' || err.kind === 'not-json') return true;
    if (err.kind === 'transport') return !isOffline();
    if (err.kind === 'http') return err.status >= 500 || err.status === 429;
    if (err.kind === 'server') return OVERLOAD_PATTERN.test(String(err.message || ''));
    return false;
  }

  /** The pause before resend number `retry`: a random point in [b, 4b], b doubling up to the cap. */
  function backoffDelay(retry, random) {
    const roll = typeof random === 'number' ? random : Math.random();
    const low = Math.min(SUBMIT_BACKOFF_BASE_MS * Math.pow(2, Math.max(retry, 1) - 1), SUBMIT_BACKOFF_CAP_MS / 4);
    return Math.round(low + roll * 3 * low);
  }

  /** A photo upload: an overload is waited out for PHOTO_QUEUE_LIMIT_MS; anything else gets three tries. */
  async function postWithRetry(item) {
    const startedAt = Date.now();
    let plainFailures = 0;
    for (let attempt = 1; ; attempt += 1) {
      try {
        const data = await post(item);
        if (attempt > 1) data.viaRetry = true;
        return data;
      } catch (err) {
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
   * One send of a run: busy / overloaded is sent again after backoffDelay(), the same id,
   * until confirmed or SUBMIT_QUEUE_LIMIT_MS has passed; a timeout or a dropped connection
   * while offline once more; any other answer the server gave is not sent again. Resolves the
   * reply or rejects with the last error, carrying attempts (ms each) and timedOut either way.
   * onRetry is told before every resend: { attempt, of, error, queued, delayMs }.
   */
  async function postSubmit(item, onRetry) {
    const attempts = [];
    const startedAt = Date.now();
    let timedOut = false;
    let plainFailures = 0;
    let lastErr = null;

    for (let attempt = 1; ; attempt += 1) {
      const sentAt = Date.now();
      try {
        const data = await onWire(() => {
          const onWireAt = Date.now();
          return post(item, SUBMIT_TIMEOUT_MS).finally(() => attempts.push(Date.now() - onWireAt));
        });
        if (attempt > 1) data.viaRetry = true;
        return Object.assign(data, { attempts: attempts, timedOut: timedOut });
      } catch (err) {
        if (attempts.length < attempt) attempts.push(Date.now() - sentAt);
        lastErr = err;
        if (err.kind === 'timeout') timedOut = true;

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
      attempts: attempts, timedOut: timedOut, gasTimedOut: timedOut, linkRefused: isLinkRefusal(lastErr)
    });
  }

  /**
   * What a failed send leaves on the queue item: 'timeout' (the server may have recorded it:
   * a person looks), 'server-error' (an answer the server gave), or '' for a dropped connection
   * with no timeout - the offline case flush carries once the device is online.
   */
  function blockReasonFor(err) {
    if (err.gasTimedOut || err.kind === 'timeout') return 'timeout';
    if (err.kind === 'transport') return '';
    return 'server-error';
  }

  /** 'none', 'kept', 'flagged', 'removed' or 'storage-error': where the failed run now stands. */
  function settleQueueItem(id, reason) {
    const current = getItem(id);
    if (!current) return 'none';
    if (!reason) {
      if (!current.blocked) return 'kept';
      return updateItem(id, { blocked: undefined }) ? 'kept' : 'flagged';
    }
    if (current.blocked === reason || updateItem(id, { blocked: reason })) return 'flagged';
    return removeItem(id) && !getItem(id) ? 'removed' : 'storage-error';
  }

  /**
   * The one way a run is sent. It keeps its submissionId on every attempt, so the server can
   * answer a repeat from its cache. On success it leaves the queue; on failure a saved item
   * stays, flagged per blockReasonFor.
   */
  function deliver(item, onRetry) {
    if (!isConfigured()) return Promise.reject(new Error(NOT_CONFIGURED));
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

  function sendable() {
    return readQueue().filter((item) => !item.blocked);
  }

  /**
   * Sends one photo as soon as it is taken, so the run carries an id rather than half a
   * megabyte of base64. The id is minted here: a lost reply still leaves the file findable.
   * `level` (the Category on screen) is only for the backend's log.
   */
  async function uploadPhoto(sheetId, photoBase64, level) {
    if (!isConfigured()) throw new Error(NOT_CONFIGURED);
    const photoId = newId();
    const data = await postWithRetry({
      action: 'photo',
      photoId: photoId,
      sheetId: sheetId,
      level: level || '',
      photoBase64: photoBase64,
    });
    return {
      photoId: photoId,
      photoUrl: data.photoUrl || '',
      photoSizeKb: data.photoSizeKb || 0,
    };
  }

  /** Config for the link's contest: its schedule and its Tracks. */
  async function fetchMetadata(sheetId) {
    if (!isConfigured()) return { ok: false, error: NOT_CONFIGURED };
    const query = sheetId ? `?sheetId=${encodeURIComponent(sheetId)}` : '';
    const res = await fetch(ENDPOINT + query);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return JSON.parse(await res.text());
  }

  return {
    newId,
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
    NOT_CONFIGURED,
    backendScope,
    configCacheKey,
    configRefusal,
    SUBMIT_TIMEOUT_MS,
    LINK_REFUSED_ERRORS,
    ENDPOINT,
    SUBMIT_BACKOFF_BASE_MS,
    SUBMIT_BACKOFF_CAP_MS,
    SUBMIT_QUEUE_LIMIT_MS,
    // Waiting for a connection, and set aside for a person - two different answers.
    pending: () => sendable().length,
    blocked: () => readQueue().filter((item) => item.blocked).length,
  };
})();
