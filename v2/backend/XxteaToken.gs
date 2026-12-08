// Scoresheet backend: the token module, its secret and its self-test.
// One file of the AppScript project: the file list and what to fill in are in Code.gs.

// The token module, copied unchanged from TokenPrototype/XxteaToken.gs (tested there, and
// on Google with xxteaTokenSelfTest). Keep the two identical.
const XXTEA_TOKEN_SECRET_PROPERTY = 'XXTEA_TOKEN_SECRET';
// The zone of "today" in parse(): the backend's clock, never a date sent with a request.
const XXTEA_TOKEN_TIMEZONE = 'Asia/Ho_Chi_Minh';

const XxteaToken = (function () {
  const DATE_CHARS = 8;
  const SIG_BYTES = 16;
  const MAX_TOKEN_LENGTH = 200;
  const SHEET_ID = /^[A-Za-z0-9_-]{25,60}$/;
  const DELTA = 0x9E3779B9;
  const stats = { decrypts: 0 };

  // --- Bytes. Apps Script hands out and takes Java bytes (-128..127); everything here
  // works on 0..255 and converts only at the Utilities boundary.

  function toJava_(bytes) {
    return bytes.map(function (b) { return b > 127 ? b - 256 : b; });
  }

  function fromJava_(bytes) {
    return Array.prototype.map.call(bytes, function (b) { return b & 0xff; });
  }

  /** ASCII only: Sheet IDs, dates and labels never need more, and anything else is refused. */
  function ascii_(text) {
    const bytes = [];
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c > 127) throw new Error('Not ASCII: ' + JSON.stringify(text));
      bytes.push(c);
    }
    return bytes;
  }

  function asciiText_(bytes) {
    let text = '';
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] > 127) return null;
      text += String.fromCharCode(bytes[i]);
    }
    return text;
  }

  // --- Base64url, canonical form only: the url-safe alphabet, no "=", and the text must be
  // exactly what re-encoding the decoded bytes gives (RFC 4648 section 3.5 - a decoder may
  // ignore the unused bits of the last character, so two texts could give the same bytes).

  function b64uEncode_(bytes) {
    return Utilities.base64EncodeWebSafe(toJava_(bytes)).replace(/=+$/, '');
  }

  function b64uDecode_(text) {
    if (!/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1) return null;
    const padded = text + '==='.slice(0, (4 - text.length % 4) % 4);
    let bytes;
    try {
      bytes = fromJava_(Utilities.base64DecodeWebSafe(padded));
    } catch (err) {
      return null;
    }
    return b64uEncode_(bytes) === text ? bytes : null;
  }

  // --- Keys.

  function hmac_(keyBytes, message) {
    return fromJava_(Utilities.computeHmacSha256Signature(toJava_(ascii_(message)), toJava_(keyBytes)));
  }

  /** The 16 bytes XXTEA uses, for a yyyyMMdd date: slice(0, 16), bytes 0 to 15. */
  function encKey_(secret, ymd) {
    return hmac_(secret, 'enc:' + ymd).slice(0, 16);
  }

  /** Compares every character whatever the first difference, so timing says nothing. */
  function sameText_(a, b) {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  // --- XXTEA (Corrected Block TEA), the same algorithm and byte layout as xxtea-js /
  // xxtea-node: little-endian words, the plaintext length appended as a last word. The key is
  // passed as 16 bytes, never as a string the library would UTF-8 encode.

  function words_(bytes, includeLength) {
    const n = Math.ceil(bytes.length / 4);
    const v = new Uint32Array(includeLength ? n + 1 : n);
    if (includeLength) v[n] = bytes.length;
    for (let i = 0; i < bytes.length; i++) v[i >> 2] |= bytes[i] << ((i & 3) << 3);
    return v;
  }

  function bytes_(v, includeLength) {
    let n = v.length << 2;
    if (includeLength) {
      const m = v[v.length - 1];
      n -= 4;
      if (m < n - 3 || m > n) return null;
      n = m;
    }
    const out = [];
    for (let i = 0; i < n; i++) out.push((v[i >> 2] >>> ((i & 3) << 3)) & 0xff);
    return out;
  }

  function mx_(sum, y, z, p, e, k) {
    return (((z >>> 5) ^ (y << 2)) + ((y >>> 3) ^ (z << 4))) ^ ((sum ^ y) + (k[(p & 3) ^ e] ^ z));
  }

  function encryptWords_(v, k) {
    const n = v.length - 1;
    let z = v[n];
    let sum = 0;
    let y;
    let p;
    for (let q = Math.floor(6 + 52 / v.length); q > 0; --q) {
      sum = (sum + DELTA) >>> 0;
      const e = (sum >>> 2) & 3;
      for (p = 0; p < n; ++p) {
        y = v[p + 1];
        z = v[p] = (v[p] + mx_(sum, y, z, p, e, k)) >>> 0;
      }
      y = v[0];
      z = v[n] = (v[n] + mx_(sum, y, z, p, e, k)) >>> 0;
    }
    return v;
  }

  function decryptWords_(v, k) {
    const n = v.length - 1;
    let y = v[0];
    let z;
    let p;
    const q = Math.floor(6 + 52 / v.length);
    for (let sum = (q * DELTA) >>> 0; sum !== 0; sum = (sum - DELTA) >>> 0) {
      const e = (sum >>> 2) & 3;
      for (p = n; p > 0; --p) {
        z = v[p - 1];
        y = v[p] = (v[p] - mx_(sum, y, z, p, e, k)) >>> 0;
      }
      z = v[n];
      y = v[0] = (v[0] - mx_(sum, y, z, p, e, k)) >>> 0;
    }
    return v;
  }

  function xxteaEncrypt_(plainBytes, keyBytes) {
    if (keyBytes.length !== 16) throw new Error('XXTEA key must be 16 bytes.');
    return bytes_(encryptWords_(words_(plainBytes, true), words_(keyBytes, false)), false);
  }

  /** The plaintext bytes, or null when the length word does not fit (e.g. the wrong key). */
  function xxteaDecrypt_(cipherBytes, keyBytes) {
    if (keyBytes.length !== 16) throw new Error('XXTEA key must be 16 bytes.');
    if (cipherBytes.length < 8 || cipherBytes.length % 4 !== 0) return null;
    stats.decrypts += 1;
    return bytes_(decryptWords_(words_(cipherBytes, false), words_(keyBytes, false)), true);
  }

  // --- Dates. Outside, dates are yyyy-MM-dd; inside the token and its key, yyyyMMdd.

  function realDate_(y, m, d) {
    const t = new Date(Date.UTC(y, m - 1, d));
    return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
  }

  /** yyyy-MM-dd for a real calendar date, or null. */
  function isoDate_(text) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ''));
    return m && realDate_(Number(m[1]), Number(m[2]), Number(m[3])) ? m[0] : null;
  }

  function ymd_(iso) {
    return iso.replace(/-/g, '');
  }

  /** Config's Competition Date (dd/MM/yyyy) as yyyy-MM-dd, or null. Day first, never month. */
  function isoFromConfigDate(text) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(text || '').trim());
    if (!m || !realDate_(Number(m[3]), Number(m[2]), Number(m[1]))) return null;
    return m[3] + '-' + m[2] + '-' + m[1];
  }

  /** Today (or the day of `now`, for tests) in XXTEA_TOKEN_TIMEZONE, as yyyy-MM-dd. */
  function today(now) {
    return Utilities.formatDate(now === undefined ? new Date() : new Date(now), XXTEA_TOKEN_TIMEZONE, 'yyyy-MM-dd');
  }

  // --- Secret.

  function secret_() {
    const stored = PropertiesService.getScriptProperties().getProperty(XXTEA_TOKEN_SECRET_PROPERTY);
    if (!stored) throw new Error('No token secret yet. Run xxteaTokenInitSecret() once from the editor.');
    const bytes = fromJava_(Utilities.base64Decode(stored));
    if (bytes.length !== 32) throw new Error('The token secret in Script Properties is not 32 bytes.');
    return bytes;
  }

  /** 32 bytes from two random UUIDs and the time, through SHA-256. */
  function newSecret_() {
    const seed = Utilities.getUuid() + Utilities.getUuid() + Date.now();
    return fromJava_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, seed));
  }

  // --- Tokens.

  /** The token for this Sheet ID on this date (yyyy-MM-dd): the same every time for the same inputs. */
  function make(sheetId, isoDate, secret) {
    if (!SHEET_ID.test(String(sheetId || ''))) throw new Error('Not a Sheet ID: "' + sheetId + '".');
    const iso = isoDate_(isoDate);
    if (!iso) throw new Error('Not a yyyy-MM-dd date: "' + isoDate + '".');
    const key = secret || secret_();
    return b64uEncode_(xxteaEncrypt_(ascii_(ymd_(iso) + sheetId), encKey_(key, ymd_(iso))));
  }

  function refuse_(reason) {
    return { ok: false, reason: reason };
  }

  /**
   * { ok: true, sheetId, date } or { ok: false, reason }, for the token used on `useDate`
   * (yyyy-MM-dd; omitted: today in XXTEA_TOKEN_TIMEZONE). The key comes from useDate, never
   * from the token. Never throws on a bad token and never opens a file; a missing secret or a
   * malformed useDate throws. Case is kept: base64url is case-sensitive.
   */
  function parse(token, useDate, secret) {
    const use = useDate === undefined || useDate === null ? today() : isoDate_(useDate);
    if (!use) throw new Error('Not a yyyy-MM-dd date: "' + useDate + '".');

    const text = String(token || '').trim();
    if (!text || text.length > MAX_TOKEN_LENGTH) return refuse_('format');
    const cipher = b64uDecode_(text);
    if (!cipher) return refuse_('format');
    if (cipher.length < 8 || cipher.length % 4 !== 0) return refuse_('ciphertext');

    const ymd = ymd_(use);
    const plain = xxteaDecrypt_(cipher, encKey_(secret || secret_(), ymd));
    if (!plain) return refuse_('decrypt');
    const payload = asciiText_(plain);
    if (!payload || payload.slice(0, DATE_CHARS) !== ymd) return refuse_('date');
    const sheetId = payload.slice(DATE_CHARS);
    if (!SHEET_ID.test(sheetId)) return refuse_('sheet-id');
    return { ok: true, sheetId: sheetId, date: use };
  }

  /** After parse() and opening the file: its Config's Competition Date (dd/MM/yyyy) must be the token's date. */
  function checkConfigDate(parsed, configDate) {
    const configIso = isoFromConfigDate(configDate);
    if (!configIso) return refuse_('config-date');
    if (configIso !== parsed.date) return refuse_('date-mismatch');
    return { ok: true };
  }

  // --- Signatures: a tag over a text for one purpose, not tied to a date, with its own key.
  // "v1" in the two strings below is part of a fixed label, kept so the Ranking links already
  // written stay valid. Nothing reads or compares it.

  /** 22 characters of base64url. `label` is lower-case letters, e.g. "ranking". */
  function signature(label, text, secret) {
    if (!/^[a-z]+$/.test(String(label))) throw new Error('A signature label is lower-case letters.');
    const key = hmac_(secret || secret_(), 'sign:v1:' + label);
    return b64uEncode_(hmac_(key, label + ':v1:' + text).slice(0, SIG_BYTES));
  }

  /** True only for the canonical signature of this label and text. Never throws on bad input. */
  function checkSignature(label, text, sig, secret) {
    const given = String(sig || '');
    const value = String(text || '');
    if (!value || !b64uDecode_(given)) return false;
    let expected;
    try {
      expected = signature(label, value, secret);
    } catch (err) {
      if (/No token secret|not 32 bytes/.test(String(err))) throw err;
      return false;
    }
    return sameText_(expected, given);
  }

  return {
    make: make,
    parse: parse,
    checkConfigDate: checkConfigDate,
    today: today,
    signature: signature,
    checkSignature: checkSignature,
    isoFromConfigDate: isoFromConfigDate,
    newSecret_: newSecret_,
    readSecret_: secret_,
    // For the tests only.
    _internal: {
      stats: stats,
      hmac: hmac_,
      encKey: encKey_,
      ascii: ascii_,
      asciiText: asciiText_,
      b64uEncode: b64uEncode_,
      b64uDecode: b64uDecode_,
      xxteaEncrypt: xxteaEncrypt_,
      xxteaDecrypt: xxteaDecrypt_
    }
  };
})();

/** Run once from the editor. Refuses to replace a secret already there. */
function xxteaTokenInitSecret() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(XXTEA_TOKEN_SECRET_PROPERTY)) {
    throw new Error('A token secret is already set. Replacing it would stop every link already '
      + 'given out, for every contest; delete the property by hand only if that is intended.');
  }
  const bytes = XxteaToken.newSecret_();
  props.setProperty(XXTEA_TOKEN_SECRET_PROPERTY,
    Utilities.base64Encode(bytes.map(function (b) { return b > 127 ? b - 256 : b; })));
  Logger.log('Token secret created (32 bytes) in Script Properties.');
}

/**
 * From the editor, after deploying: the real Utilities give the same HMAC, ciphertext, token,
 * signature and "today" as the Node test. Uses a fixed test secret (bytes 0..31), not the one
 * in Script Properties.
 */
function xxteaTokenSelfTest() {
  const I = XxteaToken._internal;
  const hex = function (bytes) { return bytes.map(function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); };
  const fromHex = function (h) { return h.match(/../g).map(function (x) { return parseInt(x, 16); }); };
  const check = function (name, got, want) {
    if (got !== want) throw new Error(name + ': got ' + got + ', want ' + want);
    Logger.log('ok  ' + name);
  };
  const secret = [];
  for (let i = 0; i < 32; i++) secret.push(i);
  const id = '1VO4QjOQiWInwMt2uDYBsX9d2ziyfSM3iO2dAJh76g_E';

  check('HMAC RFC 4231 #2', hex(I.hmac(I.ascii('Jefe'), 'what do ya want for nothing?')),
    '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
  check('XXTEA vector (xxtea-node)', hex(I.xxteaEncrypt(I.ascii(id), fromHex('000102030405060708090a0b0c0d0e0f'))),
    '222c356f65f0a56d2febf54ed9eea7525a08115c67ec3d9339f7567d08a8d3ea7f034a80fe7a20d0da60be6bc12c96fe');
  const token = XxteaToken.make(id, '2026-10-23', secret);
  check('token', token, '7UKaSu9InYjPcOMpFt2I5I-_7OAqcwQtC14uEUcUxOIdv1QWk2AMPdhYeTK2-CGr3iirM-RIxTI');
  check('round trip', XxteaToken.parse(token, '2026-10-23', secret).sheetId, id);
  check('another day refused', XxteaToken.parse(token, '2026-10-24', secret).ok, false);
  check('Ranking signature', XxteaToken.signature('ranking', id, secret), 'caFoqz1fENh3S7fMTtrOKg');
  check('today at midnight, Ho Chi Minh', XxteaToken.today(Date.parse('2026-10-22T17:00:00Z')), '2026-10-23');
  check('today just before', XxteaToken.today(Date.parse('2026-10-22T16:59:59.999Z')), '2026-10-22');
  Logger.log('self-test passed');
}
