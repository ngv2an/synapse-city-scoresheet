const SynapseScoresheet = (() => {
  const POINTS = {
    containment: 45,
    neutralization: 160,
    analysis: 100,
    crl: 40,
  };

  const ALL_BLOCKS = [
    { id: 'red', name: 'Red', rowClass: 'row-red' },
    { id: 'yellow1', name: 'Yellow 1', rowClass: 'row-yellow1' },
    { id: 'yellow2', name: 'Yellow 2', rowClass: 'row-yellow2' },
    { id: 'mystery', name: 'Mystery', rowClass: 'row-mystery' },
    { id: 'green', name: 'Green', rowClass: 'row-green' },
    { id: 'blue', name: 'Blue', rowClass: 'row-blue' },
    { id: 'purple', name: 'Purple', rowClass: 'row-purple' },
  ];

  const LEVELS = {
    explorer: ['red', 'yellow1', 'green', 'blue'],
    creator: ['red', 'yellow1', 'green', 'blue', 'purple'],
    innovator: ['red', 'yellow1', 'yellow2', 'green', 'blue', 'purple'],
    master: ['red', 'yellow1', 'yellow2', 'mystery', 'green', 'blue', 'purple'],
  };

  const ALL_LEANBOTS = [
    { id: 'leanbot1', name: 'Leanbot 1', rowClass: 'row-leanbot' },
    { id: 'leanbot2', name: 'Leanbot 2', rowClass: 'row-leanbot' },
  ];

  const LEANBOT_LEVELS = {
    explorer: ['leanbot1'],
    creator: ['leanbot1'],
    innovator: ['leanbot1', 'leanbot2'],
    master: ['leanbot1', 'leanbot2'],
  };

  const DISABLED_MISSIONS = {
    red: ['neutralization'],
    yellow1: ['neutralization'],
    yellow2: ['neutralization'],
    mystery: ['neutralization'],
    green: ['analysis'],
    blue: ['analysis'],
    purple: ['analysis'],
  };

  // Scoresheet v2 keeps its own keys: the v1 pages share this origin's storage.
  const DRAFT_KEY_PREFIX = 'scoresheet.v2.draft.';
  const CONFIG_KEY_PREFIX = 'scoresheet.v2.config.';
  const HISTORY_KEY_PREFIX = 'scoresheet.v2.history.';
  const HISTORY_TTL_MS = 24 * 60 * 60 * 1000;
  // Both copies are the same size, so the history copy only saves what the lower quality
  // saves - a fraction of what halving the edge used to. What keeps a long day of runs
  // from failing to save at all is writeSubmissionHistory_, which drops the oldest photo
  // and tries again whenever the store is full.
  const HISTORY_PHOTO_MAX_SIZE = 1280;
  const HISTORY_PHOTO_QUALITY = 0.6;
  const HISTORY_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
  const DEVICE_KEY = 'scoresheet.deviceId';
  // The Track this device scores on (the Track select reuses the old Judge select).
  const JUDGE_KEY = 'scoresheet.v2.track';
  // Drafts from version 1 carried a Time and Try the page filled in by itself. Those cannot
  // be told apart from values a judge typed, so a v1 draft keeps its scores and team but
  // asks for Time, Try and the team's agreement again.
  const DRAFT_VERSION = 2;
  // The second line of the tickbox label. "Result Agreed" above it is fixed and lives in
  // index.html; only the team changes, which is why only the team is built here.
  const CONSENT_TEAM_LABEL = 'by Team';
  // A run is two minutes. There is no default time: the box starts empty and the judge types
  // every run's time. The minute cap is separate and larger on purpose: it guards the shape
  // of the value rather than the rule, and outlives any change to how long a run lasts.
  const MISSION_TIME_LIMIT_MS = 120000;
  const MISSION_TIME_LIMIT_TEXT = '2:00.00';
  const MISSION_TIME_MAX_MINUTES = 59;
  // Always the last team on the list, whatever Config holds. A run under this name is a
  // pipeline check, so it is the one team allowed to submit before Round 1 opens.
  //
  // Spelled the same here, in the Team ID list in index.html and in RANKING_TEST_TEAM on
  // the Sheet side. It is written into the Team column as it stands, and all three read
  // it back by comparing the whole string, so a rename that misses one of them is a
  // rehearsal run that quietly stops being one.
  const TEST_TEAM = 'Submission Rehearsal';

  /**
   * Opened with no ?link=, the page has no Sheet behind it: Config is generated here from
   * the device clock, and Submit only writes this device's history. Nothing is ever sent.
   */
  const DEMO_SCOPE = 'demo';
  const DEMO_COMPETITION = 'Synapse City';
  // Two Tracks, each mixing Categories, as a real contest's Team ID List may.
  const DEMO_TRACKS = [
    { track: 'Track A', teams: [{ team: 'A1', level: 'explorer' }, { team: 'A2', level: 'creator' }, { team: 'A3', level: 'master' }] },
    { track: 'Track B', teams: [{ team: 'B1', level: 'innovator' }, { team: 'B2', level: 'master' }] }
  ];
  // Round 1 opens on the hour just gone, Round 2 an hour later, End an hour after that.
  // Held back from the end of the day so all three still land before midnight.
  const DEMO_LAST_START_HOUR = 21;

  const HISTORY_MISSION_NAMES = {
    containment: 'Containment',
    neutralization: 'Neutralization',
    analysis: 'Analysis'
  };

  // A status not listed here was sent and acknowledged, which needs no label of its own.
  const HISTORY_STATUS_LABELS = {
    sending: 'Sending',
    config: 'Config loaded',
    queued: 'Saved offline - waiting to send',
    failed: 'Not sent',
    demo: 'Demo run - nothing was sent'
  };
  // The server ran but its reply was lost, so the client cannot confirm the row was written.
  const HISTORY_UNCONFIRMED_LABEL = 'Sent, no confirmation from server - check the Sheet';
  // Leanbot-Team#14: the server is busy and the run is waiting its turn on this tablet. In
  // English like every other line on this page; not an error, nothing for the judge to do.
  const QUEUED_SENDING_LABEL = 'Queued, sending...';
  const MISSING_PHOTO_REASON = 'Missing photo';
  // Past this, a Resubmit asks the judge to check the Sheet first.
  const RESUBMIT_STALE_MS = 60 * 60 * 1000;
  // How long Submit waits for a photo upload still in flight before sending the photo data
  // with the run instead. With two Submit timeouts after it, the longest wait is about
  // 15 + 45 + 1 + 45 = 106 s.
  const PHOTO_WAIT_LIMIT_MS = 15000;

  const HISTORY_STATUS_CLASSES = {
    sending: ' is-sending',
    config: ' is-config',
    queued: ' is-queued',
    failed: ' is-failed',
    demo: ' is-demo'
  };

  // One glyph per outcome, with the label a screen reader and a tooltip both read. Sending
  // is drawn by CSS as a turning ring, so it is the one state with no character of its own.
  const HISTORY_STATUS_ICONS = {
    sending: ['', 'Sending'],
    config: ['⚙', 'Config load'],
    queued: ['⧗', 'Saved offline'],
    failed: ['✕', 'Not sent'],
    demo: ['•', 'Demo run']
  };
  // Anything else reached the Sheet and was acknowledged.
  const HISTORY_STATUS_ICON_SENT = ['✓', 'Submitted'];

  // The Sheet decides the level, so this only ever changes from the Config tab.
  let activeLevel = 'creator';
  // Kept around because the round is re-derived from the clock on a timer, not rendered once.
  let competitionInfo = { competitionDate: '', rounds: [], endTime: '', level: '' };
  // Which Config the runs on this device belong to. Derived from whatever Config is applied
  // - cached copy or fresh fetch alike - so it is never stored and never goes stale.
  let configStamp = '';
  let roundTicker = null;
  // scoreState maps blockId to selected option: 'containment' | 'neutralization' | 'analysis' | null
  let scoreState = {};
  // leanbotState maps botId to boolean (checked for CRL)
  let leanbotState = {};
  // Compressed data URL of the mission photo, kept as the fallback the run can still carry
  let currentPhotoDataUrl = '';
  // Set once the photo has gone up on its own, ahead of the run that references it
  let currentPhotoId = '';
  let currentPhotoUrl = '';
  let currentPhotoUploadKb = 0;
  // The upload in flight, so Submit waits out what is left of it rather than starting over
  let currentPhotoUpload = null;
  // How long each step of this photo took. Kept on the run in History because the Logs tab
  // only ever sees the server's share, and the gap between the two is where the wait lives.
  let currentPhotoTiming = null;
  // Smaller copy of the same photo, the one that goes into this device's history
  let currentPhotoThumbUrl = '';
  // Bumped for every photo taken and every photo cleared. Work started for one photo - its
  // compress, thumbnail and upload - only writes back while the number is still the same, so
  // a slow upload cannot attach its URL to a retaken photo or to the next team's run.
  let photoSession = 0;
  // { width, height, bytes } for each of the two, measured once when the photo is taken
  let currentPhotoInfo = null;
  // The backend refused this link's Config (07/11): Submit stays off until a Config loads.
  let configRefused = false;
  // What photo-resize.js did to the camera File (source size, steps), for the meta line and support.
  let currentPhotoResize = null;
  // Owner 07/11: 'unreadable' after 2 photos that could not be read for this run (photo-resize.js gate), else ''.
  let currentPhotoMissing = '';
  let photoGate = null;
  let currentPhotoThumbInfo = null;
  // A run always took at least one attempt, so the buttons start at 1.
  const MIN_TRY = 1;
  const MAX_TRY_BUTTON = 4;
  // Try: the button count picked for this run, or null when none is. There is no default:
  // a fresh run, and a box typed into then emptied, both leave it unanswered.
  let tryValue = null;
  // The run on the form that has been handed to the send path: its submissionId and the
  // exact payload. Retry sends this as it is - no new id, no Round re-read from the clock,
  // no scores re-read from the form. Cleared when the form moves on to another run.
  let activeRun = null;
  // Whether flush is already walking the queue, so a second trigger does not start another.
  let flushing = false;
  // Last Resubmit outcome per History entry, shown in its details until it is closed.
  const resubmitNotes = {};
  let historyOpenId = '';
  // Team options arrive with metadata, so keep the restored value until that list exists.
  let restoredTeam = '';
  // Config's Tracks: [{ track: 'Track A', teams: [{ team: 'A1', level: 'explorer' }, ...] }, ...].
  // A Track may mix Categories; each team's own Category decides its score table.
  let tracks = [];
  // The Track on screen, as last settled by Config or by a confirmed pick: where a cancelled
  // switch goes back to.
  let activeTrack = '';
  // How many Tracks Config offers, which is what decides whether there is a choice to make.
  let judgeCount = 0;
  // A run that has been sent, or is on its way. Its numbers are frozen until another team
  // is picked, so what was submitted cannot quietly become something else.
  let runLocked = false;
  let historyCleanupTicker = null;
  let historyLastFocus = null;
  let timetableTicker = null;
  let timetableLastFocus = null;
  let errorLastFocus = null;
  let lastErrorReport = '';
  // One report per distinct fault. A ticker that throws would otherwise reopen the dialog
  // every second, and the judge only has to tell the organiser about it once.
  const reportedErrors = {};

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  /** What the base64 decodes to, which is what travels - not the length of the string. */
  function dataUrlBytes_(dataUrl) {
    const base64 = String(dataUrl || '').split(',')[1] || '';
    if (!base64) return 0;

    const padding = (base64.match(/=+$/) || [''])[0].length;
    return Math.max(0, Math.floor(base64.length * 3 / 4) - padding);
  }

  function formatBytes_(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return bytes + ' B';

    const kb = bytes / 1024;
    return kb < 1024 ? Math.round(kb) + ' KB' : (kb / 1024).toFixed(1) + ' MB';
  }

  /** '840 ms' below a second, '4.6 s' above it - nobody reads '4612 ms' as four seconds. */
  function formatDuration_(ms) {
    const value = Number(ms);
    if (!Number.isFinite(value)) return '';

    return value < 1000 ? Math.round(value) + ' ms' : (value / 1000).toFixed(1) + ' s';
  }

  /** "1280 × 960 · 248 KB", or '' for a photo that was never measured. */
  function formatPhotoInfo_(info) {
    if (!info || !info.width || !info.height) return '';

    const size = formatBytes_(info.bytes);
    return info.width + ' × ' + info.height + (size ? ' · ' + size : '');
  }

  function errorMessageOf_(err) {
    if (!err) return 'Unknown error';
    if (typeof err === 'string') return err;
    if (err.message) return String(err.name ? err.name + ': ' + err.message : err.message);

    try {
      return JSON.stringify(err);
    } catch (e) {
      return String(err);
    }
  }

  /** Reads a value for the report without ever becoming the thing that fails. */
  function safely_(fn) {
    try {
      const value = fn();
      return value === undefined || value === null || value === '' ? '-' : String(value);
    } catch (e) {
      return '-';
    }
  }

  /**
   * V8 opens a stack with "Name: message"; Safari and Firefox start straight at the
   * frames, so put the message back when it is missing.
   */
  function stackTextOf_(err) {
    const stack = err && err.stack ? String(err.stack).trim() : '';
    if (!stack) return '';

    const message = errorMessageOf_(err);
    return stack.indexOf(message) === 0 ? stack : message + '\n' + stack;
  }

  /**
   * The trace as thrown, followed by every `cause` chained behind it. A thrown
   * non-Error carries no stack at all, so fall back to where it surfaced instead.
   */
  function buildStackSections_(err) {
    const sections = [];
    const seen = [];
    let current = err;

    while (current && typeof current === 'object' && seen.indexOf(current) === -1 && seen.length < 5) {
      seen.push(current);

      const text = stackTextOf_(current);
      if (text) sections.push((seen.length === 1 ? 'Stack:' : 'Caused by:') + '\n' + text);
      current = current.cause;
    }

    if (!sections.length) {
      const here = safely_(() => String(new Error('trace').stack || '').trim());
      if (here !== '-') sections.push('Stack (thrown value had none - this is where it surfaced):\n' + here);
    }

    return sections;
  }

  /** A cross-origin or parse error arrives with no Error object; keep the location. */
  function errorFromEvent_(e) {
    if (!e || !e.message) return e || 'Unknown error';

    const at = e.filename
      ? ' (' + e.filename + ':' + (e.lineno || '?') + ':' + (e.colno || '?') + ')'
      : '';
    return String(e.message) + at;
  }

  /**
   * Everything the organiser would otherwise have to ask for, in one block a judge can
   * screenshot: what broke, where, and which device and run it happened on.
   */
  function buildErrorReport_(context, err) {
    const now = new Date();

    const lines = [
      'When   : ' + now.toLocaleString(),
      'Where  : ' + context,
      'What   : ' + errorMessageOf_(err),
      '',
      'Device : ' + safely_(getOrCreateDeviceId),
      'Sheet  : ' + safely_(getStorageScope_),
      'Level  : ' + safely_(() => activeLevel),
      'Track  : ' + safely_(getSelectedJudge),
      'Team ID: ' + safely_(getSelectedTeam),
      'Queued : ' + safely_(pendingCount),
      'Page   : ' + safely_(() => window.location.href),
      'Browser: ' + safely_(() => navigator.userAgent)
    ];

    // The whole trace, not just the top frames: the dialog scrolls, and a stack cut
    // short is the one thing an organiser cannot reconstruct after the fact.
    buildStackSections_(err).forEach((section) => lines.push('', section));
    return lines.join('\n');
  }

  function showError_(context, err) {
    try {
      const report = buildErrorReport_(context, err);
      // Same fault, same place - already reported.
      const key = context + '|' + errorMessageOf_(err);
      if (reportedErrors[key]) return;
      reportedErrors[key] = true;

      console.error('[' + context + ']', err);

      const modal = document.getElementById('error-modal');
      const detail = document.getElementById('error-detail');
      if (!modal || !detail) return;

      lastErrorReport = report;
      detail.textContent = report;

      // A dialog already up is answering an earlier fault; do not shove it aside.
      if (!modal.hidden) return;

      errorLastFocus = document.activeElement;
      modal.hidden = false;
      document.body.classList.add('error-modal-open');

      const close = document.getElementById('error-close');
      if (close) close.focus();
    } catch (e) {
      console.error('Could not report error:', e, err);
    }
  }

  function closeError_() {
    const modal = document.getElementById('error-modal');
    if (!modal || modal.hidden) return;

    modal.hidden = true;
    document.body.classList.remove('error-modal-open');
    if (errorLastFocus && typeof errorLastFocus.focus === 'function') errorLastFocus.focus();
    errorLastFocus = null;
  }

  /**
   * The venue often serves this over plain http on a LAN address, where the async clipboard
   * API does not exist, so the old selection copy is the one that has to work.
   */
  function copyErrorReport_() {
    const button = document.getElementById('error-copy');
    const done = (ok) => {
      if (!button) return;
      button.textContent = ok ? 'Copied' : 'Press and hold to copy';
      setTimeout(() => {
        if (button.textContent !== 'Copy') button.textContent = 'Copy';
      }, 2500);
    };

    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(lastErrorReport).then(() => done(true), () => done(false));
      return;
    }

    try {
      const area = document.createElement('textarea');
      area.value = lastErrorReport;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      area.setSelectionRange(0, lastErrorReport.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(area);
      done(ok);
    } catch (e) {
      done(false);
    }
  }

  /** '' when the page was opened with no link at all - see isDemoMode_. */
  function getActiveSheetId() {
    const urlParams = new URLSearchParams(window.location.search);
    const link = urlParams.get('sheetId') || urlParams.get('sheet') || urlParams.get('link') || urlParams.get('id');
    if (!link) return '';
    const match = link.match(/\/d\/([a-zA-Z0-9-_]+)/);
    if (match) return match[1];
    return link.trim();
  }

  /** No Sheet to open, so Config is generated locally and no run is ever sent. */
  function isDemoMode_() {
    return !getActiveSheetId();
  }

  /** Storage keys still need a name when there is no Sheet ID to use as one. */
  function getStorageScope_() {
    return getActiveSheetId() || DEMO_SCOPE;
  }

  function demoClock_(hour) {
    return String(hour).padStart(2, '0') + ':00:00';
  }

  /**
   * The same shape the Web App answers with, built here instead. The schedule is anchored
   * to the hour just gone so Round 1 is already open the moment the page loads: 11:16
   * gives 11:00, 12:00, 13:00.
   */
  function buildDemoConfig_() {
    const now = new Date();
    const two = (value) => String(value).padStart(2, '0');
    const start = Math.min(now.getHours(), DEMO_LAST_START_HOUR);

    return {
      ok: true,
      sheetId: '',
      competition: DEMO_COMPETITION,
      competitionDate: two(now.getDate()) + '/' + two(now.getMonth() + 1) + '/' + now.getFullYear(),
      rounds: [
        { round: 1, time: demoClock_(start) },
        { round: 2, time: demoClock_(start + 1) }
      ],
      endTime: demoClock_(start + 2),
      tracks: JSON.parse(JSON.stringify(DEMO_TRACKS))
    };
  }

  function getOrCreateDeviceId() {
    let devId = '';
    try {
      devId = localStorage.getItem(DEVICE_KEY);
    } catch (e) {}

    if (!devId) {
      const part1 = Math.random().toString(36).substring(2, 6).toUpperCase();
      const part2 = Math.random().toString(36).substring(2, 6).toUpperCase();
      devId = `DEV-${part1}-${part2}`;
      try {
        localStorage.setItem(DEVICE_KEY, devId);
      } catch (e) {}
    }
    return devId;
  }

  function getDraftKey() {
    return DRAFT_KEY_PREFIX + getStorageScope_();
  }

  /** Backend + link (Leanbot-Team#14, 07/11): a TEST page never reads LIVE Config from the cache, nor the reverse. */
  function getConfigKey() {
    return typeof SheetSubmit !== 'undefined' && SheetSubmit.configCacheKey
      ? SheetSubmit.configCacheKey(CONFIG_KEY_PREFIX, getStorageScope_())
      : CONFIG_KEY_PREFIX + getStorageScope_();
  }

  function forgetCachedConfig_() {
    try {
      localStorage.removeItem(getConfigKey());
      // The key before 07/11 (link only), so an old copy cannot come back either.
      localStorage.removeItem(CONFIG_KEY_PREFIX + getStorageScope_());
    } catch (err) {}
  }

  /** The last good Config answer for this Sheet, or null when there has never been one. */
  function readCachedConfig_() {
    try {
      const raw = localStorage.getItem(getConfigKey());
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && parsed.ok ? parsed : null;
    } catch (err) {
      return null;
    }
  }

  function writeCachedConfig_(data) {
    try {
      localStorage.setItem(getConfigKey(), JSON.stringify(data));
    } catch (err) {
      console.warn('Could not cache Config:', err);
    }
  }

  /** scope is a Sheet's storage scope; left out, it is the Sheet this page has open. */
  function getHistoryKey(scope) {
    return HISTORY_KEY_PREFIX + (scope || getStorageScope_());
  }

  /**
   * Whose History a queued run belongs to. The queue is shared by every Sheet on this
   * device, so a run sent from another Sheet's page still has to land on its own record.
   * item.sheetId is the same string the page used as that Sheet's scope when it was built.
   */
  function historyScopeOf_(item) {
    return (item && item.sheetId) || getStorageScope_();
  }

  function saveDraft() {
    const timeInput = document.getElementById('mission-time');
    const tryInput = document.getElementById('try-input');
    // The option's value, not the bare team: a Rehearsal's names its Category.
    const teamSelect = document.getElementById('team-select');
    const selectedTeam = teamSelect ? teamSelect.value.trim() : '';

    try {
      localStorage.setItem(getDraftKey(), JSON.stringify({
        version: DRAFT_VERSION,
        level: activeLevel,
        team: selectedTeam || restoredTeam,
        missionTime: timeInput ? timeInput.value : '',
        tryValue: tryValue,
        tryTyped: tryInput ? tryInput.value : '',
        scores: Object.assign({}, scoreState),
        leanbots: Object.assign({}, leanbotState),
        consent: !!(document.getElementById('consent-check') || {}).checked,
      }));
    } catch (e) {}
  }

  function restoreDraft() {
    let draft;
    try {
      draft = JSON.parse(localStorage.getItem(getDraftKey()));
    } catch (e) {
      return;
    }
    if (!draft || typeof draft !== 'object') return;

    const savedLevel = String(draft.level || '').toLowerCase();
    if (LEVELS[savedLevel]) activeLevel = savedLevel;

    const savedScores = draft.scores && typeof draft.scores === 'object' ? draft.scores : {};
    ALL_BLOCKS.forEach((block) => {
      const selected = savedScores[block.id];
      const valid = ['containment', 'neutralization', 'analysis'].includes(selected);
      if (valid && !isMissionDisabled(block.id, selected)) scoreState[block.id] = selected;
    });

    const savedLeanbots = draft.leanbots && typeof draft.leanbots === 'object' ? draft.leanbots : {};
    ALL_LEANBOTS.forEach((bot) => {
      leanbotState[bot.id] = savedLeanbots[bot.id] === true;
    });

    restoredTeam = typeof draft.team === 'string' ? draft.team : '';

    // An older draft may hold the Time and Try the page used to fill in by itself, so only
    // the scores and team above are kept from it. Time, Try and the agreement start empty.
    if (Number(draft.version) !== DRAFT_VERSION) {
      setConsent_(false);
      return;
    }

    const timeInput = document.getElementById('mission-time');
    if (timeInput) timeInput.value = formatMissionTime(draft.missionTime || '');

    const savedTryValue = Number(draft.tryValue);
    tryValue = draft.tryValue !== null && Number.isInteger(savedTryValue)
      && savedTryValue >= MIN_TRY && savedTryValue <= MAX_TRY_BUTTON
      ? savedTryValue
      : null;

    const tryInput = document.getElementById('try-input');
    if (tryInput) {
      tryInput.value = String(draft.tryTyped || '').replace(/\D/g, '').slice(0, 2);
      // A typed count is the answer whenever the box holds one.
      if (tryInput.value) syncTryValueFromBox();
    }
    // Kept across a reload: the same judge is still on the same run, and asking the team to
    // agree a second time because a tablet went to sleep would teach them to tick blind.
    // Only while Time and Try still hold up - the agreement covers both.
    setConsent_(draft.consent === true && runValueProblems_().length === 0);
  }

  function isMissionDisabled(blockId, missionType) {
    const disabledList = DISABLED_MISSIONS[blockId] || [];
    return disabledList.includes(missionType);
  }

  function getMissionPoints(blockId, missionType) {
    if (blockId === 'mystery' && missionType === 'analysis') {
      return 150;
    }
    return POINTS[missionType] || 0;
  }

  /**
   * Photos are what fill the storage box, so a full store gives up the oldest one and
   * tries again - a run's scores are worth keeping even when its picture is not.
   */
  function writeSubmissionHistory_(entries, scope) {
    let payload = entries;

    for (;;) {
      try {
        localStorage.setItem(getHistoryKey(scope), JSON.stringify(payload));
        return true;
      } catch (err) {
        // Entries run newest first, so the last one still holding a photo is the oldest. A
        // run not yet sent may need its photo for Resubmit, so those give theirs up last.
        const awaitingSend = (entry) => entry.status === 'failed' || entry.status === 'queued'
          || entry.status === 'sending';
        let dropIndex = -1;
        for (let pass = 0; pass < 2 && dropIndex < 0; pass += 1) {
          for (let i = payload.length - 1; i >= 0; i -= 1) {
            if (payload[i] && payload[i].photo && (pass === 1 || !awaitingSend(payload[i]))) {
              dropIndex = i;
              break;
            }
          }
        }

        if (dropIndex < 0) {
          console.warn('Could not save submission history:', err);
          return false;
        }

        payload = payload.slice();
        payload[dropIndex] = Object.assign({}, payload[dropIndex], { photo: '' });
      }
    }
  }

  /** Reads newest first and permanently removes records older than 24 hours. */
  function readSubmissionHistory_(scope) {
    let parsed = [];
    let shouldRewrite = false;

    try {
      const raw = localStorage.getItem(getHistoryKey(scope));
      parsed = raw ? JSON.parse(raw) : [];
    } catch (err) {
      parsed = [];
      shouldRewrite = true;
    }

    if (!Array.isArray(parsed)) {
      parsed = [];
      shouldRewrite = true;
    }

    const cutoff = Date.now() - HISTORY_TTL_MS;
    const fresh = parsed
      .filter((entry) => entry && Number(entry.submittedAt) >= cutoff)
      .sort((a, b) => Number(b.submittedAt) - Number(a.submittedAt));

    if (shouldRewrite || fresh.length !== parsed.length) writeSubmissionHistory_(fresh, scope);
    return fresh;
  }

  /**
   * `item` is the exact run handed to the send path. Its submissionId goes on the record
   * before anything is sent, and the item itself - minus the base64, which is the bulk of
   * it - is kept as `payload`, so a Resubmit can send this run as it was rather than one
   * rebuilt from whatever the form or Config say later.
   */
  function createSubmissionHistoryEntry_(submission, item) {
    const banner = document.getElementById('competition-banner');

    return {
      version: 2,
      id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9),
      submittedAt: Date.now(),
      status: '',
      row: '',
      submissionId: item ? item.submissionId : '',
      payload: item ? Object.assign({}, item, { photoBase64: '' }) : null,
      competition: banner ? banner.textContent.trim() : '',
      competitionDate: competitionInfo.competitionDate || '',
      // The Config this run was entered under. Once that Config is replaced the run stops
      // marking its team as submitted, though it stays in History as it was.
      configStamp: configStamp,
      sheetId: submission.sheetId,
      deviceId: submission.deviceId,
      level: activeLevel,
      judge: submission.judge,
      team: submission.team,
      round: submission.round,
      totalScore: submission.totalScore,
      missionTime: submission.missionTime,
      tryCount: submission.tryCount,
      scores: Object.assign({}, scoreState),
      leanbots: Object.assign({}, leanbotState),
      hasPhoto: !!(submission.photoBase64 || submission.photoUrl),
      photo: currentPhotoThumbUrl,
      photoInfo: currentPhotoInfo ? Object.assign({}, currentPhotoInfo) : null,
      photoPreview: currentPhotoThumbInfo ? Object.assign({}, currentPhotoThumbInfo) : null,
      // The photo half of the run. The submit half is not known yet and is patched in when
      // the request comes back.
      timing: currentPhotoTiming ? Object.assign({}, currentPhotoTiming) : {}
    };
  }

  /**
   * A Config load, filed alongside the runs.
   *
   * Not a run, but the same question is asked of both: how long did this device wait, and
   * when did it last talk to the Sheet. The second half answers "did you press Reload?"
   * without anyone having to remember.
   */
  function saveConfigHistoryEntry_(durationMs, data, err) {
    const banner = document.getElementById('competition-banner');

    const entry = {
      version: 1,
      kind: 'config',
      id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9),
      submittedAt: Date.now(),
      status: err ? 'failed' : 'config',
      competition: data && data.competition ? data.competition : (banner ? banner.textContent.trim() : ''),
      competitionDate: data && data.competitionDate ? data.competitionDate : '',
      trackCount: data && Array.isArray(data.tracks) ? data.tracks.length : 0,
      teamCount: data && Array.isArray(data.tracks)
        ? data.tracks.reduce((n, t) => n + (Array.isArray(t.teams) ? t.teams.length : 0), 0) : 0,
      error: err ? errorMessageOf_(err) : '',
      timing: { configMs: durationMs }
    };

    const entries = readSubmissionHistory_();
    entries.unshift(entry);

    const saved = writeSubmissionHistory_(entries);
    renderSubmissionHistory_();
    return saved;
  }

  function saveSubmissionHistoryEntry_(entry, status, result) {
    const savedEntry = Object.assign({}, entry, {
      status: status,
      row: result && result.row ? result.row : '',
      // The id was minted before sending; a missing reply must not wipe it.
      submissionId: result && result.submissionId ? result.submissionId : (entry.submissionId || '')
    });
    const entries = readSubmissionHistory_();
    entries.unshift(savedEntry);

    const saved = writeSubmissionHistory_(entries);
    renderSubmissionHistory_();
    return saved;
  }

  /**
   * Moves a run already on the list to what became of it, rather than adding a second row
   * for the same run. The record goes down before the network is touched, so every later
   * outcome - sent, queued, refused - is an edit to a line the judge can already see.
   *
   * Found by submissionId, the one key every send path shares. A run whose History record
   * could not be saved for space simply has nothing to update.
   *
   * scope picks whose History: a run flushed from another Sheet's page is still written to
   * its own Sheet's record. Only the Sheet open here is redrawn.
   */
  function updateHistoryBySubmissionId_(submissionId, patch, timing, scope) {
    if (!submissionId) return false;

    const entries = readSubmissionHistory_(scope);
    const index = entries.findIndex((item) => item && item.kind !== 'config'
      && item.submissionId === submissionId);
    if (index < 0) return false;

    const current = entries[index];
    entries[index] = Object.assign({}, current, patch, {
      timing: Object.assign({}, current.timing, timing || {})
    });

    const saved = writeSubmissionHistory_(entries, scope);
    if (!scope || scope === getStorageScope_()) {
      renderSubmissionHistory_();
      refreshOpenHistory_();
    }
    return saved;
  }

  function findHistoryBySubmissionId_(submissionId, scope) {
    if (!submissionId) return null;
    return readSubmissionHistory_(scope).find((item) => item && item.kind !== 'config'
      && item.submissionId === submissionId) || null;
  }

  function formatHistoryTimestamp_(timestamp) {
    const date = new Date(Number(timestamp));
    if (Number.isNaN(date.getTime())) return '';

    const two = (value) => String(value).padStart(2, '0');
    return two(date.getDate()) + '/' + two(date.getMonth() + 1)
      + ' ' + two(date.getHours()) + ':' + two(date.getMinutes()) + ':' + two(date.getSeconds());
  }

  /** The list only ever holds the last 24 hours, so the row needs the clock, not the date. */
  function formatHistoryClock_(timestamp) {
    const date = new Date(Number(timestamp));
    if (Number.isNaN(date.getTime())) return '';

    const two = (value) => String(value).padStart(2, '0');
    return two(date.getHours()) + ':' + two(date.getMinutes()) + ':' + two(date.getSeconds());
  }

  function renderSubmissionHistory_() {
    const body = document.getElementById('history-body');
    const empty = document.getElementById('history-empty');
    const tableWrap = document.getElementById('history-table-wrap');
    if (!body || !empty || !tableWrap) return;

    const entries = readSubmissionHistory_();
    empty.hidden = entries.length > 0;
    tableWrap.hidden = entries.length === 0;

    body.innerHTML = entries.map((entry) => {
      const status = HISTORY_STATUS_ICONS[entry.status] ? entry.status : 'submitted';
      const icon = HISTORY_STATUS_ICONS[entry.status] || HISTORY_STATUS_ICON_SENT;
      const statusClass = HISTORY_STATUS_CLASSES[entry.status] || '';
      const round = entry.round === '' || entry.round === undefined ? '-' : entry.round;
      const total = Number.isFinite(Number(entry.totalScore)) ? Number(entry.totalScore) : 0;
      const what = entry.kind === 'config' ? 'Config load' : (entry.team || 'submission');
      const label = 'View ' + String(what) + ' details';

      return '<tr class="history-entry' + statusClass + '" data-history-id="'
        + escapeHtml(entry.id || '') + '" tabindex="0" role="button" aria-label="'
        + escapeHtml(label) + '">'
        + '<td>' + escapeHtml(formatHistoryClock_(entry.submittedAt)) + '</td>'
        + '<td>' + escapeHtml(entry.kind === 'config' ? '-' : round) + '</td>'
        + '<td>' + escapeHtml(entry.kind === 'config' ? 'Config load' : (entry.team || '-')) + '</td>'
        + '<td>' + escapeHtml(entry.kind === 'config' || !entry.level ? '-' : levelTitle_(entry.level)) + '</td>'
        + '<td>' + escapeHtml(entry.kind === 'config' ? '-' : total) + '</td>'
        + '<td><span class="history-status is-' + status + '" role="img" aria-label="'
        + escapeHtml(icon[1]) + '" title="' + escapeHtml(icon[1]) + '">' + icon[0]
        + '</span></td>'
        + '</tr>';
    }).join('');
  }

  function getHistoryMissionText_(blockId, missionType) {
    if (!missionType || !HISTORY_MISSION_NAMES[missionType]) return '-';
    return HISTORY_MISSION_NAMES[missionType] + ' (' + getMissionPoints(blockId, missionType) + ')';
  }

  /** Never hand an <img> a stored value that is not still a data: image of its own. */
  function getHistoryPhotoUrl_(entry) {
    const url = entry && typeof entry.photo === 'string' ? entry.photo : '';
    return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(url) ? url : '';
  }

  /** A demo run has no Sheet behind it, so it can only report what this device holds. */
  function historyPhotoLabel_(entry, photoUrl) {
    if (!entry.hasPhoto) return 'None';
    if (entry.status === 'demo') return photoUrl ? 'Stored on this device' : 'Not kept';
    return photoUrl ? 'Included in Sheet submission' : 'In Sheet only';
  }

  /** A Config load has no mission table and no score, so it gets its own short panel. */
  function buildConfigDetails_(entry) {
    const timing = entry.timing && typeof entry.timing === 'object' ? entry.timing : {};
    const fields = [
      ['Loaded', formatHistoryTimestamp_(entry.submittedAt)],
      ['Status', entry.error ? 'Failed' : 'Config loaded'],
      ['Load Time', formatDuration_(timing.configMs)],
      ['Competition', entry.competition || '-'],
      ['Competition Date', entry.competitionDate || '-'],
      ['Tracks', entry.trackCount || 0],
      ['Team IDs', entry.teamCount || 0]
    ];

    if (entry.error) fields.push(['Error', entry.error]);

    return '<div class="history-detail-grid">' + fields.map((field) => (
      '<div class="history-detail-field"><span>' + escapeHtml(field[0]) + '</span><strong>'
      + escapeHtml(field[1]) + '</strong></div>'
    )).join('') + '</div>';
  }

  function buildHistoryDetails_(entry) {
    if (entry.kind === 'config') return buildConfigDetails_(entry);

    const level = String(entry.level || '').toLowerCase();
    const blockIds = LEVELS[level] || ALL_BLOCKS.map((block) => block.id);
    const botIds = LEANBOT_LEVELS[level] || [];
    const savedScores = entry.scores && typeof entry.scores === 'object' ? entry.scores : {};
    const savedLeanbots = entry.leanbots && typeof entry.leanbots === 'object' ? entry.leanbots : {};
    const sentStatus = entry.unconfirmed ? HISTORY_UNCONFIRMED_LABEL : 'Submitted';
    const status = HISTORY_STATUS_LABELS[entry.status] || sentStatus;
    const round = entry.round === '' || entry.round === undefined ? '-' : entry.round;
    // Older records, and any whose photo was dropped to make room, keep the flag but not the copy.
    const photoUrl = getHistoryPhotoUrl_(entry);

    // What the run was. How it got there is a table of its own at the bottom: that half is
    // diagnostic, and someone reading a score back should not have to read past four
    // durations and an id to find it.
    const fields = [
      ['Submitted', formatHistoryTimestamp_(entry.submittedAt)],
      ['Status', status],
      ['Competition', entry.competition || '-'],
      ['Competition Date', entry.competitionDate || '-'],
      ['Category', level ? levelTitle_(level) : '-'],
      ['Track', entry.judge || '-'],
      ['Team ID', entry.team || '-'],
      ['Round', round],
      ['Time', entry.missionTime || '-'],
      ['Try', entry.tryCount === undefined ? '-' : entry.tryCount],
      ['Total Score', Number.isFinite(Number(entry.totalScore)) ? Number(entry.totalScore) : 0],
      ['Photo', historyPhotoLabel_(entry, photoUrl)]
    ];
    // Why the last send did not go through, while it still has not.
    if (entry.error && (entry.status === 'failed' || entry.status === 'queued')) {
      fields.splice(2, 0, ['Reason', entry.error]);
    }

    // How the run got there. Every step the judge actually waited through, in the order
    // they happen, then what was sent and where it landed. The Logs tab on the Sheet
    // measures only the server's share of the last of these.
    //
    // Every row is always here, '-' when the step did not happen. A run with no photo did
    // not wait zero seconds for one, and a table that quietly loses rows is one nobody can
    // compare two runs with.
    const timing = entry.timing && typeof entry.timing === 'object' ? entry.timing : {};
    const tracking = [
      ['Photo Compress', formatDuration_(timing.compressMs)],
      ['Photo Upload', formatDuration_(timing.uploadMs)],
      ['Waited For Photo', formatDuration_(timing.waitMs)],
      ['Submit', formatDuration_(timing.submitMs)],
      // Each request of the last send on its own; Submit above also holds the pause between.
      ['Submit Requests', Array.isArray(timing.attempts)
        ? timing.attempts.map(formatDuration_).join(' + ') : ''],
      // What went to the Sheet, which is not the smaller copy shown above it.
      ['Photo Size', formatPhotoInfo_(entry.photoInfo)],
      ['Sheet Row', entry.row || ''],
      ['Submission ID', entry.submissionId]
    ];

    const trackingHtml = tracking.map((row) => (
      '<tr><td>' + escapeHtml(row[0]) + '</td><td>' + escapeHtml(row[1] || '-') + '</td></tr>'
    )).join('');

    const fieldHtml = fields.map((field) => (
      '<div class="history-detail-field"><span>' + escapeHtml(field[0]) + '</span><strong>'
      + escapeHtml(field[1]) + '</strong></div>'
    )).join('');

    const blockHtml = blockIds.map((blockId) => {
      const block = ALL_BLOCKS.find((item) => item.id === blockId);
      return '<tr><td>' + escapeHtml(block ? block.name : blockId) + '</td><td>'
        + escapeHtml(getHistoryMissionText_(blockId, savedScores[blockId])) + '</td></tr>';
    }).join('');

    const leanbotHtml = botIds.map((botId) => {
      const bot = ALL_LEANBOTS.find((item) => item.id === botId);
      const value = savedLeanbots[botId] ? 'CRL (' + POINTS.crl + ')' : '-';
      return '<tr><td>' + escapeHtml(bot ? bot.name : botId) + '</td><td>'
        + escapeHtml(value) + '</td></tr>';
    }).join('');

    const previewInfo = formatPhotoInfo_(entry.photoPreview);
    const photoHtml = photoUrl
      ? '<h3>Mission Photo</h3><div class="history-detail-photo"><img src="'
        + escapeHtml(photoUrl) + '" alt="Mission photo for '
        + escapeHtml(entry.team || 'this run') + '">'
        + (previewInfo
          ? '<p class="history-detail-photo-meta">Local copy · ' + escapeHtml(previewInfo) + '</p>'
          : '')
        + '</div>'
      : '';

    return buildResubmitHtml_(entry)
      + '<div class="history-detail-grid">' + fieldHtml + '</div>'
      + '<h3>Mission Scores</h3>'
      + '<div class="history-detail-table-wrap"><table class="history-detail-table"><tbody>'
      + blockHtml + leanbotHtml + '</tbody></table></div>'
      + photoHtml
      + '<h3>Tracking</h3>'
      + '<div class="history-detail-table-wrap"><table class="history-detail-table"><tbody>'
      + trackingHtml + '</tbody></table></div>';
  }

  function openSubmissionHistory_(id) {
    const entry = readSubmissionHistory_().find((item) => item.id === id);
    const modal = document.getElementById('history-modal');
    const content = document.getElementById('history-detail-content');
    if (!entry || !modal || !content) {
      renderSubmissionHistory_();
      return;
    }

    historyLastFocus = document.activeElement;
    historyOpenId = id;
    content.innerHTML = buildHistoryDetails_(entry);
    modal.hidden = false;
    document.body.classList.add('history-modal-open');

    const close = document.getElementById('history-close');
    if (close) close.focus();
  }

  /** Redraws the open details after the run behind them changed - sent, queued, blocked. */
  function refreshOpenHistory_() {
    const modal = document.getElementById('history-modal');
    const content = document.getElementById('history-detail-content');
    if (!historyOpenId || !modal || modal.hidden || !content) return;

    const entry = readSubmissionHistory_().find((item) => item.id === historyOpenId);
    if (!entry) return;

    const hadFocus = content.contains(document.activeElement);
    content.innerHTML = buildHistoryDetails_(entry);
    if (hadFocus) {
      const target = content.querySelector('.btn-resubmit') || document.getElementById('history-close');
      if (target) target.focus();
    }
  }

  function closeSubmissionHistory_() {
    const modal = document.getElementById('history-modal');
    if (!modal || modal.hidden) return;

    modal.hidden = true;
    document.body.classList.remove('history-modal-open');
    delete resubmitNotes[historyOpenId];
    historyOpenId = '';
    if (historyLastFocus && typeof historyLastFocus.focus === 'function') historyLastFocus.focus();
    historyLastFocus = null;
  }

  /**
   * A photo the server can use: a Drive URL it will accept as given, or image data it can
   * store. A photoId alone does not count - it points at a cache entry that may be gone.
   */
  function hasUsablePhoto_(item) {
    if (!item) return false;
    if (SheetSubmit.hasPhotoUrl(item)) return true;
    return !!getHistoryPhotoUrl_({ photo: item.photoBase64 });
  }

  /**
   * The run as it will be sent. The queue's own copy comes first; only when it has no usable
   * photo left is the History copy of the same submissionId used to fill one in. photoUrl,
   * photoId and photoBase64 all travel, and the server takes the cheapest that still works.
   */
  function withRecoveredPhoto_(item) {
    if (hasUsablePhoto_(item)) return item;

    const entry = findHistoryBySubmissionId_(item.submissionId, historyScopeOf_(item));
    const fromHistory = entry ? getHistoryPhotoUrl_(entry) : '';
    return fromHistory ? Object.assign({}, item, { photoBase64: fromHistory }) : item;
  }

  /**
   * The one path every send of a run takes: first Submit, Retry, flush and Resubmit.
   *
   * A run with no usable photo is not sent at all. It is marked failed with the reason, and
   * its queue item - if it has one - is set aside so flush stops trying it. Nothing on this
   * page can add a photo to it later; it waits for the organisers.
   *
   * Resolves { state: 'done' | 'queued' | 'failed' | 'blocked', data?, error?, reason?,
   * saved? } and never rejects. 'queued' means the run is saved on this device under its id
   * and flush will send it again. 'failed' means nothing will send it by itself: either it
   * is saved but set aside (reason 'timeout' or 'server-error', saved true) and waits for
   * Resubmit, or it is not saved at all and whatever holds it in memory is the only copy.
   *
   * onRetry, if given, is told before the second request of this send.
   */
  async function sendRun_(item, onRetry) {
    const id = item.submissionId;
    const scope = historyScopeOf_(item);
    const prepared = Object.assign({}, withRecoveredPhoto_(item));
    delete prepared.blocked;

    if (!hasUsablePhoto_(prepared)) {
      SheetSubmit.updateItem(id, { blocked: 'missing-photo' });
      updateHistoryBySubmissionId_(id, { status: 'failed', error: MISSING_PHOTO_REASON }, null, scope);
      return { state: 'blocked', error: MISSING_PHOTO_REASON };
    }

    updateHistoryBySubmissionId_(id, { status: 'sending', error: '' }, null, scope);
    const sentAt = Date.now();

    try {
      const data = await SheetSubmit.deliver(prepared, onRetry);
      const patch = { status: 'submitted', error: '', unconfirmed: !!data.unconfirmed };
      if (data.row) patch.row = data.row;
      // submitMs is the whole send, retry and its pause included; attempts is each request.
      updateHistoryBySubmissionId_(id, patch,
        { submitMs: Date.now() - sentAt, attempts: data.attempts || [] }, scope);
      onRunDelivered_(id, data);
      return { state: 'done', data: data };
    } catch (err) {
      // Judged on this send's own outcome, not on what the queue happens to hold: a flag
      // that could not be written must not turn a timed-out run back into a queued one.
      const reason = (err && err.blockReason) || '';
      const queue = (err && err.queue) || 'none';
      const state = !reason && queue === 'kept' ? 'queued' : 'failed';
      const message = sendFailureText_(err);
      updateHistoryBySubmissionId_(id, { status: state, error: message + queueNoteText_(queue) },
        { submitMs: Date.now() - sentAt, attempts: (err && err.attempts) || [] }, scope);
      return {
        state: state, error: message, err: err, reason: reason, queue: queue,
        saved: queue === 'kept' || queue === 'flagged'
      };
    }
  }

  /** What became of the queue copy, where that changes what the judge can expect. */
  function queueNoteText_(queue) {
    if (queue === 'removed') {
      return '. Removed from the sending queue (device storage full) - it will not be sent '
        + 'automatically';
    }
    if (queue === 'storage-error') {
      return '. Device storage could not be updated - it may be sent again after a reload';
    }
    return '';
  }

  /** "Not sent: " - except after a timeout, when the server may have recorded the run. */
  function notSentPrefix_(outcome) {
    return outcome.reason === 'timeout' ? '' : 'Not sent: ';
  }

  /** Why a send did not go through, as History and the status line say it. */
  function sendFailureText_(err) {
    const message = err && err.message ? err.message : errorMessageOf_(err);
    if (!err || !err.timedOut) return message;

    // Not "not sent": the server may have recorded the run and only the reply is missing.
    const seconds = Math.round((err.timeoutMs || SheetSubmit.SUBMIT_TIMEOUT_MS) / 1000);
    return 'No reply after ' + seconds + 's' + (err.attempts && err.attempts.length > 1
      ? ', retried once' : '') + ' - not confirmed. The server may still have recorded it; '
      + 'check the Sheet' + (err.kind === 'timeout' ? '' : ' (last try: ' + message + ')');
  }

  /** The line shown while the next request of a send is about to go. */
  function retryNoticeText_(info) {
    // Busy server: the run is queued here and goes again by itself, as many times as it
    // takes, so there is no "n of m" and no error text to show.
    if (info.queued) {
      return QUEUED_SENDING_LABEL + ' (try ' + info.attempt + ') You can score the next team.';
    }
    const step = '(' + info.attempt + '/' + info.of + ')';
    if (info.error && info.error.kind === 'timeout') {
      const err = info.error;
      return 'No reply after ' + Math.round((err.timeoutMs || SheetSubmit.SUBMIT_TIMEOUT_MS) / 1000)
        + 's - retrying ' + step + '...';
    }
    return 'Retrying ' + step + '...' + (info.error ? info.error.message : '');
  }

  /**
   * A run that went through from somewhere other than the button - flush, or a Resubmit
   * from History. The button only follows when that run is still the one on the form: once
   * the judge has moved to another team or taken the agreement back to edit, the old run's
   * success belongs to History alone.
   */
  function onRunDelivered_(id, data) {
    if (!activeRun || activeRun.id !== id) return;
    // Submit and Retry are waiting on this same send and report it themselves.
    if (submitState !== 'queued' && submitState !== 'retry') return;

    setSubmitStatus(data && data.unconfirmed ? HISTORY_UNCONFIRMED_LABEL + '.' : '',
      data && data.unconfirmed ? 'warn' : null);
    finishSubmit_('done');
  }

  /** What Resubmit would send for this record, or null when it has nothing to offer. */
  function resubmitSource_(entry) {
    if (!entry || entry.kind === 'config' || isDemoMode_()) return null;
    if (entry.status !== 'failed' && entry.status !== 'queued') return null;
    // Records from before the id was kept: matching them to a queue item would be a guess.
    if (!entry.submissionId) return null;

    const queued = SheetSubmit.getItem(entry.submissionId);
    if (queued) return queued;

    const payload = entry.payload;
    return payload && payload.submissionId === entry.submissionId ? Object.assign({}, payload) : null;
  }

  function buildResubmitHtml_(entry) {
    const note = resubmitNotes[entry.id];
    const noteHtml = note
      ? '<p class="history-resubmit-note is-' + note.tone + '">' + escapeHtml(note.text) + '</p>'
      : '';

    const source = resubmitSource_(entry);
    if (!source) return noteHtml ? '<div class="history-resubmit">' + noteHtml + '</div>' : '';

    if (!hasUsablePhoto_(withRecoveredPhoto_(source))) {
      return '<div class="history-resubmit"><p class="history-resubmit-note is-error">'
        + 'Cannot resubmit: ' + MISSING_PHOTO_REASON + '. No photo URL or photo data is left '
        + 'on this device. This record stays here for the organisers.</p></div>';
    }

    const sending = SheetSubmit.isInFlight(entry.submissionId);
    return '<div class="history-resubmit">'
      + '<button type="button" class="btn-resubmit" data-resubmit-id="' + escapeHtml(entry.id) + '"'
      + (sending ? ' disabled' : '') + '>' + (sending ? 'Sending ...' : 'Resubmit') + '</button>'
      + noteHtml + '</div>';
  }

  /**
   * What the judge should know before sending an old run again. Both checks read this
   * device's History and clock only - neither can see what is already on the Sheet.
   */
  function resubmitWarnings_(entry, now) {
    if (entry.team === TEST_TEAM) return [];

    const warnings = [];
    const round = entry.round === '' || entry.round === undefined ? '-' : entry.round;

    const newer = readSubmissionHistory_().find((other) => other && other.kind !== 'config'
      && other.id !== entry.id
      && Number(other.submittedAt) > Number(entry.submittedAt)
      && other.sheetId === entry.sheetId
      && other.competitionDate === entry.competitionDate
      && other.level === entry.level
      && other.team === entry.team
      && String(other.round) === String(entry.round));
    if (newer) {
      warnings.push('This device has a newer run for Team ' + entry.team + ', Round ' + round
        + ' (' + formatHistoryClock_(newer.submittedAt) + '). Sending this older one may replace '
        + 'it in Ranking. This only checks this device\'s History, not the Sheet.');
    }

    const state = resolveRound(now);
    const expected = parseConfigDate(entry.competitionDate);
    const late = !state || state.ended || !expected || !isCompetitionDate(now, expected);
    if (late) {
      warnings.push('End Time has passed, or today is not the competition date. The Sheet '
        + 'records when it receives the run, so Ranking may leave this one out. Check the '
        + 'Sheet first.');
    } else if (now.getTime() - Number(entry.submittedAt) > RESUBMIT_STALE_MS) {
      warnings.push('This run was scored over an hour ago. Check the Sheet that it is really '
        + 'missing before sending it again.');
    }

    return warnings;
  }

  async function handleResubmit_(entryId) {
    const entry = readSubmissionHistory_().find((item) => item.id === entryId);
    const source = resubmitSource_(entry);
    if (!source || SheetSubmit.isInFlight(source.submissionId)) return;

    const round = entry.round === '' || entry.round === undefined ? '-' : entry.round;
    const warnings = resubmitWarnings_(entry, new Date());
    const message = 'Resubmit this run as it was scored?\n\n'
      + 'Team: ' + (entry.team || '-') + '\n'
      + 'Round: ' + round + '\n'
      + 'Score: ' + (Number(entry.totalScore) || 0) + '\n'
      + 'Time: ' + (entry.missionTime || '-') + '\n'
      + 'Try: ' + (entry.tryCount === undefined ? '-' : entry.tryCount)
      + (warnings.length ? '\n\n' + warnings.map((w) => '⚠ ' + w).join('\n\n') : '');
    if (!window.confirm(message)) return;

    // A run known only to History goes back onto the sending queue first, so a failure here
    // is retried automatically once online. It carries photo data only when it has no Drive
    // URL to use instead. If the queue cannot take it, it is still sent directly.
    let item = source;
    if (!SheetSubmit.getItem(source.submissionId)) {
      const withPhoto = withRecoveredPhoto_(source);
      if (hasUsablePhoto_(withPhoto)) {
        item = withPhoto;
        SheetSubmit.saveItem(item);
      }
    }

    resubmitNotes[entryId] = { tone: 'info', text: 'Sending ...' };
    const outcome = await sendRun_(item, (info) => {
      resubmitNotes[entryId] = { tone: 'warn', text: retryNoticeText_(info) };
      refreshOpenHistory_();
    });

    if (outcome.state === 'done') {
      resubmitNotes[entryId] = outcome.data && outcome.data.unconfirmed
        ? { tone: 'warn', text: HISTORY_UNCONFIRMED_LABEL + '.' }
        : { tone: 'ok', text: 'Resubmitted' + (outcome.data && outcome.data.row
          ? ' - Sheet row ' + outcome.data.row : '') + '.' };
    } else if (outcome.state === 'queued') {
      resubmitNotes[entryId] = { tone: 'warn', text: 'Still not sent: ' + outcome.error
        + '. It stays saved on this device and will be tried again.' };
    } else if (outcome.state === 'blocked') {
      resubmitNotes[entryId] = { tone: 'error', text: 'Cannot resubmit: ' + MISSING_PHOTO_REASON + '.' };
    } else if (outcome.saved) {
      // On the queue but set aside - a timeout or an answer from the server - so nothing
      // sends it by itself.
      resubmitNotes[entryId] = { tone: 'error', text: notSentPrefix_(outcome) + outcome.error
        + '. It will not be sent automatically. Press Resubmit to try again.' };
    } else if (outcome.queue === 'removed') {
      // The flag would not fit, so the queue copy went instead. Only History holds it now.
      resubmitNotes[entryId] = { tone: 'error', text: notSentPrefix_(outcome) + outcome.error
        + '. Removed from the sending queue because device storage is full - it will not be '
        + 'sent automatically. Resubmit uses the payload and photo kept in this History entry.' };
    } else if (outcome.queue === 'storage-error') {
      resubmitNotes[entryId] = { tone: 'error', text: notSentPrefix_(outcome) + outcome.error
        + '. Device storage could not be updated, so it may still be sent again after a '
        + 'reload. Press Resubmit to try again.' };
    } else {
      // 'failed' and not saved: the queue does not hold it. The History record is still
      // here, but nothing will send it automatically.
      resubmitNotes[entryId] = { tone: 'error', text: notSentPrefix_(outcome) + outcome.error + '. Not saved '
        + 'to the sending queue. It will not retry automatically when online. Keep this History '
        + 'entry and press Resubmit to try again.' };
    }

    refreshOpenHistory_();
    renderTeamOptions_();
  }

  /**
   * History records left at 'sending' by a tab that closed mid-request. Whatever is still in
   * the queue is waiting to go; anything else never made it onto this device's queue.
   */
  function settleInterruptedRuns_() {
    if (isDemoMode_()) return;

    const entries = readSubmissionHistory_();
    let changed = false;

    entries.forEach((entry, index) => {
      if (!entry || entry.kind === 'config' || entry.status !== 'sending') return;

      const saved = !!entry.submissionId && !!SheetSubmit.getItem(entry.submissionId);
      entries[index] = Object.assign({}, entry, {
        status: saved ? 'queued' : 'failed',
        error: entry.error || 'Interrupted before the server answered'
      });
      changed = true;
    });

    if (changed) writeSubmissionHistory_(entries);
  }

  function initScoreState() {
    scoreState = {};
    ALL_BLOCKS.forEach((block) => {
      scoreState[block.id] = null;
    });

    leanbotState = {};
    ALL_LEANBOTS.forEach((bot) => {
      leanbotState[bot.id] = false;
    });
  }

  function getRowScore(blockId) {
    const selected = scoreState[blockId];
    if (selected && !isMissionDisabled(blockId, selected)) {
      return getMissionPoints(blockId, selected);
    }
    return 0;
  }

  function getLeanbotRowScore(botId) {
    return leanbotState[botId] ? POINTS.crl : 0;
  }

  function renderMissionCell(blockId, selectedType, type) {
    const disabled = isMissionDisabled(blockId, type);
    if (disabled) {
      return `<td class="mission-cell cell-disabled"></td>`;
    }

    const isChecked = selectedType === type;
    const points = getMissionPoints(blockId, type);
    return `
      <td class="mission-cell cell-clickable" data-type="${type}">
        <button class="check-btn ${isChecked ? 'checked' : ''}" data-block="${blockId}" data-type="${type}">
          ${points}
        </button>
      </td>
    `;
  }

  function renderBlockTable() {
    const tbody = document.getElementById('table-body');
    if (!tbody) return;

    tbody.innerHTML = '';
    const currentBlockIds = LEVELS[activeLevel] || [];
    const hasYellow2 = currentBlockIds.includes('yellow2');

    ALL_BLOCKS.forEach((block) => {
      if (!currentBlockIds.includes(block.id)) return;

      const blockDisplayName = (block.id === 'yellow1' && !hasYellow2) ? 'Yellow' : block.name;
      const selected = scoreState[block.id] || null;

      const tr = document.createElement('tr');
      tr.className = block.rowClass;
      tr.setAttribute('data-block', block.id);

      tr.innerHTML = `
        <td class="block-cell cell-clickable" data-action="unselect" title="Click to deselect">
          <span class="block-name">${blockDisplayName}</span>
        </td>
        ${renderMissionCell(block.id, selected, 'containment')}
        ${renderMissionCell(block.id, selected, 'neutralization')}
        ${renderMissionCell(block.id, selected, 'analysis')}
      `;

      tbody.appendChild(tr);
    });
  }

  function renderLeanbotTable() {
    const tbody = document.getElementById('leanbot-table-body');
    if (!tbody) return;

    tbody.innerHTML = '';
    const currentBotIds = LEANBOT_LEVELS[activeLevel] || [];
    const hasMultipleBots = currentBotIds.length > 1;

    ALL_LEANBOTS.forEach((bot) => {
      if (!currentBotIds.includes(bot.id)) return;

      const displayName = (bot.id === 'leanbot1' && !hasMultipleBots) ? 'Leanbot' : bot.name;
      const isChecked = !!leanbotState[bot.id];

      const tr = document.createElement('tr');
      tr.className = bot.rowClass;
      tr.setAttribute('data-leanbot', bot.id);

      tr.innerHTML = `
        <td colspan="3" class="block-cell leanbot-label-cell">
          <span class="block-name">${displayName} back to CRL</span>
        </td>
        <td class="mission-cell cell-clickable leanbot-action-cell" data-type="crl">
          <button class="check-btn ${isChecked ? 'checked' : ''}" data-leanbot="${bot.id}" data-type="crl">
            ${POINTS.crl}
          </button>
        </td>
      `;

      tbody.appendChild(tr);
    });
  }

  function renderTable() {
    renderBlockTable();
    renderLeanbotTable();
    updateTotalScore();
  }

  function getTotalScore() {
    const currentBlockIds = LEVELS[activeLevel] || [];
    const blockTotal = currentBlockIds.reduce((sum, bId) => sum + getRowScore(bId), 0);

    const currentBotIds = LEANBOT_LEVELS[activeLevel] || [];
    const leanbotTotal = currentBotIds.reduce((sum, botId) => sum + getLeanbotRowScore(botId), 0);

    return blockTotal + leanbotTotal;
  }

  function updateTotalScore() {
    const currentBlockIds = LEVELS[activeLevel] || [];
    let blockTotal = 0;

    currentBlockIds.forEach((bId) => {
      blockTotal += getRowScore(bId);
    });

    const currentBotIds = LEANBOT_LEVELS[activeLevel] || [];
    let leanbotTotal = 0;

    currentBotIds.forEach((botId) => {
      leanbotTotal += getLeanbotRowScore(botId);
    });

    const totalEl = document.getElementById('total-score');
    if (totalEl) {
      totalEl.textContent = blockTotal + leanbotTotal;
    }
  }

  function handleRowClick(blockId, action, missionType) {
    if (!blockId) return;

    if (action === 'unselect') {
      scoreState[blockId] = null;
    } else if (missionType) {
      if (isMissionDisabled(blockId, missionType)) return;
      if (scoreState[blockId] === missionType) {
        scoreState[blockId] = null;
      } else {
        scoreState[blockId] = missionType;
      }
    }

    updateRowVisuals(blockId);
    updateTotalScore();
    saveDraft();
  }

  function updateRowVisuals(blockId) {
    const tr = document.querySelector(`tr[data-block="${blockId}"]`);
    if (!tr) return;

    const selected = scoreState[blockId] || null;
    const buttons = tr.querySelectorAll('.check-btn:not(.disabled)');

    buttons.forEach((btn) => {
      const type = btn.getAttribute('data-type');
      if (type === selected) {
        btn.classList.add('checked');
      } else {
        btn.classList.remove('checked');
      }
      const points = getMissionPoints(blockId, type);
      btn.textContent = `${points}`;
    });
  }

  function handleLeanbotRowClick(botId, missionType) {
    if (!botId || missionType !== 'crl') return;

    leanbotState[botId] = !leanbotState[botId];

    updateLeanbotRowVisuals(botId);
    updateTotalScore();
    saveDraft();
  }

  function updateLeanbotRowVisuals(botId) {
    const tr = document.querySelector(`tr[data-leanbot="${botId}"]`);
    if (!tr) return;

    const isChecked = !!leanbotState[botId];
    const btn = tr.querySelector('.check-btn');
    if (btn) {
      if (isChecked) {
        btn.classList.add('checked');
      } else {
        btn.classList.remove('checked');
      }
      btn.textContent = `${POINTS.crl}`;
    }
  }

  function clearPhoto() {
    const previewImg = document.getElementById('photo-preview');
    const container = document.getElementById('photo-container');
    const photoInput = document.getElementById('photo-input');
    if (previewImg) previewImg.src = '';
    if (container) container.style.display = 'none';
    if (photoInput) photoInput.value = '';
    photoSession += 1;
    currentPhotoDataUrl = '';
    currentPhotoThumbUrl = '';
    currentPhotoInfo = null;
    currentPhotoResize = null;
    currentPhotoMissing = '';
    if (photoGate) photoGate.reset();
    currentPhotoThumbInfo = null;
    currentPhotoId = '';
    currentPhotoUrl = '';
    currentPhotoUploadKb = 0;
    currentPhotoUpload = null;
    currentPhotoTiming = null;
    renderPhotoMeta_();
    // The photo was one of the three holding the Submit button. Removing it takes the
    // button back, and nothing else on this path would have said so.
    setSubmitButtonState_(submitState);
  }

  /**
   * Fired the moment the photo is ready, not when Submit is pressed. Creating the Drive
   * file costs about 2.4 seconds and does not depend on the score, so it belongs in the
   * minutes the judge spends scoring rather than in the wait after they finish.
   *
   * Never rejects: a failure here just leaves the run carrying the photo itself, which is
   * how it worked before this existed.
   */
  function startPhotoUpload_(dataUrl, session) {
    if (isDemoMode_()) return null;

    const startedAt = Date.now();
    return SheetSubmit.uploadPhoto(getActiveSheetId(), dataUrl, activeLevel)
      .then((stored) => {
        // Retaken, removed or moved on to another run since: this upload belongs to none
        // of the photos still on screen.
        if (session !== photoSession) return;
        currentPhotoId = stored.photoId;
        currentPhotoUrl = stored.photoUrl;
        currentPhotoUploadKb = stored.photoSizeKb;
        if (currentPhotoTiming) currentPhotoTiming.uploadMs = Date.now() - startedAt;
      })
      .catch(() => {
        if (session !== photoSession) return;
        currentPhotoId = '';
        currentPhotoUrl = '';
        currentPhotoUploadKb = 0;
        // Recorded even so: how long it took to fail is worth as much as how long it took.
        if (currentPhotoTiming) currentPhotoTiming.uploadMs = Date.now() - startedAt;
      });
  }

  // The button's first line, before and after. The second line is the condition on the shot
  // and holds either way, so it is left in the markup and never touched from here.
  const PHOTO_BUTTON_LABEL = 'Photo of Final Field-track';
  const PHOTO_BUTTON_RETAKE = 'Retake Photo of Final Field-track';

  /**
   * Everything the photo shows about itself: its size, and what the button offers to do next.
   *
   * Both are read off currentPhotoDataUrl rather than set by whoever happened to change it,
   * so the button cannot go on saying Retake after a photo has been removed. The two call
   * sites - taking one and clearing one - already went through here.
   */
  function renderPhotoMeta_() {
    const el = document.getElementById('photo-meta');
    if (el) el.textContent = formatPhotoInfo_(currentPhotoInfo);

    const line = document.getElementById('btn-photo-line');
    const button = document.getElementById('btn-photo');
    const label = currentPhotoDataUrl ? PHOTO_BUTTON_RETAKE : PHOTO_BUTTON_LABEL;

    if (line) line.textContent = label;
    // The tooltip is the same sentence run together, so it moves with the label.
    if (button) button.title = label + ' with Team ID Consent Proof';
  }

  /**
   * Takes the camera File, or a data URL already produced by this same function, and
   * resolves { dataUrl, width, height, bytes } - the canvas already knows the size it
   * wrote, so measuring here costs nothing and saves decoding the result again to ask.
   */
  /**
   * WebP writes the same picture in appreciably fewer bytes where the browser can encode
   * it. Where it cannot, toDataURL returns PNG and says nothing about it - and a PNG here
   * would be several times the JPEG it replaced. Reading the type back off the result is
   * the documented way to tell, so ask a one-pixel canvas once and take JPEG wherever the
   * answer is no. Safari is the one to watch: it displays WebP but has long been unable to
   * write it, so an iPad stays on JPEG and nothing about that needs handling here.
   */
  let webpEncoding = null;

  function photoMimeType_() {
    if (webpEncoding === null) {
      const probe = document.createElement('canvas');
      probe.width = 1;
      probe.height = 1;
      webpEncoding = probe.toDataURL('image/webp').indexOf('data:image/webp') === 0;
    }
    return webpEncoding ? 'image/webp' : 'image/jpeg';
  }

  /**
   * The camera File, made ready to send: under 300 KB, upright, no EXIF (photo-resize.js,
   * owner requirement 07/11/2026). Falls back to compressImage only if photo-resize.js did
   * not load (a stale cached page), so a photo can still be taken.
   */
  function cameraPhoto_(file) {
    const api = typeof window !== 'undefined' && window.ScoresheetPhoto;
    const resize = api && api.resizeFile;
    if (!resize) return compressImage(file);
    if (!photoGate && api.createPhotoGate) photoGate = api.createPhotoGate();
    return resize(file).then((photo) => {
      if (photoGate) photoGate.succeeded();
      currentPhotoMissing = '';
      currentPhotoResize = { sourceBytes: photo.sourceBytes, sourceWidth: photo.sourceWidth, sourceHeight: photo.sourceHeight,
        quality: photo.quality, attempts: photo.attempts, overBudget: photo.overBudget, ms: photo.ms };
      return photo;
    });
  }

  function compressImage(source, maxSize = 1280, quality = 0.7) {
    return new Promise((resolve, reject) => {
      const isFile = typeof source !== 'string';
      const src = isFile ? URL.createObjectURL(source) : source;
      const release = () => {
        if (isFile) URL.revokeObjectURL(src);
      };
      const img = new Image();

      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        release();

        const dataUrl = canvas.toDataURL(photoMimeType_(), quality);
        resolve({
          dataUrl: dataUrl,
          width: canvas.width,
          height: canvas.height,
          bytes: dataUrlBytes_(dataUrl)
        });
      };

      img.onerror = () => {
        release();
        reject(new Error('Could not read the photo'));
      };

      img.src = src;
    });
  }

  /**
   * Build the stopwatch value from left to right as the judge types: 1, 1:2, 1:23,
   * 1:23.4, 1:23.45. Separators are display-only, so pasted/formatted values normalize too.
   */
  /**
   * '' when the field holds a usable mission time, otherwise the reason it does not.
   *
   * The mask guarantees the shape and nothing else: '2:75.00' types perfectly cleanly and
   * is not a time, and neither is anything past the two minutes a run is allowed. Both are
   * caught here rather than at the Sheet, where a bad value is already a row.
   *
   * Every digit is required, hundredths included. '1:30' reads like a whole answer, but it
   * is one the judge stopped typing halfway through, and a hundredth filled in as .00 is a
   * result nobody timed.
   */
  /**
   * The typed time with an x standing in for every digit still missing, so '1:23.4' reads
   * back as '1:23.4x'.
   *
   * Naming the shape beats naming the rule. "Time must be written in full, m:ss.ss" asks
   * the reader to compare what they typed against a template; this hands them their own
   * value with the gap marked, and there is nothing left to work out.
   */
  function missionTimeShape_(value) {
    const parts = /^(\d{0,2}):?(\d{0,2})\.?(\d{0,2})$/.exec(String(value).trim());
    if (!parts) return '';

    const pad = (part, size) => (part + 'xx').slice(0, size);
    return pad(parts[1], parts[1].length > 1 ? 2 : 1) + ':' + pad(parts[2], 2)
      + '.' + pad(parts[3], 2);
  }

  function missionTimeError_(value) {
    // No default stands in for an empty box: every run's time is typed by the judge.
    if (!String(value || '').trim()) return 'Time is required.';

    const match = /^(\d{1,2}):(\d{2})\.(\d{2})$/.exec(String(value).trim());
    if (!match) {
      const shape = missionTimeShape_(value);
      return (shape ? shape + ' - ' : '') + 'Incomplete time';
    }

    const minutes = Number(match[1]);
    const seconds = Number(match[2]);
    if (minutes > MISSION_TIME_MAX_MINUTES) {
      return 'Minutes must be ' + MISSION_TIME_MAX_MINUTES + ' or less.';
    }
    if (seconds > 59) return 'Seconds must be 59 or less.';

    const hundredths = Number(match[3]);
    if (minutes * 60000 + seconds * 1000 + hundredths * 10 > MISSION_TIME_LIMIT_MS) {
      return 'Time cannot pass ' + MISSION_TIME_LIMIT_TEXT + '.';
    }

    return '';
  }

  /**
   * The consent tickbox names the team it is agreeing for.
   *
   * Rulebook 10.4 has the Team Leader confirm the result before it is final, and a box
   * reading "Result Agreed" alone could be ticked for whoever happened to be selected. With
   * the team in the label a mistap on the list is something you read rather than something
   * you find out about afterwards.
   */
  function renderConsentLabel_() {
    const label = document.getElementById('consent-label');
    if (!label) return;

    const team = getSelectedTeam();
    label.textContent = CONSENT_TEAM_LABEL + (team ? ' ' + team : '');
  }

  /** Agreement belongs to one run. It is never carried into the next one by default. */
  function setConsent_(on) {
    const consent = document.getElementById('consent-check');
    if (consent) consent.checked = !!on;

    // Every path that clears or restores the box goes through here, so this is the one
    // place the two buttons have to be told about it.
    applyConsentLock_();
  }

  /**
   * Red on the field and the reason under it, from one place - three callers ask this.
   *
   * A red border says something is wrong; it does not say what. On a box holding six
   * characters typed under time pressure, that difference is the whole message.
   */
  function markMissionTime_(input) {
    if (!input) return '';

    const error = missionTimeError_(input.value);
    if (error) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');

    showMissionTimeError_(error);
    return error;
  }

  /** Hidden when there is nothing to say, so the row does not hold a gap waiting for one. */
  function showMissionTimeError_(message) {
    const line = document.getElementById('mission-time-error');
    if (!line) return;

    line.textContent = message || '';
    line.hidden = !message;
  }

  /** '' when Try holds an answer, otherwise why it does not. */
  function tryProblem_() {
    if (!getTypedTry() && tryValue === null) return 'Try is required.';
    return getTryCount() === null ? 'Try must be a whole number from 1 to 99.' : '';
  }

  /** The Try row's red box and its reason, the same pair Time has. */
  function markTry_(message) {
    const input = document.getElementById('try-input');
    if (input) {
      if (message) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }

    const line = document.getElementById('try-error');
    if (line) {
      line.textContent = message || '';
      line.hidden = !message;
    }
  }

  /**
   * Time and Try, each of which the judge has to enter for every run. Read by the consent
   * tickbox - the team agrees to the whole result, so both must be there first - and again
   * by Submit. With mark set, the fields turn red and say why.
   */
  function runValueProblems_(options) {
    const mark = !!(options && options.mark);
    const problems = [];

    const timeInput = document.getElementById('mission-time');
    if (timeInput) {
      const timeError = mark ? markMissionTime_(timeInput) : missionTimeError_(timeInput.value);
      if (timeError) problems.push({ message: timeError, focus: timeInput });
    }

    const tryError = tryProblem_();
    if (mark) markTry_(tryError);
    if (tryError) {
      const typed = getTypedTry();
      const target = typed ? document.getElementById('try-input') : document.querySelector('.try-btn');
      problems.push({ message: tryError, focus: target });
    }

    return problems;
  }

  function formatMissionTime(raw) {
    const digits = String(raw).replace(/[^0-9]/g, '').slice(0, 5);
    if (!digits) return '';
    if (digits.length === 1) return digits;
    if (digits.length <= 3) return digits.slice(0, 1) + ':' + digits.slice(1);

    return digits.slice(0, 1) + ':' + digits.slice(1, 3) + '.' + digits.slice(3);
  }

  function renderTryButtons() {
    const group = document.getElementById('try-options');
    const boxActive = tryUsesTextInput() || tryBoxHasFocus();
    const lit = tryMatchesButton() && !boxActive;
    if (group) {
      group.querySelectorAll('.try-btn').forEach((btn) => {
        const active = lit && btn.getAttribute('data-try') === String(tryValue);
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
    }

    const input = document.getElementById('try-input');
    if (input) input.classList.toggle('active', boxActive);
  }

  function getTypedTry() {
    const input = document.getElementById('try-input');
    return input ? input.value.trim() : '';
  }

  /** A typed count above 4 has no button to light; every other valid state has one. */
  function tryMatchesButton() {
    const typed = getTypedTry();
    if (!typed) return true;

    const n = Number(typed);
    return Number.isInteger(n) && n >= MIN_TRY && n <= MAX_TRY_BUTTON;
  }

  function tryUsesTextInput() {
    const typed = getTypedTry();
    if (!/^\d{1,2}$/.test(typed)) return false;
    return Number(typed) > MAX_TRY_BUTTON;
  }

  /** Tapping the box is already the answer "not one of these four", so it lights up
   *  on focus instead of waiting for the count to be typed. */
  function tryBoxHasFocus() {
    const input = document.getElementById('try-input');
    return !!input && document.activeElement === input;
  }

  /**
   * While the box holds anything it is the answer: typing 1-4 is the same as tapping that
   * button, and a larger count has no button. Emptied, it leaves Try unanswered - the
   * digits passed through on the way (the 1 of a 12) were never a choice.
   */
  function syncTryValueFromBox() {
    const typed = getTypedTry();
    tryValue = typed !== '' && tryMatchesButton() ? Number(typed) : null;
  }

  /** Read at submit time rather than tracked on every keystroke. null when unanswered. */
  function getTryCount() {
    const raw = getTypedTry();
    if (!raw) return tryValue;
    if (!/^\d{1,2}$/.test(raw)) return null;

    // 0 has no button and no meaning now: a run that happened was attempted at least once.
    const typed = Number(raw);
    return Number.isInteger(typed) && typed >= MIN_TRY && typed <= 99 ? typed : null;
  }

  function resetTry() {
    tryValue = null;

    const input = document.getElementById('try-input');
    if (input) input.value = '';
    markTry_('');
    renderTryButtons();
  }

  function blockedCount() {
    return typeof SheetSubmit === 'undefined' ? 0 : SheetSubmit.blocked();
  }

  function pendingCount() {
    return typeof SheetSubmit === 'undefined' ? 0 : SheetSubmit.pending();
  }

  /**
   * ' - 4820 ms', appended to whatever the submit ended up saying.
   *
   * The Logs tab measures the server only: its Total is fixed before the run has written
   * its log row, produced a response, or answered the redirect Apps Script replies with,
   * and it never sees the upload at all. This is the number the judge actually waits
   * through, so the gap between the two is where all of that lives.
   */
  function elapsedNote_(sentAt) {
    return ' - ' + (Date.now() - sentAt) + ' ms';
  }

  function setSubmitStatus(message, tone) {
    const el = document.getElementById('submit-status');
    if (!el) return;
    el.textContent = message || '';
    el.className = 'submit-status' + (tone ? ' is-' + tone : '');
  }

  function getSelectedJudge() {
    const select = document.getElementById('judge-select');
    return select ? select.value.trim() : '';
  }

  /** The team picked, bare: a Rehearsal option's value also names its Category ('Submission Rehearsal|creator'). */
  function getSelectedTeam() {
    const select = document.getElementById('team-select');
    return select ? teamOfOption_(select.value) : '';
  }

  function teamOfOption_(value) {
    return String(value || '').split('|')[0].trim();
  }

  /** The Category of the option picked: the team's own, or the Rehearsal's. '' when none. */
  function selectedTeamLevel_() {
    const select = document.getElementById('team-select');
    const option = select && select.selectedIndex >= 0 ? select.options[select.selectedIndex] : null;
    const level = option ? String(option.getAttribute('data-level') || '') : '';
    return LEVELS[level] ? level : '';
  }

  function levelTitle_(level) {
    const text = String(level || '');
    return text ? text.charAt(0).toUpperCase() + text.slice(1).toLowerCase() : '';
  }

  /** Anything entered on this run that a switch of score table would throw away. */
  function runHasData_() {
    const timeInput = document.getElementById('mission-time');
    return getTotalScore() > 0 || !!(timeInput && timeInput.value.trim()) || tryValue !== null || !!getTypedTry()
      || hasPhoto_();
  }

  /**
   * Asked before the score table changes to another Category under a run in progress: the
   * scores, Time, Try and photo would all go. A run already sent is frozen and safe.
   */
  function confirmLevelSwitch_(team, level) {
    if (!level || level === activeLevel || runLocked || !runHasData_()) return true;
    return window.confirm('"' + team + '" is in Category ' + levelTitle_(level) + ', but this run is being scored on the '
      + levelTitle_(activeLevel) + ' table.\n\nSwitching clears its scores, Time, Try and photo. Switch?');
  }

  /** The score table follows the team: another Category is a new, blank run on its table. */
  function applyTeamLevel_(level) {
    if (!LEVELS[level] || level === activeLevel) {
      renderLevel();
      return;
    }
    activeLevel = level;
    resetRunState();
    renderLevel();
  }

  function resetRunState() {
    // Time and Try start empty: the next run's values are the judge's to enter.
    const timeInput = document.getElementById('mission-time');
    if (timeInput) {
      timeInput.value = '';
      timeInput.removeAttribute('aria-invalid');
    }
    showMissionTimeError_('');
    resetTry();

    initScoreState();
    clearPhoto();
    setConsent_(false);
    renderTable();
  }

  function setConfigLoadingState(message, tone) {
    const app = document.getElementById('scoresheet-app');
    const status = document.getElementById('config-loading');
    const text = document.getElementById('config-loading-text');
    const isLoading = !!message;

    if (app) app.classList.toggle('is-config-loading', isLoading);
    if (!status) return;

    if (text) text.textContent = message || '';
    status.className = 'config-loading' + (tone ? ' is-' + tone : '');
  }

  /**
   * Label, colour, and whether the button can be pressed - one state, one place.
   *
   * This replaced a modal over the whole page. The modal said only that something was
   * happening; the button says what, where the judge is already looking, and leaves the
   * run visible behind it so the numbers just sent can be read back.
   */
  const SUBMIT_BUTTON_STATES = {
    idle: ['Submit', ''],
    sending: ['Submitting ...', ' is-sending'],
    done: ['Submitted', ' is-done'],
    queued: ['Saved Offline', ' is-queued'],
    // #14: the server is busy; this run waits its turn and is sent again by itself.
    waiting: [QUEUED_SENDING_LABEL, ' is-waiting'],
    failed: ['Failed to Submit', ' is-failed'],
    // Not sent and not saved on this device: the payload is held in memory only, and the
    // button sends exactly that again.
    retry: ['Retry', ' is-failed']
  };

  // States in which the run itself owns the button. Consent cannot re-open one that is in
  // flight or already recorded; 'failed' is left out because the retry is the whole point.
  const SUBMIT_SENT_STATES = ['sending', 'waiting', 'done', 'queued'];
  // Remembered so applyConsentLock_ can re-apply the same state with a new answer to
  // "has the team agreed", rather than guessing at one.
  let submitState = 'idle';

  function setSubmitButtonState_(state) {
    submitState = state;

    const btn = document.getElementById('btn-submit');
    if (!btn) return;

    const spec = SUBMIT_BUTTON_STATES[state] || SUBMIT_BUTTON_STATES.idle;
    btn.textContent = spec[0];
    btn.className = 'btn-submit' + spec[1];
    // Three owners, one attribute: the run, the team's agreement, and the photo. Composed
    // here so none of them can quietly hand the button back while another still holds it.
    btn.disabled = SUBMIT_SENT_STATES.indexOf(state) !== -1 || !hasConsent_() || !hasPhoto_() || configRefused;
  }

  /** Missing box means no gate. A control that is not there must not lock out the run. */
  function hasConsent_() {
    const consent = document.getElementById('consent-check');
    return !consent || consent.checked;
  }

  /**
   * No photo, no submission.
   *
   * The tickbox above says the team agreed the result; the photo is what they agreed it
   * against, and a run that reaches the Sheet without one leaves nothing to check a
   * disputed score against later. So it is required in the same way the agreement is, and
   * held on the same button.
   *
   * Read off the data URL and not the Drive link, because the upload is allowed to fail: a
   * photo that could not be filed still travels with the run as photoBase64, and a judge
   * standing in a bad signal should not be stopped by a step the run has already worked
   * around. What is being asked is whether the photo was taken.
   *
   * Missing input means no gate, the reading hasConsent_ takes for the same reason. A page
   * with no way to take a photo must not become a page with no way to submit.
   */
  function hasPhoto_() {
    // currentPhotoMissing: the owner's 07/11 exception (2 unreadable photos), flagged on the run.
    return !document.getElementById('photo-input') || !!currentPhotoDataUrl || !!currentPhotoMissing;
  }

  /**
   * Photo and Submit both wait on the tickbox.
   *
   * The bar reads in the order it happens - agree, photograph, send - so nothing below the
   * agreement is reachable until it is given. It also means a photo is never taken against
   * a result the team has not yet seen.
   *
   * Submit waits on both in turn: the tickbox opens the camera, and the photo opens Submit.
   * Re-applied through setSubmitButtonState_ here, which asks hasPhoto_ itself, so ticking
   * the box back on cannot hand Submit over while the photo is still missing.
   */
  function applyConsentLock_() {
    const agreed = hasConsent_();

    const photo = document.getElementById('btn-photo');
    if (photo) photo.disabled = !agreed;

    // Said out loud, because everything else the tick does is something going away.
    const locked = document.getElementById('consent-locked');
    if (locked) locked.hidden = !agreed;

    setSubmitButtonState_(submitState);
    // And the other half of agreeing: the result stops being editable. Agreed to a set of
    // numbers, then changing them, is the one sequence this step exists to prevent.
    applyFormLocks_();
  }

  /**
   * Where every path out of a send ends.
   *
   * A run that reached somewhere - the Sheet or the offline queue - stays frozen until
   * another team is picked. A failed one unfreezes on the spot, because fixing it is the
   * only thing left to do with it.
   */
  function finishSubmit_(state) {
    // 'retry' stays frozen too: Retry sends the payload held for this run, so the form must
    // keep showing what that payload says. Untick the agreement to edit instead.
    runLocked = state !== 'failed';
    setSubmitButtonState_(state);
    applyFormLocks_();
  }

  /** The way back to a blank run: the freeze lifts and the button forgets the last one. */
  function unlockRun_() {
    // A request already at the server cannot be called back; only this page lets go of it.
    activeRun = null;
    runLocked = false;
    setSubmitButtonState_('idle');
    setSubmitStatus('', null);
    applyFormLocks_();
  }

  /**
   * Judges, teams, level and schedule are set before the competition and do not move during
   * it, so the first answer is kept and every later page load reads it off the device. That
   * is one request per device per competition instead of one per reload, and it is also
   * what lets a phone that lost signal still open the scoresheet. Reload Config is the one
   * thing that goes back to the Sheet, and the judge decides when the copy is stale.
   */
  async function loadMetadata(force) {
    // Nothing to fetch, and nothing to cache either: the schedule is read off the clock,
    // so a stored copy would freeze it at whatever hour it was first built.
    if (isDemoMode_()) {
      applyMetadata(buildDemoConfig_());
      setConfigLoadingState('', null);
      return true;
    }

    // A link cut short is stopped here, before a Config cached from the whole link is shown.
    if (!SheetSubmit.isConfigured()) {
      setConfigLoadingState('Could not load Config. ' + SheetSubmit.NOT_CONFIGURED, 'error');
      return false;
    }

    const sheetId = getActiveSheetId();

    if (!force) {
      const cached = readCachedConfig_();
      if (cached) {
        applyMetadata(cached);
        setConfigLoadingState('', null);
        return true;
      }
    }

    // Measured around the request alone, so it lines up with the server's own Config total
    // in the Logs tab and the gap between them means the same thing it does for a submit.
    const startedAt = Date.now();

    try {
      const data = await SheetSubmit.fetchMetadata(sheetId);
      // The backend refused the link itself (another contest's link, or not today): nothing stored may stay on screen.
      const refused = SheetSubmit.configRefusal ? SheetSubmit.configRefusal(data) : null;
      if (refused) {
        configRefused = true;
        forgetCachedConfig_();
        setSubmitButtonState_(submitState);
        setConfigLoadingState('Could not load Config. ' + refused.message, 'error');
        saveConfigHistoryEntry_(Date.now() - startedAt, null, new Error(refused.error));
        showError_('Loading Config', new Error(refused.message));
        return false;
      }
      if (!data || !data.ok) throw new Error(data && data.error ? data.error : 'Invalid Config response');
      configRefused = false;

      writeCachedConfig_(data);
      applyMetadata(data);
      saveConfigHistoryEntry_(Date.now() - startedAt, data, null);
      setConfigLoadingState('', null);
      return true;
    } catch (err) {
      saveConfigHistoryEntry_(Date.now() - startedAt, null, err);
      showError_('Loading Config', err);
      // A failed reload leaves the Config already on screen alone. Only a cold start with
      // nothing to show has to stay behind the loading card.
      if (!force) setConfigLoadingState('Could not load Config. Please reload.', 'error');
      return false;
    }
  }

  /** 'dd/MM/yy' or 'dd/MM/yyyy' -> [year, monthIndex, day]. null when it is not a date. */
  function parseConfigDate(text) {
    const m = String(text || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
    if (!m) return null;

    const year = Number(m[3]);
    return [year < 100 ? 2000 + year : year, Number(m[2]) - 1, Number(m[1])];
  }

  /** '2:30 PM', '14:30' or '14:30:00' -> seconds since midnight. */
  function parseConfigTime(text) {
    const m = String(text || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?$/i);
    if (!m) return null;

    let hours = Number(m[1]);
    const minutes = Number(m[2]);
    const seconds = Number(m[3] || 0);
    const suffix = (m[4] || '').toUpperCase();

    if (suffix) {
      if (hours < 1 || hours > 12) return null;
      if (suffix === 'AM') hours = hours === 12 ? 0 : hours;
      if (suffix === 'PM') hours = hours === 12 ? 12 : hours + 12;
    }
    if (hours > 23 || minutes > 59 || seconds > 59) return null;

    return hours * 3600 + minutes * 60 + seconds;
  }

  function getConfiguredSchedule() {
    const rounds = (competitionInfo.rounds || [])
      .map((r) => ({ round: Number(r.round), time: r.time, seconds: parseConfigTime(r.time) }))
      .filter((r) => (r.round === 1 || r.round === 2) && r.seconds !== null)
      .sort((a, b) => a.round - b.round);
    const round1 = rounds.find((r) => r.round === 1);
    const round2 = rounds.find((r) => r.round === 2);
    const endSeconds = parseConfigTime(competitionInfo.endTime);
    const valid = !!round1 && !!round2 && endSeconds !== null
      && round1.seconds < round2.seconds && round2.seconds < endSeconds;

    return { rounds: rounds, round1: round1, round2: round2, endSeconds: endSeconds, valid: valid };
  }

  /**
   * Config gives times of day, not instants. Placing them on the competition date is what
   * lets a page opened the day before read "Start at ..." instead of jumping to the last
   * round. The badge and the schedule share this so the two can never disagree.
   */
  function getScheduleMidnight_(now) {
    const date = parseConfigDate(competitionInfo.competitionDate);
    return date
      ? new Date(date[0], date[1], date[2]).getTime()
      : new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }

  /** The clock picks one of the two fixed rounds, and End Time closes the schedule. */
  function resolveRound(now) {
    const schedule = getConfiguredSchedule();
    if (!schedule.valid) return null;

    const midnight = getScheduleMidnight_(now);

    const ended = now.getTime() >= midnight + schedule.endSeconds * 1000;
    if (ended) return { current: null, first: schedule.round1, ended: true };

    let current = null;
    schedule.rounds.forEach((r) => {
      if (now.getTime() >= midnight + r.seconds * 1000) current = r;
    });

    return { current: current, first: schedule.round1, ended: false };
  }

  function renderRound() {
    const el = document.getElementById('meta-round');
    if (!el) return;

    const state = resolveRound(new Date());
    if (!state) {
      el.textContent = '';
      el.classList.remove('is-pending', 'is-ended');
      return;
    }

    el.textContent = state.ended
      ? 'Ended at ' + competitionInfo.endTime
      : state.current
        ? 'Round ' + state.current.round
        : 'Start at ' + state.first.time;
    el.classList.toggle('is-pending', !state.current && !state.ended);
    el.classList.toggle('is-ended', state.ended);
  }

  function setTimetableValue_(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value || '-';
  }

  function formatCurrentTime_(now) {
    return [now.getHours(), now.getMinutes(), now.getSeconds()]
      .map((value) => String(value).padStart(2, '0'))
      .join(':');
  }

  /** The three fixed milestones, in the order they happen. */
  function getScheduleMilestones_() {
    const rounds = Array.isArray(competitionInfo.rounds) ? competitionInfo.rounds : [];
    const round1 = rounds.find((item) => Number(item.round) === 1);
    const round2 = rounds.find((item) => Number(item.round) === 2);

    return [
      { label: 'Round 1', time: round1 && round1.time },
      { label: 'Round 2', time: round2 && round2.time },
      { label: 'End', time: competitionInfo.endTime }
    ];
  }

  function timetableRow_(label, value, stateClass) {
    return '<tr class="timetable-row' + (stateClass ? ' ' + stateClass : '') + '">'
      + '<th scope="row">' + escapeHtml(label) + '</th>'
      + '<td>' + escapeHtml(value || '-') + '</td></tr>';
  }

  /**
   * Rebuilt whole on every tick rather than patched cell by cell, because Current Time is
   * a row of its own that slides down the list as milestones pass - the schedule then
   * reads top to bottom as a timeline, with everything above it behind and below ahead.
   */
  function renderTimetable_() {
    const modal = document.getElementById('timetable-modal');
    const body = document.getElementById('timetable-body');
    if (!modal || modal.hidden || !body) return;

    const now = new Date();
    setTimetableValue_('timetable-date', competitionInfo.competitionDate);

    const milestones = getScheduleMilestones_();
    // Only a complete, in-order schedule can say what is behind, running, or still ahead.
    const ordered = getConfiguredSchedule().valid;
    const midnight = getScheduleMidnight_(now);
    const passed = ordered
      ? milestones.filter((item) => now.getTime() >= midnight + parseConfigTime(item.time) * 1000).length
      : 0;
    const finished = ordered && passed >= milestones.length;

    const rows = milestones.map((item, index) => {
      if (!ordered) return timetableRow_(item.label, item.time, '');
      // End is a boundary, never a round in progress, so it goes straight from ahead to behind.
      if (finished || index < passed - 1) return timetableRow_(item.label, item.time, 'is-done');
      if (index === passed - 1) return timetableRow_(item.label, item.time, 'is-active');
      return timetableRow_(item.label, item.time, 'is-upcoming');
    });

    rows.splice(passed, 0, timetableRow_('Current Time', formatCurrentTime_(now), 'is-now'));
    body.innerHTML = rows.join('');
  }

  function openTimetable_() {
    const modal = document.getElementById('timetable-modal');
    const trigger = document.getElementById('meta-round');
    if (!modal) return;

    timetableLastFocus = document.activeElement;
    modal.hidden = false;
    document.body.classList.add('timetable-modal-open');
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
    renderTimetable_();

    if (!timetableTicker) timetableTicker = setInterval(renderTimetable_, 1000);
    const close = document.getElementById('timetable-close');
    if (close) close.focus();
  }

  function closeTimetable_() {
    const modal = document.getElementById('timetable-modal');
    if (!modal || modal.hidden) return;

    modal.hidden = true;
    document.body.classList.remove('timetable-modal-open');
    const trigger = document.getElementById('meta-round');
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
    if (timetableTicker) {
      clearInterval(timetableTicker);
      timetableTicker = null;
    }
    if (timetableLastFocus && typeof timetableLastFocus.focus === 'function') timetableLastFocus.focus();
    timetableLastFocus = null;
  }

  function isCompetitionDate(now, expected) {
    return now.getFullYear() === expected[0]
      && now.getMonth() === expected[1]
      && now.getDate() === expected[2];
  }

  function getCompetitionDateError() {
    return 'Error: Competition setup for ' + competitionInfo.competitionDate;
  }

  /**
   * The round is read off the device clock, so a tablet left on the wrong date reports a
   * wrong round and says nothing about it. Putting the error where the date belongs makes
   * that impossible to miss; Submit also uses the same date check and blocks the run until
   * the device clock is corrected.
   */
  function renderCompetitionDate() {
    const el = document.getElementById('meta-date');
    if (!el) return;

    const expected = parseConfigDate(competitionInfo.competitionDate);
    const wrongDate = !!expected && !isCompetitionDate(new Date(), expected);

    // A date this cannot parse still goes up as typed; only the clock check reports here.
    el.textContent = wrongDate ? getCompetitionDateError() : competitionInfo.competitionDate;
    el.classList.toggle('is-error', wrongDate);
  }

  function renderClock() {
    renderRound();
    renderCompetitionDate();
    renderTimetable_();
  }

  function renderLevel() {
    const el = document.getElementById('meta-level');
    if (el) el.textContent = activeLevel;
  }

  function applyCompetitionMeta(data) {
    competitionInfo = {
      competitionDate: data.competitionDate || '',
      rounds: Array.isArray(data.rounds) ? data.rounds : [],
      endTime: data.endTime || '',
    };

    renderClock();
  }

  /**
   * Assigning a value no option carries leaves the select blank with selectedIndex -1, which
   * hides the placeholder too. Checking first keeps "-- Select Judge --" on screen when a
   * name has been taken out of the Config tab.
   */
  function optionExists(select, value) {
    return !!value && Array.from(select.options).some((o) => o.value === value);
  }

  function applyMetadata(data) {
    // First, because renderTeamOptions_ at the bottom of this reads it to decide which
    // teams still count as submitted.
    configStamp = hashText_(configFingerprint_(data));

    if (data.competition) {
      const banner = document.getElementById('competition-banner');
      if (banner) banner.textContent = data.competition;
    }

    applyCompetitionMeta(data);

    // Populate Tracks, from the Team ID List: the letters of each Team ID.
    tracks = Array.isArray(data.tracks) ? data.tracks.filter((t) => t && t.track && Array.isArray(t.teams)) : [];
    const judgeSelect = document.getElementById('judge-select');
    if (judgeSelect) {
      let saved = '';
      try {
        saved = localStorage.getItem(JUDGE_KEY) || '';
      } catch (e) {}

      const currentVal = getSelectedJudge() || saved;
      let opts = '<option value="">-- Select Track --</option>';
      tracks.forEach((t) => {
        opts += `<option value="${escapeHtml(t.track)}">${escapeHtml(t.track)}</option>`;
      });
      judgeSelect.innerHTML = opts;

      // One Track has no choice to make: it is picked and remembered like a manual pick.
      const onlyTrack = tracks.length === 1 ? String(tracks[0].track) : '';
      judgeSelect.value = onlyTrack || (optionExists(judgeSelect, currentVal) ? currentVal : '');
      activeTrack = judgeSelect.value;
      if (onlyTrack) {
        try {
          localStorage.setItem(JUDGE_KEY, onlyTrack);
        } catch (e) {}
      }
    }

    // Teams come from the Track, so they are filled in after the Track above is settled,
    // and the score table follows the team they land on.
    judgeCount = tracks.length;
    renderTeamOptions_();
    applyTeamLevel_(selectedTeamLevel_());
    applyFormLocks_();
  }

  /** The teams of one Track, [{ team, level }], in Config order; none until a Track is picked. */
  function teamsForJudge_(track) {
    const found = tracks.find((t) => t.track === track);
    return found ? found.teams.filter((t) => t && t.team && LEVELS[t.level]) : [];
  }

  /** The Categories a Rehearsal is offered for: those of the Track, or of the contest before one is picked. */
  function rehearsalLevels_(track) {
    const teams = track ? teamsForJudge_(track) : [].concat(...tracks.map((t) => t.teams || []));
    return Object.keys(LEVELS).filter((level) => teams.some((t) => t && t.level === level));
  }

  /**
   * A signature of the Config a run was entered under.
   *
   * Built from named fields rather than from the whole reply, so a field the server adds
   * later cannot look like a Config change on every device at once. Order counts: a
   * reordered judge list is a different Config, and treating a real edit as noise is the
   * worse mistake of the two.
   *
   * Demo mode builds its schedule off the clock, so every load there is a new Config and
   * the marks start clean. That is what a demo wants anyway.
   */
  function configFingerprint_(data) {
    const d = data || {};
    const list = (value) => (Array.isArray(value) ? value : []).join(',');

    const rounds = (Array.isArray(d.rounds) ? d.rounds : [])
      .map((r) => r.round + '@' + r.time)
      .join(',');

    const trackList = (Array.isArray(d.tracks) ? d.tracks : [])
      .map((t) => t.track + ':' + (Array.isArray(t.teams) ? t.teams : []).map((x) => x.team + '=' + x.level).join(','))
      .join(';');

    return [
      d.competition || '', d.competitionDate || '', d.endTime || '', rounds, trackList
    ].join('|');
  }

  /** djb2. Every history entry carries this, and they carry photos too - keep it short. */
  function hashText_(text) {
    let hash = 5381;
    for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
    return hash.toString(36);
  }

  /**
   * Teams this device has already scored in the round now running.
   *
   * Scoped to the round on purpose: a team scores once per round, so without the scope
   * every team would be marked from Round 2 onward and the warning would mean nothing.
   * A run that failed to send is not counted - that one still has to be done. Nor is the
   * test team, which exists to be submitted over and over.
   *
   * Nor is a run entered under a different Config. The mark answers "has this team been
   * scored", and once the roster or the schedule has been replaced the old answer is about
   * a different competition - C2 in the Config that was is not C2 in the Config that is.
   * Reloading a Config that has not changed produces the same signature and changes nothing,
   * which is the point: the reset follows the edit, not the button.
   *
   * The run itself is untouched and stays in History either way. Only the mark is dropped.
   */
  function submittedTeamsThisRound_() {
    const done = {};
    const state = resolveRound(new Date());
    const round = state && state.current ? String(state.current.round) : '';
    if (!round) return done;

    readSubmissionHistory_().forEach((entry) => {
      if (!entry || entry.status === 'failed') return;
      // Entries written before this field existed carry undefined and no longer mark: what
      // Config they were made under is not known, and guessing would be worse.
      if (entry.configStamp !== configStamp) return;
      if (String(entry.round) !== round) return;
      if (entry.team && entry.team !== TEST_TEAM) done[entry.team] = true;
    });

    return done;
  }

  /**
   * Rebuilt whenever the judge changes, keeping the current pick only if it survives.
   *
   * The test team heads the list and stands in for the old "-- Select Team ID --" row, so
   * the option sitting there by default is the one run that changes no standings.
   *
   * That does trade one guard for another. There is no longer an empty pick for Submit to
   * refuse, so a judge who forgets the team files a test run instead of being stopped - and
   * a test run is harmless, where the old blank was merely loud.
   */
  function renderTeamOptions_() {
    const teamSelect = document.getElementById('team-select');
    if (!teamSelect) return;

    const currentVal = (teamSelect.value || restoredTeam || '').trim();
    const track = getSelectedJudge();
    // One Rehearsal per Category of the Track, first, so the option resting there by default
    // changes no standings. Its value names the Category: the run goes to that Category's file.
    const rehearsals = rehearsalLevels_(track).map((level) => ({
      value: TEST_TEAM + '|' + level, team: TEST_TEAM, level: level,
      label: TEST_TEAM + ' – ' + levelTitle_(level)
    }));
    const teams = teamsForJudge_(track).map((t) => ({ value: t.team, team: t.team, level: t.level, label: t.team }));

    // The suffix is on the label only. The value stays the bare team, so nothing further
    // down - draft, history, the row on the Sheet - ever sees it.
    const submitted = submittedTeamsThisRound_();
    let opts = '';
    rehearsals.concat(teams).forEach((t) => {
      const label = submitted[t.team] ? t.label + ' - submitted' : t.label;
      opts += `<option value="${escapeHtml(t.value)}" data-level="${escapeHtml(t.level)}">${escapeHtml(label)}</option>`;
    });
    teamSelect.innerHTML = opts;
    // An unknown pick lands on the Rehearsal of the Category on screen, else the first one.
    const fallback = optionExists(teamSelect, TEST_TEAM + '|' + activeLevel)
      ? TEST_TEAM + '|' + activeLevel : (teamSelect.options[0] ? teamSelect.options[0].value : '');
    teamSelect.value = optionExists(teamSelect, currentVal) ? currentVal : fallback;
    restoredTeam = teamSelect.value;
    renderConsentLabel_();
  }

  // Everything a run is entered into. The Judge select and Reload Config are deliberately
  // outside it - one is how you get past the gate - and so is History, which is a record of
  // runs already made rather than part of making one.
  const JUDGE_GATE_SECTIONS = '.run-entry-panel, .table-wrap, .score-action-bar, .submit-section';
  // What a sent run freezes: everything the run consisted of. Team is pointedly not here -
  // picking another one is the way out - and neither is Submit, which reports the outcome.
  //
  // The tickbox is held apart in RUN_CONSENT_LOCK so a run waiting on Retry can still be
  // taken back: unticking there is how a judge drops the held payload and edits the run.
  const RUN_LOCK_SECTIONS =
    '.entry-row-time, .entry-row-try, .table-wrap, #btn-photo, .photo-preview-container';
  const RUN_CONSENT_LOCK = '.consent-row';
  // What agreeing freezes: the result itself, and nothing else.
  //
  // .score-action-bar is pointedly absent, and that absence is the whole design. It holds
  // the tickbox, and locking it would make agreement a one-way door - ticked by a mistap
  // and no way back but a page reload. The photo bar is out for the plainer reason that
  // photographing happens after agreeing, not before.
  const CONSENT_LOCK_SECTIONS = '.entry-row-time, .entry-row-try, .table-wrap';

  /**
   * Both locks on the run form, applied together.
   *
   * The judge gate holds until a judge is picked, and only where there is a pick to make:
   * one judge is filled in automatically by applyMetadata, and the teams below belong to
   * whichever judge is chosen, so scoring before that is scoring against an empty list.
   * The run lock holds from Submit until another team is picked. The consent lock holds
   * from the moment the team agrees the result until they take that back, and it is the
   * only one of the three a judge can lift for themselves.
   *
   * Classes and `inert` rather than `disabled` on each control. The submit flow already
   * owns `disabled` on the Submit button, and two owners of one property is how a button
   * ends up stuck off after an error.
   */
  function applyFormLocks_() {
    const judgeLocked = judgeCount > 1 && !getSelectedJudge();

    setSectionLock_(JUDGE_GATE_SECTIONS, 'is-judge-locked', judgeLocked);
    setSectionLock_(RUN_LOCK_SECTIONS, 'is-run-locked', runLocked);
    setSectionLock_(RUN_CONSENT_LOCK, 'is-run-locked', runLocked && submitState !== 'retry');
    setSectionLock_(CONSENT_LOCK_SECTIONS, 'is-consent-locked', hasConsent_());

    // The three selectors overlap on the score tables, and `inert` is one attribute. Read
    // back off the classes so it answers to all three locks rather than to whichever of
    // them happened to be applied last.
    const all = JUDGE_GATE_SECTIONS + ', ' + RUN_LOCK_SECTIONS + ', ' + RUN_CONSENT_LOCK
      + ', ' + CONSENT_LOCK_SECTIONS;
    document.querySelectorAll(all).forEach((el) => {
      const off = el.classList.contains('is-judge-locked')
        || el.classList.contains('is-run-locked')
        || el.classList.contains('is-consent-locked');
      // pointer-events in the stylesheet stops taps; this is what stops the keyboard and
      // takes the locked controls out of the accessibility tree with them.
      if (off) el.setAttribute('inert', '');
      else el.removeAttribute('inert');
    });

    const hint = document.getElementById('judge-gate-hint');
    if (hint) hint.hidden = !judgeLocked;
  }

  function setSectionLock_(selector, className, on) {
    document.querySelectorAll(selector).forEach((el) => el.classList.toggle(className, on));
  }

  function validateSubmission(now) {
    const reasons = [];
    let focusTarget = null;
    let round = '';

    // Read before the schedule check: a test run is the one that may go outside the rounds.
    const team = getSelectedTeam();
    const isTestRun = team === TEST_TEAM;

    const expectedDate = parseConfigDate(competitionInfo.competitionDate);
    const schedule = getConfiguredSchedule();
    if (!expectedDate || !schedule.valid) {
      reasons.push('Competition date or schedule is missing or invalid.');
    } else if (!isCompetitionDate(now, expectedDate)) {
      reasons.push(getCompetitionDateError());
    } else {
      const state = resolveRound(now);
      if (state.ended && !isTestRun) {
        reasons.push('End Time ' + competitionInfo.endTime + ' has passed.');
      } else if (state.current) {
        round = state.current.round;
      } else if (!isTestRun) {
        reasons.push('Round 1 has not started. Start time is ' + schedule.round1.time + '.');
      }
      // A test run outside the rounds - before Round 1, or after End Time - leaves Round
      // blank. There is no round to name, and a row with no round is one the ranking skips,
      // so the pipeline stays testable at either end of the day without touching the
      // standings. The date is still checked: a test is for today's event, not any day.
    }

    const judge = getSelectedJudge();
    if (!judge) {
      reasons.push('Track is required.');
      focusTarget = document.getElementById('judge-select');
    }
    // The table on screen must be the team's: the run is sent to that Category's file.
    if (team && selectedTeamLevel_() !== activeLevel) {
      reasons.push('Team ' + team + ' is in Category ' + levelTitle_(selectedTeamLevel_())
        + '; pick the team again to switch the score table.');
    }

    if (!team) {
      reasons.push('Team ID is required.');
      if (!focusTarget) focusTarget = document.getElementById('team-select');
    }

    // Rulebook 10.4: the team confirms the result, and it is final once confirmed. Checked
    // here rather than left as a box nobody has to tick, because a consent step that can be
    // walked past is not a step.
    const consent = document.getElementById('consent-check');
    if (consent && !consent.checked) {
      reasons.push(team ? 'Result must be agreed by Team ' + team + '.'
        : 'Result must be agreed by the team.');
      if (!focusTarget) focusTarget = consent;
    }

    // Checked here as well as on the button, and for the reason the agreement above is: a
    // gate that only disables a control is a gate every other path to submit walks past.
    if (!hasPhoto_()) {
      reasons.push('Photo of the final field-track is required.');
      if (!focusTarget) focusTarget = document.getElementById('btn-photo');
    }

    // Checked again here although the tickbox already asked: a gate on one control is a
    // gate every other path to submit walks past. Nothing is filled in on the judge's behalf.
    runValueProblems_({ mark: true }).forEach((problem) => {
      reasons.push(problem.message);
      if (!focusTarget) focusTarget = problem.focus;
    });

    const timeInput = document.getElementById('mission-time');
    const missionTime = timeInput ? timeInput.value.trim() : '';
    const tryCount = getTryCount();

    return {
      reasons: reasons,
      focusTarget: focusTarget,
      judge: judge,
      team: team,
      missionTime: missionTime,
      tryCount: tryCount,
      round: round,
    };
  }

  function showSubmitBlocked(validation) {
    const message = 'Cannot submit:\n\n'
      + validation.reasons.map((reason) => '• ' + reason).join('\n');
    window.alert(message);
    setSubmitStatus(validation.reasons[0], 'error');
    if (validation.focusTarget) validation.focusTarget.focus();
  }

  async function handleSubmit() {
    const btn = document.getElementById('btn-submit');
    if (!btn) return;

    // Retry is not a new Submit: it resends the held payload and checks nothing again.
    if (submitState === 'retry') {
      await retryActiveRun_();
      return;
    }

    const validation = validateSubmission(new Date());
    if (validation.reasons.length > 0) {
      showSubmitBlocked(validation);
      return;
    }

    const totalScore = getTotalScore();
    if (totalScore === 0 && !window.confirm('Total score is 0. Submit anyway?')) return;

    // Set before the photo wait below, not after it. That wait used to be covered by the
    // modal; the button is what covers it now, so it has to be yellow before it starts.
    runLocked = true;
    setSubmitButtonState_('sending');
    applyFormLocks_();
    setSubmitStatus('', null);

    // Usually finished long ago, while the judge was still scoring; this waits out only
    // whatever is left of it - and never more than PHOTO_WAIT_LIMIT_MS. An upload that has
    // not landed by then is left running, and the run carries the photo data itself. If
    // the slow upload does land, Drive ends up with a spare copy of the photo.
    const photoWaitAt = Date.now();
    const hadPhotoUpload = !!currentPhotoUpload;
    if (currentPhotoUpload) {
      let waitTimer = null;
      const landed = await Promise.race([
        currentPhotoUpload.then(() => true),
        new Promise((resolve) => { waitTimer = setTimeout(() => resolve(false), PHOTO_WAIT_LIMIT_MS); })
      ]);
      clearTimeout(waitTimer);
      if (!landed) {
        setSubmitStatus('Photo upload is slow - sending the photo with the run instead.', 'warn');
      }
    }
    // Nearly always nothing. A number here means the judge finished scoring before Drive
    // finished storing, which is the one case the pre-upload cannot help with. Left off the
    // record entirely for a run with no photo, where a zero would say nothing.
    const photoWait = hadPhotoUpload ? { waitMs: Date.now() - photoWaitAt } : {};

    const deviceId = getOrCreateDeviceId();
    const sheetId = getActiveSheetId();
    const submission = {
      sheetId: sheetId,
      deviceId: deviceId,
      judge: validation.judge,
      team: validation.team,
      // The Category whose table this run was scored on; the backend checks it against the team.
      level: activeLevel,
      round: validation.round,
      totalScore: totalScore,
      missionTime: validation.missionTime,
      tryCount: validation.tryCount,
      scores: Object.assign({}, scoreState, leanbotState),
      photoId: currentPhotoId,
      photoUrl: currentPhotoUrl,
      photoSizeKb: currentPhotoUrl ? currentPhotoUploadKb : 0,
      // Only sent when the photo never made it up on its own - half a megabyte the server
      // would otherwise have to take delivery of while the judge waits.
      photoBase64: currentPhotoUrl ? '' : currentPhotoDataUrl,
      // 'unreadable' only when the run goes without a photo after 2 unreadable tries (owner 07/11).
      noPhoto: currentPhotoDataUrl || currentPhotoUrl ? '' : currentPhotoMissing,
    };

    // The id is fixed here, once, and every later send of this run - Retry, flush,
    // Resubmit - carries the same one.
    const item = Object.assign(
      { submissionId: SheetSubmit.newId(), userAgent: navigator.userAgent },
      submission
    );
    activeRun = { id: item.submissionId, item: item };

    const historyEntry = createSubmissionHistoryEntry_(submission, item);
    historyEntry.timing = Object.assign({}, historyEntry.timing, photoWait);

    // Demo mode has nowhere to send the run, so history is the whole of the record.
    if (isDemoMode_()) {
      const savedLocally = saveSubmissionHistoryEntry_(historyEntry, 'demo', null);
      setSubmitStatus(
        savedLocally
          ? 'Saved to History on this device. No Sheet is linked, so nothing was sent.'
          : 'History could not be saved on this device.',
        savedLocally ? 'ok' : 'warn'
      );
      finishSubmit_(savedLocally ? 'done' : 'failed');
      return;
    }

    // Saved before it is sent, and each save checked on its own. The queue copy is what
    // flush can send again if this tab dies or the request fails; the History copy is what
    // the judge sees, and what Resubmit falls back on. Either can fail for space without
    // the other - the queue holds the photo data, History a smaller preview.
    const stored = SheetSubmit.saveItem(item);
    const historySaved = saveSubmissionHistoryEntry_(historyEntry, 'sending', null);

    const sentAt = Date.now();
    try {
      // Competition and level are read from Config by the server, rather than trusted from
      // values sent by the scoring device.
      const outcome = await sendRun_(item, (info) => announceRetry_(item, info));
      reportRunOutcome_(item, outcome, { stored: stored, historySaved: historySaved, sentAt: sentAt });
    } finally {
      // The team just scored now carries the marker, whichever way the run ended up.
      renderTeamOptions_();
    }
  }

  /**
   * Sends the payload held for the run on the form, exactly as it was first built. Not
   * validated again and not rebuilt: the Round, scores and id are the ones the team agreed.
   */
  async function retryActiveRun_() {
    if (!activeRun) {
      unlockRun_();
      return;
    }

    const item = activeRun.item;
    setSubmitButtonState_('sending');
    applyFormLocks_();
    setSubmitStatus('', null);

    // The save that failed for space may fit now; if it does, flush can carry it from here.
    const stored = SheetSubmit.saveItem(item);
    const historySaved = !!findHistoryBySubmissionId_(item.submissionId, historyScopeOf_(item));

    const sentAt = Date.now();
    try {
      const outcome = await sendRun_(item, (info) => announceRetry_(item, info));
      reportRunOutcome_(item, outcome, { stored: stored, historySaved: historySaved, sentAt: sentAt });
    } finally {
      renderTeamOptions_();
    }
  }

  /**
   * "No reply after 45s — retrying (2/2)…", or "Queued, sending…" while a busy server is
   * resent, under the button - while it is still this run. Queued, the button says so too;
   * the judge can pick the next team meanwhile, and the run finishes in History.
   */
  function announceRetry_(item, info) {
    if (!activeRun || activeRun.id !== item.submissionId) return;
    if (submitState !== 'sending' && submitState !== 'waiting') return;
    if (info.queued) setSubmitButtonState_('waiting');
    setSubmitStatus(retryNoticeText_(info), 'warn');
  }

  /**
   * The button and the line under it, after Submit or Retry. Only while the run sent is
   * still the one on the form - a judge who moved to another team mid-request has a new run
   * there, and the old one's outcome is already on its History record.
   */
  function reportRunOutcome_(item, outcome, context) {
    if (!activeRun || activeRun.id !== item.submissionId) return;

    const historyWarning = context.historySaved ? '' : ' History could not be saved on this device.';

    if (outcome.state === 'done') {
      // Nothing to announce on a clean send: the button has gone green, and the row number
      // and timings are on the History entry. Only what is wrong around it is said.
      const notes = [];
      if (outcome.data && outcome.data.unconfirmed) notes.push(HISTORY_UNCONFIRMED_LABEL + '.');
      if (!context.stored) notes.push('This device is out of storage.');
      if (!context.historySaved) notes.push('History could not be saved on this device.');
      setSubmitStatus(notes.length ? 'Sent. ' + notes.join(' ') : '', notes.length ? 'warn' : null);
      finishSubmit_('done');
      return;
    }

    if (outcome.state === 'queued') {
      setSubmitStatus(
        'Saved on this device (' + pendingCount() + ' waiting), ' + outcome.error + '.'
          + historyWarning + elapsedNote_(context.sentAt),
        'warn'
      );
      finishSubmit_('queued');
      return;
    }

    if (outcome.state === 'blocked') {
      // Not reachable from the form, which cannot submit without a photo - kept so the
      // outcome is never left unreported.
      setSubmitStatus('Not sent: ' + MISSING_PHOTO_REASON + '.', 'error');
      finishSubmit_('failed');
      return;
    }

    // Saved, but set aside: a timeout or an answer from the server. Nothing sends it by
    // itself. Retry here and Resubmit in History both send this same payload and id again.
    if (outcome.saved) {
      setSubmitStatus(
        notSentPrefix_(outcome) + outcome.error + '. It will not be '
          + 'sent automatically - press Retry, or Resubmit from History.'
          + elapsedNote_(context.sentAt),
        'error'
      );
      finishSubmit_('retry');
      // Review round 4: a link refused by the scoresheet server and then by Apps Script is
      // not something a resend fixes; the judge needs the organiser, so the error dialog
      // says so as well. The run stays in History as Not sent, for Resubmit once fixed.
      if (outcome.err && outcome.err.linkRefused) showError_('Submitting a run', outcome.err);
      return;
    }

    // The flag would not fit, so the queue copy was taken off instead.
    if (outcome.queue === 'removed') {
      setSubmitStatus(
        notSentPrefix_(outcome) + outcome.error + '. Removed from the sending queue because '
          + 'device storage is full - it will not be sent automatically. Press Retry, or '
          + 'Resubmit from History, which uses the payload and photo kept there.'
          + elapsedNote_(context.sentAt),
        'error'
      );
      finishSubmit_('retry');
      return;
    }

    // Neither the flag nor the removal could be written. The payload is held for Retry.
    if (outcome.queue === 'storage-error') {
      setSubmitStatus(
        notSentPrefix_(outcome) + outcome.error + '. Device storage could not be updated, so '
          + 'it may still be sent again after a reload. Keep this page open and press Retry.'
          + elapsedNote_(context.sentAt),
        'error'
      );
      finishSubmit_('retry');
      return;
    }

    // Not sent, and not on the queue either: the payload in memory is the only copy.
    setSubmitStatus(
      notSentPrefix_(outcome) + outcome.error + '. Not saved on this device either - keep this page open '
        + 'and press Retry.' + elapsedNote_(context.sentAt),
      'error'
    );
    finishSubmit_('retry');
    showError_('Submitting a run', outcome.err || outcome.error);
  }

  /**
   * Sends what is waiting in the queue, one run at a time and each through sendRun_, so it
   * shares the in-flight guard with Submit and Resubmit. Runs set aside for a missing photo
   * are skipped - a connection cannot fix those - and counted apart from the ones waiting.
   */
  async function flushQueue(announceIdle) {
    // The queue belongs to a real Sheet; demo mode never puts anything into it.
    if (isDemoMode_() || flushing) return;
    if (pendingCount() === 0 && !(announceIdle && blockedCount() > 0)) return;

    flushing = true;
    const blockedBefore = blockedCount();
    let sent = 0;

    try {
      for (const listed of SheetSubmit.sendable()) {
        // Read again by id: Submit or Resubmit may have sent or changed it since.
        const item = SheetSubmit.getItem(listed.submissionId);
        if (!item || item.blocked || SheetSubmit.isInFlight(item.submissionId)) continue;

        const outcome = await sendRun_(item);
        if (outcome.state === 'done') sent += 1;
      }
    } finally {
      flushing = false;
    }

    const waiting = pendingCount();
    const blocked = blockedCount();
    if (sent > 0) renderTeamOptions_();
    // A run being sent from the button owns the line under it.
    if (submitState === 'sending' || submitState === 'waiting') return;
    if (!(sent > 0 || announceIdle || blocked > blockedBefore)) return;

    const parts = [];
    if (sent > 0) parts.push('Sent ' + sent + ' run(s) saved offline.');
    if (waiting > 0) parts.push(waiting + ' run(s) waiting to send.');
    // Several reasons share this count - timeout, server error, missing photo - and each
    // record in History says which.
    if (blocked > 0) parts.push(blocked + ' run(s) need Resubmit - see History.');
    if (!parts.length) return;

    setSubmitStatus(parts.join(' '), waiting > 0 || blocked > 0 ? 'warn' : 'ok');
  }

  function setupEvents() {
    // Main block table click delegation
    const tbody = document.getElementById('table-body');
    if (tbody) {
      tbody.addEventListener('click', (e) => {
        const tr = e.target.closest('tr');
        if (!tr) return;

        const blockId = tr.getAttribute('data-block');
        if (!blockId) return;

        const unselectTarget = e.target.closest('[data-action="unselect"]');
        if (unselectTarget) {
          handleRowClick(blockId, 'unselect', null);
          return;
        }

        const missionTarget = e.target.closest('.cell-clickable[data-type]');
        if (missionTarget) {
          const type = missionTarget.getAttribute('data-type');
          handleRowClick(blockId, null, type);
          return;
        }
      });
    }

    // Leanbot table click delegation
    const leanbotTbody = document.getElementById('leanbot-table-body');
    if (leanbotTbody) {
      leanbotTbody.addEventListener('click', (e) => {
        const tr = e.target.closest('tr');
        if (!tr) return;

        const botId = tr.getAttribute('data-leanbot');
        if (!botId) return;

        const missionTarget = e.target.closest('.cell-clickable[data-type="crl"]');
        if (missionTarget) {
          handleLeanbotRowClick(botId, 'crl');
          return;
        }
      });
    }

    // Reload Config: the button carries its own state, so the scoresheet stays usable
    // while the request is out and stays on screen if it fails.
    const btnReloadConfig = document.getElementById('btn-reload-config');
    if (btnReloadConfig) {
      btnReloadConfig.addEventListener('click', async () => {
        btnReloadConfig.disabled = true;
        btnReloadConfig.textContent = 'Loading...';

        const loaded = await loadMetadata(true);

        btnReloadConfig.disabled = false;
        btnReloadConfig.textContent = loaded ? 'Reload Config' : 'Reload failed';
        if (loaded) return;

        setTimeout(() => {
          if (btnReloadConfig.textContent === 'Reload failed') {
            btnReloadConfig.textContent = 'Reload Config';
          }
        }, 3000);
      });
    }

    // Photo button -> trigger camera capture
    const btnPhoto = document.getElementById('btn-photo');
    const photoInput = document.getElementById('photo-input');
    if (btnPhoto && photoInput) {
      btnPhoto.addEventListener('click', () => {
        photoInput.click();
      });

      photoInput.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;

        const takenAt = Date.now();
        photoSession += 1;
        const session = photoSession;

        cameraPhoto_(file).then((photo) => {
          // A newer photo, or a clear, got here first.
          if (session !== photoSession) return null;
          // The photo this replaces had its own upload; nothing of it carries over.
          currentPhotoId = '';
          currentPhotoUrl = '';
          currentPhotoUploadKb = 0;
          currentPhotoDataUrl = photo.dataUrl;
          currentPhotoInfo = { width: photo.width, height: photo.height, bytes: photo.bytes };
          currentPhotoTiming = { compressMs: Date.now() - takenAt, uploadMs: 0 };
          renderPhotoMeta_();
          // Here rather than after the upload: the run can carry the photo itself, so what
          // opens Submit is the photo existing, not the Drive file landing.
          setSubmitButtonState_(submitState);
          currentPhotoUpload = startPhotoUpload_(photo.dataUrl, session);

          const previewImg = document.getElementById('photo-preview');
          const container = document.getElementById('photo-container');
          if (previewImg && container) {
            previewImg.src = photo.dataUrl;
            container.style.display = 'block';
            container.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }

          // Re-encoded from the finished photo rather than the file, so it costs one cheap
          // decode - and a failure here only means history shows no picture.
          return compressImage(photo.dataUrl, HISTORY_PHOTO_MAX_SIZE, HISTORY_PHOTO_QUALITY)
            .then((thumb) => {
              if (session !== photoSession) return;
              currentPhotoThumbUrl = thumb.dataUrl;
              currentPhotoThumbInfo = { width: thumb.width, height: thumb.height, bytes: thumb.bytes };
            })
            .catch(() => {
              if (session !== photoSession) return;
              currentPhotoThumbUrl = '';
              currentPhotoThumbInfo = null;
            });
        }).catch((err) => {
          // Owner 07/11: after 2 unreadable photos for this run, Submit opens without one (flagged).
          const gate = photoGate && session === photoSession && !currentPhotoDataUrl ? photoGate.failed() : null;
          if (gate && gate.noPhoto) {
            currentPhotoMissing = gate.noPhoto;
            setSubmitButtonState_(submitState);
            setSubmitStatus(err.message + ' ' + window.ScoresheetPhoto.NO_PHOTO_NOTICE, 'error');
          } else {
            setSubmitStatus(err.message, 'error');
          }
          showError_('Reading the photo', err);
        });
      });
    }

    // Remove Photo button
    const btnRemovePhoto = document.getElementById('btn-remove-photo');
    if (btnRemovePhoto) {
      btnRemovePhoto.addEventListener('click', () => {
        clearPhoto();
      });
    }

    // A device stays on one Track, so its pick survives a reload of this device.
    const judgeSelect = document.getElementById('judge-select');
    if (judgeSelect) {
      judgeSelect.addEventListener('change', () => {
        // A Team ID belongs to one Track, so another Track is another team: a new run, asked
        // first when this one has anything entered. Cancel leaves the Track and team as they were.
        const nextTrack = judgeSelect.value;
        if (!runLocked && runHasData_() && !window.confirm('Switching to ' + (nextTrack || 'no Track')
          + ' leaves "' + getSelectedTeam() + '".\n\nIts scores, Time, Try and photo are cleared. Switch?')) {
          judgeSelect.value = activeTrack;
          return;
        }
        activeTrack = nextTrack;
        try {
          localStorage.setItem(JUDGE_KEY, nextTrack);
        } catch (e) {}
        renderTeamOptions_();
        // A run frozen here belongs to the Track just left. Re-applies the locks on its way out.
        resetRunState();
        unlockRun_();
        applyTeamLevel_(selectedTeamLevel_());
        saveDraft();
      });
    }

    const teamSelect = document.getElementById('team-select');
    if (teamSelect) {
      teamSelect.addEventListener('change', () => {
        const nextValue = teamSelect.value;
        const nextTeam = teamOfOption_(nextValue);
        const nextLevel = selectedTeamLevel_();
        const selectedNewTeam = !!nextValue && nextValue !== restoredTeam;

        // Picking one already scored this round is usually a mistap on a list where the
        // wanted team sits next to a finished one, so it has to be said out loud. Backing
        // out restores the previous pick rather than clearing the run in progress.
        if (selectedNewTeam && submittedTeamsThisRound_()[nextTeam] && !window.confirm(
          '"' + nextTeam + '" has already been submitted this round.\n\nScore it again?'
        )) {
          teamSelect.value = restoredTeam;
          return;
        }
        // A team of another Category brings its own score table.
        if (selectedNewTeam && !confirmLevelSwitch_(nextTeam, nextLevel)) {
          teamSelect.value = restoredTeam;
          return;
        }

        restoredTeam = nextValue;

        // Another team is another run. Whatever the last one ended as, this one starts on
        // a blank sheet - which is also the way out of the freeze a sent run leaves.
        if (selectedNewTeam) {
          resetRunState();
          unlockRun_();
        }
        applyTeamLevel_(nextLevel);
        renderConsentLabel_();
        saveDraft();
      });

      const consentCheck = document.getElementById('consent-check');
      if (consentCheck) {
        consentCheck.addEventListener('change', () => {
          if (consentCheck.checked) {
            // The team agrees to the whole result, Time and Try included, so both have to
            // be entered before the box can be ticked. Submit checks them again.
            const problems = runValueProblems_({ mark: true });
            if (problems.length) {
              consentCheck.checked = false;
              setSubmitStatus('Before the team agrees: ' + problems[0].message, 'error');
              if (problems[0].focus) problems[0].focus.focus();
            } else {
              // A reason left from a refused tick or Submit no longer applies.
              const status = document.getElementById('submit-status');
              if (status && status.classList.contains('is-error')) setSubmitStatus('', null);
            }
          } else if (submitState === 'retry') {
            // Taking the agreement back is how a judge edits a run that could not be sent:
            // the held payload is dropped and the run lock lifted, so the next Submit is a
            // new run with a new id. A request already at the server cannot be recalled.
            unlockRun_();
          }

          applyConsentLock_();
          saveDraft();
        });
      }
    }

    // Try buttons. Tapping one is also the way out of a half-typed box, so it clears
    // the field - otherwise the two would disagree about the count.
    const tryOptions = document.getElementById('try-options');
    if (tryOptions) {
      tryOptions.addEventListener('click', (e) => {
        const btn = e.target.closest('.try-btn');
        if (!btn) return;

        const input = document.getElementById('try-input');
        const hadTryError = input && input.getAttribute('aria-invalid') === 'true';
        tryValue = Number(btn.getAttribute('data-try'));
        if (input) input.value = '';
        markTry_('');
        renderTryButtons();
        if (hadTryError) setSubmitStatus('', null);
        saveDraft();
      });
    }

    const tryInput = document.getElementById('try-input');
    if (tryInput) {
      tryInput.addEventListener('focus', renderTryButtons);
      tryInput.addEventListener('blur', renderTryButtons);

      tryInput.addEventListener('input', () => {
        const hadTryError = tryInput.getAttribute('aria-invalid') === 'true';
        tryInput.value = tryInput.value.replace(/\D/g, '').slice(0, 2);
        markTry_('');
        // The box is the answer while it holds anything, and emptying it leaves none.
        syncTryValueFromBox();
        renderTryButtons();
        if (hadTryError) setSubmitStatus('', null);
        saveDraft();
      });
    }

    // Mission Time: digits only, the mask puts the separators in.
    const timeInput = document.getElementById('mission-time');
    if (timeInput) {
      // Nothing is filled in on the way in or out: there is no default time. An empty box
      // left behind is not flagged here - the tickbox and Submit both ask for it.
      timeInput.addEventListener('blur', () => {
        if (!timeInput.value.trim()) {
          timeInput.removeAttribute('aria-invalid');
          showMissionTimeError_('');
          return;
        }
        // Leaving the field ends the typing, so half a value here is simply a wrong one.
        markMissionTime_(timeInput);
      });

      timeInput.addEventListener('input', () => {
        timeInput.value = formatMissionTime(timeInput.value);

        // Only once all five digits are in. Everything on the way to '1:23.45' is missing
        // some of them, and red for a time still being typed would be wrong. What the mask
        // still lets through - '2:75.00', or a time past the limit - turns red on blur.
        if (/^\d{1,2}:\d{2}\.\d{2}$/.test(timeInput.value)) {
          markMissionTime_(timeInput);
        } else {
          // Still being typed. Nothing is wrong yet, so nothing is said - the missing digits
          // are named on blur, which is when leaving it half-typed becomes the answer.
          timeInput.removeAttribute('aria-invalid');
          showMissionTimeError_('');
        }

        saveDraft();
      });
    }

    // Submit button
    const btnSubmit = document.getElementById('btn-submit');
    if (btnSubmit) {
      btnSubmit.addEventListener('click', handleSubmit);
    }

    const historyBody = document.getElementById('history-body');
    if (historyBody) {
      historyBody.addEventListener('click', (e) => {
        const entry = e.target.closest('[data-history-id]');
        if (entry) openSubmissionHistory_(entry.getAttribute('data-history-id'));
      });

      historyBody.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const entry = e.target.closest('[data-history-id]');
        if (!entry) return;

        e.preventDefault();
        openSubmissionHistory_(entry.getAttribute('data-history-id'));
      });
    }

    const historyContent = document.getElementById('history-detail-content');
    if (historyContent) {
      historyContent.addEventListener('click', (e) => {
        const button = e.target.closest('[data-resubmit-id]');
        if (!button || button.disabled) return;
        handleResubmit_(button.getAttribute('data-resubmit-id'));
      });
    }

    const historyClose = document.getElementById('history-close');
    if (historyClose) historyClose.addEventListener('click', closeSubmissionHistory_);

    const historyModal = document.getElementById('history-modal');
    if (historyModal) {
      historyModal.addEventListener('click', (e) => {
        if (e.target === historyModal) closeSubmissionHistory_();
      });
    }

    const timetableTrigger = document.getElementById('meta-round');
    if (timetableTrigger) timetableTrigger.addEventListener('click', openTimetable_);

    const timetableClose = document.getElementById('timetable-close');
    if (timetableClose) timetableClose.addEventListener('click', closeTimetable_);

    const timetableModal = document.getElementById('timetable-modal');
    if (timetableModal) {
      timetableModal.addEventListener('click', (e) => {
        if (e.target === timetableModal) closeTimetable_();
      });
    }

    window.addEventListener('online', () => flushQueue(false));

    // A phone that sat locked through the break comes back showing the round it left on.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) renderClock();
    });

    const errorClose = document.getElementById('error-close');
    if (errorClose) errorClose.addEventListener('click', closeError_);

    const errorCopy = document.getElementById('error-copy');
    if (errorCopy) errorCopy.addEventListener('click', copyErrorReport_);

    const errorModal = document.getElementById('error-modal');
    if (errorModal) {
      errorModal.addEventListener('click', (e) => {
        if (e.target === errorModal) closeError_();
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeError_();
        closeSubmissionHistory_();
        closeTimetable_();
      }
    });
  }

  /** Nothing else has to remember to report: whatever escapes a handler lands here. */
  function installErrorReporting_() {
    window.addEventListener('error', (e) => {
      showError_('Uncaught error', e.error || errorFromEvent_(e));
    });

    window.addEventListener('unhandledrejection', (e) => {
      showError_('Unhandled promise', e.reason);
    });
  }

  function init() {
    installErrorReporting_();

    const devId = getOrCreateDeviceId();
    const devDisplay = document.getElementById('device-id-display');
    if (devDisplay) devDisplay.textContent = devId;

    initScoreState();
    restoreDraft();
    // restoreDraft goes through setConsent_ and has already done this, but only when there
    // was a draft to read. A first run on a new device has none.
    applyConsentLock_();
    renderTable();
    renderTryButtons();
    settleInterruptedRuns_();
    renderSubmissionHistory_();
    setupEvents();
    loadMetadata();
    flushQueue(true);

    if (!roundTicker) roundTicker = setInterval(renderClock, 20000);
    if (!historyCleanupTicker) {
      historyCleanupTicker = setInterval(renderSubmissionHistory_, HISTORY_CLEANUP_INTERVAL_MS);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  return {
    init,
  };
})();
