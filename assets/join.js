/* ScanBlitz — join.js
   The printable join sheet. One letter page, in colour: the session code, a QR big enough to scan
   from a couple of feet away, and the three steps for **one** job.

   It reads the code from its own address bar (`?host=CODE`), which the host dashboard puts there
   when it opens this page in a new tab, and the job from `?role=scan|check|upload|lend`. `?print=1`
   makes it print itself once; the button on the sheet always prints. Nothing here talks to the host,
   the camera, or the archive.

   The link *is* the job (AGENTS §15): a sheet printed for checking must carry the checking link, so
   nobody who picks it up can wander into another role. */

import { applyStoredTheme, toast, roleLink } from './core.js';

const $ = (s) => document.querySelector(s);
const params = new URL(location.href).searchParams;
const code = (params.get('host') || '').trim().toUpperCase();
const title = (params.get('title') || '').trim();
const role = (params.get('role') || 'scan').toLowerCase();

/** What each job says, in the words a person standing at the table needs. */
const ROLES = {
  scan: {
    page: 'scan.html',
    label: 'Scanning',
    what: 'Join a scanning party',
    h1: 'Scan a page with your phone',
    steps: [
      'Open the camera app on your phone.',
      'Point it at the square and tap the link that appears.',
      'Press <strong>Start scanning</strong>, then hold the page under your phone.',
    ],
  },
  check: {
    page: 'check.html',
    label: 'Checking pages',
    what: 'Check pages for the archive',
    h1: 'Check the pages, one at a time',
    steps: [
      'Tap the link below, or scan the square.',
      'Press <strong>Join and check pages</strong>.',
      'Answer one question for each page. Skip anything you are unsure of — nothing is decided by a guess.',
    ],
  },
  upload: {
    page: 'bulk.html',
    label: 'Uploading files',
    what: 'Send files that are already scanned',
    h1: 'Send the files you already scanned',
    steps: [
      'Tap the link below, or scan the square.',
      'Drop the images or PDFs into the page, or choose them.',
      'Press <strong>Send to the host</strong>. Each file is saved straight into the archive folder.',
    ],
  },
  lend: {
    page: 'lend.html',
    label: 'Lending a computer',
    what: 'Lend this computer to the party',
    h1: 'Lend this computer to read pages',
    steps: [
      'Tap the link below, or scan the square.',
      'Press <strong>Lend this computer</strong>.',
      'Leave the tab open. You never see a page — only how many this computer read.',
    ],
  },
};

const cfg = ROLES[role] || ROLES.scan;

/** A job's page on this host, carrying the code: what the QR points at. */
function pageUrl(page) {
  const u = new URL(page, location.href);
  if (code) u.searchParams.set('host', code);
  return u.toString();
}

/** What a person types if they have no camera: the short link, with the job in its hash and
    **without** the code — the code is on its own line above, big enough to read across a table.
    Landing on the short link, they enter the code there. */
function typedUrl() {
  return code ? roleLink(role in ROLES ? role : 'scan', code) : pageUrl(cfg.page);
}

applyStoredTheme();
document.title = code ? `ScanBlitz — ${cfg.label.toLowerCase()} ${code}` : `ScanBlitz — join this session`;

function drawQr(url) {
  const box = $('#sheet-qr');
  const lib = window.qrcode;
  if (typeof lib !== 'function') return false;
  try {
    const qr = lib(0, 'M');
    qr.addData(url);
    qr.make();
    /* Cell size is nominal: the SVG is scaled to fill the 3.9in box by CSS, and an SVG stays
       sharp at any size, so the printed QR is as fine as the printer. */
    box.innerHTML = qr.createSvgTag({ cellSize: 10, margin: 2 });
    return true;
  } catch (e) {
    return false;
  }
}

/** No QR library (offline, or the CDN blocked): say what to do instead of printing a blank box. */
function qrFallback() {
  const box = $('#sheet-qr');
  box.classList.add('sheet__qr--none');
  box.textContent = `No QR yet — open ${typedUrl()} and type ${code || 'the code'}.`;
}

function paint() {
  $('#sheet-role').textContent = cfg.label;
  $('#sheet-h1').textContent = cfg.h1;
  $('#sheet-what').textContent = title || cfg.what;
  $('#sheet-steps').innerHTML = cfg.steps
    .map((step, i) => `<li><b>${i + 1}</b><span>${step}</span></li>`)
    .join('');
  $('#bar-title').textContent = `Join sheet — ${cfg.label.toLowerCase()}`;
  $('#sheet-url').textContent = typedUrl();
  $('#sheet-code-inline').textContent = code || '— — — — — —';

  if (!code) {
    $('#sheet-code').textContent = 'no code';
    $('#bar-hint').textContent = 'This link has no session code — print it from the host dashboard.';
    $('#sheet-qr').classList.add('sheet__qr--none');
    $('#sheet-qr').textContent = 'The QR goes here';
    return;
  }

  $('#sheet-code').textContent = code;

  /* The library is a deferred CDN script, so it is normally there already; a slow link gets a
     few seconds before the sheet falls back to words. */
  let tries = 0;
  const attempt = () => {
    if (drawQr(pageUrl(cfg.page))) {
      if (params.get('print') === '1') setTimeout(() => window.print(), 350);
      return;
    }
    tries += 1;
    if (tries > 40) { qrFallback(); return; }
    setTimeout(attempt, 100);
  };
  attempt();
}

paint();

$('#print-btn').addEventListener('click', () => {
  window.print();
});

/* Keep the sheet's own controls honest if the print dialog is dismissed. */
window.addEventListener('afterprint', () => {
  $('#bar-hint').textContent = 'Letter size, in colour — tape it to the wall or stand it on the table.';
});

/* One small guard against a laminated sheet with a dead QR: the code is on the page as words. */
window.addEventListener('error', (e) => {
  toast(e && e.message ? e.message : 'The sheet could not finish drawing.', 5000);
});
