/* ScanBlitz — join.js
   The printable join sheet. One letter page: the session code and a QR big enough to scan from
   a couple of feet away, for the case where the host laptop is also scanning or checking pages
   and cannot be turned round to face the room.

   It reads the code from its own address bar (`?host=CODE`), which the host dashboard puts there
   when it opens this page in a new tab. `?print=1` makes it print itself once; the button on the
   sheet always prints. Nothing here talks to the host, the camera, or the archive. */

import { applyStoredTheme, toast, shortLinkBase } from './core.js';

const $ = (s) => document.querySelector(s);
const params = new URL(location.href).searchParams;
const code = (params.get('host') || '').trim().toUpperCase();
const title = (params.get('title') || '').trim();

/** The address the QR carries: the scanner page, already holding the code. */
function scanUrl() {
  const u = new URL('scan.html', location.href);
  if (code) u.searchParams.set('host', code);
  return u.toString();
}

/**
 * What a person types if they have no camera. The organizer's short link carries the code in its
 * fragment (`bit.ly/scanningparty/#ABCDEF`), which survives the redirect and lands on the scanner;
 * off the deployed site the long address is shown instead, because the short link is production.
 */
function plainUrl() {
  const short = shortLinkBase();
  if (short) return code ? `${short}#${code}` : short;
  return new URL('scan.html', location.href).href;
}

applyStoredTheme();
document.title = code ? `ScanBlitz — join ${code}` : 'ScanBlitz — join this session';

function drawQr(url) {
  const box = $('#sheet-qr');
  const lib = window.qrcode;
  if (typeof lib !== 'function') return false;
  try {
    const qr = lib(0, 'M');
    qr.addData(url);
    qr.make();
    /* Cell size is nominal: the SVG is scaled to fill the 4.3in box by CSS, and an SVG stays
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
  box.textContent = `No QR yet — open ${plainUrl()} on the phone and type ${code || 'the code'}.`;
}

function paint() {
  $('#sheet-url').textContent = plainUrl();

  if (!code) {
    $('#sheet-code').textContent = 'no code';
    $('#bar-hint').textContent = 'This link has no session code — press Print join info on the host dashboard.';
    $('#sheet-qr').classList.add('sheet__qr--none');
    $('#sheet-qr').textContent = 'The QR goes here';
    return;
  }

  $('#sheet-code').textContent = code;
  if (title) $('#sheet-what').textContent = title;

  /* The library is a deferred CDN script, so it is normally there already; a slow link gets a
     few seconds before the sheet falls back to words. */
  let tries = 0;
  const attempt = () => {
    if (drawQr(scanUrl())) {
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
  $('#bar-hint').textContent = 'Letter size — tape it to the wall or stand it on the table.';
});

/* One small guard against a laminated sheet with a dead QR: the code is on the page as words. */
window.addEventListener('error', (e) => {
  toast(e && e.message ? e.message : 'The sheet could not finish drawing.', 5000);
});
