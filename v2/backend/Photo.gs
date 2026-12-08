// Scoresheet v2 backend: photo upload into the contest's Photos folder.
// One file of the AppScript project: the file list and what to fill in are in Code.gs.

// The client writes WebP where the browser can encode it and JPEG where it cannot.
const PHOTO_EXTENSIONS = { 'image/webp': 'webp', 'image/png': 'png' };
// A run hands back a URL it was given; accept only what Drive itself would have returned.
const PHOTO_URL_PREFIX = 'https://drive.google.com/';
const PHOTO_CACHE_TTL = 21600;

/**
 * Stores one photo the moment the judge takes it, so the run itself never waits on Drive.
 * The URL is also cached under the id the client chose: a reply lost on the way back still
 * leaves the run a way to find its file. The link is checked like any request's; `level` is
 * only for the log.
 */
function handlePhotoUpload_(body, startTime) {
  const photoId = String(body.photoId || Utilities.getUuid());
  const level = levelTitle_(body.level);
  let sizeKb = 0;
  let setupId = '';

  try {
    const target = resolveRequest_(body);
    setupId = target.setupId;
    const contest = contestFor_(target, false);
    sizeKb = body.photoBase64 ? Math.round(body.photoBase64.length * 0.75 / 1024) : 0;
    const photoUrl = body.photoBase64 ? savePhoto_(photoId, body.photoBase64, contest.photosId) : '';
    if (photoUrl) {
      CacheService.getScriptCache().put('photo:' + photoId, photoUrl + '|' + sizeKb, PHOTO_CACHE_TTL);
    }
    logActivity_({
      action: 'Photo',
      setupId: setupId,
      level: level,
      total: secondsSince_(startTime),
      // Only a size that belongs to a file that exists: the dashboard counts it as a Drive file.
      photoSizeKb: photoUrl ? sizeKb : 0,
      status: photoUrl ? 'OK' : 'ERROR',
      submissionId: photoId,
      error: photoUrl ? '' : 'No image data'
    });
    return json({ ok: !!photoUrl, photoId: photoId, photoUrl: photoUrl, photoSizeKb: sizeKb });

  } catch (err) {
    logActivity_({ action: 'Photo', setupId: setupId, level: level, total: secondsSince_(startTime),
      photoSizeKb: 0, status: 'ERROR', submissionId: photoId, error: String(err) });
    return json({ ok: false, error: String(err) });
  }
}

/**
 * Where this run's photo lives, cheapest first: a URL the client holds, the one cached
 * against its photo id, or the bytes carried on the run, saved here. `created` when this
 * execution made the Drive file.
 */
function resolvePhoto_(body, id, contest) {
  const given = String(body.photoUrl || '');
  if (given.indexOf(PHOTO_URL_PREFIX) === 0) {
    return { url: given, sizeKb: Number(body.photoSizeKb) || 0, created: false, note: '' };
  }
  if (body.photoId) {
    const stored = CacheService.getScriptCache().get('photo:' + String(body.photoId));
    if (stored) {
      const parts = stored.split('|');
      return { url: parts[0], sizeKb: Number(parts[1]) || 0, created: false, note: '' };
    }
  }
  if (body.photoBase64) {
    const url = savePhoto_(id, body.photoBase64, contest.photosId);
    return { url: url, sizeKb: Math.round(body.photoBase64.length * 0.75 / 1024), created: !!url,
      note: url ? 'photo carried on the run' : '' };
  }
  return { url: '', sizeKb: 0, created: false, note: '' };
}

/** Saves a data URL into the folder; its Drive URL, or '' when the data is not an image. */
function savePhoto_(id, dataUrl, folderId) {
  const m = String(dataUrl).match(/^data:(image\/[a-z+]+);base64,(.+)$/i);
  if (!m) return '';
  const mime = m[1].toLowerCase();
  const blob = Utilities.newBlob(Utilities.base64Decode(m[2]), mime, id + '.' + (PHOTO_EXTENSIONS[mime] || 'jpg'));
  let folder;
  try {
    folder = DriveApp.getFolderById(folderId);
  } catch (err) {
    throw new Error('The contest\'s Photos folder cannot be opened: ' + errorText_(err));
  }
  return folder.createFile(blob).getUrl();
}
