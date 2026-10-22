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
  const RETRIES = 2;
  const RETRY_DELAY = 900;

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

  async function post(payload) {
    let res;

    try {
      res = await fetch(ENDPOINT, {
        method: 'POST',
        body: JSON.stringify(Object.assign({ key: SHARED_KEY }, payload)),
      });
    } catch (err) {
      // fetch only rejects at the transport layer: offline, DNS, or a CORS block.
      // Opening the page over file:// lands here too.
      throw new Error('cannot reach server (offline, or page not served over http) — ' + err.message);
    }

    if (!res.ok) {
      if (isLostReply(res)) return { ok: true, unconfirmed: true };
      throw new Error('server returned HTTP ' + res.status);
    }

    // Read as text first: Apps Script sometimes answers with an HTML error page, and
    // res.json() would then fail with a parse error that hides what actually came back.
    const raw = await res.text();
    let data;
    try {
      data = JSON.parse(raw);
    } catch (err) {
      if (isLostReply(res)) return { ok: true, unconfirmed: true };
      throw new Error('reply was not JSON — ' + raw.slice(0, 60).replace(/\s+/g, ' '));
    }

    if (!data.ok) throw new Error(data.error || 'unknown');
    return data;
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
   * The one way a run is sent. The item keeps its submissionId on every attempt, so the
   * server can answer a repeat from its cache - best effort: that cache can be evicted
   * early, and it is checked before the lock, so it is not a guarantee against a second row.
   *
   * On success the run leaves the queue by id. On failure the queue is left as it is: an
   * item that was saved stays saved, and one that never was stays only in memory.
   *
   * A reply with unconfirmed: true means the server ran doPost but its answer was lost. It
   * is treated as sent, but nothing here has confirmed that a row was written.
   */
  function deliver(item) {
    if (!isConfigured()) return Promise.reject(new Error('ENDPOINT is not set in submit.js'));

    const id = item.submissionId;
    if (!id) return Promise.reject(new Error('Run has no submissionId'));
    if (inFlight.has(id)) return inFlight.get(id);

    const sending = postWithRetry(item)
      .then((data) => {
        removeItem(id);
        return data;
      })
      .finally(() => {
        inFlight.delete(id);
      });

    inFlight.set(id, sending);
    return sending;
  }

  /** Items flush may try: saved, and not set aside for a missing photo. */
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
    // Waiting for a connection, and set aside for a missing photo - two different answers
    // to "why has this not gone", so they are never added together.
    pending: () => sendable().length,
    blocked: () => readQueue().filter((item) => item.blocked).length,
  };
})();
