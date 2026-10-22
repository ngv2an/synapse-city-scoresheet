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
 */
const SheetSubmit = (() => {
  const ENDPOINT = 'https://script.google.com/macros/s/AKfycbyFo41U6Hg2bMGknSf9ZtDqYUa6ARHv5wNGWqcN1k7dweK1Eo_OyMWVlUpAyVeGEyWvkQ/exec';
  const SHARED_KEY = '5Utxx6W06WnkEPHIbJYqr3uNBTB9ryeA';
  const QUEUE_KEY = 'scoresheet.pendingSubmissions';
  // Photo uploads keep their own policy: up to three tries, no timeout.
  const RETRIES = 2;
  const RETRY_DELAY = 900;

  // Submit policy (see SUBMISSION-TIMEOUT.md). Every Submit OK in the logs took under 10 s
  // on the server; 45 s clears the 30 s the server may wait for its lock, with room for the
  // rest. It does not promise the first request has stopped running on the server.
  const SUBMIT_TIMEOUT_MS = 45000;
  // One send of a run is at most two requests, the same id on both, one second apart.
  const SUBMIT_MAX_ATTEMPTS = 2;
  const SUBMIT_RETRY_DELAY_MS = 1000;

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

  // One promise per submissionId while it is on the wire. Submit, flush and Resubmit all
  // send through deliver(), so a second caller for the same run waits on the first request
  // instead of starting another one.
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
   *   'server'    - the server answered ok: false
   */
  function sendError(kind, message, extra) {
    const err = new Error(message);
    err.kind = kind;
    return Object.assign(err, extra || {});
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
   */
  async function post(payload, timeoutMs) {
    const controller = timeoutMs && typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    const timer = controller
      ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs)
      : null;
    const timeoutError = () => sendError('timeout',
      'no reply after ' + Math.round(timeoutMs / 1000) + 's');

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
        // fetch only rejects at the transport layer: offline, DNS, or a CORS block.
        // Opening the page over file:// lands here too.
        throw sendError('transport',
          'cannot reach server (offline, or page not served over http) — ' + err.message);
      }

      if (!res.ok) {
        if (isLostReply(res)) return { ok: true, unconfirmed: true };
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
        if (isLostReply(res)) return { ok: true, unconfirmed: true };
        throw sendError('not-json', 'reply was not JSON — ' + raw.slice(0, 60).replace(/\s+/g, ' '));
      }

      if (!data.ok) throw sendError('server', data.error || 'unknown');
      return data;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Apps Script answers a POST with a 302 to a one-shot user_content_key URL, and that
   * second hop intermittently 404s — the row is already written by then, so the write
   * succeeded while the reply is lost. Retrying the same submissionId is free: the server
   * dedupes it and answers from cache instead of appending, which is both fast and
   * reliable. So a retry is really a confirmation that the row landed.
   */
  async function postWithRetry(item) {
    let lastErr;

    for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
      if (attempt > 0) await sleep(RETRY_DELAY * attempt);

      try {
        const data = await post(item);
        if (attempt > 0) data.viaRetry = true;
        return data;
      } catch (err) {
        lastErr = err;
      }
    }

    throw lastErr;
  }

  /**
   * One send of a run under the Submit policy: at most SUBMIT_MAX_ATTEMPTS requests with the
   * same id, each with its own timeout. A retryable failure gets the one retry; an answer
   * the server gave on purpose (ok: false, or an HTTP error other than 5xx/429) does not.
   *
   * Resolves the reply, or rejects with the last error. Either way it carries attempts -
   * the length of each request in ms, body read included - and timedOut, set when any
   * request in this send timed out.
   */
  async function postSubmit(item, onRetry) {
    const attempts = [];
    let timedOut = false;
    let lastErr = null;

    for (let attempt = 1; attempt <= SUBMIT_MAX_ATTEMPTS; attempt += 1) {
      const startedAt = Date.now();
      try {
        const data = await post(item, SUBMIT_TIMEOUT_MS);
        attempts.push(Date.now() - startedAt);
        if (attempt > 1) data.viaRetry = true;
        return Object.assign(data, { attempts: attempts, timedOut: timedOut });
      } catch (err) {
        attempts.push(Date.now() - startedAt);
        lastErr = err;
        if (err.kind === 'timeout') timedOut = true;
        if (attempt >= SUBMIT_MAX_ATTEMPTS || !isRetryable(err)) break;

        if (typeof onRetry === 'function') {
          try {
            onRetry({ attempt: attempt + 1, of: SUBMIT_MAX_ATTEMPTS, error: err });
          } catch (e) { /* a status line must never stop the send */ }
        }
        await sleep(SUBMIT_RETRY_DELAY_MS);
      }
    }

    throw Object.assign(lastErr || new Error('unknown'), { attempts: attempts, timedOut: timedOut });
  }

  /**
   * What a failed send leaves on the queue item, so flush knows whether to try it again.
   *
   *   - A send in which any request timed out is set aside ('timeout') whatever the retry
   *     ended with: the server may still have recorded it, so it waits for a person.
   *   - An answer the server gave (ok: false, an HTTP error, a reply that was not JSON) is
   *     set aside too ('server-error'): sending it again unattended would get the same.
   *   - A dropped connection with no timeout is the offline case the queue exists for: any
   *     flag is cleared and flush carries it once the device is online.
   *
   * Each send is judged on its own, so a Resubmit starts clean.
   */
  function blockReasonFor(err) {
    if (err.timedOut) return 'timeout';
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
    deliver,
    saveItem,
    getItem,
    updateItem,
    sendable,
    hasPhotoUrl,
    isInFlight: (id) => inFlight.has(id),
    uploadPhoto,
    fetchMetadata,
    isConfigured,
    SUBMIT_TIMEOUT_MS,
    // Waiting for a connection, and set aside for a person (timeout, server error, missing
    // photo) - two different answers to "why has this not gone", never added together.
    pending: () => sendable().length,
    blocked: () => readQueue().filter((item) => item.blocked).length,
  };
})();
