/* ScanBlitz — joincode.js
   The page behind "Join an existing party". One field, one button: take the six characters and go.

   Which job it lands on comes from the address the person arrived by, never from a question on the
   page (AGENTS §15): `joincode.html?role=check` opens the checking job, and no role means the
   scanner, which is what almost everybody who types a code from a sign is there to do. */

import { applyStoredTheme, toast } from './core.js';

const $ = (sel) => document.querySelector(sel);

const PAGES = { scan: 'scan.html', check: 'check.html', upload: 'bulk.html', lend: 'lend.html' };
const WORDS = {
  scan: { h: 'Join an existing party', lede: 'Type the six-character code your organizer gave you.' },
  check: { h: 'Check pages for a party', lede: 'Type the code your organizer gave you, then work through the pages.' },
  upload: { h: 'Send files to a party', lede: 'Type the code your organizer gave you, then choose the files you already scanned.' },
  lend: { h: 'Lend this computer to a party', lede: 'Type the code your organizer gave you, then press Lend this computer.' },
};

const params = new URL(location.href).searchParams;
const fromHash = (/^#(scan|check|upload|lend)\/?$/.exec(location.hash || '') || [])[1];
const role = (params.get('role') || fromHash || 'scan').toLowerCase();
const cfg = WORDS[role] || WORDS.scan;

applyStoredTheme();
document.title = role === 'scan' ? 'ScanBlitz — join an existing party' : `ScanBlitz — ${cfg.h.toLowerCase()}`;
$('#page-h').textContent = cfg.h;
$('#page-lede').textContent = cfg.lede;

const form = $('#code-form');
const field = $('#code');

/** Six letters and numbers, whatever the person typed or pasted. */
function clean(text) {
  return String(text || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

field.addEventListener('input', () => {
  const next = clean(field.value);
  if (next !== field.value) field.value = next;
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const typed = clean(field.value);
  if (typed.length !== 6) {
    toast('A session code is six letters and numbers.');
    field.focus();
    return;
  }
  const u = new URL(PAGES[role] || PAGES.scan, location.href);
  u.searchParams.set('host', typed);
  location.href = u.toString();
});
