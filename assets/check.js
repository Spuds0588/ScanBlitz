/* ScanBlitz — check.js
   Checking pages on a phone: the wizard a volunteer gets when they pick "Check pages" instead of
   "Scan pages".

   It speaks the *same* protocol the extra laptop uses in review mode, so the host does not have
   two kinds of reviewer to reason about:

     phone -> host   { t:'hello', role:'worker', mode:'review' }
     host  -> phone  { t:'welcome', stationId, name, role:'worker', mode:'review' }
     host  -> phone  bin-begin/bin-end with meta { kind:'review', jobId, pageId, docId, seq,
                       reason, flags, material, words, conf, text, look, left }
     phone -> host   { t:'verdict', jobId, pageId, material, checked, skip }

   The sheet stays on screen the whole time (tapping it opens a full-screen look), and one
   question is asked at a time — the mobile half of the manual review that used to need a desk.
*/

import {
  Logger, wireDrawer, applyStoredTheme, copyLogs, initThemeButton, loadPeerJS, peerIdFor,
  BufferSink, STUN_ONLY, toast, isControlFrame, escapeHtml, isLaptop, wireShortcuts,
} from './core.js';
import { MATERIALS, REASONS, verdictSentence, lookDetail } from './audit.js';

const $ = (s) => document.querySelector(s);
const log = new Logger('UI');

const C = {
  code: '',
  peer: null,
  conn: null,
  name: '',
  sink: new BufferSink(log),
  job: null,
  url: null,
  material: '',
  step: 1,
  left: 0,
  done: 0,
  timer: null,
  attempt: 0,
  connecting: false,
  /* The last answer, kept until a new page proves the host received it. A link that dies
     between the tap and the host used to lose the answer silently. */
  outbox: null,
  state: 'idle',      // idle | connecting | connected | away
};

/* Every connect() gets a number; only the newest may finish. Boot, "back online" and a retry
   can all fire inside 300 ms of each other. */
let attemptSeq = 0;

const RETRY_MS = [1000, 2000, 4000, 8000, 15000];

/* ------------------------------------------------------------------ *
 * boot
 * ------------------------------------------------------------------ */
applyStoredTheme();
initThemeButton($('#theme-btn'));
log.attach($('#drawer-body'));
wireDrawer({
  toggle: $('#logs-btn'),
  drawer: $('#drawer'),
  body: $('#drawer-body'),
  copyBtn: $('#copy-logs'),
  closeBtn: $('#drawer-close'),
});
$('#copy-logs').addEventListener('click', (e) => copyLogs(e.currentTarget));

$('#join-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = ($('#code-input').value || '').trim().toUpperCase();
  if (code.length < 4) { toast('Enter the 6-character code from the host'); return; }
  $('#join').hidden = true;
  C.attempt = 0;
  connect(code).catch((err) => {
    if (err && err.superseded) return;
    log.error('join failed', err);
    toast(err && err.message ? err.message : 'Could not join that session.');
    $('#join').hidden = false;
  });
});

$('#skip').addEventListener('click', () => answer({ skip: true }));

/* A checker on a laptop answers with the keyboard: 1–4 for the sheet, Y for the privacy question,
   S to skip. Inert on a phone (no keyboard to show a hint on) and before a page arrives. */
wireShortcuts({
  1: () => pickAnswer(0),
  2: () => pickAnswer(1),
  3: () => pickAnswer(2),
  4: () => pickAnswer(3),
  y: () => pickAnswer(4, '[data-check]'),
  s: () => pressSkip(),
}, { allow: () => isLaptop() && !$('#ask').hidden });

function pickAnswer(index, selector) {
  const btn = selector
    ? $('#answers').querySelector(selector)
    : [...$('#answers').children][index];
  if (!btn || btn.disabled) return false;
  btn.click();
  return true;
}

function pressSkip() {
  const btn = $('#skip');
  if (!btn || btn.disabled) return false;
  btn.click();
  return true;
}
$('#stage').addEventListener('click', () => {
  if (!C.url) return;
  $('#stage').classList.toggle('chk__stage--zoom');
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('#stage').classList.remove('chk__stage--zoom');
});

function rejoin(reason) {
  if (!C.code || C.connecting || (C.conn && C.conn.open)) return;
  log.info('rejoining', reason);
  C.attempt = 0;
  connect(C.code).catch((e) => {
    if (e && e.superseded) return;
    scheduleRetry();
  });
}

window.addEventListener('online', () => rejoin('network back'));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') rejoin('back in the foreground');
});

const hostParam = (new URL(location.href).searchParams.get('host') || '').trim().toUpperCase();
if (hostParam) {
  connect(hostParam).catch((e) => {
    if (e && e.superseded) return;
    log.error('first connect failed', e && e.message ? e.message : e);
    setConn('warn', 'Looking for the host…');
    scheduleRetry();
  });
} else {
  $('#join').hidden = false;
  setConn('warn', 'Not joined');
}

/* ------------------------------------------------------------------ *
 * link
 * ------------------------------------------------------------------ */
function setConn(tone, text) {
  const chip = $('#conn-chip');
  if (!chip) return;
  chip.className = `chip chip--${tone}`;
  $('#conn-text').textContent = text;
}

function superseded() {
  const err = new Error('superseded');
  err.superseded = true;
  return err;
}

function scheduleRetry() {
  clearTimeout(C.timer);
  if (C.connecting) return;
  const wait = RETRY_MS[Math.min(C.attempt, RETRY_MS.length - 1)];
  C.attempt += 1;
  setConn('warn', C.attempt > 1 ? `Reconnecting in ${Math.round(wait / 1000)}s` : 'Reconnecting');
  C.timer = setTimeout(() => {
    connect(C.code).catch((e) => {
      if (e && e.superseded) return;
      scheduleRetry();
    });
  }, wait);
}

/**
 * One link at a time.
 *
 * Reported by the headed check as 60 stations in two minutes, each closing a fifth of a second
 * after opening: every overlapping attempt destroyed the peer of the one before it, so the
 * connection the UI had just called "Connected" was killed by our own retry. Hence the guard,
 * the attempt numbering, and the rule that only the newest attempt may finish.
 */
async function connect(code) {
  C.code = String(code || C.code || '').toUpperCase();
  if (!C.code) throw new Error('no session code');
  if (C.connecting || (C.conn && C.conn.open)) return;
  clearTimeout(C.timer);
  const mine = ++attemptSeq;
  C.connecting = true;
  C.state = 'connecting';
  setConn('warn', 'Connecting');
  try {
    const Peer = await loadPeerJS();
    if (mine !== attemptSeq) throw superseded();
    try { if (C.peer) C.peer.destroy(); } catch { /* already gone */ }
    const peer = new Peer(undefined, { debug: 0, config: { iceServers: STUN_ONLY } });
    C.peer = peer;

    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('the signalling server did not answer')), 15000);
      peer.once('open', () => { clearTimeout(t); resolve(); });
      peer.once('error', (e) => { clearTimeout(t); reject(e || new Error('signalling error')); });
    });
    if (mine !== attemptSeq) throw superseded();

    const conn = peer.connect(peerIdFor(C.code), { reliable: true, serialization: 'binary' });
    C.conn = conn;

    conn.on('open', () => {
      if (C.conn !== conn) return;
      C.attempt = 0;
      C.state = 'connected';
      setConn('ok', 'Connected');
      log.ok('connected to host', C.code, 'as a checker');
      /* The same hello the review laptop sends: the host already knows how to answer it. */
      conn.send({ t: 'hello', role: 'worker', mode: 'review' });
      if (C.outbox) {
        try { conn.send(C.outbox); log.info('re-sent the answer for', C.outbox.pageId); } catch { /* next retry */ }
      }
      if (!C.job) $('#empty').textContent = 'Connected. The first page arrives as soon as one needs a look.';
    });

    conn.on('data', (data) => {
      C.sink.push(data, (meta, buffer) => {
        if (meta.kind === 'review') showPage(meta, buffer);
      });
      if (isControlFrame(data) && data.t !== 'bin-begin' && data.t !== 'bin-end') onHost(data);
    });

    conn.on('close', () => {
      if (C.conn !== conn) return;
      C.conn = null;
      C.state = 'away';
      log.warn('host connection closed');
      setConn('err', 'Host away');
      $('#status').textContent = 'The host went away. Your answers so far are saved; reconnecting…';
      scheduleRetry();
    });

    conn.on('error', (e) => log.error('channel error', e && e.message ? e.message : e));

    peer.on('error', (e) => {
      const type = e && e.type ? e.type : String(e);
      log.error('peer error', type);
      if (type === 'peer-unavailable') {
        setConn('warn', 'Host not open');
        $('#status').textContent = 'That session is not open yet. Waiting for the host…';
        scheduleRetry();
      }
    });
  } finally {
    if (mine === attemptSeq) C.connecting = false;
  }
}

function onHost(data) {
  if (data.t === 'welcome') {
    C.name = data.name || '';
    log.info('host named this station', C.name);
    return;
  }
  if (data.t === 'bye') {
    setConn('err', 'Session ended');
    $('#status').textContent = 'The host ended this session. Thank you.';
  }
}

/* ------------------------------------------------------------------ *
 * one page, one question at a time
 * ------------------------------------------------------------------ */
function showPage(meta, buffer) {
  if (C.url) { URL.revokeObjectURL(C.url); C.url = null; }
  C.job = meta;
  C.material = '';
  C.step = 1;
  C.left = Number(meta.left) || 0;
  /* A new page means the last answer reached the host: nothing left to re-send. */
  C.outbox = null;
  C.url = URL.createObjectURL(new Blob([buffer], { type: 'image/jpeg' }));

  const img = $('#page-img');
  img.src = C.url;
  img.hidden = false;
  img.alt = `Page ${meta.seq || '?'} of ${meta.docId || 'the document'}`;
  $('#stage').classList.remove('chk__stage--empty', 'chk__stage--zoom');
  $('#empty').textContent = '';
  $('#ask').hidden = false;
  $('#status').textContent = '';

  $('#why').textContent = REASONS[meta.reason] || 'A person should look at this page';
  $('#auto').textContent = `${verdictSentence({
    material: meta.material, words: meta.words || 0, conf: meta.conf || 0,
  })} ${lookDetail(meta.look || {})}`.trim();

  const flags = meta.flags || [];
  $('#flags').innerHTML = flags.map((f) => `<div class="chk__flag">`
    + `<strong>${escapeHtml(f.label || 'Private text')}</strong>`
    + `<span>${escapeHtml(f.excerpt || '')}</span></div>`).join('');

  renderStep();
  log.info('page to check', meta.pageId, meta.reason || '', `${C.left} left`);
}

function renderStep() {
  const meta = C.job;
  if (!meta) return;
  const flags = meta.flags || [];
  const twoSteps = flags.length > 0;
  $('#step').textContent = twoSteps
    ? `Question ${C.step} of 2 · page ${meta.seq || '?'} · ${C.left} left`
    : `Page ${meta.seq || '?'} · ${C.left} left`;

  const answers = $('#answers');
  if (C.step === 1) {
    $('#q').textContent = 'What is this page?';
    answers.innerHTML = MATERIALS.map((m, i) => `<button type="button" class="btn has-key" data-mat="${m.id}">`
      + `<strong>${escapeHtml(m.label)}</strong><span>${escapeHtml(m.hint)}</span>`
      + `<kbd class="kbd kbd--corner">${i + 1}</kbd></button>`).join('');
    if (!twoSteps) $('#why').textContent = REASONS[meta.reason] || 'A person should look at this page';
  } else {
    $('#q').textContent = 'May the private text above be published?';
    answers.innerHTML = '<button type="button" class="btn has-key" data-check="1"><strong>Yes, it can be published</strong>'
      + '<span>I have read the flagged text and it is fine to publish</span>'
      + '<kbd class="kbd kbd--corner">Y</kbd></button>';
    $('#why').textContent = flags.length
      ? 'These lines were flagged as private. Only a person can clear them.'
      : '';
  }
  answers.querySelectorAll('[data-mat]').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.mat === C.material));
    btn.addEventListener('click', () => {
      C.material = btn.dataset.mat;
      if ((C.job.flags || []).length) {
        C.step = 2;
        renderStep();
      } else {
        answer({ material: C.material });
      }
    });
  });
  const yes = answers.querySelector('[data-check]');
  if (yes) yes.addEventListener('click', () => answer({ material: C.material, checked: true }));
}

function answer({ material = '', checked = false, skip = false } = {}) {
  const job = C.job;
  if (!job) return;
  const payload = { t: 'verdict', jobId: job.jobId, pageId: job.pageId, material, checked: !!checked, skip: !!skip };
  C.outbox = payload;
  try {
    C.conn.send(payload);
  } catch (e) {
    log.warn('answer could not be sent', e && e.message);
    toast('That answer did not reach the host. It will go again when the link is back.');
    return;
  }
  log.ok('answered', job.pageId, skip ? 'skipped' : (material || 'cleared'), checked ? '(cleared)' : '');
  C.job = null;
  C.done += 1;
  $('#ask').hidden = true;
  $('#answers').innerHTML = '';
  $('#flags').innerHTML = '';
  $('#stage').classList.add('chk__stage--empty');
  const img = $('#page-img');
  img.hidden = true;
  img.removeAttribute('src');
  if (C.url) { URL.revokeObjectURL(C.url); C.url = null; }
  $('#empty').textContent = skip
    ? 'Skipped — the host will ask someone else. Waiting for the next page…'
    : `Sent. ${C.done} checked so far. Waiting for the next page…`;
  setConn('ok', 'Connected');
}

/* A small handle for the headed checks: drive the wizard without a live peer. */
window.__CHK = {
  showPage,
  answer,
  /* The headed check drives the wizard with a stub link instead of a live peer. */
  link: (fake) => { C.conn = fake; },
  state: () => ({
    code: C.code, name: C.name, left: C.left, done: C.done, step: C.step, material: C.material,
    job: C.job, outbox: C.outbox, connecting: C.connecting, linkOpen: !!(C.conn && C.conn.open),
  }),
  setConn,
};
