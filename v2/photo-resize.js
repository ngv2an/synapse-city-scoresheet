/**
 * Scoresheet photo resize (Leanbot-Team#14, owner requirement 07/11/2026).
 *
 * Every photo leaves the tablet under 300 KB, whatever the camera gave: a 12 MP phone JPEG
 * of 4-12 MB, a portrait shot whose pixels are stored sideways with an EXIF orientation
 * tag, or a huge panorama. The photo is decoded once, drawn onto a canvas at a sensible
 * long edge (1600 px first, stepping down), and encoded as JPEG at falling quality until
 * the result is below the budget.
 *
 * - Orientation: createImageBitmap(file, { imageOrientation: 'from-image' }) applies the
 *   EXIF orientation while decoding; the <img> fallback gets the same from the browser's
 *   default `image-orientation: from-image`. The canvas then holds upright pixels.
 * - EXIF: a canvas never writes metadata, so the output carries no EXIF (no GPS, no camera
 *   serial, no orientation tag left to be applied twice).
 * - Undecodable input (HEIC on a browser that cannot read it, a broken file): a clear
 *   message to take the photo again, never a hang: decoding and the size loop are bounded
 *   by RESIZE_TIMEOUT_MS.
 * - Never blocks Submit: this runs when the photo is taken, before Submit, and the upload
 *   after it stays asynchronous. If even the smallest step is over the budget (not seen on
 *   any real photo), the smallest result is used and marked overBudget instead of failing.
 *
 * The size loop (shrink) takes the encoder as a function, so it is unit-tested in Node
 * without a canvas (photo-resize.test.js); resizeFile is the browser glue around it.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ScoresheetPhoto = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Strictly below this many bytes (300 KB, decimal, the stricter reading of "300 KB"). */
  const LIMIT_BYTES = 300 * 1000;
  /** Long edges tried in order. 1600 px keeps a team's ID card readable in the proof photo. */
  const EDGES = [1600, 1440, 1280, 1024, 800, 640];
  /** JPEG qualities tried at each edge, best first. */
  const QUALITIES = [0.85, 0.75, 0.65, 0.55, 0.45];
  const RESIZE_TIMEOUT_MS = 20000;

  const UNREADABLE = 'Could not read this photo. Take the photo again with the camera button.';
  const UNREADABLE_HEIC = 'This photo is in HEIC format, which this tablet cannot read. '
    + 'Take the photo again with the camera button (or set the camera to "Most Compatible" / JPEG).';
  const TOO_SLOW = 'Preparing the photo took too long. Take the photo again.';

  /** Width and height scaled so the long edge is at most `edge`; never enlarged, never 0. */
  function fit(width, height, edge) {
    const w = Math.max(1, Math.round(Number(width) || 0));
    const h = Math.max(1, Math.round(Number(height) || 0));
    const scale = Math.min(1, edge / Math.max(w, h));
    return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
  }

  /**
   * The size loop. encode(width, height, quality) resolves a Blob-like { size }. Tries every
   * edge (skipping ones that give the same pixels as the last) at every quality, best first,
   * and returns the first result under the limit; else the smallest seen, overBudget: true.
   */
  async function shrink(width, height, encode, opts) {
    const o = opts || {};
    const limit = o.limitBytes || LIMIT_BYTES;
    const edges = o.edges || EDGES;
    const qualities = o.qualities || QUALITIES;
    let best = null;
    let attempts = 0;
    let lastKey = '';
    for (const edge of edges) {
      const dims = fit(width, height, edge);
      const key = dims.width + 'x' + dims.height;
      if (key === lastKey) continue;
      lastKey = key;
      for (const quality of qualities) {
        const blob = await encode(dims.width, dims.height, quality);
        attempts += 1;
        const size = blob && typeof blob.size === 'number' ? blob.size : Infinity;
        if (!best || size < best.blob.size) best = { blob, width: dims.width, height: dims.height, quality };
        if (size < limit) return Object.assign({}, best, { blob, width: dims.width, height: dims.height, quality, attempts, overBudget: false });
      }
    }
    if (!best) throw new Error(UNREADABLE);
    return Object.assign(best, { attempts, overBudget: true });
  }

  function looksHeic(file) {
    const type = String((file && file.type) || '').toLowerCase();
    const name = String((file && file.name) || '').toLowerCase();
    return /hei[cf]/.test(type) || /\.hei[cf]$/.test(name);
  }

  /** Decoded, upright source: an ImageBitmap where the browser has one, else an <img>. */
  async function decode(file) {
    if (typeof createImageBitmap === 'function') {
      try {
        return await createImageBitmap(file, { imageOrientation: 'from-image' });
      } catch (err) {
        // Older engines reject the options bag; the <img> path below still orients.
      }
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
  }

  function canvasEncoder(source) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    return (width, height, quality) => new Promise((resolve, reject) => {
      canvas.width = width;
      canvas.height = height;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, 0, 0, width, height);
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(UNREADABLE))), 'image/jpeg', quality);
    });
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error(UNREADABLE));
      reader.readAsDataURL(blob);
    });
  }

  function withTimeout(promise, ms) {
    let timer;
    return Promise.race([
      promise,
      new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(TOO_SLOW)), ms); })
    ]).finally(() => clearTimeout(timer));
  }

  /**
   * The camera File -> { dataUrl, width, height, bytes, quality, attempts, overBudget,
   * sourceBytes, sourceWidth, sourceHeight, ms }. Rejects with a message meant for the judge.
   */
  function resizeFile(file, opts) {
    const started = Date.now();
    const work = (async () => {
      let source;
      try {
        source = await decode(file);
      } catch (err) {
        throw new Error(looksHeic(file) ? UNREADABLE_HEIC : UNREADABLE);
      }
      const sw = source.width || source.naturalWidth;
      const sh = source.height || source.naturalHeight;
      if (!sw || !sh) throw new Error(looksHeic(file) ? UNREADABLE_HEIC : UNREADABLE);
      try {
        const r = await shrink(sw, sh, canvasEncoder(source), opts);
        const dataUrl = await blobToDataUrl(r.blob);
        return {
          dataUrl, width: r.width, height: r.height, bytes: r.blob.size, quality: r.quality,
          attempts: r.attempts, overBudget: r.overBudget,
          sourceBytes: file && file.size, sourceWidth: sw, sourceHeight: sh, ms: Date.now() - started
        };
      } finally {
        if (source && typeof source.close === 'function') source.close();
      }
    })();
    return withTimeout(work, (opts && opts.timeoutMs) || RESIZE_TIMEOUT_MS);
  }

  /**
   * Owner decision 07/11/2026: the photo stays required, but after MAX_UNREADABLE photos that
   * could not be read for the same run, Submit is allowed without one and the run is flagged
   * noPhoto 'unreadable' (Code.gs and the inbox write "NO PHOTO (unreadable after 2 tries)" in
   * Photo URL). A photo that is read clears the flag; a new run starts again from 0.
   */
  const MAX_UNREADABLE = 2;
  const NO_PHOTO_FLAG = 'unreadable';
  const NO_PHOTO_NOTICE = 'The photo could not be read twice. You can Submit without a photo: '
    + 'the score will be marked "NO PHOTO". Taking a photo that works removes the mark.';
  function createPhotoGate(max) {
    const limit = max || MAX_UNREADABLE;
    let failures = 0;
    let haveGood = false;
    return {
      failed() { failures += 1; return this.state(); },
      succeeded() { haveGood = true; failures = 0; return this.state(); },
      reset() { failures = 0; haveGood = false; return this.state(); },
      state() {
        const noPhotoAllowed = !haveGood && failures >= limit;
        return { failures, haveGood, canSubmit: haveGood || noPhotoAllowed, noPhoto: noPhotoAllowed ? NO_PHOTO_FLAG : '' };
      }
    };
  }

  return { LIMIT_BYTES, EDGES, QUALITIES, RESIZE_TIMEOUT_MS, UNREADABLE, UNREADABLE_HEIC, TOO_SLOW, fit, shrink, looksHeic, resizeFile,
    MAX_UNREADABLE, NO_PHOTO_FLAG, NO_PHOTO_NOTICE, createPhotoGate };
});
