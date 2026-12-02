/* ScanBlitz — audit.js
   The manual half of classification.

   The pixel pass and OCR are good at the common case and wrong at the edges: a photographed
   typed page measures "ink-heavy" and reads `graphic`, a blank back of a letter is not a
   picture, and a scan of a faint pencil page reads as nonsense. A person can always
   disagree, and that answer must stick — `materialSource: 'manual'` is what stops a later
   OCR pass from overwriting it.

   This module holds the rules both sides share: what belongs in the review queue, what a
   person's answer writes, and the one place a manual verdict outranks OCR's refinement.
   Pure functions and plain data, no DOM, so the Host and a worker laptop cannot drift.

   Nothing here identifies anybody. `checked` is a person saying they looked at the flagged
   text, and the record keeps who said so (`auditBy`); the detector never decides it.
*/

import { readableWords } from './archive.js';

/** The words a person sees for a material id. */
export function materialLabel(id) {
  const m = MATERIALS.find((x) => x.id === id);
  return m ? m.label : 'Not decided yet';
}

/** What the machine made of the sheet, in one sentence a person can act on. */
export function verdictSentence(p = {}) {
  const label = materialLabel(p.material);
  const words = p.words != null ? p.words : wordsOf(p);
  const conf = p.conf != null ? p.conf : (p.ocrConf || 0);
  if (p.material === 'graphic') {
    return words < 5
      ? `Filed as ${label}: no words could be read from the sheet.`
      : `Filed as ${label}: only ${words} words could be read, so the sheet is mostly image.`;
  }
  if (p.material === 'blank') return `Filed as ${label}: almost nothing is marked on the sheet.`;
  if (p.material === 'mixed') return 'The pixel pass could not tell what this sheet is.';
  if (!words) return `Filed as ${label}: no words were counted on this page.`;
  return `Filed as ${label}: ${words} words read at ${conf}% confidence.`;
}

/** The measurements behind that sentence, for anyone who wants to see them. */
export function lookDetail(p = {}) {
  return `${Math.round((p.inkCoverage || 0) * 100)}% of the sheet is ink-dark`
    + ` · colour ${(p.colourfulness || 0).toFixed(2)}`
    + ` · share of blank lines ${(p.rowGap || 0).toFixed(2)}`;
}

export const MATERIALS = [
  { id: 'text', label: 'Page of text', hint: 'Handwriting or type' },
  { id: 'graphic', label: 'Picture or map', hint: 'Art, photo, diagram, plan' },
  { id: 'blank', label: 'Blank sheet', hint: 'Nothing on it' },
];

/** Why a page is in the queue, in the words a person reads. */
export const REASONS = {
  flags: 'Private text was found on this page — look before it is published',
  mixed: 'The pixel pass could not tell what this sheet is',
  citation: 'A picture with no readable text — it needs a citation',
  repeat: 'It may repeat another page',
  weak: 'The text was read badly, so the words are not trustworthy',
};

/* OCR confidence below this on a page with real words is a read a person should check. */
export const LOW_CONF = 55;
const WEAK_MIN_WORDS = 5;

/** Recognised words on the page, as the rest of the app counts them. */
export function wordsOf(p) {
  return ((p && p.ocrText) || '').split(/\s+/).filter(Boolean).length;
}

/** `''` when the page needs nobody; otherwise one of `REASONS`. */
export function auditReason(p) {
  if (!p || p.repeatOf) return '';
  if ((p.piiFlags || []).length && !p.reviewCleared) return 'flags';
  if (p.material === 'mixed') return 'mixed';
  if (p.needsCitation) return 'citation';
  if (p.repeatCandidateOf) return 'repeat';
  if (p.ocrStatus === 'done' && (p.ocrConf || 0) < LOW_CONF && wordsOf(p) >= WEAK_MIN_WORDS) return 'weak';
  return '';
}

/**
 * Still waiting for a person.
 *
 * A classification answer (`auditAt`) settles a mixed sheet, a weak read or a citation.
 * A flagged page is not settled by saying what it is: the flags need their own "I looked"
 * (`reviewCleared`), because that is the privacy decision and nothing else stands in for it.
 */
export function needsAudit(p) {
  const reason = auditReason(p);
  if (!reason) return false;
  if (p.auditAt && reason !== 'flags') return false;
  return true;
}

export function auditQueue(pages) {
  return (pages || []).filter(needsAudit);
}

/** OCR refines the pixel pass — unless a person has already answered for this page. */
export function materialAfterOcr(rec, auto) {
  return rec && rec.materialSource === 'manual' && rec.material ? rec.material : auto;
}

/**
 * What one person's answer writes onto the page.
 *
 * `checked` only ever means "I looked at the flagged text and it can be published". A
 * material answer with flags still pending does not clear them by accident.
 */
export function auditPatch(p, {
  material = '', checked = false, by = '', at = new Date().toISOString(), captioning = false,
} = {}) {
  const patch = { auditAt: at, auditBy: by };
  const pick = MATERIALS.find((m) => m.id === material);

  if (!pick) {
    if (checked) patch.reviewCleared = true;
    return patch;
  }

  patch.material = pick.id;
  patch.materialSource = 'manual';
  patch.materialBy = by;
  patch.materialAt = at;
  if (checked || !(p.piiFlags || []).length) patch.reviewCleared = true;

  /* A picture with no words at all is the rare sheet that needs a written citation. Junk from a
     reader that was not sure (`ocrConf` under 55) is not words — the bed's photographs carry
     hundreds of such tokens, and treating them as text quietly stopped this flag firing. */
  patch.needsCitation = pick.id === 'graphic' && readableWords(p) < 5;
  if (pick.id === 'graphic' && captioning && !p.caption) patch.captionStatus = 'pending';
  return patch;
}
