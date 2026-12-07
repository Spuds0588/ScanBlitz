/* ScanBlitz — host.js
   The Host dashboard: setup, session code + QR, live leaderboard, live gallery,
   disk writes (acked), optional OCR pool, and end-of-session exports. */

import {
  Logger, wireDrawer, initThemeButton, copyLogs, openPeer, randomCode, BufferSink,
  uid, fmtBytes, escapeHtml, toast, sleep, allLogs, applyStoredTheme, sendBuffer,
  isControlFrame, wireShortcuts, shortLinkBase, roleLink,
} from './core.js';
import {
  Archive, DEFAULT_COLLECTION, makeThumb, blobToArrayBuffer, pageBlob, fileBlob,
  exportPdfs, exportDublinCoreCsv, exportJsonl, blobHash, findExactDuplicate, findRepeatCandidate,
  classifyPage, refineMaterial, photoLike, READ_CONF, readableWords, correctionPatch,
} from './archive.js';
import { correctPage, renderCorrected, isDefaultCorrection, DEFAULT_CORRECTION } from './enhance.js';
import {
  MATERIALS, REASONS, auditReason, auditQueue, materialAfterOcr, auditPatch, wordsOf, materialLabel,
  verdictSentence, lookDetail,
} from './audit.js';
import { detectFaces } from './faces.js';
import { findPageBox, cropToBox } from './crop.js';
import { holdWork, instanceBusy } from './instance.js';
import { holdAwake } from './wake.js';
import {
  captionBlob, loadModel, dispose as unloadCaptionModel, MODELS, DEFAULT_MODEL, modelOf,
} from './vlm.js';
import { DestinationManager, defaultTargets } from './targets.js';
import * as ocr from './ocr.js';
import { WORDS } from './words.js';
import { cueEnd } from './sound.js';

const $ = (sel) => document.querySelector(sel);

const log = new Logger('HOST');
/* Held for as long as a session is: the host laptop sits on a table for hours and a sleeping display
   is the party stopping. Released by the browser whenever the tab is hidden, re-taken on return. */
const hostWake = holdAwake(log);
const archive = new Archive(log);
/* Extra destinations: one live folder mirror, plus the cloud adapters that wait for
   their app registrations. Each keeps its own queue, so none can stall a capture. */
const destinations = new DestinationManager(archive, log);
for (const t of defaultTargets()) destinations.add(t);

/* session state */
let peer = null;
let code = null;
let sessionActive = false;
let startedAt = null;
let elapsedTimer = null;
/* { code, startedAt, active, endedAt } — persisted so a reload can reopen the same peer */
let runState = null;

/* conn.peer -> station record */
const stationsByPeer = new Map();

/* Page commits are started fire-and-forget as each frame arrives, so one can still be
   writing when an export builds its snapshot — the CSV then holds 13 rows for 14 pages
   while `archive.pages` reads 14 a moment later (2026-12-06, measured in the lane: 13
   records at the CSV press, 14 right after). Every commit runs behind the one before it,
   and an export waits for the tail first: the export and the check read the same archive. */
let pageCommits = Promise.resolve();
/* jobId -> {resolve, reject, timer} for worker-laptop OCR jobs */
const pendingJobs = new Map();
/* A job whose link died mid-page. The pump must move on, but the answer may still be on its way
   back — a phone that blipped for two seconds and re-sent its verdict should not lose it. */
const lateVerdicts = new Map();
/* pageId -> object URL for gallery thumbs */
const thumbUrls = new Map();

/* ocr */
let ocrRunning = false;
let ocrEngineState = 'off';   // off | loading | ready | error
/* What the Reading card reports: how far the engine download got, why it failed if it did,
   which page is in front of the reader right now, and how long recent pages took. The owner's
   report from production was that nothing on the dashboard showed the host working at all. */
let readEngineProgress = 0;
let readEngineError = '';
let readCurrent = null;
const readTimings = [];
let readTicker = null;
let readerPromise = null;

/* ------------------------------------------------------------------ *
 * boot
 * ------------------------------------------------------------------ */
boot().catch((e) => {
  log.error('boot failed', e);
  toast('ScanBlitz could not start. Open the Logs panel.');
});

async function boot() {
  applyStoredTheme();
  initThemeButton($('#theme-btn'));
  const drawer = wireDrawer({
    toggle: $('#logs-btn'),
    drawer: $('#drawer'),
    body: $('#drawer-body'),
    copyBtn: $('#copy-logs'),
    closeBtn: $('#drawer-close'),
  });
  log.attach($('#drawer-body'));
  $('#copy-logs').addEventListener('click', (e) => copyLogs(e.currentTarget));

  log.info('host boot', navigator.userAgent.slice(0, 60));

  /* One tab doing the heavy work per browser. A second host tab would write the same folder, load
     the reader a second time and fight the first one for the session code; a lending tab beside it
     would load every model again. Neither is started here — the lock is taken before the archive
     is opened, so a refused tab touches nothing. */
  const own = await holdWork({ role: 'host' });
  if (!own.ok) {
    const what = own.other && own.other.role === 'lend'
      ? 'This browser is already lending this computer to a scanning party in another tab.'
      : 'This browser is already hosting a scanning party in another tab.';
    instanceBusy({
      title: 'ScanBlitz is already open here',
      body: `${what} Two of them would load every model twice and write to the same folder, which is `
        + 'how a laptop stops answering mid-party.',
    });
    log.warn('second tab refused; this browser is already working');
    return;
  }

  if (!Archive.fsSupported()) {
    $('#fs-warn').hidden = false;
    $('#pick-folder').disabled = true;
    log.warn('File System Access API unavailable');
  }

  await archive.loadSessionMeta();
  const restore = await archive.restoreFolder();
  paintFolder(restore);
  fillForm();
  wireSetup();
  wireCast();
  wireAdjust();
  wireReadCard();
  /* A cast window can be opened before anyone presses Cast: listen from boot so
     its hello finds the host and it gets a snapshot straight away. */
  castChannelRef();

  destinations.onChange = paintDestinations;
  archive.onManifestWritten = () => destinations.mirrorManifest();
  await destinations.restore();
  paintDestinations();
  paintMirrorButtons();

  if (archive.pages.length) {
    log.info('resuming with', archive.pages.length, 'indexed pages');
    paintStats();
    paintGallery();
  }
  paintFaceLine();
  paintAuditLine();
  if (archive.collection.facesEnabled) pumpFaces().catch((e) => log.warn('face pump failed', e && e.message));
  paintCaptionLine();
  if (archive.collection.vlm && archive.collection.vlm.enabled) {
    pumpCaptions().catch((e) => log.warn('caption pump failed', e && e.message));
  }
  updateStartState();

  runState = await archive.loadRunState();
  if (runState && runState.active) {
    log.info('last session was still live', runState.code || '(no code)', '·', archive.pages.length, 'pages');
  }
  /* The code in the address bar outlives a cleared database, a second laptop tab or a crash
     that never wrote the run state. It is only trusted on a browser that already has pages
     from a session, so opening a shared link elsewhere cannot steal a code. */
  const fromUrl = urlCode();
  if (fromUrl && (!runState || !runState.active) && archive.writable && archive.pages.length) {
    log.info('the address bar names session', fromUrl, '— reopening it');
    runState = {
      code: fromUrl,
      startedAt: (runState && runState.startedAt) || Date.now(),
      active: true,
      endedAt: null,
      recoveredFromUrl: true,
    };
  }
  const stillToRead = archive.pages.filter((p) => p.ocrStatus === 'pending').length;
  if (stillToRead && !(runState && runState.active)) {
    $('#start-hint').textContent = `${stillToRead} saved page${stillToRead === 1 ? '' : 's'} still need${stillToRead === 1 ? 's' : ''} reading. Starting a session picks them up.`;
    log.info('pages waiting for text', stillToRead);
  }
  const resumed = await maybeAutoResume();
  if (!resumed) paintResume().catch((e) => log.warn('resume card failed', e && e.message));

  window.addEventListener('beforeunload', () => {
    thumbUrls.forEach((u) => URL.revokeObjectURL(u));
    try {
      if (peer) peer.destroy();
    } catch { /* going away anyway */ }
  });
  return drawer;
}

/* ------------------------------------------------------------------ *
 * setup
 * ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ *
 * rights — five statements as buttons, with a plain-language explainer
 * ------------------------------------------------------------------ */
/* A dropdown hid five options nobody knows by heart behind one tap. These are buttons: the
   chosen one is filled in and the rest step aside, and "Which one do I pick?" explains the
   vocabulary for anyone who has never had to choose a licence before. */
const RIGHTS = [
  { id: 'CC0-1.0', label: 'CC0 1.0', hint: 'Public domain — no conditions',
    why: 'Anyone may reuse and republish the pages with no conditions at all. Choose this when the records are out of copyright or the donor has given them away; it is the usual answer for old public records.' },
  { id: 'CC-BY-4.0', label: 'CC BY 4.0', hint: 'Credit the source',
    why: 'Anyone may reuse the pages, including commercially, as long as they say where they came from. Choose this when the archive or the donor wants to be credited.' },
  { id: 'CC-BY-SA-4.0', label: 'CC BY-SA 4.0', hint: 'Credit, and share alike',
    why: 'Credit the source, and anything built from the pages has to carry the same licence. Choose this when the collection should stay open for good.' },
  { id: 'No known copyright', label: 'No known copyright', hint: 'Rights status not established',
    why: 'Not a licence: it says nobody could establish who holds the rights — an orphan work, or paperwork that never arrived. Readers may still need permission before publishing.' },
  { id: 'In copyright - not published', label: 'In copyright — not published', hint: 'Reading-room use only',
    why: 'The material is still in copyright and this copy is for reading-room use. It is marked that way in the CSV so nobody publishes it by accident.' },
];
const RIGHTS_DEFAULT = 'CC0-1.0';

let rightsPicked = RIGHTS_DEFAULT;
/* The five start visible so nobody has to open anything to see the choice; picking one is
   what closes them again. */
let rightsOpen = true;

function renderRights() {
  const box = $('#col-rights');
  if (!box || box.dataset.ready) return;
  box.innerHTML = RIGHTS.map((r) => `<button type="button" class="choice__btn" `
    + `data-rights="${escapeHtml(r.id)}" aria-pressed="false">`
    + `<strong>${escapeHtml(r.label)}</strong><span>${escapeHtml(r.hint)}</span></button>`).join('');
  box.dataset.ready = '1';
  box.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rights]');
    if (!btn) return;
    rightsPicked = btn.dataset.rights;
    paintRights(rightsPicked, { open: false });
    archive.collection = readForm();
    archive.saveSessionMeta().catch(() => {});
    log.info('rights statement set ·', rightsPicked);
  });

  const list = $('#rights-list');
  if (list) {
    list.innerHTML = RIGHTS.map((r) => `<div class="rights-item">`
      + `<strong>${escapeHtml(r.label)}</strong>`
      + `<span class="mono small dimmer">${escapeHtml(r.id)}</span>`
      + `<span>${escapeHtml(r.why)}</span></div>`).join('');
  }
}

/**
 * Show the picked statement. With `open` the five are all visible (the current one pressed);
 * otherwise the other four step aside and a line says what is chosen.
 */
function paintRights(value = rightsPicked, { open = rightsOpen } = {}) {
  renderRights();
  rightsPicked = value || RIGHTS_DEFAULT;
  rightsOpen = !!open;
  const box = $('#col-rights');
  box.classList.toggle('choice--picked', !rightsOpen);
  box.querySelectorAll('[data-rights]').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.rights === rightsPicked));
  });
  const picked = RIGHTS.find((r) => r.id === rightsPicked) || RIGHTS[0];
  const current = $('#rights-current');
  if (current) {
    current.hidden = rightsOpen;
    current.textContent = `${picked.label} — recorded with every page and in the CSV.`;
  }
  const change = $('#rights-change');
  if (change) change.hidden = rightsOpen;
}

function wireRights() {
  paintRights();
  $('#rights-help').addEventListener('click', () => $('#rights-dialog').showModal());
  $('#rights-close').addEventListener('click', () => $('#rights-dialog').close());
  $('#rights-change').addEventListener('click', () => {
    paintRights(rightsPicked, { open: true });
    const picked = [...document.querySelectorAll('#col-rights [data-rights]')]
      .find((b) => b.dataset.rights === rightsPicked);
    if (picked) picked.focus();
  });
}

function fillForm() {
  const c = archive.collection || DEFAULT_COLLECTION;
  if (c.title && c.title !== DEFAULT_COLLECTION.title) $('#col-title').value = c.title;
  $('#col-source').value = c.source || '';
  paintRights(c.rights || RIGHTS_DEFAULT, { open: true });
  $('#col-prefix').value = c.prefix || 'Doc';
  $('#opt-pii').checked = c.piiEnabled !== false;
  $('#opt-ocr').checked = !!c.ocrEnabled;
  if ($('#opt-faces')) $('#opt-faces').checked = !!c.facesEnabled;
  const vlm = c.vlm || {};
  if ($('#opt-vlm')) {
    $('#opt-vlm').checked = !!vlm.enabled;
    paintVlmFields();
  }
  $('#col-next').value = c.nextEventUrl || '';
}

function readForm() {
  return {
    title: ($('#col-title').value || '').trim() || DEFAULT_COLLECTION.title,
    source: ($('#col-source').value || '').trim(),
    rights: rightsPicked,
    prefix: (($('#col-prefix').value || 'Doc').trim().replace(/[^A-Za-z0-9_-]/g, '') || 'Doc'),
    piiEnabled: $('#opt-pii').checked,
    ocrEnabled: $('#opt-ocr').checked,
    facesEnabled: $('#opt-faces') ? $('#opt-faces').checked : false,
    vlm: {
      enabled: $('#opt-vlm') ? $('#opt-vlm').checked : false,
      model: vlmModelKey(),
    },
    nextEventUrl: ($('#col-next').value || '').trim(),
  };
}

/* The model the collection asks for; every caption and every lending job is sent with
   this key, so a laptop and this page describe with the same checkpoint. */
function vlmModelKey() {
  const key = (archive.collection.vlm || {}).model;
  return MODELS[key] ? key : DEFAULT_MODEL;
}

function vlmLabel() {
  return modelOf(vlmModelKey()).label;
}

/* Two models, one row of buttons (§5: five or fewer is a row, never a dropdown). The
   numbers are measured on the typed bed: 256M takes about 20 s a page and invents a name
   the sheet does not carry, 500M takes about two minutes and reads the printed title. */
function paintVlmChoices() {
  const box = $('#vlm-model');
  if (!box) return;
  const chosen = vlmModelKey();
  box.textContent = '';
  for (const [key, spec] of Object.entries(MODELS)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'choice__btn';
    btn.dataset.vlmModel = key;
    btn.setAttribute('aria-pressed', String(key === chosen));
    const strong = document.createElement('strong');
    strong.textContent = spec.label;
    const span = document.createElement('span');
    span.textContent = `${spec.mb} MB once, ${spec.pace} — ${spec.note}.`;
    btn.append(strong, span);
    btn.addEventListener('click', () => {
      if (key === vlmModelKey()) return;
      archive.collection = { ...archive.collection, vlm: { ...readForm().vlm, model: key } };
      archive.saveSessionMeta();
      paintVlmFields();
      if (!$('#opt-vlm') || !$('#opt-vlm').checked) return;
      /* The loaded checkpoint is not the chosen one any more; give it back so the next
         picture loads the new one from the browser's cache. */
      if (!captionsRunning) releaseCaptionModel();
      pumpCaptions().catch((e) => log.warn('caption pump failed', e && e.message));
    });
    box.append(btn);
  }
  const field = $('#vlm-model-field');
  if (field) field.hidden = !(($('#opt-vlm') || {}).checked);
}

function paintVlmFields() {
  const on = $('#opt-vlm') ? $('#opt-vlm').checked : false;
  captionModelState = on ? captionModelState : 'off';
  paintVlmChoices();
  paintCaptionLine();
}

function updateStartState() {
  const hasTitle = !!($('#col-title').value || '').trim();
  const ready = archive.writable && hasTitle;
  $('#start-session').disabled = !ready;
  $('#start-hint').textContent = !Archive.fsSupported()
    ? 'This browser cannot write to a folder — use Chrome or Edge on the desktop.'
    : !archive.writable
      ? 'Choose a save folder to enable starting.'
      : !hasTitle
        ? 'Give the collection a title so the archive is self-describing.'
        : 'Ready. Share the code with volunteers once the session opens.';
}

function paintFolder(restore) {
  if (restore && restore.state === 'granted') {
    $('#folder-status').textContent = restore.name;
    $('#folder-status').className = 'pill pill--ok';
    $('#regrant-folder').hidden = true;
  } else if (restore && restore.state === 'prompt') {
    $('#folder-status').textContent = `${restore.name} (needs permission)`;
    $('#folder-status').className = 'pill pill--warn';
    $('#regrant-folder').hidden = false;
  } else {
    $('#folder-status').textContent = 'Not selected';
    $('#folder-status').className = 'pill';
    $('#regrant-folder').hidden = true;
  }
}

function wireSetup() {
  $('#col-title').addEventListener('input', updateStartState);
  ['#col-title', '#col-source', '#col-prefix', '#opt-pii', '#opt-ocr', '#opt-faces',
    '#opt-vlm', '#col-next']
    .forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      el.addEventListener('change', () => {
        archive.collection = readForm();
        archive.saveSessionMeta();
        if (sel === '#opt-faces') {
          paintFaceLine();
          pumpFaces().catch((e) => log.warn('face pump failed', e && e.message));
        }
        if (sel === '#opt-vlm') {
          paintVlmFields();
          /* Switched off: the weights are nobody's work any more, so give them back
             instead of holding a model for a job that may be over. */
          if (!$('#opt-vlm').checked && !captionsRunning) releaseCaptionModel();
          queueCaptions()
            .then((n) => {
              if (n) log.info('queued', n, 'pictures to describe');
              return pumpCaptions();
            })
            .catch((e) => log.warn('caption pump failed', e && e.message));
        }
      });
    });

  $('#pick-folder').addEventListener('click', async () => {
    try {
      const dir = await archive.pickFolder();
      paintFolder({ state: 'granted', name: dir.name });
      updateStartState();
      toast(`Saving to “${dir.name}”`);
      if (!sessionActive) {
        await maybeAutoResume();
        paintResume().catch((e) => log.warn('resume card failed', e && e.message));
      }
    } catch (e) {
      if (e && e.name === 'AbortError') { log.info('folder pick cancelled'); return; }
      log.error('folder pick failed', e);
      toast('Could not use that folder.');
    }
  });

  $('#regrant-folder').addEventListener('click', async () => {
    const ok = await archive.regrantFolder();
    if (ok) {
      paintFolder({ state: 'granted', name: archive.dir.name });
      updateStartState();
      if (!sessionActive) {
        await maybeAutoResume();
        paintResume().catch((e) => log.warn('resume card failed', e && e.message));
      }
    } else {
      paintFolder({ state: 'prompt', name: archive.pendingHandle ? archive.pendingHandle.name : 'folder' });
      toast('Permission is still needed.');
    }
  });

  wireRights();

  $('#start-session').addEventListener('click', () => {
    startSession().catch((e) => {
      log.error('start failed', e);
      toast(e && e.message ? e.message : 'Session could not start.');
    });
  });

  $('#end-session').addEventListener('click', endSession);
  /* No copy-link button: the laptop sits untouched on the table and nobody is standing at
     it. A short link for a laptop that would rather type is a later addition. */
  wireTabs();
  /* Done on the summary ends the session for real: back to the start screen, folder untouched. */
  $('#summary-close').addEventListener('click', finishSummary);
  /* Escape on the summary is the same answer as Done: the session is over either way, and
     leaving the host on a dead dashboard is what this was written for. */
  $('#summary-dialog').addEventListener('cancel', (e) => {
    e.preventDefault();
    finishSummary();
  });
  $('#export-btn').addEventListener('click', openExport);
  $('#export-close').addEventListener('click', () => $('#export-dialog').close());
  $('#summary-export').addEventListener('click', () => {
    $('#summary-dialog').close();
    openExport();
  });
  $('#export-pdf').addEventListener('click', () => runExport('pdf'));
  $('#export-csv').addEventListener('click', () => runExport('csv'));
  $('#export-jsonl').addEventListener('click', () => runExport('jsonl'));
  $('#share-btn').addEventListener('click', shareImpact);
  $('#resume-btn').addEventListener('click', resumeFromButton);
  wireLend();
  wireShare();
  wireDestinations();
  wirePeople();
  wireReview();
  wireReviewKeys();
}

/* ------------------------------------------------------------------ *
 * destinations (backup folder + cloud adapters)
 * ------------------------------------------------------------------ */
function wireDestinations() {
  const target = destinations.get('backup');

  $('#pick-mirror').addEventListener('click', async () => {
    try {
      const dir = await target.pick(await destinations.db(), log);
      if (dir) {
        toast(`Backing up to “${dir.name}”`);
        paintDestinations();
        paintMirrorButtons();
      }
    } catch (e) {
      log.error('backup folder failed', e);
      toast('Could not use that backup folder.');
    }
  });

  $('#regrant-mirror').addEventListener('click', async () => {
    const ok = await target.regrant(log);
    if (ok) {
      paintDestinations();
      paintMirrorButtons();
    } else {
      toast('Permission is still needed for the backup folder.');
    }
  });

  $('#dest-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-retry]');
    if (!btn) return;
    const n = await destinations.retry(btn.dataset.retry);
    toast(n ? `Retrying ${n} page${n === 1 ? '' : 's'}` : 'Nothing to retry');
    paintDestinations();
  });
}

function paintMirrorButtons() {
  const target = destinations.get('backup');
  const btn = $('#regrant-mirror');
  if (!target || !btn) return;
  btn.hidden = !target.pending;
}

function paintDestinations() {
  const box = $('#dest-list');
  if (!box) return;
  box.innerHTML = destinations.targets.map((t) => {
    const c = t.counts();
    const total = t.jobs.length;
    const pill = !total ? 'pill'
      : c.failed ? 'pill pill--warn'
        : c.done === total ? 'pill pill--ok'
          : c.waiting === total ? 'pill pill--warn' : 'pill';
    const retry = c.failed
      ? `<button class="btn btn--quiet small" type="button" data-retry="${t.id}">Retry ${c.failed}</button>`
      : '';
    return `<div class="dest">
      <div class="row row--between" style="gap:8px">
        <strong>${escapeHtml(t.label)}</strong>
        <span class="${pill}">${escapeHtml(t.summary())}</span>
      </div>
      <div class="small dimmer">${escapeHtml(t.note)}</div>
      ${retry}
    </div>`;
  }).join('');
}

/* ------------------------------------------------------------------ *
 * session
 * ------------------------------------------------------------------ */
function scanUrl() {
  const u = new URL('scan.html', location.href);
  if (code) u.searchParams.set('host', code);
  return u.toString();
}

/** The printable join sheet for one job: the code the QR carries, on one letter page. */
function joinUrl(role = 'scan') {
  const u = new URL('join.html', location.href);
  if (code) u.searchParams.set('host', code);
  u.searchParams.set('role', role);
  u.searchParams.set('print', '1');
  if (archive.collection && archive.collection.title) u.searchParams.set('title', archive.collection.title);
  return u.toString();
}

/** A job's page on this laptop, carrying the session code. */
function pageUrl(page) {
  const u = new URL(page, location.href);
  if (code) u.searchParams.set('host', code);
  return u.toString();
}

/** The checking job's own address: this page and nothing else, carrying the session code. */
function checkUrl() {
  return pageUrl('check.html');
}

/**
 * The organizer hands this to somebody else. The link decides the job: a device that opens it can
 * check pages and has no way to start scanning, classifying or lending from it.
 */
function paintReviewLink() {
  const el = $('#review-link');
  const url = checkUrl();
  if (el) el.textContent = url.replace(/^https?:\/\//, '');
  const open = $('#review-open-link');
  if (open) open.href = url;
  renderQr(url, '#review-qr');
}

/**
 * The short link, as a person would type it: host + folder + `#CODE`, no scheme, no `scan.html`.
 * `index.html` turns that hash into the phone scanner (see the redirect at the top of its script),
 * so it is the shortest thing this hosting can offer without a server.
 */
function shortJoinLink() {
  const base = shortLinkBase() || `${location.host}${new URL('.', location.href).pathname}`;
  return { base, code: code || '' };
}

/* The link on the sign is the link and nothing else. The code is its own line above it, because
   the two are two things a person does: open the address, then type six characters into it
   (owner, 2026-12-02). Never append `#CODE` here again — the card would say the code twice, and
   a code in the link is not what an organizer reads out across a table. */
function paintJoinLink() {
  const el = $('#join-link');
  if (!el) return;
  el.textContent = shortJoinLink().base;
}

/** Keep the join card's two links pointing at this session, whichever way it was resumed. */
function paintJoinLinks() {
  paintJoinLink();
  const scan = $('#open-scan');
  if (scan) scan.href = scanUrl();
  const bulk = $('#open-bulk');
  if (bulk) bulk.href = pageUrl('bulk.html');
  const check = $('#open-check');
  if (check) check.href = pageUrl('check.html');
}

/* ------------------------------------------------------------------ *
 * cast — the same session on a big screen
 *
 * A second window (cast.html) shows the code, the counts and the leaderboard.
 * It gets a small snapshot over a same-origin BroadcastChannel once a second
 * while it is open; it never reads the folder, so it can never hold a page or a
 * write back. Docs are counted from the archive, so the cast screen is derived
 * and cannot drift from the dashboard.
 * ------------------------------------------------------------------ */
let castWindow = null;
let castChannel = null;
let castTimer = null;
/** A real Cast/Presentation connection, when the browser found a display to send to. */
let castConnection = null;
let castRequest = null;

function castSnapshot() {
  const docs = new Set(archive.pages.map((p) => p.docId));
  return {
    t: 'snapshot',
    code: code || '',
    active: !!sessionActive,
    startedAt: startedAt || null,
    url: code ? scanUrl() : '',
    saved: archive.pages.length,
    docs: docs.size,
    repeats: dupCount(),
    candidates: candidateCount(),
    citations: citationCount(),
    volunteers: [...stationsByPeer.values()]
      .filter((s) => s.role === 'phone' && s.name)
      .sort((a, b) => (b.pages || 0) - (a.pages || 0))
      .slice(0, 8)
      .map((s) => ({ name: s.name, pages: s.pages || 0, state: s.state || 'live' })),
    recent: archive.pages.slice(-6).reverse()
      .map((p) => ({ docId: p.docId, seq: p.seq })),
  };
}

function castChannelRef() {
  if (castChannel) return castChannel;
  if (typeof BroadcastChannel !== 'function') return null;
  castChannel = new BroadcastChannel('scanblitz-cast');
  castChannel.addEventListener('message', (e) => {
    if ((e.data || {}).t === 'hello') postCast();
  });
  return castChannel;
}

/**
 * Push the snapshot down every cast route that is open.
 *
 * BroadcastChannel reaches a second window of this browser. It does *not* reach a
 * presentation display — that page is running on the other device — so the same snapshot also
 * goes as JSON over the `PresentationConnection`. Whichever is alive gets it; both is fine.
 */
function postCast() {
  const snap = castSnapshot();
  const ch = castChannelRef();
  if (ch) {
    try { ch.postMessage(snap); } catch (e) { log.warn('cast post failed', e && e.message); }
  }
  if (castConnection && (castConnection.state === 'connected' || castConnection.state === 'connecting')) {
    try { castConnection.send(JSON.stringify(snap)); } catch (e) { log.warn('cast send failed', e && e.message); }
  }
}

function castUrl() {
  return new URL('cast.html', location.href).href;
}

/**
 * The browser's own cast picker ("Cast to", a second display, a Chromecast).
 *
 * Pressing Cast has to *ask for a display*, not just open a window: the laptop is on a table
 * with a TV across the room, and a popup on the laptop's own screen is not that. So the button
 * makes a `PresentationRequest` and lets the browser show the picker. The request is also set
 * as `navigator.presentation.defaultRequest`, which is what puts this page in the browser's
 * Cast menu, so the same screen can be sent from there as well.
 *
 * The popup stays as the fallback: a laptop with no cast device (or a browser without the
 * Presentation API) still gets the big-screen window, and a cancelled picker just cancels.
 */
function ensurePresentationRequest() {
  if (castRequest) return castRequest;
  if (typeof window.PresentationRequest !== 'function' || !navigator.presentation) return null;
  try {
    castRequest = new window.PresentationRequest([castUrl()]);
    castRequest.onconnectionavailable = (e) => attachCastConnection(e.connection);
    /* Offered by the browser's own Cast menu from now on. */
    navigator.presentation.defaultRequest = castRequest;
    return castRequest;
  } catch (e) {
    log.warn('presentation request unavailable', e && e.message);
    castRequest = null;
    return null;
  }
}

function attachCastConnection(conn) {
  if (!conn) return;
  castConnection = conn;
  log.ok('casting to a display');
  const drop = () => {
    if (castConnection === conn) castConnection = null;
  };
  conn.addEventListener('close', drop);
  conn.addEventListener('terminate', drop);
  sendCastLoop();
  postCast();
}

function sendCastLoop() {
  if (castTimer) return;
  castTimer = setInterval(() => {
    const live = (castWindow && !castWindow.closed) || (castConnection && castConnection.state === 'connected');
    if (!live) {
      clearInterval(castTimer);
      castTimer = null;
      if (castWindow && castWindow.closed) {
        castWindow = null;
        log.info('cast window closed');
      }
      return;
    }
    postCast();
  }, 1000);
}

function openCastWindow() {
  if (!castChannelRef()) { toast('This browser cannot cast to a second window.', 5000); return; }
  if (castWindow && !castWindow.closed) { castWindow.focus(); postCast(); return; }
  castWindow = window.open(castUrl(), 'scanblitz-cast', 'popup,width=1280,height=860');
  if (!castWindow) {
    toast('The cast window was blocked. Allow pop-ups for this page, then press Cast again.', 7000);
    return;
  }
  log.ok('cast window opened');
  postCast();
  sendCastLoop();
}

function wireCast() {
  const btn = $('#cast-open');
  if (!btn) return;
  /* Set up the request while the page is idle so the browser's own Cast menu can offer this
     screen even if the button is never pressed. */
  ensurePresentationRequest();
  btn.addEventListener('click', () => {
    if (castConnection && castConnection.state === 'connected') {
      toast('Already casting to a display.', 4000);
      return;
    }
    const req = ensurePresentationRequest();
    if (!req) { openCastWindow(); return; }
    let settled = false;
    req.start().then((conn) => {
      settled = true;
      attachCastConnection(conn);
    }).catch((err) => {
      if (settled) return;
      const name = (err && err.name) || '';
      log.info('cast picker returned', name || err);
      if (name === 'AbortError') {
        /* The picker was opened and dismissed: that is a no, not a failure. */
        toast('Cast cancelled.', 4000);
        return;
      }
      if (name === 'NotFoundError' || name === 'NotSupportedError') {
        toast('No cast display found — opening the big screen in a window instead.', 6000);
      } else {
        log.warn('cast picker failed; using a window', name, err && err.message);
      }
      openCastWindow();
    });
  });
  window.addEventListener('beforeunload', () => {
    if (castChannel) { try { castChannel.close(); } catch { /* going away */ } }
  });
}

function renderQr(url, sel = '#qr-box') {
  const box = $(sel);
  if (!box) return;
  box.textContent = '';
  const qrLib = window.qrcode;
  if (typeof qrLib !== 'function') {
    log.warn('qr library unavailable; showing link only');
    return;
  }
  try {
    const qr = qrLib(0, 'M');
    qr.addData(url);
    qr.make();
    box.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 1 });
  } catch (e) {
    log.warn('qr render failed', e);
  }
}

/**
 * The live dashboard's two views. The page images used to sit on the live screen and were
 * the first thing to fill it; they live behind their own tab now, so the join code and the
 * rankings stay the whole story of the screen a table of volunteers is looking at.
 */
function wireTabs() {
  const tabs = [...document.querySelectorAll('#live [role="tab"]')];
  if (!tabs.length) return;
  const select = (tab) => {
    for (const other of tabs) {
      const on = other === tab;
      other.setAttribute('aria-selected', on ? 'true' : 'false');
      other.tabIndex = on ? 0 : -1;
      const pane = document.getElementById(other.getAttribute('aria-controls'));
      if (pane) pane.hidden = !on;
    }
    tab.focus({ preventScroll: true });
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      select(next);
    });
  });
}

/* ------------------------------------------------------------------ *
 * the code in the address bar
 * ------------------------------------------------------------------ *
 * `host.html?code=ABC234` says which session this laptop is. A refresh then knows the code
 * before IndexedDB has even been read, and `openPeer` can wait for the previous page to let go
 * of `sb-ABC234` instead of minting a new one and making the room rescan. Written with
 * `replaceState`, so the browser's back button never walks through a session's codes.
 */
const URL_CODE_KEY = 'code';
const CODE_SHAPE = /^[2-9A-HJ-NP-Z]{6}$/;

function urlCode() {
  try {
    const raw = (new URL(location.href).searchParams.get(URL_CODE_KEY) || '').toUpperCase();
    return CODE_SHAPE.test(raw) ? raw : '';
  } catch {
    return '';
  }
}

function setUrlCode(next) {
  try {
    const url = new URL(location.href);
    if (next) url.searchParams.set(URL_CODE_KEY, next);
    else url.searchParams.delete(URL_CODE_KEY);
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  } catch (e) {
    log.warn('could not put the code in the address bar', e && e.message);
  }
}

async function startSession(opts = {}) {
  const resume = !!opts.resume;
  archive.collection = readForm();
  if (!archive.writable) throw new Error('Choose a save folder first.');
  await archive.saveSessionMeta();

  $('#start-session').disabled = true;
  $('#start-session').textContent = resume ? 'Reopening session…' : 'Opening session…';

  /* A resumed session keeps its old code, so `sb-CODE` is the same PeerJS id and every
     phone that is already retrying finds this laptop again on its own. */
  /* Prefer, in order: the code of the session being resumed, a code handed in, the code in
     the address bar, then a fresh one. Holding a code that is still held by the page this
     one replaced is what makes a refresh invisible to the room. */
  const fromUrl = opts.code || urlCode();
  const wanted = resume && runState && runState.code ? runState.code : (fromUrl || randomCode());
  const res = await openPeer({ code: wanted, log, holdCode: !!(resume || fromUrl) });
  peer = res.peer;
  code = res.code;
  if (resume && wanted !== code) {
    log.warn('old code was unavailable; phones need the new one', code);
    toast(`The old code was busy — this session is now ${code}. Show the new QR.`, 7000);
  }

  peer.on('connection', onConnection);
  peer.on('disconnected', () => {
    log.warn('peer signalling disconnected, retrying');
    try { peer.reconnect(); } catch { /* destroyed */ }
  });
  peer.on('error', (e) => log.error('peer error', e && e.type ? e.type : e));

  sessionActive = true;
  /* The host laptop sits on a table for hours: its screen going to sleep is the party stopping. */
  hostWake.start();
  trendStart();
  startedAt = resume && runState && runState.startedAt ? runState.startedAt : Date.now();
  runState = { code, startedAt, active: true, endedAt: null };
  await archive.saveRunState(runState);

  $('#setup').hidden = true;
  $('#live').hidden = false;
  $('#end-session').hidden = false;
  const pill = $('#code-pill');
  pill.hidden = false;
  $('#code-pill-text').textContent = code;
  $('#join-code').textContent = code;
  renderQr(scanUrl());
  paintJoinLinks();

  paintStats();
  paintGallery();
  paintLeaderboard();
  startElapsed();

  setUrlCode(code);
  /* The worklog goes into the folder at the moment a session starts, so a laptop that dies
     mid-party leaves behind something that says which code it was and what was still owed. */
  archive.setSessionActive(true, code);
  if (archive.collection.ocrEnabled) {
    ensureReader().then(() => pumpOcr()).catch(() => { /* the card says why */ });
  } else {
    paintOcrLine();
  }

  if (resume) {
    const waiting = archive.pages.filter((p) => p.ocrStatus === 'pending').length;
    log.ok('session resumed', code, '·', archive.pages.length, 'pages ·', waiting, 'still to read');
  }
  log.ok('session live', 'code', code);
}

/**
 * A refresh, a crash, a closed lid: if the last session was still live, reopen it with the
 * same code so phones reconnect by themselves. The archive, the reading queue and the
 * destination queues are all in IndexedDB, so the pages are back before this runs.
 */
async function maybeAutoResume() {
  if (!runState || !runState.active) return false;

  if (!archive.writable) {
    /* The folder handle is remembered but its permission is not — resume waits for the tap. */
    $('#start-hint').textContent = archive.pendingHandle
      ? 'Click “Re-allow folder” and the last session picks itself back up.'
      : 'Choose the save folder again to pick the last session back up.';
    log.info('resume is waiting on folder permission');
    return false;
  }

  const waiting = archive.pages.filter((p) => p.ocrStatus === 'pending').length;
  try {
    await startSession({ resume: true });
    destinations.pumpAll();
    toast(`Session resumed — ${code}. Phones rejoin on their own.`, 4500);
    log.ok('auto-resumed with', waiting, 'pages still waiting for text');
    return true;
  } catch (e) {
    log.error('auto-resume failed', e);
    $('#start-session').disabled = false;
    $('#start-session').textContent = 'Start session';
    $('#start-hint').textContent = 'The last session could not reopen. Check the network, then start it again.';
    return false;
  }
}

function startElapsed() {
  clearInterval(elapsedTimer);
  const tick = () => {
    if (!startedAt) return;
    const s = Math.floor((Date.now() - startedAt) / 1000);
    const m = Math.floor(s / 60);
    $('#elapsed-pill').textContent = `${m}:${String(s % 60).padStart(2, '0')}`;
    /* A lending computer must be able to tell a Host that is alive from one that vanished
       without closing the link, and only this tab can prove it is still here: ping every station
       that runs models. `lend.js` and `worker.js` stop a long description after 20 s of silence.
       Phones have their own heartbeat, and a setup laptop sends them nothing to run. */
    for (const st of stationsByPeer.values()) {
      if (st.role !== 'worker' || st.mode === 'review') continue;
      if (!st.conn || !st.conn.open) continue;
      try { st.conn.send({ t: 'ping', at: Date.now() }); } catch { /* close will follow */ }
    }
  };
  tick();
  elapsedTimer = setInterval(tick, 5000);
}

/* ------------------------------------------------------------------ *
 * peer connections
 * ------------------------------------------------------------------ */
function stationFor(conn) {
  let st = stationsByPeer.get(conn.peer);
  if (!st) {
    st = {
      id: `st-${stationsByPeer.size + 1}`,
      peerId: conn.peer,
      conn,
      name: null,
      role: 'phone',
      docId: null,
      seq: 0,
      pages: 0,
      pending: 0,
      state: 'live',
      connectedAt: Date.now(),
      lastSeen: Date.now(),
    };
    stationsByPeer.set(conn.peer, st);
  }
  st.conn = conn;
  st.state = 'live';
  st.lastSeen = Date.now();
  return st;
}

function onConnection(conn) {
  const sink = new BufferSink(log);
  conn._sink = sink;
  log.info('incoming connection', conn.peer);

  conn.on('open', () => {
    log.ok('peer open', conn.peer);
  });

  conn.on('data', (data) => {
    try {
      /* Binary transfers go through the sink; only control frames touch the switch. */
      sink.push(data, (meta, buffer) => {
        if (meta.kind === 'page') {
          pageCommits = pageCommits
            .then(() => commitPage(conn, meta, buffer))
            .catch((e) => log.error('commit failed', e));
        }
      });
      if (isControlFrame(data) && data.t !== 'bin-begin' && data.t !== 'bin-end') {
        handleData(conn, data);
      }
    } catch (e) {
      log.error('message handling failed', e);
    }
  });

  conn.on('close', () => {
    const st = stationsByPeer.get(conn.peer);
    if (st) {
      st.state = 'left';
      st.pending = 0;
      log.info('peer left', st.name || conn.peer);
      paintLeaderboard();
    }
    sink.pending.clear();
    [...pendingJobs.entries()].forEach(([jobId, j]) => {
      if (j.workerPeer !== conn.peer) return;
      clearTimeout(j.timer);
      pendingJobs.delete(jobId);
      if (j.kind === 'review' && j.pageId) {
        lateVerdicts.set(jobId, { pageId: j.pageId, by: j.by, at: Date.now() });
      }
      j.reject(new Error('worker disconnected'));
    });
    /* ten minutes of grace is plenty for a phone that lost its link mid-answer */
    for (const [id, v] of lateVerdicts) {
      if (Date.now() - v.at > 600000) lateVerdicts.delete(id);
    }
  });

  conn.on('error', (e) => log.error('peer error', conn.peer, e && e.message ? e.message : e));
}

function handleData(conn, data) {
  if (!data || typeof data !== 'object') return;

  const st = stationFor(conn);
  st.lastSeen = Date.now();

  switch (data.t) {
    case 'name': {
      /* The volunteer typed a name after joining. Rename the station in place: answering this
         with a fresh `hello` would mint a new document and a new station, and the pages already
         scanned would stay on the one nobody is looking at. */
      const said = typeof data.name === 'string'
        ? data.name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 24)
        : '';
      if (!said || said === st.name) break;
      st.name = said;
      log.info('station renamed', st.id, said);
      paintLeaderboard();
      break;
    }

    case 'hello': {
      st.role = data.role === 'worker' ? 'worker' : 'phone';
      /* A volunteer can type their own name now, so this arrives as text from outside: strip
         control characters, collapse runs of space, cap the length, and fall back to the
         host-assigned name when nothing usable was given. */
      const said = typeof data.name === 'string'
        ? data.name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 24)
        : '';
      st.name = said || assignedName(st);
      if (st.role === 'worker') {
        /* What that laptop asked to do: read pages, or put them in front of a person. */
        st.mode = data.mode === 'review' ? 'review' : 'ocr';
        /* Describing is announced separately (`capable`) once the model is actually loaded. */
        st.captionState = 'off';
        log.ok('worker laptop joined', st.name, 'for', st.mode);
        conn.send({ t: 'welcome', stationId: st.id, name: st.name, role: 'worker', mode: st.mode });
        paintLeaderboard();
        paintOcrLine();
        paintAuditLine();
        if (st.mode === 'review') pumpReview().catch((e) => log.warn('review pump failed', e && e.message));
        break;
      }
      st.docId = mintDocId(data.resumeDocId);
      st.seq = 0;
      conn.send({
        t: 'welcome',
        stationId: st.id,
        name: st.name,
        role: 'phone',
        docId: st.docId,
        seq: 0,
        ocrEnabled: !!archive.collection.ocrEnabled,
        piiEnabled: !!archive.collection.piiEnabled,
        collectionTitle: archive.collection.title,
        nextEventUrl: archive.collection.nextEventUrl || '',
      });
      log.ok('phone joined', st.name, 'as', st.id, '->', st.docId);
      paintLeaderboard();
      break;
    }

    case 'capable': {
      /* A lending laptop telling us what it can do beyond reading: today, describing pictures.
         Only `ready` is dispatched to, because a laptop still downloading the model would put the
         queue behind somebody's connection. */
      if (st.role === 'worker') {
        st.captionState = data.caption === 'ready' || data.caption === 'loading' || data.caption === 'failed'
          ? data.caption : 'off';
        log.info('laptop capability', st.name, 'describing:', st.captionState);
        paintCaptionLine();
        paintOcrLine();
        if (st.captionState === 'ready') pumpCaptions().catch((e) => log.warn('caption pump failed', e && e.message));
      }
      break;
    }

    case 'new-doc': {
      st.docId = mintDocId(null);
      st.seq = 0;
      conn.send({ t: 'doc', docId: st.docId, seq: 0 });
      log.info('document minted', st.docId, 'for', st.name);
      paintStats();
      break;
    }

    case 'queue': {
      st.pending = Number(data.pending) || 0;
      paintLeaderboard();
      break;
    }

    case 'bye': {
      st.state = 'left';
      log.info('volunteer finished', st.name, st.pages, 'pages');
      paintLeaderboard();
      break;
    }

    case 'result': {
      const job = pendingJobs.get(data.jobId);
      if (!job) { log.warn('result for unknown job', data.jobId); break; }
      clearTimeout(job.timer);
      pendingJobs.delete(data.jobId);
      if (job.kind === 'caption') {
        job.resolve({ caption: String(data.caption || '') });
        break;
      }
      job.resolve({
        text: String(data.text || ''),
        confidence: Number(data.confidence) || 0,
        lines: Array.isArray(data.lines) ? data.lines : [],
        blurPx: data.blurPx === undefined ? null : Number(data.blurPx),
      });
      break;
    }

    case 'verdict': {
      const job = pendingJobs.get(data.jobId);
      if (!job) {
        /* The link dropped while this page was on someone's screen; their answer arrived
           after the pump had already moved on. It is still a person's answer. */
        const late = lateVerdicts.get(data.jobId);
        if (late) {
          lateVerdicts.delete(data.jobId);
          log.info('late answer applied', late.pageId, 'from', late.by || 'a laptop');
          applyAudit(late.pageId, data, late.by)
            .then(() => paintAuditLine())
            .catch((e) => log.warn('late answer failed to write', e && e.message));
          break;
        }
        log.warn('verdict for unknown job', data.jobId);
        break;
      }
      clearTimeout(job.timer);
      pendingJobs.delete(data.jobId);
      job.resolve({
        material: data.material || '',
        checked: !!data.checked,
        skip: !!data.skip,
      });
      break;
    }

    case 'worker': {
      /* A laptop can switch from reading to checking mid-session; say which one it is now. */
      st.role = 'worker';
      st.mode = data.mode === 'review' ? 'review' : 'ocr';
      log.info('worker switched to', st.mode, st.name);
      paintOcrLine();
      paintAuditLine();
      if (st.mode === 'review') pumpReview().catch((e) => log.warn('review pump failed', e && e.message));
      break;
    }

    case 'ping':
      conn.send({ t: 'pong', at: data.at });
      break;

    default:
      log.debug('unhandled message', data.t);
  }
}

function assignedName(st) {
  const n = st.id.replace('st-', '');
  return `Volunteer-${String(n).padStart(2, '0')}`;
}

function mintDocId(resume) {
  if (resume && typeof resume === 'string' && archive.pages.some((p) => p.docId === resume)) {
    return resume;
  }
  return archive.nextDocId();
}

/* ------------------------------------------------------------------ *
 * page commit — ack only after the bytes are on disk
 * ------------------------------------------------------------------ */
async function commitPage(conn, meta, buffer) {
  const st = stationsByPeer.get(conn.peer) || stationFor(conn);
  /* A page can arrive before the phone's `hello` frame; without a name the leaderboard
     sort used to throw on null and take the whole commit down with it. */
  if (!st.name) st.name = assignedName(st);

  const pageId = meta.id;
  const blob = new Blob([buffer], { type: 'image/jpeg' });
  let thumb = null;
  let rec = null;

  try {
    const seq = typeof meta.seq === 'number' ? meta.seq : st.seq + 1;
    const sha = await blobHash(blob).catch(() => null);

    /* The same capture arriving twice — a lost ack re-sent, a queue flushed after a
       reconnect. The bytes are identical, so this is exact. Re-shots of the same page are
       caught later, on the text, once the page has been read. */
    const repeatOf = findExactDuplicate(archive.pages, sha);
    if (repeatOf) {
      const dup = await archive.addDuplicate({
        pageId,
        docId: repeatOf.docId,
        seq,
        blob,
        stationId: st.id,
        volunteerName: st.name,
        capturedAt: meta.capturedAt,
      }, repeatOf);
      st.dups = (st.dups || 0) + 1;
      conn.send({ t: 'ack', pageId, duplicate: true, of: repeatOf.pageId, path: dup.relativePath });
      log.info('repeat page kept aside', pageId, 'repeats', repeatOf.pageId);
      try { paintStats(); paintGallery(); paintLeaderboard(); } catch { /* presentation only */ }
      return;
    }

    /* Cut the frame down to the sheet. A table edge, a hand and a dark tabletop are not
       part of the page, and they were most of what the pixel pass used to measure — the bed
       read 0.55–1.00 ink on sheets that are 2–15% ink. The cropped image becomes the page;
       the frame as received is kept beside it (`_orig`) so a bad box costs a file, never a
       page. `sha` stays the digest of what the phone sent, so a re-sent capture still
       matches itself exactly. */
    let stored = blob;
    let crop = null;
    try {
      crop = await findPageBox(blob);
      const cut = crop ? await cropToBox(blob, crop) : null;
      if (cut && cut.size > 4096) stored = cut;
      else crop = null;
    } catch (e) {
      crop = null;
      stored = blob;
      log.warn('auto-crop skipped', pageId, e && e.message);
    }
    if (crop) log.info('cropped the frame to the sheet', pageId, Math.round(crop.removed * 100) + '%');

    thumb = await makeThumb(stored).catch(() => null);

    /* What kind of sheet is it? Two pixel counts, done once, before anything else looks at
       the page. Art, maps and blueprints never get past here otherwise. */
    const look = await classifyPage(stored).catch(() => null);

    rec = await archive.addPage({
      pageId,
      docId: meta.docId || st.docId || archive.nextDocId(),
      seq,
      blob: stored,
      original: crop ? blob : null,
      crop,
      thumb,
      sha,
      ...(look || {}),
      captionStatus: look && look.material === 'graphic' && archive.collection.vlm.enabled
        ? 'pending'
        : 'off',
      stationId: st.id,
      volunteerName: st.name || assignedName(st),
      capturedAt: meta.capturedAt,
      quality: meta.quality || null,
    });

    st.seq = Math.max(st.seq, rec.seq);
    st.pages++;
    st.lastSeen = Date.now();
    st.pending = Math.max(0, st.pending - 1);

    /* Copies to the other destinations queue behind the disk write and never hold the
       ack: the page is safe the moment the save folder has it. */
    destinations.enqueue(rec);

    /* The ack means "safely on disk". The phone keeps its copy until it sees this. */
    conn.send({ t: 'ack', pageId, docId: rec.docId, seq: rec.seq, path: rec.relativePath });
  } catch (e) {
    log.error('page write failed', pageId, e);
    try {
      conn.send({ t: 'nack', pageId, reason: String((e && e.message) || e) });
    } catch { /* peer gone; phone keeps its IndexedDB copy */ }
    toast('A page failed to save. It stays queued on the phone.');
    return;
  }

  /* Presentation only from here. A UI error must never turn a saved page into a nack,
     because that makes the phone re-upload a page that is already on disk. */
  try {
    if (thumb) {
      rec._thumb = thumb;
      thumbUrls.set(rec.pageId, URL.createObjectURL(thumb));
    }
    paintStats();
    paintGallery();
    paintLeaderboard();
    if (archive.collection.ocrEnabled) enqueueOcr();
    if (archive.collection.facesEnabled) pumpFaces().catch((err) => log.warn('face pump failed', err && err.message));
    if (archive.collection.vlm.enabled) pumpCaptions().catch((err) => log.warn('caption pump failed', err && err.message));
  } catch (e) {
    log.error('post-save UI failed', pageId, e);
    if (archive.collection.ocrEnabled) { try { enqueueOcr(); } catch { /* logged above */ } }
    if (archive.collection.facesEnabled) { pumpFaces().catch(() => {}); }
  }
}

/* ------------------------------------------------------------------ *
 * ocr
 * ------------------------------------------------------------------ */
/* The archive record's `ocrStatus` is the single source of truth for what still needs
   reading. A side queue can lose a page — it did, twice, on 2026-12-01: the page stayed
   `pending` while the queue looked empty and the engine sat idle. Re-deriving the work from
   the archive makes that impossible, and a slow watchdog catches anything that slips
   through anyway. */
function pendingOcr() {
  return archive.pages.filter((p) => p.ocrStatus === 'pending');
}

function enqueueOcr() {
  log.debug('ocr sweep requested', pendingOcr().length, 'pending');
  paintOcrLine();
  pumpOcr();
  if (archive.collection.facesEnabled) {
    pumpFaces().catch((e) => log.warn('face pump failed', e && e.message));
  }
}

let ocrWatchdog = null;
function scheduleOcrWatchdog() {
  clearTimeout(ocrWatchdog);
  ocrWatchdog = null;
  if (!archive.collection.ocrEnabled || !pendingOcr().length) return;
  ocrWatchdog = setTimeout(() => {
    ocrWatchdog = null;
    pumpOcr().catch((e) => log.warn('ocr watchdog pass failed', e && e.message));
  }, 15000);
}

/* ------------------------------------------------------------------ *
 * faces — detection only, and only when the job asked for it
 *
 * Same shape as the OCR pump: work is derived from the archive (`faceStatus`), so a reload
 * mid-sweep costs nothing and a side queue cannot lose a page. Runs after the ack, one page
 * at a time, and only on pages that look like photographs — a typed document is not a
 * portrait and running a detector on 40,000 words of deed is wasted heat.
 * ------------------------------------------------------------------ */
let facesRunning = false;
let faceEngineState = 'off';

function pendingFaces() {
  if (!archive.collection.facesEnabled) return [];
  return archive.pages.filter((p) => {
    if (p.repeatOf) return false;
    if (p.faceStatus === 'done' || p.faceStatus === 'skipped' || p.faceStatus === 'error') return false;
    return photoLike(p);
  });
}

function faceCount() {
  return archive.pages.reduce((a, p) => a + (p.faces || []).length, 0);
}

function paintFaceLine() {
  const el = $('#faces-line');
  if (!el) return;
  /* The card is already dense; a job that does not look for faces does not need a line
     saying so, and every line here costs the session its place above the fold. */
  if (!archive.collection.facesEnabled) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  el.hidden = false;
  const st = { off: 'ready when a photo arrives', loading: 'loading model…', ready: 'ready', error: 'model failed to load' }[faceEngineState] || 'ready';
  const queued = pendingFaces().length;
  el.textContent = `Faces: ${st} · ${faceCount()} found · ${archive.persons.length} person${archive.persons.length === 1 ? '' : 's'}`
    + `${queued ? ` · ${queued} to check` : ''}`;
}

async function pumpFaces() {
  if (facesRunning || !archive.collection.facesEnabled) return;
  if (!archive.dir) return;                       // no folder yet: nothing to read, try later
  if (!pendingFaces().length) { paintFaceLine(); return; }
  facesRunning = true;
  try {
    for (;;) {
      const rec = pendingFaces()[0];
      if (!rec) break;
      const blob = await pageBlob(archive, rec).catch(() => null);
      if (!blob) {
        if (!archive.dir) break;                   // folder lost mid-sweep: stop, do not guess
        await archive.setFaces(rec.pageId, [], 'skipped');
        continue;
      }
      try {
        if (faceEngineState !== 'ready') { faceEngineState = 'loading'; paintFaceLine(); }
        const res = await detectFaces(blob, { prefix: `${rec.pageId}-f` });
        faceEngineState = 'ready';
        await archive.setFaces(rec.pageId, res.faces, 'done');
        if (res.faces.length) log.info('faces found', rec.pageId, res.faces.length);
      } catch (e) {
        faceEngineState = 'error';
        log.warn('face detection failed', rec.pageId, e && e.message ? e.message : e);
        await archive.setFaces(rec.pageId, [], 'error');
      }
      paintFaceLine();
      paintGallery();
      await new Promise((r) => setTimeout(r, 0));   // let the UI breathe between pages
    }
  } finally {
    facesRunning = false;
    paintFaceLine();
  }
}

/* ------------------------------------------------------------------ *
 * people — naming a detected face is the relationship being saved
 * ------------------------------------------------------------------ */
let pendingFace = null;

function openPersonDialog(pageId, faceId) {
  const page = archive.pages.find((p) => p.pageId === pageId);
  const face = page && (page.faces || []).find((f) => f.faceId === faceId);
  if (!face) return;
  pendingFace = { pageId, faceId };
  $('#person-hint').textContent = `On ${page.docId} page ${page.seq}. Pick someone already in this archive, or type a new name.`;
  $('#person-list').innerHTML = archive.persons.length
    ? archive.persons.map((x) => `<button type="button" class="btn" data-pick="${escapeHtml(x.personId)}">`
        + `${escapeHtml(x.name)} <span class="small dimmer">${archive.pagesWithPerson(x.personId).length} photo${archive.pagesWithPerson(x.personId).length === 1 ? '' : 's'}</span></button>`).join('')
    : '<p class="small dimmer">Nobody yet — type a name below and this face starts the record.</p>';
  $('#person-name').value = '';
  $('#person-dialog').showModal();
  setTimeout(() => $('#person-name').focus(), 30);
}

async function applyPerson(personId) {
  if (!pendingFace) return;
  const target = pendingFace;
  await archive.linkFace(target.pageId, target.faceId, personId);
  log.info('face linked', target.faceId, 'to', personId);
  pendingFace = null;
  const dlg = $('#person-dialog');
  if (dlg && dlg.open) dlg.close();
  paintGallery();
  paintFaceLine();
}

function wirePeople() {
  const dlg = $('#person-dialog');
  if (!dlg) return;
  $('#person-cancel').addEventListener('click', () => { pendingFace = null; dlg.close(); });
  $('#person-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick]');
    if (btn) applyPerson(btn.dataset.pick).catch((err) => log.warn('link failed', err));
  });
  $('#person-save').addEventListener('click', async () => {
    const name = ($('#person-name').value || '').trim();
    if (!name) { $('#person-name').focus(); return; }
    const person = await archive.addPerson(name);
    await applyPerson(person.personId);
  });
  $('#person-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('#person-save').click(); }
  });
}

/* ------------------------------------------------------------------ *
 * describing the pictures — a local vision model writes the text OCR cannot
 *
 * Same shape as the OCR and face pumps: work derived from `captionStatus` on the archive,
 * after the ack, one page at a time — on a lending laptop when one has the model loaded, on the
 * host otherwise. Only `material === 'graphic'`
 * pages are sent, because a text page already has its words. Off until the organizer
 * switches it on and names a model; a CORS refusal from a local endpoint is reported as
 * what it is rather than retried into a wall.
 * ------------------------------------------------------------------ */
let captionsRunning = false;
/* off | loading | ready | error — the model lives in this page, so its state does too */
let captionModelState = 'off';
/* The page the worker is on now, so the line names it instead of sitting still for 20 s. */
let captionCurrent = null;
let captionProgress = '';
let captionLoading = null;

function pendingCaptions() {
  const vlm = archive.collection.vlm || {};
  if (!vlm.enabled) return [];
  return archive.pages.filter((p) => !p.repeatOf && p.captionStatus === 'pending');
}

/** Load SmolVLM into this page once; the weights come down once and stay cached. */
function ensureCaptionModel() {
  if (captionModelState === 'ready') return Promise.resolve();
  if (captionLoading) return captionLoading;
  captionModelState = 'loading';
  captionProgress = '';
  paintCaptionLine();
  captionLoading = loadModel((p) => {
    captionProgress = p && p.pct != null
      ? `${p.pct}% of ${Math.max(1, Math.round(p.mb))} MB`
      : '';
    paintCaptionLine();
  }, vlmModelKey()).then(() => {
    captionModelState = 'ready';
    captionProgress = '';
    paintCaptionLine();
  }).catch((e) => {
    captionModelState = 'error';
    captionProgress = '';
    captionLoading = null;
    paintCaptionLine();
    throw e;
  });
  return captionLoading;
}

/**
 * Give the model's ~300 MB back once nothing is left to describe.
 *
 * A host laptop finishes a pile of pictures and then sits on the dashboard for the rest of the
 * party: the weights and their context are an abandoned process nobody is waiting on. The next
 * picture loads it again from the browser's cache, so the queue only pays for this once.
 */
function releaseCaptionModel() {
  unloadCaptionModel();
  captionModelState = 'off';
  captionProgress = '';
  captionLoading = null;
  paintCaptionLine();
}

function captionCount() {
  return archive.pages.filter((p) => p.caption).length;
}

function paintCaptionLine() {
  const el = $('#caption-line');
  if (!el) return;
  const vlm = archive.collection.vlm || {};
  if (!vlm.enabled) { el.textContent = 'Describing pictures is off for this job.'; return; }
  const queued = pendingCaptions().length;
  const failed = archive.pages.filter((p) => p.captionStatus === 'error').length;
  const label = vlmLabel();
  const helper = nextCaptionWorker();
  const where = helper
    ? `${label} on ${helper.name}`
    : captionModelState === 'loading'
      ? `loading ${label}${captionProgress ? ` · ${captionProgress}` : ''}`
      : captionModelState === 'error'
        ? `${label} failed to start`
        : label;
  const at = captionCurrent ? ` · on ${captionCurrent.docId} p${captionCurrent.seq}` : '';
  /* A page named as "on …" while nothing is running is a claim about work that is
     not happening: without a save folder the pump parks, so the line says that. */
  const parked = queued && !archive.dir ? ' · choose a save folder' : '';
  el.textContent = `Describing pictures: ${captionCount()} done${queued ? ` · ${queued} queued` : ''}`
    + `${failed ? ` · ${failed} failed` : ''}${parked}${at} · ${where}`;
}

/** Mark every graphic sheet without a description, e.g. when the switch is turned on late. */
async function queueCaptions() {
  const vlm = archive.collection.vlm || {};
  if (!vlm.enabled) return 0;
  let n = 0;
  for (const p of archive.pages) {
    if (p.repeatOf || p.material !== 'graphic' || p.caption) continue;
    if (p.captionStatus === 'done' || p.captionStatus === 'error') continue;
    await archive.updatePage(p.pageId, { captionStatus: 'pending' });
    n++;
  }
  return n;
}

async function pumpCaptions() {
  const vlm = archive.collection.vlm || {};
  if (captionsRunning || !vlm.enabled) return;
  if (!archive.dir) return;
  if (!pendingCaptions().length) { paintCaptionLine(); return; }
  captionsRunning = true;
  try {
    /* A lending laptop that has the model loaded describes the pages instead of this one. This is
       the single most expensive thing the Host does, and the organizer's laptop is the one that has
       to stay responsive enough to keep writing pages and acking phones. */
    try {
      if (!nextCaptionWorker()) await ensureCaptionModel();
    } catch (e) {
      /* No model, no description — say so on each page instead of retrying forever. */
      log.warn('caption model unavailable', e && e.message);
      for (const p of pendingCaptions()) {
        await archive.updatePage(p.pageId, { captionStatus: 'error' });
      }
      paintCaptionLine();
      paintGallery();
      return;
    }
    for (;;) {
      const rec = pendingCaptions()[0];
      if (!rec) break;
      const blob = await pageBlob(archive, rec).catch(() => null);
      if (!blob) {
        if (!archive.dir) break;
        await archive.updatePage(rec.pageId, { captionStatus: 'skipped' });
        continue;
      }
      await archive.updatePage(rec.pageId, { captionStatus: 'running' });
      captionCurrent = rec;
      paintCaptionLine();
      const helper = nextCaptionWorker();
      const label = vlmLabel();
      const by = helper ? `${label} on ${helper.name}` : label;
      try {
        const text = helper
          ? await runCaptionOnWorker(helper, rec)
          : await captionBlob(blob, { model: vlmModelKey() });
        if (!text || !text.trim()) throw new Error('no description came back');
        await archive.updatePage(rec.pageId, {
          caption: text, captionStatus: 'done', captionBy: by,
        });
        log.info('described', rec.pageId, helper ? `on ${helper.name}` : 'here', text.slice(0, 60));
      } catch (e) {
        if (helper && /lease expired/.test(String(e && e.message))) {
          helper.state = 'left';
          log.warn('lending laptop stopped answering; out of the pool', helper.name);
        }
        await archive.updatePage(rec.pageId, { captionStatus: 'error', captionBy: by });
        log.warn('could not describe', rec.pageId, e && e.message);
      }
      captionCurrent = null;
      paintCaptionLine();
      paintGallery();
      /* Pages are big and the model is already warm: give the GPU back between pages. */
      await sleep(20);
    }
    /* The pile is described: unload rather than hold the model for a session that may be over. */
    if (!pendingCaptions().length) releaseCaptionModel();
  } finally {
    captionsRunning = false;
    captionCurrent = null;
    paintCaptionLine();
  }
}

/* A lending laptop: `role:'worker'`, mode `ocr`. reviewWorker() is the other half (below). */
function liveWorkers() {
  const out = [];
  for (const st of stationsByPeer.values()) {
    if (st.role === 'worker' && st.mode !== 'review' && st.conn && st.conn.open && st.state === 'live') out.push(st);
  }
  return out;
}

/**
 * Whose turn it is. Least recently used, so ten lending laptops share a long queue instead of one
 * doing all of it while the other nine sit warm — which is what a community lend is for.
 */
function nextWorker() {
  const live = liveWorkers();
  if (!live.length) return null;
  return live.reduce((a, b) => ((a.lastJob || 0) <= (b.lastJob || 0) ? a : b));
}

/** A laptop that asked for the manual work: it puts pages in front of a person, not a model. */
function reviewWorker() {
  for (const st of stationsByPeer.values()) {
    if (st.role === 'worker' && st.mode === 'review' && st.conn && st.conn.open && st.state === 'live') return st;
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * the Reading card — what the host laptop is doing, made visible
 * ------------------------------------------------------------------ *
 * Reported from production: nothing on the dashboard showed the host running the model or
 * parsing anything, so there was no way to tell "working through 40 pages" from "stopped".
 * This card answers, at a glance and from across the room: how many pages are read, how many
 * are still queued, which page is in the reader right now, how long the rest should take, and
 * whether the reader itself is downloading, ready, off, or broken (with the reason).
 */
function ocrCounts() {
  let done = 0;
  let error = 0;
  let pending = 0;
  for (const p of archive.pages) {
    if (p.ocrStatus === 'error') error++;
    else if (p.ocrStatus === 'done') done++;
    else pending++;
  }
  return { done, error, pending, total: archive.pages.length };
}

/** "about 2 min left", from how long the last dozen pages actually took. */
function readEta(pending) {
  if (!pending || !readTimings.length) return '';
  const avg = readTimings.reduce((a, b) => a + b, 0) / readTimings.length;
  const secs = Math.round((pending * avg) / 1000);
  if (secs < 40) return 'under a minute left';
  if (secs < 100) return 'about a minute left';
  return `about ${Math.round(secs / 60)} min left`;
}

/**
 * Pages the reader finished but could not stand behind: done, words on them, and a confidence
 * under the bar the app trusts (`READ_CONF`). Two live book runs produced 20 of these in a row.
 */
function pagesReadAsNoise() {
  /* `ocrConf > 0` matters: a page seeded or imported with text but no read has confidence 0, and
     counting that as noise would accuse a perfectly good archive (measured: 23 of 24 instead of
     the 20 that were really noise). */
  return archive.pages.filter((p) => p.ocrStatus === 'done'
    && (p.ocrConf || 0) > 0
    && (p.ocrConf || 0) < READ_CONF
    && (p.ocrText || '').split(/\s+/).filter(Boolean).length >= 25).length;
}

function paintOcrLine() {
  const pill = $('#read-pill');
  if (!pill) return;
  const c = ocrCounts();
  /* The bar is reads that landed. A failed page is reported on its own line instead of being
     counted as progress, so 100% never means "all nine tried". */
  const pct = c.total ? Math.round((c.done / c.total) * 100) : 0;
  pill.textContent = `${c.done} of ${c.total} reviewed`;
  const fill = $('#read-bar-fill');
  if (fill) fill.style.width = `${pct}%`;
  const bar = $('#read-bar');
  if (bar) bar.setAttribute('aria-valuenow', String(pct));

  const bits = [];
  if (c.pending) bits.push(`${c.pending} queued`);
  if (c.error) bits.push(`${c.error} failed`);
  const eta = readEta(c.pending);
  const helpers = liveWorkers().length;
  const tapNote = helpers
    ? ` · ${helpers === 1 ? '1 lending laptop' : `${helpers} lending laptops`}`
    : '';
  $('#ocr-line').textContent = !archive.collection.ocrEnabled
    ? 'Automatic parsing is off for this session — a person checks each page.'
    : !c.total
      ? 'No pages yet — reviewing starts the moment one lands on disk.'
      : (c.pending || c.error)
        ? `${bits.join(' · ')}${eta ? ` · ${eta}` : ''}${tapNote}`
        : `All ${c.done} page${c.done === 1 ? '' : 's'} reviewed${tapNote}`;

  paintManualReview();

  const now = $('#read-now');
  if (now) {
    if (readCurrent && ocrRunning) {
      const secs = Math.max(0, Math.round((Date.now() - readCurrent.at) / 1000));
      now.textContent = `Reviewing p${String(readCurrent.seq).padStart(4, '0')} · ${readCurrent.docId} · ${secs}s`;
    } else if (!archive.collection.ocrEnabled) {
      now.textContent = '';
    } else if (c.pending && ocrEngineState === 'error') {
      now.textContent = 'Stopped: the pages below are still queued, not lost.';
    } else if (c.pending) {
      now.textContent = archive.dir ? 'Waiting for the reader…' : 'Waiting for a save folder.';
    } else if (c.error) {
      now.textContent = `${c.error} page${c.error === 1 ? '' : 's'} could not be read — Try again re-queues them.`;
    } else if (c.total) {
      /* "All pages reviewed" is true and useless when the reader returned noise on every one:
         measured on two live books, 20 pages finished at confidence 23–32 with no readable word
         at all, and the card still said everything was fine. Say what the numbers say. */
      const noise = pagesReadAsNoise();
      now.textContent = noise >= 3
        ? `${noise} of ${c.done} pages read as noise — the photographs may be too dim, or the print too small for the camera. A person still has to look at them.`
        : 'Every page has been reviewed.';
    } else {
      now.textContent = '';
    }
  }

  /* The dialog that hands out the public link is open on a laptop across the room while a queue
     runs; keep its count honest without asking anybody to close and reopen it. */
  const lendDlg = $('#lend-dialog');
  if (lendDlg && lendDlg.open) paintLendDialog();

  const retry = $('#read-retry');
  if (retry) {
    /* A failed page is retryable whenever there are failed pages: the click re-queues them and
       the reader loads if it has to. Only the wording changes with the engine's state. */
    const canRetry = ocrEngineState === 'error' || c.error > 0;
    retry.hidden = !canRetry || !archive.collection.ocrEnabled;
    retry.textContent = ocrEngineState === 'error'
      ? 'Load the reader again'
      : `Read the ${c.error} failed page${c.error === 1 ? '' : 's'} again`;
  }
}

/**
 * Start (or join) the reader loading, once.
 *
 * Every caller shares one promise: the session start, a page arriving before it is ready, and
 * the "load the reader again" button all wait on the same download instead of starting three.
 * A failure is *not* a page failure — see pumpOcr, which leaves the queue alone when the
 * engine itself is missing.
 */
function ensureReader() {
  if (ocrEngineState === 'ready') return Promise.resolve();
  if (readerPromise) return readerPromise;
  ocrEngineState = 'loading';
  readEngineProgress = 0;
  readEngineError = '';
  paintOcrLine();
  readerPromise = ocr.init(log, 'eng', (p) => {
    readEngineProgress = p;
    paintOcrLine();
  }).then(() => {
    ocrEngineState = 'ready';
    readEngineProgress = 1;
    readEngineError = '';
    paintOcrLine();
  }).catch((e) => {
    ocrEngineState = 'error';
    readEngineError = (e && e.message) || 'could not start the reader';
    log.error('ocr engine failed to load', readEngineError);
    paintOcrLine();
    const err = new Error(readEngineError);
    err.engine = true;
    throw err;
  }).finally(() => {
    readerPromise = null;
  });
  return readerPromise;
}

function startReadTicker() {
  if (readTicker) return;
  readTicker = setInterval(() => paintOcrLine(), 1000);
}

function stopReadTicker() {
  clearInterval(readTicker);
  readTicker = null;
}

function wireReadCard() {
  const btn = $('#read-retry');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      if (ocrEngineState === 'error') {
        ocrEngineState = 'off';
        await ensureReader();
        pumpOcr();
      } else {
        const failed = archive.pages.filter((p) => p.ocrStatus === 'error');
        for (const p of failed) await archive.updatePage(p.pageId, { ocrStatus: 'pending' });
        log.info('re-queued failed pages', failed.length);
        enqueueOcr();
      }
    } catch (e) {
      log.warn('reader retry failed', e && e.message);
    } finally {
      btn.disabled = false;
      paintOcrLine();
    }
  });
}

async function pumpOcr() {
  if (ocrRunning || !archive.collection.ocrEnabled) return;
  if (!pendingOcr().length) { paintOcrLine(); scheduleOcrWatchdog(); return; }

  ocrRunning = true;
  startReadTicker();
  paintOcrLine();
  /* One pass may not clear everything (a page can arrive mid-pass), and a page whose write
     never lands must not spin the loop: each page is attempted at most once per pass. */
  const attempted = new Set();

  try {
    for (;;) {
      const rec = pendingOcr().find((p) => !attempted.has(p.pageId));
      if (!rec) break;
      attempted.add(rec.pageId);
      readCurrent = { pageId: rec.pageId, docId: rec.docId, seq: rec.seq, at: Date.now() };
      const startedAt = Date.now();
      paintOcrLine();
      log.debug('ocr job start', rec.pageId, 'of', pendingOcr().length);

      let res = null;
      try {
        const worker = nextWorker();
        if (worker) {
          try {
            res = await runOnWorker(worker, rec);
          } catch (e) {
            /* A laptop that took the job and never answered — lid closed, Wi-Fi gone, tab killed —
               must stop being a candidate, or every page behind it waits out the lease and the
               sweep crawls. A real error on one page (a damaged file) is not the laptop's fault,
               so only a lost lease retires it. */
            if (/lease expired/.test(String(e && e.message))) {
              worker.state = 'left';
              log.warn('lending laptop stopped answering; out of the pool', worker.name);
            }
            log.warn('worker job failed, falling back to host', e && e.message);
            res = await runLocally(rec);
          }
        } else {
          res = await runLocally(rec);
        }
      } catch (e) {
        /* The engine missing is not the page's fault: leave it `pending` and stop the sweep,
           so a reader that never loaded cannot burn the whole archive into `error` (it did
           exactly that before this line, and the pages then looked read-able to nobody). */
        if (e && e.engine) {
          log.warn('reader unavailable;', pendingOcr().length, 'pages stay queued');
          readCurrent = null;
          paintOcrLine();
          break;
        }
        log.warn('ocr failed', rec.pageId, e && e.message ? e.message : e);
        readTimings.push(Date.now() - startedAt);
        if (readTimings.length > 12) readTimings.shift();
        await archive.updatePage(rec.pageId, { ocrStatus: 'error' });
        paintOcrLine();
        continue;
      }

      if (!res) {
        await archive.updatePage(rec.pageId, { ocrStatus: 'error' });
        paintOcrLine();
        continue;
      }

      /* A drawn sheet says its caption, not its drawing: the reader returns the picture's
         strokes as text too (`\ \ \ | BR` at confidence 73-90 on the desk bed), and a
         catalogue entry made of those is not one. The page's own classification decides;
         the refinement below still gets the last word on what the sheet is. */
      const read = rec.material === 'graphic' ? ocr.captionText(res.text) : res.text;
      /* Both corrections are for a capture that lost information, and a page whose own
         edges rise in 1.4-1.8 px lost none: on the clean bed the session lexicon cost 0.3
         characters and changed a `FOLDER` that was already right. The statistic is the
         page's own blur, measured on both beds (clean 1.4-1.8, desk 5.2-5.7 at the stored
         size), so a sharp page is returned exactly as the reader read it. */
      const soft = (res.blurPx || 0) >= 2.5;
      /* Three layers, weakest evidence first: the field's own shape (`fixFieldDigits`), the
         party's own vocabulary (`correctByLexicon`), then the vetted word list
         (`correctByWordList`). All three are gated on the blur the page measured, because
         that is the statistic that separates the beds: 1.4-1.8 px on the clean bed, where
         nothing needs correcting, from 3.1-3.9 px on the desk bed, where these words are
         misread. The word list never touches a token that is itself a word, so the clean
         bed's reads are passed through unchanged. */
      const lex = sessionLexicon(rec.pageId);
      const fixed = soft
        ? ocr.correctByWordList(ocr.correctByLexicon(ocr.fixFieldWords(ocr.fixFieldDigits(read)), lex), WORDS)
        : read;
      const flags = archive.collection.piiEnabled ? ocr.findPII(fixed) : [];
      const words = (fixed || '').split(/\s+/).filter(Boolean).length;
      /* OCR gets the last word on what the sheet is: labels on a map must not turn it into a
         document, and a line drawing with no words is not a typed page. */
      const refined = refineMaterial(rec.material, {
        words,
        conf: res.confidence || 0,
        spread: rec.spread,
        rowGap: rec.rowGap,
        inkCoverage: rec.inkCoverage,
        colourfulness: rec.colourfulness,
        edges: rec.edges || 0,
        textCover: res.textCover === undefined ? null : res.textCover,
        textSpan: res.textSpan || 0,
        strokeShare: rec.strokeShare || 0,
        strokeWidth: rec.strokeWidth || 0,
        layout: res.layout,
      });
      /* The repeat comparison key: the reader's own text, raw, corrected only by the vetted word
         list — a function of the text alone. Both sides of a comparison are measured on this one
         key, so the two copies of a page are not one raw text against one corrected text.

         Raw, and the word list only, on purpose, both measured on the beds 2026-12-07. Raw:
         the accession record carries about twenty tokens, and the graphic page's caption strip
         drops it under the twenty-five a whole-text prefilter needs to score at all, so the pair
         would score 0 and never reach the gates. Word list only: the session lexicon grows as
         the party is read, so a page stored early was corrected against fewer words than the
         same text corrected later would be, and the stored key would drift. */
      const cmp = ocr.correctByWordList(res.text, WORDS);
      /* A person's answer outranks this refinement; the pixels do not get a second vote. */
      const material = materialAfterOcr(rec, refined);
      await archive.updatePage(rec.pageId, {
        ocrText: fixed,
        ocrCompare: cmp,
        blurPx: res.blurPx === undefined ? null : res.blurPx,
        ocrStatus: 'done',
        ocrConf: Math.round(res.confidence || 0),
        piiFlags: flags,
        reviewCleared: flags.length === 0,
        material,
        /* Almost every print, map and blueprint carries a caption, legend or plate number,
           and that text is the citation. A graphic with none at all is rare, and the only
           honest response is to ask a person for one.
           The count is `readableWords`, not a whitespace split: measured on the bed, 182 of
           194 photographs carry 300+ "words" of tabletop and sensor junk at confidence 20–30,
           so a raw count made the flag fire on almost nothing. A caption the reader stood
           behind still counts, which is what keeps a plate with a real inscription out of
           the queue. */
        needsCitation: material === 'graphic'
          && readableWords({ ocrText: res.text, ocrStatus: 'done', ocrConf: res.confidence }) < 5,
        /* A sheet that turns out to be a picture, and never had a description yet. */
        ...(material === 'graphic' && archive.collection.vlm.enabled
          && !rec.caption && rec.captionStatus !== 'done'
          ? { captionStatus: 'pending' }
          : {}),
        /* …and the reverse: a page the reader read is not queued for a paragraph about itself. */
        ...(material === 'text' && !rec.caption && rec.captionStatus === 'pending'
          ? { captionStatus: 'off' }
          : {}),
      });

      /* Now the text can answer the question the pixels could not: is this the same page
         as one already in the archive? It only ever raises a question — a person decides —
         because boilerplate contracts differ by three fields and would otherwise be
         hidden from the exports without anyone noticing. */
      const cand = findRepeatCandidate(archive.pages, cmp, {
        exceptId: rec.pageId, conf: res.confidence,
        same: (p) => p.ocrCompare || ocr.correctByWordList(p.ocrText, WORDS),
      });
      if (cand) {
        await archive.updatePage(rec.pageId, {
          repeatCandidateOf: cand.page.pageId,
          repeatScore: +cand.score.toFixed(3),
          repeatNumbers: +cand.numbers.toFixed(3),
          repeatWords: +cand.words.toFixed(3),
        });
        log.info('possible repeat, needs a look', rec.pageId, 'looks like', cand.page.pageId,
          cand.score.toFixed(2), 'numbers', cand.numbers.toFixed(2), 'words', cand.words.toFixed(2));
      }

      paintStats();
      paintGallery();
      paintAuditLine();
      if (reviewWorker()) pumpReview().catch((e) => log.warn('review pump failed', e && e.message));
      if (archive.collection.vlm.enabled && material === 'graphic') {
        pumpCaptions().catch((e) => log.warn('caption pump failed', e && e.message));
      }
      if (flags.length) log.info('page flagged for review', rec.pageId, flags.map((f) => f.id).join(','));
      readTimings.push(Date.now() - startedAt);
      if (readTimings.length > 12) readTimings.shift();
      readCurrent = null;
      paintOcrLine();
      await sleep(40);
    }
  } finally {
    ocrRunning = false;
    readCurrent = null;
    stopReadTicker();
    paintOcrLine();
    scheduleOcrWatchdog();
  }
}

/* What the session has already read with confidence: the words a blurred page's reader
   guessed at are checked against them, because one volunteer's pages are one collection and
   the same name, society and accession number recur across it. The page's own text and the
   collection's own words are left out of its check (it must not confirm itself). */
function sessionLexicon(exceptId) {
  const words = new Map();
  const ids = new Set();
  let label = null;
  const add = (text) => {
    for (const w of String(text || '').match(/[A-Za-z]{4,}/g) || []) words.set(w.toLowerCase(), true);
    for (const id of String(text || '').match(/\b\d{4}\.\d{1,3}\b/g) || []) ids.add(id);
    const field = String(text || '').match(/\b([A-Za-z]{2,4})\.\s+\d{4}\.\d{1,3}\b/);
    if (field) label = field[1];
  };
  /* Two different bars, measured on both beds. A *word* needs a page the reader was sure of
     (85), because a party's own vocabulary is small and one uncertain page can outvote it.
     An *accession number* is a 8-9 character string of a fixed shape, and the desk bed's
     record page reads `No 2026.14` correctly at 83 while its twin reads `No. 2826.14`; holding
     ids to 85 threw away the only correct copy in the session and left the twin wrong. At 80
     the twin is corrected by the session's own evidence and the clean bed, which reads every
     id correctly, is unaffected. */
  for (const p of archive.pages) {
    if (p.pageId === exceptId) continue;
    const conf = p.ocrConf || 0;
    if (conf < 80) continue;
    if (conf >= 85) add(p.ocrText);
    else add((String(p.ocrText || '').match(/\b\d{4}\.\d{1,3}\b/g) || []).join(' '));
  }
  /* Not the collection's title or source: they are the organizer's own labels, not a
     page's words (measured: the lane's source is the machine's name, `Second machine`,
     and it turned `ACCESSION RECORD` into `ACCESSION SECOND` on both beds). */
  return { words, ids: Array.from(ids), label };
}

async function runLocally(rec) {
  if (ocrEngineState === 'error') {
    const err = new Error(readEngineError || 'the reader is not available');
    err.engine = true;
    throw err;
  }
  await ensureReader();
  const blob = await pageBlob(archive, rec);
  if (!blob) throw new Error('page file not found on disk');
  /* The sheet's kind is known before it is read — a picture's caption is read enlarged, so the
     read gets what the classification already decided. */
  return await ocr.recognize(blob, log, { graphic: rec.material === 'graphic' });
}

async function runOnWorker(workerStation, rec) {
  workerStation.lastJob = Date.now();
  const blob = await pageBlob(archive, rec);
  if (!blob) throw new Error('page file not found on disk');
  const buf = await blobToArrayBuffer(blob);
  const jobId = `${rec.pageId}-${uid(4)}`;

  const job = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingJobs.delete(jobId);
      reject(new Error('worker lease expired'));
    }, 60000);
    pendingJobs.set(jobId, { resolve, reject, timer, workerPeer: workerStation.peerId });
  });

  const { sendBuffer } = await import('./core.js');
  await sendBuffer(workerStation.conn, buf, {
    id: jobId, kind: 'ocr', jobId, pageId: rec.pageId, docId: rec.docId, seq: rec.seq,
    material: rec.material,
  });
  log.debug('ocr job dispatched', jobId, '->', workerStation.name);
  return job;
}

/**
 * The picture model is the one job that really does cost the host minutes (20–33 s a page), so it is
 * the one worth handing to a lending laptop. Only a laptop that has told us its model is loaded is
 * asked — dispatching to one still downloading its model would park the queue behind a stranger's
 * connection. Least-recently-used, so a room of them shares the pictures.
 */
function nextCaptionWorker() {
  const ready = liveWorkers().filter((st) => st.captionState === 'ready');
  if (!ready.length) return null;
  return ready.reduce((a, b) => ((a.lastCaption || 0) <= (b.lastCaption || 0) ? a : b));
}

async function runCaptionOnWorker(workerStation, rec) {
  workerStation.lastCaption = Date.now();
  const blob = await pageBlob(archive, rec);
  if (!blob) throw new Error('page file not found on disk');
  const buf = await blobToArrayBuffer(blob);
  const jobId = `${rec.pageId}-cap-${uid(4)}`;
  const job = new Promise((resolve, reject) => {
    /* Generous, because a description is real work, but not open-ended: four minutes and the page
       is marked failed with this laptop's name on it. */
    const timer = setTimeout(() => {
      pendingJobs.delete(jobId);
      reject(new Error('description lease expired'));
    }, 240000);
    pendingJobs.set(jobId, {
      resolve, reject, timer, kind: 'caption', workerPeer: workerStation.peerId,
    });
  });
  const { sendBuffer } = await import('./core.js');
  await sendBuffer(workerStation.conn, buf, {
    id: jobId, kind: 'caption', jobId, pageId: rec.pageId, docId: rec.docId, seq: rec.seq,
    /* The laptop describes with the checkpoint the organizer chose, not with its own
       default, so the caption's `captionBy` and its quality match the setting. */
    model: vlmModelKey(),
  });
  log.debug('caption job dispatched', jobId, '->', workerStation.name);
  const res = await job;
  return res && res.caption ? res.caption : '';
}

/* ------------------------------------------------------------------ *
 * manual review — a person decides what the sheet is, at the desk or on a spare laptop
 *
 * The queue is derived from the archive, exactly like OCR and faces: a page is in it while
 * `auditReason` says something needs a look and nobody has answered (`auditAt`, plus
 * `reviewCleared` for the privacy decision). The dialog here and a worker laptop in review
 * mode are two views of the same queue, so an organizer can clear a page at the desk or
 * hand the stack to a helper without either one being the only way to finish the job.
 * ------------------------------------------------------------------ */
let reviewRunning = false;
/* Pages a laptop took and did not answer (closed the tab, timed out): do not hand them out
   again in the same pass, or one dead laptop spins the queue forever. */
const reviewHeld = new Set();

function applyAudit(pageId, verdict, by) {
  const page = archive.pages.find((p) => p.pageId === pageId);
  if (!page) return Promise.resolve(null);
  const patch = auditPatch(page, {
    material: verdict && verdict.material,
    checked: !!(verdict && verdict.checked),
    by: by || '',
    captioning: !!(archive.collection.vlm || {}).enabled && !page.caption,
  });
  return archive.updatePage(pageId, patch).then((rec) => {
    log.info('page checked by hand', pageId, by ? `by ${by}` : '',
      patch.material ? `-> ${patch.material}` : '',
      patch.reviewCleared && (page.piiFlags || []).length ? '· private text cleared' : '');
    paintStats();
    paintGallery();
    if (patch.captionStatus === 'pending') {
      pumpCaptions().catch((e) => log.warn('caption pump failed', e && e.message));
    }
    return rec;
  });
}

function paintAuditLine() {
  const el = $('#audit-line');
  if (!el) return;
  const queue = auditQueue(archive.pages);
  const privateOnes = queue.filter((p) => (p.piiFlags || []).length && !p.reviewCleared).length;
  const checked = archive.pages.filter((p) => p.auditAt).length;
  const laptop = reviewWorker();
  const btn = $('#review-open');
  /* Open even with an empty queue while a session runs: the dialog is also where the checking link
     and its QR are handed out, and an organizer may want that before there is anything to review. */
  if (btn) btn.disabled = !queue.length && !sessionActive;
  /* With automatic parsing off the reviewer block above already says how many pages are waiting,
     so this line must not answer "nothing to look at by hand" underneath it. */
  el.textContent = (queue.length
    ? `${queue.length} page${queue.length === 1 ? '' : 's'} to look at`
    : !archive.collection.ocrEnabled && archive.pages.length
      ? 'Hand the link out, or open the pages here'
      : 'Nothing to look at by hand')
    + `${privateOnes ? ` · ${privateOnes} with private text` : ''}`
    + `${checked ? ` · ${checked} checked` : ''}`
    + `${laptop ? ` · ${laptop.name} is checking` : ''}`;
}

async function runReviewOnWorker(workerStation, rec) {
  const blob = await pageBlob(archive, rec);
  if (!blob) throw new Error('page file not found on disk');
  const buf = await blobToArrayBuffer(blob);
  const jobId = `${rec.pageId}-r-${uid(4)}`;

  const job = new Promise((resolve, reject) => {
    /* A person is reading the page: five minutes, not the one an OCR job gets. */
    const timer = setTimeout(() => {
      pendingJobs.delete(jobId);
      lateVerdicts.set(jobId, { pageId: rec.pageId, by: workerStation.name, at: Date.now() });
      reject(new Error('nobody answered'));
    }, 300000);
    pendingJobs.set(jobId, {
      resolve, reject, timer, workerPeer: workerStation.peerId, kind: 'review',
      pageId: rec.pageId, by: workerStation.name,
    });
  });

  await sendBuffer(workerStation.conn, buf, {
    id: jobId,
    kind: 'review',
    jobId,
    pageId: rec.pageId,
    docId: rec.docId,
    seq: rec.seq,
    material: rec.material,
    words: wordsOf(rec),
    conf: rec.ocrConf || 0,
    reason: auditReason(rec),
    /* How many pages are waiting in total, so a phone can say "page 3 · 9 left" instead of
       making its owner guess how much of the stack is left. */
    left: auditQueue(archive.pages).length,
    flags: (rec.piiFlags || []).map((f) => ({ id: f.id, label: f.label, excerpt: f.excerpt })),
    text: (rec.ocrText || '').replace(/\s+/g, ' ').trim().slice(0, 360),
    look: {
      material: rec.material,
      inkCoverage: rec.inkCoverage || 0,
      colourfulness: rec.colourfulness || 0,
      rowGap: rec.rowGap || 0,
      manual: rec.materialSource === 'manual',
    },
  });
  log.debug('review job dispatched', jobId, '->', workerStation.name);
  return job;
}

async function pumpReview() {
  if (reviewRunning || !reviewWorker()) return;
  reviewRunning = true;
  try {
    for (;;) {
      const laptop = reviewWorker();
      if (!laptop) break;
      const rec = auditQueue(archive.pages).find((p) => !reviewHeld.has(p.pageId));
      if (!rec) break;
      let verdict = null;
      try {
        verdict = await runReviewOnWorker(laptop, rec);
      } catch (e) {
        reviewHeld.add(rec.pageId);
        log.warn('laptop did not answer; that page waits for a person', rec.pageId, e && e.message);
        break;
      }
      if (verdict && !verdict.skip) {
        await applyAudit(rec.pageId, verdict, laptop.name);
        /* A page with private text stays queued after its class answer: the next thing that
           laptop sees is the same sheet, asking the privacy question. Skipping it (or a
           dead link) holds the page for a person instead of looping. */
      } else {
        reviewHeld.add(rec.pageId);
      }
      paintAuditLine();
      await sleep(60);
    }
  } finally {
    reviewRunning = false;
  }
}

/* -- the same queue, at the desk ---------------------------------- */
let reviewPageId = null;
const reviewSkipped = new Set();
let reviewUrl = null;

function nextReviewPage() {
  const queue = auditQueue(archive.pages);
  if (reviewPageId) {
    const here = queue.find((p) => p.pageId === reviewPageId);
    if (here) return here;
    reviewPageId = null;
  }
  return queue.find((p) => !reviewSkipped.has(p.pageId)) || null;
}

async function renderReview() {
  const dlg = $('#review-dialog');
  if (!dlg) return;
  const queue = auditQueue(archive.pages);
  const rec = nextReviewPage();

  if ($('#review-count')) {
    $('#review-count').textContent = queue.length ? `${queue.length} left` : 'all clear';
  }

  if (!rec) {
    reviewPageId = null;
    if (reviewUrl) { URL.revokeObjectURL(reviewUrl); reviewUrl = null; }
    $('#review-body').hidden = true;
    $('#review-skip').hidden = true;
    $('#review-clear').hidden = true;
    const img = $('#review-img');
    if (img) { img.removeAttribute('src'); img.alt = ''; }
    $('#review-meta').textContent = '';
    $('#review-auto').textContent = '';
    if ($('#review-nums')) $('#review-nums').textContent = '';
    if ($('#review-text-wrap')) $('#review-text-wrap').hidden = true;
    if ($('#review-done')) $('#review-done').textContent = '';
    $('#review-flags').innerHTML = '';
    $('#review-mats').innerHTML = '';
    $('#review-why').textContent = queue.length
      ? 'Every page left was skipped. Close and open the queue to start it again.'
      : 'Every page has been looked at. Nothing needs a person.';
    return;
  }

  reviewPageId = rec.pageId;
  $('#review-body').hidden = false;
  $('#review-skip').hidden = false;
  /* The answer buttons are disabled while a write lands; a fresh page re-enables them. */
  $('#review-body').querySelectorAll('button').forEach((b) => { b.disabled = false; });

  const reason = auditReason(rec);
  $('#review-why').textContent = REASONS[reason] || 'A person should look at this page.';
  $('#review-meta').textContent = `${rec.docId} · p${String(rec.seq).padStart(4, '0')}`
    + ` · ${wordsOf(rec)} words · confidence ${rec.ocrConf || 0}`
    + (rec.materialSource === 'manual' ? ` · set by hand as ${materialLabel(rec.material)}` : '');
  /* What the machine made of the sheet, in a sentence a person can act on; the raw
     measurements sit underneath for anyone who wants to see them. */
  $('#review-auto').textContent = verdictSentence(rec)
    + (rec.materialSource === 'manual'
      ? ' Your answer already stands; this page is only waiting for the privacy check.'
      : '');
  if ($('#review-nums')) $('#review-nums').textContent = lookDetail(rec);

  /* The words the machine read, so a person can judge the sheet without squinting at it. */
  const read = (rec.ocrText || '').replace(/\s+/g, ' ').trim();
  const textWrap = $('#review-text-wrap');
  if (textWrap) {
    textWrap.hidden = !read || wordsOf(rec) < 5;
    if (!textWrap.hidden) {
      $('#review-text').textContent = read.slice(0, 360) + (read.length > 360 ? '…' : '');
    }
  }

  /* Tap the page to see it full-screen; tap again to come back. Marginal notes and seals
     are unreadable at thumbnail size, which is the whole reason the page is in the queue. */
  const wrap = $('#review-imgwrap');
  if (wrap && !wrap.dataset.zoomWired) {
    wrap.dataset.zoomWired = '1';
    wrap.addEventListener('click', () => wrap.classList.toggle('review__img--zoom'));
  }

  const img = $('#review-img');
  if (reviewUrl) { URL.revokeObjectURL(reviewUrl); reviewUrl = null; }
  const blob = await pageBlob(archive, rec).catch(() => null);
  if (blob && img) {
    reviewUrl = URL.createObjectURL(blob);
    img.src = reviewUrl;
    img.alt = `Page ${rec.seq} of ${rec.docId}`;
  } else if (img) {
    img.removeAttribute('src');
    img.alt = 'This page’s file is not on disk';
  }

  const flags = rec.piiFlags || [];
  $('#review-flags').innerHTML = flags.length
    ? flags.map((f) => `<div class="review__flag"><strong class="small">${escapeHtml(f.label)}</strong>`
      + `<span class="small dimmer">${escapeHtml(f.excerpt || '')}</span></div>`).join('')
    : '';
  $('#review-clear').hidden = !flags.length || rec.reviewCleared;
  /* The number on each card is the key that presses it, so the shortcuts live with the answers
     instead of in a legend nobody reads. */
  $('#review-mats').innerHTML = MATERIALS.map((m, i) => `<button type="button" class="btn review__mat has-key"`
    + ` data-mat="${m.id}" aria-pressed="${rec.material === m.id}">`
    + `<strong>${escapeHtml(m.label)}</strong>`
    + `<span class="small dimmer">${escapeHtml(m.hint)}</span>`
    + `<kbd class="kbd kbd--corner">${i + 1}</kbd></button>`).join('');
}

/**
 * The desk review is a keyboard job: 1–4 answer the question on screen, Y clears the privacy flag,
 * S skips the page. Bound once, and inert while the dialog is closed or a write is landing (the
 * buttons are disabled then, so a click is a no-op).
 */
function wireReviewKeys() {
  const dlg = $('#review-dialog');
  const cams = () => [...document.querySelectorAll('#review-mats [data-mat]')];
  const hit = (btn) => {
    if (!btn || btn.disabled || btn.hidden) return false;
    btn.click();
    return true;
  };
  wireShortcuts({
    1: () => hit(cams()[0]),
    2: () => hit(cams()[1]),
    3: () => hit(cams()[2]),
    4: () => hit(cams()[3]),
    y: () => hit($('#review-clear')),
    s: () => hit($('#review-skip')),
  }, { allow: () => !!dlg && dlg.open });
}

function openReview(pageId = '') {
  const dlg = $('#review-dialog');
  if (!dlg) return;
  reviewPageId = pageId || null;
  reviewSkipped.clear();
  paintReviewLink();
  renderReview().catch((e) => log.warn('review render failed', e && e.message));
  if (!dlg.open) dlg.showModal();
}

function closeReview() {
  reviewSkipped.clear();
  reviewPageId = null;
  const dlg = $('#review-dialog');
  if (dlg && dlg.open) dlg.close();
}

/* One decision at a time: a second click while the first write is still landing used to be
   dropped on the floor, which is how a person ends up thinking the queue ignored them. */
let reviewBusy = false;

async function answerAtDesk(verdict) {
  if (reviewBusy || !reviewPageId) return;
  const pageId = reviewPageId;
  reviewBusy = true;
  const box = $('#review-body');
  if (box) box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  try {
    await applyAudit(pageId, verdict, 'the host');
    paintAuditLine();
    await renderReview();
    const done = $('#review-done');
    if (done) {
      const saved = verdict && verdict.material
        ? `Saved as ${materialLabel(verdict.material)}.`
        : 'Saved: nothing private on that page.';
      /* A class answer does not clear a privacy flag, so the same page can come straight
         back. Say so instead of promising the next page. */
      done.textContent = saved + (reviewPageId === pageId
        ? ' It still needs the privacy check.'
        : (reviewPageId ? ' Next page.' : ''));
    }
  } catch (err) {
    log.warn('review answer failed', err && err.message);
  } finally {
    reviewBusy = false;
  }
}

function wireReview() {
  const open = $('#review-open');
  if (open) open.addEventListener('click', () => openReview());
  const close = $('#review-close');
  if (close) close.addEventListener('click', closeReview);
  const dlg = $('#review-dialog');
  if (dlg) dlg.addEventListener('close', () => { reviewSkipped.clear(); reviewPageId = null; });

  const mats = $('#review-mats');
  if (mats) {
    mats.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mat]');
      if (!btn) return;
      answerAtDesk({ material: btn.dataset.mat, checked: false });
    });
  }

  const clear = $('#review-clear');
  if (clear) clear.addEventListener('click', () => answerAtDesk({ checked: true }));

  const skip = $('#review-skip');
  if (skip) {
    skip.addEventListener('click', () => {
      if (reviewPageId) reviewSkipped.add(reviewPageId);
      reviewPageId = null;
      renderReview().catch((e) => log.warn('review render failed', e && e.message));
    });
  }
}

/* ------------------------------------------------------------------ *
 * paint
 * ------------------------------------------------------------------ */
function docCount() {
  return new Set(archive.pages.map((p) => p.docId)).size;
}

function flaggedCount() {
  return archive.pages.filter((p) => (p.piiFlags || []).length > 0 && !p.reviewCleared).length;
}

/** Repeat pages set aside on disk (each one is recorded on the page it repeats). */
function dupCount() {
  return archive.pages.reduce(
    (a, p) => a + (p.duplicates || []).length + (p.repeatOf ? 1 : 0),
    0,
  );
}

/** Pages flagged as *possible* repeats — still in the exports until someone confirms. */
function candidateCount() {
  return archive.pages.filter((p) => p.repeatCandidateOf && !p.repeatOf).length;
}

/** Copies held beside the archive because their bytes arrived twice. */
function exactDupCount() {
  return archive.pages.reduce((a, p) => a + (p.duplicates || []).length, 0);
}

/** Graphics with no readable text at all — the rare sheet that needs a written citation. */
function citationCount() {
  return archive.pages.filter((p) => p.needsCitation && !p.repeatOf).length;
}

function paintStats() {
  const badge = $('#tab-pages-count');
  if (badge) badge.textContent = archive.pages.length;
  if ($('#stat-pages')) {
    $('#stat-pages').textContent = archive.pages.length;
    $('#stat-docs').textContent = docCount();
    $('#stat-vols').textContent = new Set(archive.pages.map((p) => p.stationId)).size;
        $('#stat-flagged').textContent = flaggedCount();
    paintAuditLine();
    paintOcrLine();
    if (sessionActive) trendSample();
  }
}

/* ------------------------------------------------------------------ *
 * trends under the counts — is it moving?
 *
 * One bar per sample (15 s, 26 of them: about six minutes), oldest on the left, so the strip
 * answers "are pages still arriving?" from a pace away. Deliberately dumb: in memory only, no
 * persistence, no axis, no hover, no canvas. The number above it is the truth; this is a trend.
 * A party that stops looks like a flat line, which is exactly what the organizer needs to see.
 * ------------------------------------------------------------------ */
const TREND = { every: 15000, max: 26, last: 0, timer: null, series: { pages: [], docs: [], vols: [] } };

function trendSample(force = false) {
  const now = Date.now();
  if (!force && now - TREND.last < TREND.every - 400) return;
  TREND.last = now;
  const now_ = {
    pages: archive.pages.length,
    docs: docCount(),
    vols: new Set(archive.pages.map((p) => p.stationId)).size,
  };
  for (const k of ['pages', 'docs', 'vols']) {
    TREND.series[k].push(now_[k]);
    if (TREND.series[k].length > TREND.max) TREND.series[k].shift();
  }
  paintTrend();
}

function paintTrend() {
  for (const k of ['pages', 'docs', 'vols']) {
    const box = document.getElementById(`spark-${k}`);
    if (!box) continue;
    const vals = TREND.series[k];
    if (!vals.length) { box.innerHTML = ''; continue; }
    /* A line, not bars: the owner asked for a trend line, and a line is what a count that keeps
       climbing looks like. A 100×28 box stretched to the card, so the geometry is the same at any
       width; `non-scaling-stroke` keeps the ink 2 px however far it stretches. The floor at the
       top is the series maximum, so a flat party is a flat line near the top, not a dead strip. */
    const W = 100;
    const H = 34;
    const BASE = H - 6;          /* the axis sits 6 px above the bottom of the box */
    const TOP = 5;
    const max = Math.max(1, ...vals);
    const n = vals.length;
    /* Nothing has moved yet: one dashed line across the middle, which reads as "waiting for a
       sample" instead of as a rule someone left under the number. A flat solid line at the
       bottom looked like a border and was measured doing exactly that. */
    if (!vals.some((v) => v > 0)) {
      box.classList.add('spark--idle');
      box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">`
        + `<line class="spark__idle" x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}"/>`
        + '</svg>';
      continue;
    }
    box.classList.remove('spark--idle');
    const x = (i) => (n === 1 ? 0 : (i / (n - 1)) * W);
    const y = (v) => (BASE - (v / max) * (BASE - TOP)).toFixed(1);
    const line = n === 1
      ? `M0 ${y(vals[0])} L${W} ${y(vals[0])}`
      : vals.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v)}`).join(' ');
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">`
      + `<path class="spark__area" d="${line} L${W} ${BASE} L0 ${BASE} Z"/>`
      + `<line class="spark__base" x1="0" y1="${H - 0.5}" x2="${W}" y2="${H - 0.5}"/>`
      + `<path class="spark__line" d="${line}"/>`
      + '</svg>';
  }
}

function trendStart() {
  trendReset();
  trendSample(true);
  if (!TREND.timer) TREND.timer = setInterval(() => trendSample(), TREND.every);
}

function trendReset() {
  for (const k of ['pages', 'docs', 'vols']) TREND.series[k] = [];
  TREND.last = 0;
  if (TREND.timer) { clearInterval(TREND.timer); TREND.timer = null; }
  paintTrend();
}

/*
 * Automatic parsing off: nothing reads the pages by machine, so every page is a person's job. The
 * card stops talking about a reader and says how many are left, with the reviewer's own link and
 * sheet — the checking job, which asks one question per page (AGENTS §15).
 */
function paintManualReview() {
  const box = $('#manual-review');
  if (!box) return;
  const off = !archive.collection.ocrEnabled;
  /* `auditAt` is "a person answered the questions for this page" (applyAudit writes it), which is
     not the same as `reviewCleared` — that one is the private-text audit and is set for pages with
     nothing to clear. */
  const left = archive.pages.filter((p) => !p.auditAt).length;
  box.hidden = !(off && left > 0);
  if (box.hidden) return;
  const line = $('#manual-line');
  if (line) {
    line.textContent = left === 1
      ? '1 page still needs a person to check it.'
      : `${left} of ${archive.pages.length} pages still need a person to check them.`;
  }
  /* The audit line below this block must agree with it, and it only knows about the audit queue. */
  paintAuditLine();
}

function paintLeaderboard() {
  const box = $('#leaderboard');
  if (!box) return;
  const rows = [...stationsByPeer.values()]
    .filter((s) => s.role === 'phone')
    .sort((a, b) => b.pages - a.pages || String(a.name || '').localeCompare(String(b.name || '')));

  if (!rows.length) {
    box.innerHTML = '<p class="small dimmer">No volunteers yet. Share the code.</p>';
    return;
  }

  box.innerHTML = rows.map((s, i) => {
    const state = s.state === 'live'
      ? (s.pending > 0 ? `<span class="pill pill--warn">${s.pending} sending</span>` : '<span class="pill pill--ok">live</span>')
      : '<span class="pill">left</span>';
    return `<div class="lb-row">
      <span class="lb-rank num">${i + 1}</span>
      <span>
        <div class="lb-name">${escapeHtml(s.name || 'Volunteer')}</div>
        <div class="lb-meta">${escapeHtml(s.docId || '—')}</div>
      </span>
      <span class="row" style="gap:8px">
        <span class="lb-rank num">${s.pages}</span>
        ${state}
      </span>
    </div>`;
  }).join('');
}

async function onGalleryClick(e) {
  const faceBtn = e.target.closest('[data-face]');
  if (faceBtn) { openPersonDialog(faceBtn.dataset.page, faceBtn.dataset.face); return; }
  const revBtn = e.target.closest('[data-review]');
  if (revBtn) { openReview(revBtn.dataset.review); return; }
  const fixBtn = e.target.closest('[data-adjust]');
  if (fixBtn) { openAdjust(fixBtn.dataset.adjust); return; }
  const confirmBtn = e.target.closest('[data-dup-confirm]');
  const keepBtn = e.target.closest('[data-dup-keep]');
  if (!confirmBtn && !keepBtn) return;
  const btn = confirmBtn || keepBtn;
  const pageId = confirmBtn ? confirmBtn.dataset.dupConfirm : keepBtn.dataset.dupKeep;
  const page = archive.pages.find((p) => p.pageId === pageId);
  if (!page) return;
  btn.disabled = true;
  try {
    if (confirmBtn && page.repeatCandidateOf) {
      const of = page.repeatCandidateOf;
      await archive.updatePage(pageId, { repeatOf: of, repeatCandidateOf: null });
      log.info('repeat confirmed by hand', pageId, 'repeats', of);
      toast('Set aside — it stays on disk but leaves the exports.');
    } else {
      await archive.updatePage(pageId, {
        repeatCandidateOf: null, repeatScore: null, repeatNumbers: null, repeatWords: null,
      });
      log.info('both pages kept', pageId);
      toast('Both pages kept.');
    }
    paintStats();
    paintGallery();
  } catch (err) {
    log.error('repeat decision failed', err);
    toast('Could not update that page.');
    btn.disabled = false;
  }
}

/* ------------------------------------------------------------------ *
 * fix this page
 * ------------------------------------------------------------------ *
 * Corrections are drawn from the frame the phone sent — plus the crop that was kept with the
 * page — and never from the page as it stands. That is what makes Reset honest (it re-draws
 * the frame, so the page comes back exactly as it arrived) and what stops a second visit from
 * doubling the contrast. The stored page is replaced in place, so its id, document, sequence,
 * exports, repeats and citations all stay put.
 */
let adjustPageId = null;
let adjustSrc = null;
let adjustTimer = null;

function adjustValues() {
  return {
    rotate: Number(($('#adjust-rotate') || {}).value) || 0,
    contrast: Number(($('#adjust-contrast') || {}).value) || 0,
    brightness: Number(($('#adjust-brightness') || {}).value) || 0,
    levels: !!($('#adjust-levels') && $('#adjust-levels').checked),
    gray: !!($('#adjust-gray') && $('#adjust-gray').checked),
  };
}

function refreshAdjustLabels() {
  const v = adjustValues();
  const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
  $('#adjust-rotate-val').textContent = `${v.rotate > 0 ? '+' : ''}${v.rotate}°`;
  $('#adjust-contrast-val').textContent = signed(v.contrast);
  $('#adjust-brightness-val').textContent = signed(v.brightness);
}

async function paintAdjustPreview() {
  if (!adjustSrc) return;
  const rec = archive.pages.find((p) => p.pageId === adjustPageId);
  const hint = $('#adjust-hint');
  const painted = await renderCorrected($('#adjust-canvas'), adjustSrc, adjustValues(), {
    crop: (rec && rec.crop) || null,
    maxEdge: 900,
  });
  if (hint) hint.textContent = painted ? '' : 'This browser could not redraw that page.';
}

function scheduleAdjustPreview() {
  refreshAdjustLabels();
  clearTimeout(adjustTimer);
  adjustTimer = setTimeout(paintAdjustPreview, 90);
}

async function openAdjust(pageId) {
  const rec = archive.pages.find((p) => p.pageId === pageId);
  if (!rec) return;
  adjustPageId = pageId;
  adjustSrc = null;
  /* the kept frame first: correcting on top of an already-corrected page would stack */
  const frame = rec.originalPath ? await fileBlob(archive, rec.originalPath) : null;
  adjustSrc = frame || await pageBlob(archive, rec);
  if (!adjustSrc) {
    adjustPageId = null;
    toast('That page image is not on disk, so it cannot be fixed from here.', 6000);
    return;
  }
  const c = { ...DEFAULT_CORRECTION, ...(rec.correction || {}) };
  $('#adjust-rotate').value = c.rotate || 0;
  $('#adjust-contrast').value = c.contrast || 0;
  $('#adjust-brightness').value = c.brightness || 0;
  $('#adjust-levels').checked = !!c.levels;
  $('#adjust-gray').checked = !!c.gray;
  $('#adjust-which').textContent = `p${String(rec.seq).padStart(4, '0')} · ${rec.docId}`
    + (rec.correction ? ' · already fixed once' : '');
  refreshAdjustLabels();
  const dlg = $('#adjust-dialog');
  if (!dlg.open) dlg.showModal();
  paintAdjustPreview();
}

async function applyAdjust() {
  const rec = archive.pages.find((p) => p.pageId === adjustPageId);
  const src = adjustSrc;
  if (!rec || !src) { $('#adjust-dialog').close(); return; }
  const c = adjustValues();
  const clean = isDefaultCorrection(c);
  const btn = $('#adjust-apply');
  btn.disabled = true;
  btn.textContent = 'Working…';
  try {
    /* A page that was never cropped has no kept frame yet; keep one now, before anything is
       written over, or Reset would have nothing to go back to. */
    if (!rec.originalPath) {
      const current = await pageBlob(archive, rec);
      if (!current) throw new Error('no page image on disk');
      await archive.keepFrame(rec.pageId, current);
    }
    const blob = await correctPage(src, c, { crop: rec.crop, force: true });
    if (!blob) throw new Error('nothing was drawn');
    await archive.rewritePage(rec.pageId, blob, {
      correction: clean ? null : c,
      correctedAt: new Date().toISOString(),
    });
    try {
      const thumb = await makeThumb(blob);
      const old = thumbUrls.get(rec.pageId);
      if (old) URL.revokeObjectURL(old);
      thumbUrls.set(rec.pageId, URL.createObjectURL(thumb));
    } catch (e) { log.warn('new thumbnail failed', e && e.message); }
    /* The text beside the page was read from the page the reader was given, not this one:
       a straightened page reads in a different place, and the CSV would export words the
       reader is no longer standing behind. So the page is re-measured, and if it had been
       read it goes back in the queue; the next pass writes the text for *this* image. */
    const look = await classifyPage(blob).catch(() => null);
    const patch = correctionPatch(rec, look) || {};
    await archive.updatePage(rec.pageId, patch);
    const requeued = !!patch.ocrStatus;
    log.info('page metadata follows the correction', rec.pageId,
      look ? `${look.material} (ink ${look.inkCoverage})` : 'pixels not re-measured',
      requeued ? 'text to be read again' : 'nothing to re-read');
    log.ok('page corrected', rec.pageId, clean ? 'reset to the frame as sent' : JSON.stringify(c),
      blob.size, 'bytes');
    toast(clean ? 'Page put back as it arrived.' : 'Page corrected.'
      + (requeued ? ' Reading it again for the new image.' : ''));
    destinations.enqueue(rec);
    $('#adjust-dialog').close();
    if (requeued) enqueueOcr();
    paintStats();
    paintGallery();
    paintOcrLine();
  } catch (err) {
    log.error('page correction failed', err);
    toast('Could not correct that page. It is unchanged.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Apply';
  }
}

function wireAdjust() {
  const dlg = $('#adjust-dialog');
  if (!dlg) return;
  $('#adjust-rotate').addEventListener('input', scheduleAdjustPreview);
  $('#adjust-contrast').addEventListener('input', scheduleAdjustPreview);
  $('#adjust-brightness').addEventListener('input', scheduleAdjustPreview);
  $('#adjust-levels').addEventListener('change', scheduleAdjustPreview);
  $('#adjust-gray').addEventListener('change', scheduleAdjustPreview);
  $('#adjust-cancel').addEventListener('click', () => dlg.close());
  $('#adjust-reset').addEventListener('click', () => {
    $('#adjust-rotate').value = 0;
    $('#adjust-contrast').value = 0;
    $('#adjust-brightness').value = 0;
    $('#adjust-levels').checked = false;
    $('#adjust-gray').checked = false;
    scheduleAdjustPreview();
  });
  $('#adjust-apply').addEventListener('click', applyAdjust);
  dlg.addEventListener('close', () => {
    clearTimeout(adjustTimer);
    adjustPageId = null;
    adjustSrc = null;
  });
}

function paintGallery() {
  const box = $('#gallery');
  if (!box) return;
  if (!box.dataset.wired) {
    box.dataset.wired = '1';
    box.addEventListener('click', onGalleryClick);
  }
  const empty = $('#gallery-empty');
  const count = $('#gallery-count');

  if (!archive.pages.length) {
    box.innerHTML = '';
    if (empty) empty.hidden = false;
    if (count) count.textContent = '';
    return;
  }
  if (empty) empty.hidden = true;
  if (count) {
    const dups = dupCount();
    const cands = candidateCount();
    const cites = citationCount();
    const size = fmtBytes(archive.pages.reduce((a, p) => a + (p.bytes || 0), 0));
    count.textContent = `${archive.pages.length} saved`
      + `${dups ? ` · ${dups} repeat${dups === 1 ? '' : 's'} set aside` : ''}`
      + `${cands ? ` · ${cands} possible repeat${cands === 1 ? '' : 's'} to check` : ''}`
      + `${cites ? ` · ${cites} need${cites === 1 ? 's' : ''} a citation` : ''}`
      + ` · ${size}`;
  }

  const byDoc = new Map();
  for (const p of archive.pages) {
    if (!byDoc.has(p.docId)) byDoc.set(p.docId, []);
    byDoc.get(p.docId).push(p);
  }

  /* newest document first, and never render an unbounded DOM */
  const docs = [...byDoc.keys()].reverse().slice(0, 8);
  const html = docs.map((docId) => {
    const pages = byDoc.get(docId).slice(-48);
    const cells = pages.map((p) => {
      const url = thumbUrls.get(p.pageId);
      const flagged = (p.piiFlags || []).length > 0 && !p.reviewCleared;
      const repeat = !!p.repeatOf;
      const candidate = !!p.repeatCandidateOf && !repeat;
      const cite = !!p.needsCitation && !repeat;
      const img = url
        ? `<img src="${url}" alt="" loading="lazy" decoding="async">`
        : '<div style="height:100%;display:grid;place-items:center;color:var(--ink-3);font-size:.75rem">saved</div>';
      const badge = flagged
        ? `<button type="button" class="thumb__flag thumb__flag--btn" data-review="${escapeHtml(p.pageId)}">review</button>`
        : cite
          ? '<span class="thumb__flag" title="A graphic sheet with no readable text on it — it needs a citation written by hand">no text · cite</span>'
          : repeat
            ? `<span class="thumb__flag thumb__flag--repeat" title="Same page as ${escapeHtml(p.repeatOf)}">repeat</span>`
            : candidate
              ? `<span class="thumb__flag" title="${Math.round((p.repeatScore || 0) * 100)}% of the words match ${escapeHtml(p.repeatCandidateOf)}">possible repeat</span>`
              : '';
      const fixTitle = p.correction
        ? `Fixed: ${[
          p.correction.rotate ? `${p.correction.rotate}°` : '',
          p.correction.contrast ? `contrast ${p.correction.contrast > 0 ? '+' : ''}${p.correction.contrast}` : '',
          p.correction.brightness ? `brightness ${p.correction.brightness > 0 ? '+' : ''}${p.correction.brightness}` : '',
          p.correction.levels ? 'even light' : '',
          p.correction.gray ? 'black and white' : '',
        ].filter(Boolean).join(' · ')}`
        : 'Straighten, even out the light, adjust contrast';
      const acts = `<div class="thumb__acts">
             <button type="button" data-adjust="${escapeHtml(p.pageId)}" title="${escapeHtml(fixTitle)}">${p.correction ? 'Fixed ✓' : 'Fix page'}</button>
             ${candidate ? `<button type="button" data-dup-confirm="${escapeHtml(p.pageId)}">Same page</button>
             <button type="button" data-dup-keep="${escapeHtml(p.pageId)}">Keep both</button>` : ''}
           </div>`;
      return `<figure class="thumb${flagged ? ' thumb--pii' : ''}" style="margin:0">
        ${badge}
        ${img}
        <figcaption class="thumb__tag"><span>p${String(p.seq).padStart(4, '0')}${p.material === 'graphic' ? ' · image' : ''}</span><span>${escapeHtml((p.volunteerName || '').split('-')[0])}</span></figcaption>
        ${p.caption ? `<div class="thumb__cap">${escapeHtml(p.caption.length > 120 ? p.caption.slice(0, 118) + '…' : p.caption)}</div>` : ''}
        ${(p.faces || []).length ? `<div class="thumb__faces">${(p.faces || []).map((f) => {
          const name = f.personId ? archive.personName(f.personId) : '';
          return `<button type="button" class="facechip${name ? ' facechip--named' : ''}" data-page="${escapeHtml(p.pageId)}" data-face="${escapeHtml(f.faceId)}">${escapeHtml(name || 'Who is this?')}</button>`;
        }).join('')}</div>` : ''}
        ${acts}
      </figure>`;
    }).join('');
    const total = byDoc.get(docId).length;
    return `<div class="docgroup">
      <div class="docgroup__head">
        <strong class="mono">${escapeHtml(docId)}</strong>
        <span class="small dimmer">${total} page${total === 1 ? '' : 's'}</span>
      </div>
      <div class="gallery">${cells}</div>
    </div>`;
  }).join('');

  box.innerHTML = html;
}

/* ------------------------------------------------------------------ *
 * confirm dialog
 * ------------------------------------------------------------------ */
function askConfirm({ title, body, confirmLabel = 'Continue', cancelLabel = 'Cancel', danger = false }) {
  const dlg = $('#confirm-dialog');
  $('#confirm-title').textContent = title;
  $('#confirm-body').textContent = body;
  const yes = $('#confirm-yes');
  const no = $('#confirm-no');
  yes.textContent = confirmLabel;
  no.textContent = cancelLabel;
  /* A question that disconnects people is not a normal "continue": it is drawn as the
     dangerous choice, in a different colour, with a button that says what will happen. */
  yes.classList.toggle('btn--danger', !!danger);
  yes.classList.toggle('btn--primary', !danger);

  return new Promise((resolve) => {
    const done = (v) => {
      yes.removeEventListener('click', onYes);
      no.removeEventListener('click', onNo);
      dlg.removeEventListener('cancel', onNo);
      if (dlg.open) dlg.close();
      resolve(v);
    };
    const onYes = () => done(true);
    const onNo = () => done(false);
    yes.addEventListener('click', onYes);
    no.addEventListener('click', onNo);
    dlg.addEventListener('cancel', onNo);
    dlg.showModal();
  });
}

/* ------------------------------------------------------------------ *
 * end session
 * ------------------------------------------------------------------ */
/** Phones and helper laptops that are connected right now, as opposed to ones that left. */
function liveVolunteers() {
  return [...stationsByPeer.values()].filter((s) => s.state === 'live' && s.conn && s.conn.open);
}

/** "Volunteer-01, Volunteer-02 and 2 more" — enough names to recognise the room. */
function nameList(stations) {
  const names = stations.map((s) => s.name || 'a phone');
  if (names.length <= 3) {
    return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  }
  return `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
}

async function endSession() {
  const pending = [...stationsByPeer.values()].reduce((a, s) => a + (s.pending || 0), 0);

  const ok = await askConfirm({
    title: 'End this session?',
    body: pending > 0
      ? `${pending} page${pending === 1 ? '' : 's'} are still uploading from phones. Ending now leaves them queued on those phones — they can rejoin the same session later.`
      : 'Phones will be disconnected. Pages already saved stay in your folder.',
    confirmLabel: pending > 0 ? 'End anyway' : 'End session',
    cancelLabel: 'Keep scanning',
  });
  if (!ok) return;

  /* A second question when people are still in the room. The first one asks "are you done?";
     this one asks "you are about to cut off N volunteers mid-page". Two separate taps, because
     a stray click on a laptop on a table should not empty the room. */
  const live = liveVolunteers();
  if (live.length) {
    const who = nameList(live);
    const stillOk = await askConfirm({
      title: live.length === 1
        ? '1 volunteer is still connected'
        : `${live.length} volunteers are still connected`,
      body: `${who} ${live.length === 1 ? 'is' : 'are'} connected right now and may be mid-page. `
        + 'Ending the session disconnects them: pages already saved stay in your folder, and '
        + 'anything still on a phone waits there until it joins a session again.',
      confirmLabel: live.length === 1 ? 'Disconnect them and end' : 'Disconnect them all and end',
      cancelLabel: 'Keep the session open',
      danger: true,
    });
    if (!stillOk) {
      log.info('end cancelled with', live.length, 'volunteer(s) still connected');
      toast('Session kept open');
      return;
    }
    log.warn('ending with', live.length, 'volunteer(s) still connected ·', who);
  }

  sessionActive = false;
  hostWake.stop();
  trendReset();
  setUrlCode(null);
  /* Ended on purpose: the worklog keeps the counts and says nobody is running. */
  archive.setSessionActive(false);
  if (runState) {
    runState = { ...runState, active: false, endedAt: new Date().toISOString() };
    archive.saveRunState(runState).catch((e) => log.warn('run state save failed', e));
  }
  clearInterval(elapsedTimer);
  try { if (peer) peer.destroy(); } catch { /* already gone */ }
  peer = null;
  cueEnd();

  log.ok('session ended after', archive.pages.length, 'pages');
  const left = destinations.pending();
  if (left) log.info(left, 'page copies still queued for other destinations');
  await destinations.flush();
  paintDestinations();
  showSummary();
}

function showSummary() {
  const pages = archive.pages.length;
  const docs = docCount();
  const vols = new Set(archive.pages.map((p) => p.stationId)).size;
  const secs = startedAt ? Math.round((Date.now() - startedAt) / 1000) : 0;
  const mins = Math.max(1, Math.round(secs / 60));
  const flagged = flaggedCount();

  $('#summary-h').textContent = pages
    ? `${pages} page${pages === 1 ? '' : 's'} safely on disk`
    : 'No pages were captured';

  $('#summary-body').innerHTML = `
    <div class="statgrid">
      <div class="stat"><span class="stat__v num">${pages}</span><span class="stat__l">Pages</span></div>
      <div class="stat"><span class="stat__v num">${docs}</span><span class="stat__l">Documents</span></div>
      <div class="stat"><span class="stat__v num">${vols}</span><span class="stat__l">Volunteers</span></div>
      <div class="stat"><span class="stat__v num">${mins}</span><span class="stat__l">Minutes</span></div>
    </div>
    <p class="small muted" style="margin-top:14px">
      Written to <strong>${escapeHtml(archive.dir ? archive.dir.name : 'downloads')}</strong>:
      <code>images/</code>, <code>archive.jsonl</code>, <code>archive-data.js</code>, <code>viewer.html</code>.
      Open <code>viewer.html</code> directly — no server needed.
    </p>
    ${exactDupCount() ? `<p class="small" style="margin-top:8px">
      ${exactDupCount()} cop${exactDupCount() === 1 ? 'y' : 'ies'} of the same capture
      ${exactDupCount() === 1 ? 'is' : 'are'} kept in <code>duplicates/</code> — nothing was thrown away.
    </p>` : ''}
    ${archive.pages.some((p) => p.repeatOf) ? `<p class="small" style="margin-top:8px">
      ${archive.pages.filter((p) => p.repeatOf).length} page${archive.pages.filter((p) => p.repeatOf).length === 1 ? ' was' : 's were'}
      confirmed as a repeat and left out of the exports.
    </p>` : ''}
    ${candidateCount() ? `<p class="small" style="margin-top:8px">
      ${candidateCount()} page${candidateCount() === 1 ? '' : 's'} may repeat another and ${candidateCount() === 1 ? 'is' : 'are'}
      <strong>still in the exports</strong> — decide in the gallery.
    </p>` : ''}
    ${citationCount() ? `<p class="small" style="margin-top:8px">
      ${citationCount()} graphic sheet${citationCount() === 1 ? ' has' : 's have'} no readable text to cite from —
      they are marked <code>needsCitation</code> in the CSV.
    </p>` : ''}
    ${destinations.targets.map((t) => `<div class="row row--between small" style="padding:4px 0;border-top:1px solid var(--line-soft)">
      <span>${escapeHtml(t.label)}</span>
      <span class="dimmer">${escapeHtml(t.summary())}</span>
    </div>`).join('')}`;

  $('#summary-dialog').showModal();
}

async function shareImpact() {
  const pages = archive.pages.length;
  const docs = docCount();
  const text = `I just digitized ${pages} historical page${pages === 1 ? '' : 's'} across ${docs} document${docs === 1 ? '' : 's'} with ScanBlitz!`;
  const url = archive.collection.nextEventUrl || location.href;
  try {
    if (navigator.share) {
      await navigator.share({ title: 'ScanBlitz', text, url });
      return;
    }
    await navigator.clipboard.writeText(`${text} ${url}`);
    toast('Copied — paste it anywhere');
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    toast(text, 5000);
  }
}

/* ------------------------------------------------------------------ *
 * exports
 * ------------------------------------------------------------------ */
async function runExport(kind) {
  const btns = { pdf: $('#export-pdf'), csv: $('#export-csv'), jsonl: $('#export-jsonl') };
  const btn = btns[kind];
  const original = btn.textContent;
  btn.disabled = true;

  try {
    /* The page that is still committing when somebody presses Export belongs in the
       document. Wait for it, then build from the finished archive. */
    await pageCommits;
    if (!archive.pages.length) { toast('Nothing to export yet'); return; }

    if (kind === 'pdf') {
      btn.textContent = 'Building PDFs…';
      const { files, skipped } = await exportPdfs(archive, log, (p) => {
        btn.textContent = `Building PDFs… ${Math.round(p * 100)}%`;
      });
      toast(`Wrote ${files} PDF${files === 1 ? '' : 's'}${skipped ? `, skipped ${skipped} page(s)` : ''}`);
    } else if (kind === 'csv') {
      btn.textContent = 'Writing CSV…';
      /* A page carrying private text is still a page of the catalogue. This used to hand the
         whole file to `publicOnly` the moment one page was flagged, so two membership forms
         left the CSV without anyone deciding that (2026-12-06: 12 rows for 14 pages). The
         flag is in the record; the row is not dropped, and the toast says so. */
      await exportDublinCoreCsv(archive, log);
      const flagged = flaggedCount();
      toast(flagged
        ? `Dublin Core CSV written — ${flagged} page(s) carry private text and are flagged`
        : 'Dublin Core CSV written');
    } else {
      btn.textContent = 'Writing…';
      await exportJsonl(archive, log);
      toast('archive.jsonl written');
    }
  } catch (e) {
    log.error('export failed', kind, e);
    toast('Export failed — see Logs.');
  } finally {
    btn.disabled = false;
    btn.textContent = original;
  }
}

/**
 * The summary's Done. The session is already over by the time anybody reads the summary, so
 * this puts the host back on the start screen instead of leaving a dead dashboard on the table
 * with no way back except a refresh. Nothing about the folder or the pages is touched.
 */
function finishSummary() {
  const dlg = $('#summary-dialog');
  if (dlg.open) dlg.close();
  const ex = $('#export-dialog');
  if (ex.open) ex.close();

  $('#live').hidden = true;
  $('#setup').hidden = false;
  $('#end-session').hidden = true;
  $('#code-pill').hidden = true;
  $('#join-code').textContent = '——————';
  paintJoinLink();
  stationsByPeer.clear();
  startedAt = 0;
  sessionActive = false;
  hostWake.stop();
  trendReset();

  paintStats();
  paintGallery();
  paintLeaderboard();
  updateStartState();
  paintResume().catch((e) => log.warn('resume card failed', e && e.message));
  window.scrollTo({ top: 0 });
  log.info('back on the start screen ·', archive.pages.length, 'pages still in', archive.dir ? archive.dir.name : 'no folder');
}

/* ------------------------------------------------------------------ *
 * export, at any time
 * ------------------------------------------------------------------ */
function paintExportNote() {
  const note = $('#export-note');
  if (!note) return;
  const flagged = flaggedCount();
  if (!archive.pages.length) {
    note.hidden = false;
    note.textContent = 'There are no pages to export yet.';
    return;
  }
  if (flagged) {
    note.hidden = false;
    note.textContent = `${flagged} page${flagged === 1 ? '' : 's'} still need review, so the Dublin Core CSV leaves ${flagged === 1 ? 'it' : 'them'} out. Clear ${flagged === 1 ? 'it' : 'them'} in the review queue before publishing.`;
  } else {
    note.hidden = true;
  }
}

/* ------------------------------------------------------------------ *
 * lending laptops — the public link and the iframe snippet
 * ------------------------------------------------------------------ *
 * A session can outgrow the laptop that holds it: forty pages land and one reader cannot keep up.
 * `lend.html` is the page a stranger opens — or the iframe somebody pastes into their own site —
 * and this dialog is how the organizer gets that link. The URL carries the session code; the page
 * connects only after the person presses its button, and it shows them their own count and nothing
 * about the documents. Nothing here starts a session, a peer or a download.
 */
function lendUrl() {
  const u = new URL('lend.html', location.href);
  if (code) u.searchParams.set('host', code);
  return u.href;
}

function lendEmbed() {
  return `<iframe src="${lendUrl()}" title="Lend your computer to this ScanBlitz session" `
    + 'width="420" height="620" style="border:0;max-width:100%" loading="lazy"></iframe>';
}

function paintLendDialog() {
  const url = $('#lend-url');
  if (!url) return;
  const link = lendUrl();
  url.value = link;
  $('#lend-embed').value = lendEmbed();
  const openLink = $('#lend-open');
  if (openLink) openLink.href = link;

  const helpers = liveWorkers().length;
  const pill = $('#lend-pill');
  if (pill) {
    pill.textContent = helpers === 1 ? '1 lending' : `${helpers} lending`;
    pill.className = `pill${helpers ? ' pill--ok' : ''}`;
  }
  const note = $('#lend-note');
  if (!note) return;
  if (!code) {
    note.textContent = 'Start a session and this link fills itself in.';
    return;
  }
  const queued = ocrCounts().pending;
  note.textContent = helpers
    ? `${helpers === 1 ? 'One laptop is lending' : `${helpers} laptops are lending`} right now`
      + (queued ? `, with ${queued} page${queued === 1 ? '' : 's'} still to read.` : '.')
    : 'Nobody is lending yet. A laptop that opens the link and presses its button takes pages in '
      + 'turn with this one — and never sees a page.';
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    toast('Select the text and copy it');
    return;
  }
  toast('Copied');
  if (btn) {
    const old = btn.textContent;
    btn.textContent = 'Copied';
    setTimeout(() => { btn.textContent = old; }, 1500);
  }
}

function wireLend() {
  const trigger = $('#open-lend');
  if (!trigger) return;
  trigger.addEventListener('click', () => {
    paintLendDialog();
    $('#lend-dialog').showModal();
  });
  $('#lend-close').addEventListener('click', () => $('#lend-dialog').close());
  const reviewCopy = $('#review-copy');
  if (reviewCopy) reviewCopy.addEventListener('click', (e) => copyText(checkUrl(), e.currentTarget));
  $('#lend-copy-url').addEventListener('click', (e) => copyText($('#lend-url').value, e.currentTarget));
  $('#lend-copy-embed').addEventListener('click', (e) => copyText($('#lend-embed').value, e.currentTarget));
}

/* ------------------------------------------------------------------ *
 * share — one copy button per job, and the sheet for whichever job is being printed
 *
 * The link *is* the job (AGENTS §15), so copying the right one is the whole feature. On the
 * deployed site each copy is the organizer's short form (`bit.ly/scanningparty/#check/7AVJV4`);
 * locally it is the plain page with the code, because the short link resolves to production.
 * ------------------------------------------------------------------ */
function wireShare() {
  const roles = { scan: '#copy-scan', check: '#copy-check', upload: '#copy-upload', lend: '#copy-lend' };
  for (const [role, sel] of Object.entries(roles)) {
    const btn = $(sel);
    if (!btn) continue;
    btn.addEventListener('click', (e) => copyText(roleLink(role, code), e.currentTarget));
  }

  /* The reviewer's link, handed out from the Reviewing card when the machine is not reading. */
  const manualCopy = $('#manual-copy');
  if (manualCopy) manualCopy.addEventListener('click', (e) => copyText(roleLink('check', code), e.currentTarget));
  const manualPrint = $('#manual-print');
  if (manualPrint) manualPrint.addEventListener('click', () => {
    if (!code) { toast('Start a session first — the sheet needs its code.'); return; }
    window.open(joinUrl('check'), '_blank', 'noopener');
  });

  /* One print button per job, in that job's own row: the organizer knows which sheet they want,
     and asking them again in a dialog was one tap too many (owner, 2026-12-02). Each opens the
     sheet already set to its role and prints it. */
  for (const btn of document.querySelectorAll('[data-print-sheet]')) {
    btn.addEventListener('click', () => {
      if (!code) { toast('Start a session first — the sheet needs its code.'); return; }
      window.open(joinUrl(btn.dataset.printSheet), '_blank', 'noopener');
    });
  }
}

function openExport() {
  if (!archive.pages.length) {
    toast('Nothing to export yet');
    return;
  }
  const n = archive.pages.length;
  $('#export-count').textContent = `${n} page${n === 1 ? '' : 's'}`;
  paintExportNote();
  $('#export-dialog').showModal();
}

/* ------------------------------------------------------------------ *
 * continue an archive — this browser's last run, or whatever the folder holds
 * ------------------------------------------------------------------ */
let resumeUseDisk = false;

/**
 * Decides what "resume" would do and says so in the card.
 *
 * The folder is the truth: if it holds more pages than this browser remembers (a refresh that
 * lost IndexedDB, a folder carried in from another laptop, a run that was ended), the card
 * offers to load it from disk. Otherwise the pages are already in memory and resuming just
 * reopens the session under the same code.
 */
async function paintResume() {
  const card = $('#resume-card');
  if (!card) return;
  if (sessionActive) { card.hidden = true; return; }

  const memory = archive.pages.length;
  let disk = 0;
  if (archive.writable) {
    try { disk = (await archive.readManifestFromDisk()).length; } catch { disk = 0; }
  }

  if (!memory && !disk) { card.hidden = true; return; }

  /* What the folder itself says is unfinished. This is the signal that survives a browser whose
     IndexedDB is gone, which is the point of writing the worklog next to the pages. */
  let work = null;
  if (archive.writable) {
    try { work = await archive.readWorklog(); } catch { work = null; }
  }

  resumeUseDisk = disk > memory;
  const count = resumeUseDisk ? disk : memory;
  const needFolder = !archive.writable;
  $('#resume-pages').textContent = `${count} page${count === 1 ? '' : 's'}`;
  $('#resume-why').textContent = (resumeUseDisk
    ? `This folder already holds ${disk} page${disk === 1 ? '' : 's'}. Resume loads them into this laptop — pages still waiting for text go back into the queue, and nothing on disk is rewritten.`
    : `This browser kept ${memory} page${memory === 1 ? '' : 's'} from the last session${runState && runState.code ? ` (${runState.code})` : ''}. Resume reopens it under the same code, so phones that are still trying find this laptop again.`)
    + (worklogSentence(work) ? ` ${worklogSentence(work)}` : '')
    + (needFolder ? ' Choose the save folder first, so the pages have somewhere to go.' : '');
  $('#resume-btn').textContent = resumeUseDisk ? 'Load this folder’s archive' : 'Resume this session';
  /* Nothing can resume into a folder that is not there, and a button that silently does
     nothing is worse than a disabled one that says why. */
  $('#resume-btn').disabled = needFolder;
  card.hidden = false;
}

/** One sentence from the folder's worklog: what it says is still owed, and when it last moved. */
function worklogSentence(work) {
  if (!work || !work.counts || !work.counts.pages) return '';
  const c = work.counts;
  const bits = [];
  if (c.waitingForReview) bits.push(`${c.waitingForReview} still to check by a person`);
  if (c.waitingForParsing) bits.push(`${c.waitingForParsing} still to parse`);
  if (c.failed) bits.push(`${c.failed} failed`);
  if (!bits.length) return 'The folder’s worklog says nothing is left to do.';
  const when = work.updatedAt ? new Date(work.updatedAt).toLocaleString() : '';
  return `The folder’s worklog says ${bits.join(', ')}${when ? ` (written ${when})` : ''}.`;
}

async function resumeFromButton() {
  if (!archive.writable) { toast('Choose the save folder first.'); return; }
  const btn = $('#resume-btn');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Opening…';
  try {
    if (resumeUseDisk) {
      const found = await archive.openFromDisk(log);
      if (!found.pages) { toast('That folder has no archive to resume.'); return; }
      /* The archive carries its own collection, and the start form is filled from memory. Without
         this the form's defaults overwrote the loaded title, prefix and switches in startSession
         (measured: a resumed archive came back as "Untitled collection" with OCR forced on). */
      fillForm();
      paintVlmFields();
      paintFaceLine();
      toast(`Picked up ${found.pages} pages from “${archive.dir.name}”`, 5000);
      log.ok('archive loaded from the folder ·', found.pages, 'pages ·', found.collection.title);
    }
    await startSession({ resume: true });
    destinations.pumpAll();
    log.ok('session resumed from the start screen ·', code, '·', archive.pages.length, 'pages');
  } catch (e) {
    log.error('resume failed', e);
    toast(e && e.message ? e.message : 'The session could not resume.');
  } finally {
    btn.disabled = false;
    btn.textContent = label;
    paintResume().catch(() => {});
  }
}

/* expose a couple of handles for the headed test harness */
window.__SB = {
  archive, log, stationsByPeer, destinations, commitPage, enqueueOcr,
  paintGallery, paintStats, paintLeaderboard, pumpFaces, paintFaceLine, pumpCaptions,
  auditQueue, applyAudit, paintAuditLine, openReview, renderReview, pumpReview, materialLabel,
  reviewState: () => ({
    pageId: reviewPageId, skipped: [...reviewSkipped], busy: reviewBusy,
    queue: auditQueue(archive.pages).map((p) => p.pageId),
  }),
  postCast, castSnapshot, castReady: () => !!castChannel, logs: allLogs,
  urlCode, setUrlCode, ocrCounts, ensureReader, paintOcrLine,
  openExport, paintResume, finishSummary, resumeFromButton, paintRights, RIGHTS,
  paintLendDialog, lendUrl, liveWorkers,
  rightsState: () => ({ picked: rightsPicked, open: rightsOpen }),
  resumeState: () => ({ useDisk: resumeUseDisk, hidden: $('#resume-card').hidden,
    why: $('#resume-why').textContent, label: $('#resume-btn').textContent }),
  cast: {
    request: () => castRequest,
    attach: attachCastConnection,
    post: postCast,
    window: () => castWindow,
    connection: () => castConnection,
  },
};
