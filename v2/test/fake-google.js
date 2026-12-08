// A small stand-in for the Apps Script services the v2 backend and Contest Setup call, enough
// to run them in Node: Drive (folders, files, trash, owners), spreadsheets (tabs of cells,
// developer metadata), the cache, properties, locks and UrlFetchApp. Nothing reaches Google.
//
// Two accounts: 'user' (who presses SETUP) and 'backend' (the web app). google.as(account, fn)
// runs fn as that account; google.deny(account, id) makes an item unopenable for it.
'use strict';
const assert = require('assert');
const crypto = require('crypto');

const javaBytes = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));
const nodeBuffer = (bytes) => Buffer.from(bytes.map((b) => b & 0xff));
const asInput = (v) => (typeof v === 'string' ? Buffer.from(v, 'utf8') : nodeBuffer(v));

function zoneParts(t, tz) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'longOffset'
  }).formatToParts(new Date(t)).reduce((o, p) => Object.assign(o, { [p.type]: p.value }), {});
}
function tzOffset(tz, t) {
  const p = zoneParts(t, tz);
  return Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - t;
}

const Utilities = {
  DigestAlgorithm: { SHA_256: 'sha256' },
  Charset: { UTF_8: 'utf8' },
  computeDigest: (alg, value) => javaBytes(crypto.createHash('sha256').update(asInput(value)).digest()),
  computeHmacSha256Signature: (value, key) =>
    javaBytes(crypto.createHmac('sha256', asInput(key)).update(asInput(value)).digest()),
  base64Decode: (text) => javaBytes(Buffer.from(text, 'base64')),
  base64Encode: (bytes) => nodeBuffer(bytes).toString('base64'),
  base64EncodeWebSafe: (bytes) => nodeBuffer(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
  base64DecodeWebSafe: (text) => javaBytes(Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/'), 'base64')),
  newBlob: (bytes, mime, name) => ({ bytes, mime, name, getName: () => name }),
  getUuid: () => crypto.randomUUID(),
  sleep: () => {},
  formatDate: (date, tz, format) => {
    const p = zoneParts(date.getTime(), tz);
    const offset = (p.timeZoneName || 'GMT').replace('GMT', '') || '+00:00';
    return format.replace(/'([^']*)'|yyyy|MM|dd|HH|mm|ss|XXX/g, (m, literal) => {
      if (literal !== undefined) return literal;
      return { yyyy: p.year, MM: p.month, dd: p.day, HH: p.hour, mm: p.minute, ss: p.second, XXX: offset }[m];
    });
  },
  parseDate: (text, tz, format) => {
    assert.equal(format, 'yyyy-MM-dd HH:mm:ss');
    const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(text);
    const local = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    let t = local - tzOffset(tz, local);
    t = local - tzOffset(tz, t);
    return new Date(t);
  }
};

const SHEETS = 'application/vnd.google-apps.spreadsheet';
const FOLDER = 'application/vnd.google-apps.folder';

/** A chainable stand-in: every method returns the same object, build() included. */
function chain() {
  const target = {};
  const proxy = new Proxy(target, { get: (t, k) => (k in t ? t[k] : () => proxy) });
  return proxy;
}

/** 'A1', 'B2:C3', 'A:A' as [row, column, rows, columns]; whole columns run to `maxRows`. */
function parseA1(a1, maxRows) {
  const col = (letters) => letters.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const m = /^([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?$/.exec(a1);
  assert.ok(m, 'A1 notation ' + a1);
  const r1 = m[2] ? +m[2] : 1;
  const c1 = col(m[1]);
  const c2 = m[3] ? col(m[3]) : c1;
  const r2 = m[4] ? +m[4] : (m[2] && !m[3] ? r1 : maxRows);
  return [r1, c1, r2 - r1 + 1, c2 - c1 + 1];
}

function createGoogle(options) {
  const opts = options || {};
  const items = {};   // Drive items by id: { id, name, mimeType, parents, trashed, ownerless }
  const books = {};   // spreadsheets by id
  const denied = { user: new Set(), backend: new Set() };
  let account = 'user';
  let nextId = 1;
  let nextTab = 1000;
  const events = [];
  const newId = (prefix) => (prefix || 'id') + String(nextId++).padStart(4, '0') + 'x'.repeat(28);

  function check(id) {
    if (!items[id] || denied[account].has(id)) {
      throw new Error('No item with the given ID could be found, or you do not have permission to access it. (' + id + ')');
    }
    return items[id];
  }

  // ---- Drive

  function addItem(name, mimeType, parent, extra) {
    const id = (extra && extra.id) || newId(mimeType === FOLDER ? 'fold' : 'file');
    items[id] = Object.assign({ id, name, mimeType, parents: parent ? [parent] : [], trashed: false, ownerless: false,
      access: {} }, extra || {}, { id });
    return items[id];
  }
  const ROOT = addItem('My Drive', FOLDER, null, { id: 'rootMyDrivexxxxxxxxxxxxxxxxxxxx' }).id;

  function iterator(list) {
    let i = 0;
    return { hasNext: () => i < list.length, next: () => list[i++] };
  }
  function children(id) {
    return Object.values(items).filter((it) => it.parents.indexOf(id) !== -1);
  }
  function fileObj(it) {
    return {
      getId: () => it.id,
      getName: () => it.name,
      setName: (n) => { it.name = n; },
      isTrashed: () => it.trashed,
      getMimeType: () => it.mimeType,
      getParents: () => iterator(it.parents.map((p) => folderObj(items[p]))),
      getAccess: (email) => it.access[email] || 'NONE',
      getUrl: () => 'https://drive.google.com/file/d/' + it.id + '/view'
    };
  }
  function folderObj(it) {
    return Object.assign(fileObj(it), {
      getOwner: () => (it.ownerless ? null : { getEmail: () => 'owner@example.com' }),
      getFilesByName: (name) => iterator(children(it.id).filter((c) => c.mimeType !== FOLDER && c.name === name).map(fileObj)),
      getFilesByType: (mime) => iterator(children(it.id).filter((c) => c.mimeType === mime).map(fileObj)),
      getFoldersByName: (name) => iterator(children(it.id).filter((c) => c.mimeType === FOLDER && c.name === name).map(folderObj)),
      createFolder: (name) => folderObj(addItem(name, FOLDER, it.id)),
      createFile: (blob) => {
        events.push('createFile ' + blob.name);
        return fileObj(addItem(blob.name, blob.mime, it.id, { blob }));
      },
      getUrl: () => 'https://drive.google.com/drive/folders/' + it.id
    });
  }
  const DriveApp = {
    getFileById: (id) => fileObj(check(id)),
    getFolderById: (id) => {
      const it = check(id);
      if (it.mimeType !== FOLDER) throw new Error('not a folder ' + id);
      return folderObj(it);
    },
    getRootFolder: () => folderObj(items[ROOT])
  };
  const MimeType = { GOOGLE_SHEETS: SHEETS, FOLDER };
  const Drive = {
    Files: {
      create: (meta) => {
        check(meta.parents[0]);
        const it = addItem(meta.name, meta.mimeType, meta.parents[0]);
        if (meta.mimeType === SHEETS) makeBook(it.id);
        return { id: it.id };
      }
    }
  };

  // ---- Spreadsheets

  function makeTab(book, name) {
    const cells = {};
    const notes = {};
    const key = (r, c) => r + ',' + c;
    const filled = () => Object.keys(cells).filter((k) => cells[k] !== '' && cells[k] !== null && cells[k] !== undefined)
      .map((k) => k.split(',').map(Number));
    const tab = {
      cells,
      id: nextTab++,
      frozen: 0,
      images: [],
      getName: () => name,
      setName: (n) => { name = n; return tab.self; },
      getSheetId: () => tab.id,
      getParent: () => book.api,
      getIndex: () => book.tabs.indexOf(tab) + 1,
      getLastRow: () => filled().reduce((m, [r]) => Math.max(m, r), 0),
      getLastColumn: () => filled().reduce((m, [, c]) => Math.max(m, c), 0),
      getMaxRows: () => Math.max(1000, tab.getLastRow()),
      getMaxColumns: () => Math.max(26, tab.getLastColumn()),
      value: (r, c) => (cells[key(r, c)] === undefined ? '' : cells[key(r, c)]),
      note: (r, c) => notes[key(r, c)] || '',
      getRange: (a, b, c, d) => {
        const [row, column, rows, cols] = typeof a === 'string' ? parseA1(a, tab.getMaxRows()) : [a, b, c || 1, d || 1];
        return makeRange(tab, row, column, rows, cols);
      },
      getDataRange: () => makeRange(tab, 1, 1, Math.max(tab.getLastRow(), 1), Math.max(tab.getLastColumn(), 1)),
      appendRow: (values) => {
        events.push('append ' + name);
        const r = tab.getLastRow() + 1;
        values.forEach((v, i) => { cells[key(r, i + 1)] = v; });
        return proxy;
      },
      clear: () => { Object.keys(cells).forEach((k) => delete cells[k]); return tab.self; },
      setFrozenRows: (n) => { tab.frozen = n; },
      getImages: () => tab.images,
      insertImage: () => {
        const image = { script: '', assignScript: (s) => { image.script = s; return image; }, getScript: () => image.script,
          remove: () => { tab.images.splice(tab.images.indexOf(image), 1); } };
        tab.images.push(image);
        return image;
      }
    };
    const proxy = new Proxy(tab, { get: (t, k) => (k in t ? t[k] : () => proxy) });
    tab.self = proxy;
    return proxy;
  }

  function makeRange(tab, row, column, rows, cols) {
    const key = (r, c) => r + ',' + c;
    const each = (fn) => { for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) fn(row + r, column + c, r, c); };
    const grid = (fn) => Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => fn(row + r, column + c)));
    const shown = (v) => (v instanceof Date ? v.toISOString() : String(v));
    const range = {
      getRow: () => row,
      getColumn: () => column,
      getLastRow: () => row + rows - 1,
      getLastColumn: () => column + cols - 1,
      getNumRows: () => rows,
      getNumColumns: () => cols,
      getSheet: () => tab.self,
      getValue: () => tab.value(row, column),
      getValues: () => grid((r, c) => tab.value(r, c)),
      getDisplayValue: () => shown(tab.value(row, column)),
      getDisplayValues: () => grid((r, c) => shown(tab.value(r, c))),
      setValue: (v) => { each((r, c) => { tab.cells[key(r, c)] = v; }); return proxy; },
      setValues: (vs) => { each((r, c, i, j) => { tab.cells[key(r, c)] = vs[i][j]; }); return proxy; },
      setFormula: (f) => { each((r, c) => { tab.cells[key(r, c)] = f; }); return proxy; },
      setFormulas: (fs) => { each((r, c, i, j) => { tab.cells[key(r, c)] = fs[i][j]; }); return proxy; },
      clearContent: () => { each((r, c) => { delete tab.cells[key(r, c)]; }); return proxy; },
      clear: () => proxy.clearContent(),
      setRichTextValue: (rich) => { each((r, c) => { tab.cells[key(r, c)] = rich.text; tab.links = tab.links || {}; tab.links[key(r, c)] = rich.link; }); return proxy; },
      createTextFinder: (text) => {
        const finder = chain();
        finder.findNext = () => {
          let found = null;
          each((r, c) => { if (!found && String(tab.value(r, c)) === String(text)) found = r; });
          return found ? { getRow: () => found } : null;
        };
        return finder;
      }
    };
    const proxy = new Proxy(range, { get: (t, k) => (k in t ? t[k] : () => proxy) });
    return proxy;
  }

  function makeBook(id, zone) {
    const book = { id, tabs: [], metadata: [], zone: zone || 'Asia/Ho_Chi_Minh', active: null, toasts: [] };
    const api = {
      getId: () => id,
      getName: () => items[id].name,
      getUrl: () => 'https://docs.google.com/spreadsheets/d/' + id + '/edit',
      getSheets: () => book.tabs.slice(),
      getSheetByName: (name) => book.tabs.find((t) => t.getName() === name) || null,
      insertSheet: (name, index) => {
        events.push('insertSheet ' + name);
        const tab = makeTab(book, name || 'Sheet' + (book.tabs.length + 1));
        if (typeof index === 'number') book.tabs.splice(index, 0, tab); else book.tabs.push(tab);
        return tab;
      },
      deleteSheet: (tab) => { book.tabs.splice(book.tabs.indexOf(tab), 1); },
      getSpreadsheetTimeZone: () => book.zone,
      setSpreadsheetTimeZone: (z) => { book.zone = z; },
      getDeveloperMetadata: () => book.metadata.map((m) => ({
        getKey: () => m.key, getValue: () => m.value, getVisibility: () => m.visibility,
        setValue: (v) => { m.value = v; }, remove: () => { book.metadata.splice(book.metadata.indexOf(m), 1); }
      })),
      addDeveloperMetadata: (k, v, visibility) => { book.metadata.push({ key: k, value: v, visibility }); return api; },
      getActiveSheet: () => book.active || book.tabs[0] || null,
      setActiveSheet: (t) => { book.active = t; return t; },
      moveActiveSheet: (pos) => {
        const t = api.getActiveSheet();
        book.tabs.splice(book.tabs.indexOf(t), 1);
        book.tabs.splice(pos - 1, 0, t);
      },
      toast: (text) => { book.toasts.push(text); }
    };
    book.api = api;
    book.tabs.push(makeTab(book, 'Sheet1'));
    books[id] = book;
    return book;
  }

  /** A Google Sheet in a folder, with its first tab named `firstTab` (default Sheet1). */
  function addSheet(name, parent, rows, extra) {
    const it = addItem(name, SHEETS, parent, extra);
    const book = makeBook(it.id);
    if (rows) rows.forEach((line, r) => line.forEach((v, c) => { if (v !== '') book.tabs[0].cells[(r + 1) + ',' + (c + 1)] = v; }));
    return book.api;
  }

  const SpreadsheetApp = {
    openById: (id) => {
      const it = check(id);
      if (it.mimeType !== SHEETS || !books[id]) throw new Error('not a spreadsheet ' + id);
      return books[id].api;
    },
    getActive: () => (google.activeId ? books[google.activeId].api : null),
    getActiveSpreadsheet: () => SpreadsheetApp.getActive(),
    getUi: () => chain(),
    flush: () => {},
    newRichTextValue: () => {
      const v = {};
      const b = { setText: (t) => { v.text = t; return b; }, setLinkUrl: (l) => { v.link = l; return b; }, build: () => v };
      return b;
    },
    newDataValidation: () => chain(),
    newConditionalFormatRule: () => chain(),
    BorderStyle: { SOLID: 'solid' },
    DeveloperMetadataVisibility: { DOCUMENT: 'DOCUMENT', PROJECT: 'PROJECT' }
  };

  // ---- Cache, properties, locks, output

  const cacheStore = {};
  const CacheService = {
    getScriptCache: () => ({
      get: (k) => (k in cacheStore ? cacheStore[k] : null),
      put: (k, v) => {
        if (String(v).length > 100 * 1024) throw new Error('Argument too large: value');
        cacheStore[k] = String(v);
      },
      remove: (k) => { delete cacheStore[k]; },
      removeAll: (keys) => keys.forEach((k) => delete cacheStore[k])
    })
  };
  const store = (data) => ({
    getProperty: (k) => (k in data ? data[k] : null),
    setProperty: (k, v) => { data[k] = String(v); },
    deleteProperty: (k) => { delete data[k]; },
    getProperties: () => Object.assign({}, data)
  });
  const scriptProps = { XXTEA_TOKEN_SECRET: Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString('base64') };
  const documentProps = {};
  const PropertiesService = { getScriptProperties: () => store(scriptProps), getDocumentProperties: () => store(documentProps) };
  const lock = () => ({ waitLock: () => {}, tryLock: () => true, releaseLock: () => {} });
  const LockService = { getScriptLock: lock, getDocumentLock: lock };
  const ContentService = { MimeType: { JSON: 'json' }, createTextOutput: (text) => ({ text, setMimeType() { return this; } }) };
  const HtmlService = { createHtmlOutput: (html) => ({ html, getContent: () => html }) };

  const google = {
    items, books, events, cacheStore, scriptProps, documentProps, denied, ROOT, SHEETS, FOLDER,
    activeId: null,
    Utilities, DriveApp, Drive, MimeType, SpreadsheetApp, CacheService, PropertiesService, LockService,
    ContentService, HtmlService,
    UrlFetchApp: { fetch: () => { throw new Error('UrlFetchApp not wired'); } },
    Session: { getActiveUser: () => ({ getEmail: () => 'user@example.com' }) },
    addItem, addSheet, folder: (name, parent, extra) => addItem(name, FOLDER, parent === undefined ? ROOT : parent, extra),
    tab: (id, name) => (name ? books[id].api.getSheetByName(name) : books[id].tabs[0]),
    deny: (who, id) => denied[who].add(id),
    allow: (who, id) => denied[who].delete(id),
    as: (who, fn) => {
      const before = account;
      account = who;
      try { return fn(); } finally { account = before; }
    },
    /** The globals a vm context needs for Apps Script code. */
    globals: () => ({
      Utilities, DriveApp, Drive, MimeType, SpreadsheetApp, CacheService, PropertiesService, LockService,
      ContentService, HtmlService, UrlFetchApp: google.UrlFetchApp, Session: google.Session,
      console: { error() {}, log() {}, warn() {} }, Logger: { log() {} },
      Uint32Array, Math, Date, JSON, Array, String, Number, Error, Object, RegExp, Infinity, isFinite,
      encodeURIComponent, decodeURIComponent
    })
  };
  return google;
}

module.exports = { createGoogle, Utilities };
