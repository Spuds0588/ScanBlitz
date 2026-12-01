/* ScanBlitz — archive.js
   Host-side storage: folder pick, serialized disk writes, page index, generated viewer,
   and on-demand exports.

   Everything that touches the directory goes through `_serial()`. Two phones acking at the
   same instant used to throw InvalidStateError on archive.jsonl; this is the fix.
*/

import {
  openDB, idbPut, idbGet, idbAll, idbClear, uid, escapeHtml,
} from './core.js';

const DB_NAME = 'scanblitz-host';
const DB_VER = 1;
const HANDLE_KEY = 'dir-handle';

export const DEFAULT_COLLECTION = {
  title: 'Untitled collection',
  source: '',
  rights: 'CC0-1.0',
  prefix: 'Doc',
  piiEnabled: true,
  ocrEnabled: true,
  nextEventUrl: '',
};

/* ------------------------------------------------------------------ *
 * small image helpers
 * ------------------------------------------------------------------ */
export async function makeThumb(blob, maxW = 220, quality = 0.62) {
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, maxW / bmp.width);
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  return await new Promise((res) => c.toBlob(res, 'image/jpeg', quality));
}

/* ------------------------------------------------------------------ *
 * duplicate detection
 *
 * Two kinds of repeat, and they need two different tests.
 *
 * 1. The SAME capture arriving twice — a phone that lost its ack and re-sent, a queue
 *    flushed twice after a reconnect. Caught by a SHA-256 of the bytes: exact, no false
 *    positives, and it costs one digest per page.
 *
 * 2. The same PAGE shot twice — the gate re-armed, or two people covered one stack. The
 *    bytes differ (sensor noise, a few pixels of movement), so the only reliable signal is
 *    the text. 5-word shingle Jaccard on the OCR output separates a re-shot page from a
 *    lookalike document that merely has the same layout.
 *
 * A coarse image hash was tried first and rejected on measurements: two deeds with the same
 * margins and line count came out 7 bits apart (aHash, 1024 bits) while the same page
 * re-shot 6 px over came out 49 — the discriminator was inverted. Text is the signal.
 *
 * Neither path throws a page away: exact repeats land in `duplicates/`, and a page found to
 * repeat another is marked `repeatOf` and held out of the exports.
 * ------------------------------------------------------------------ */
export async function blobHash(blob) {
  const buf = await blobToArrayBuffer(blob);
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Newest-first lookup of a page with the identical bytes. */
export function findExactDuplicate(pages, sha, { max = 800 } = {}) {
  if (!sha) return null;
  const from = Math.max(0, pages.length - max);
  for (let i = pages.length - 1; i >= from; i--) {
    if (pages[i].sha && pages[i].sha === sha) return pages[i];
  }
  return null;
}

/* 5-word shingles, lowercased and stripped to letters and digits. */
function shingles(text, n = 5) {
  const words = String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  const set = new Set();
  for (let i = 0; i + n <= words.length; i++) set.add(words.slice(i, i + n).join(' '));
  return { set, words: words.length };
}

/**
 * Jaccard similarity over 5-word shingles, 0–1.
 * Pages with under 25 recognised words are never called duplicates: a short header or a
 * blank page would otherwise look like every other short page.
 */
export function textSimilarity(a, b) {
  const A = shingles(a);
  const B = shingles(b);
  if (A.words < 25 || B.words < 25) return 0;
  if (!A.set.size || !B.set.size) return 0;
  const [small, big] = A.set.size <= B.set.size ? [A.set, B.set] : [B.set, A.set];
  let inter = 0;
  for (const s of small) if (big.has(s)) inter++;
  return inter / (A.set.size + B.set.size - inter);
}

/* Measured on fixtures: the same page re-shot lands at 0.95+, two lookalike deeds at ~0.25. */
export const TEXT_DUPLICATE = 0.82;

/*
 * Boilerplate is the trap. Two lease agreements off the same template differ in a name, a
 * date and a rent figure — everything else is the same thirty lines of standard language —
 * so whole-text similarity puts them far above 0.82 while they are plainly different pages.
 * Hiding one of those from the exports would be a silent loss.
 *
 * So a second test runs over the *content-bearing* tokens only, and it splits them in two:
 *
 *   numbers  — anything with two or more digits: dates, amounts, case numbers, addresses.
 *              These must survive almost exactly. A changed digit is a different document,
 *              not a bad scan.
 *   words    — long alphabetic tokens: names, places, the substance of a clause. These are
 *              compared with a tolerance of two edits, because a re-shot page really does
 *              come back as AGREEMFNT and surrendcr.
 *
 * A re-shot page passes both. A contract with three fields changed fails on the numbers and
 * on the names. When a page has no numbers at all, that test abstains rather than vetoing.
 */
const tokenize = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);

function numberTokens(text) {
  const set = new Set();
  for (const w of tokenize(text)) if ((w.match(/\d/g) || []).length >= 2) set.add(w);
  return set;
}

function wordTokens(text) {
  const set = new Set();
  for (const w of tokenize(text)) if (w.length >= 6 && !/\d/.test(w)) set.add(w);
  return set;
}

/* Levenshtein distance <= 2, banded and abandoned as soon as a row cannot recover. */
function withinTwoEdits(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 2) return false;
  const n = b.length;
  let prev = new Array(n + 1);
  let cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > 2) return false;
    const t = prev; prev = cur; cur = t;
  }
  return prev[n] <= 2;
}

function jaccard(A, B) {
  if (!A.size || !B.size) return 1;          // nothing to disagree about
  const [small, big] = A.size <= B.size ? [A, B] : [B, A];
  let inter = 0;
  for (const s of small) if (big.has(s)) inter++;
  return inter / (A.size + B.size - inter);
}

function fuzzyJaccard(A, B) {
  if (!A.size || !B.size) return 1;
  const [small, big] = A.size <= B.size ? [A, B] : [B, A];
  const bigList = [...big];
  const used = new Set();
  let matched = 0;
  for (const a of small) {
    if (big.has(a)) { matched++; used.add(a); continue; }
    for (const b of bigList) {
      if (used.has(b)) continue;
      if (withinTwoEdits(a, b)) { matched++; used.add(b); break; }
    }
  }
  const union = A.size + B.size - matched;
  return union ? matched / union : 0;
}

/** How alike are the two texts on the tokens that carry identity? 0–1 each, 1 = abstains. */
export function strongSimilarity(a, b) {
  return {
    numbers: jaccard(numberTokens(a), numberTokens(b)),
    words: fuzzyJaccard(wordTokens(a), wordTokens(b)),
  };
}

/* Numbers almost exactly; words with OCR damage allowed. Measured: re-shot 1.00 / 1.00,
   the same template with three fields changed 0.55 / 0.80. */
export const STRONG_NUMBERS = 0.9;
export const STRONG_WORDS = 0.92;

/**
 * Newest-first scan for a page that *might* be the same sheet. Never decides anything:
 * a candidate has to be confirmed by a person, because the cost of wrongly hiding a page
 * from the exports is a page the organizer never sees again.
 *
 * Returns `{ page, score, strong }` or null.
 */
export function findRepeatCandidate(pages, text, { max = 800, exceptId = null } = {}) {
  if (!text) return null;
  let best = null;
  let bestScore = 0;
  let bestStrong = null;
  const from = Math.max(0, pages.length - max);
  for (let i = pages.length - 1; i >= from; i--) {
    const p = pages[i];
    if (!p.ocrText || p.pageId === exceptId || p.repeatOf) continue;
    /* Whole-text similarity is only a cheap filter now: it skips pages with nothing in
       common before the expensive token work, but it does not get to veto. A short page
       re-shot under different light loses whole shingles and would otherwise be missed. */
    const score = textSimilarity(text, p.ocrText);
    if (score < PREFILTER) continue;
    /* The decision belongs here: boilerplate fails on the tokens that carry identity. */
    const s = strongSimilarity(text, p.ocrText);
    if (s.numbers < STRONG_NUMBERS || s.words < STRONG_WORDS) continue;
    if (score <= bestScore) continue;
    best = p;
    bestScore = score;
    bestStrong = s;
  }
  if (!best) return null;
  return { page: best, score: bestScore, numbers: bestStrong.numbers, words: bestStrong.words };
}

/* Below this, the two pages share nothing worth the fuzzy comparison. */
const PREFILTER = 0.5;

export { PREFILTER as REPEAT_PREFILTER };


export async function blobToArrayBuffer(blob) {
  if (blob instanceof ArrayBuffer) return blob;
  if (blob.arrayBuffer) return blob.arrayBuffer();
  return await new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = () => rej(fr.error);
    fr.readAsArrayBuffer(blob);
  });
}

/* ------------------------------------------------------------------ *
 * Archive
 * ------------------------------------------------------------------ */
export class Archive {
  constructor(log) {
    this.log = log;
    this.dir = null;
    this.pendingHandle = null;
    this.pages = [];              // in-memory index, mirrors archive.jsonl
    this.collection = { ...DEFAULT_COLLECTION };
    this._chain = Promise.resolve();
    this._jsonlOffset = 0;
    this._db = null;
    this._viewerDirty = false;
    this._viewerTimer = null;
    /* Set by the host: lets extra destinations copy the generated manifests too. */
    this.onManifestWritten = null;
  }

  /* -- mutex ------------------------------------------------------- */
  _serial(fn) {
    const run = this._chain.then(fn, fn);
    // Keep the chain alive even when fn rejects.
    this._chain = run.then(() => undefined, () => undefined);
    return run;
  }

  /* -- indexeddb --------------------------------------------------- */
  async db() {
    if (this._db) return this._db;
    this._db = await openDB(DB_NAME, DB_VER, (db) => {
      if (!db.objectStoreNames.contains('pages')) db.createObjectStore('pages', { keyPath: 'pageId' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    });
    return this._db;
  }

  async saveSessionMeta() {
    try {
      const db = await this.db();
      await idbPut(db, 'kv', { collection: this.collection, jsonlOffset: this._jsonlOffset }, 'session');
    } catch (e) { this.log.warn('idb session meta failed', e); }
  }

  async loadSessionMeta() {
    try {
      const db = await this.db();
      const v = await idbGet(db, 'kv', 'session');
      if (v && v.collection) this.collection = { ...DEFAULT_COLLECTION, ...v.collection };
      if (v && typeof v.jsonlOffset === 'number') this._jsonlOffset = v.jsonlOffset;
      this.pages = await idbAll(db, 'pages');
      this.pages.sort((a, b) => (a.capturedAt || '').localeCompare(b.capturedAt || ''));
      this.log.info('restored index from indexeddb', this.pages.length, 'pages');
      return true;
    } catch (e) {
      this.log.warn('idb restore failed', e);
      return false;
    }
  }

  /* -- run state --------------------------------------------------- *
   * What a reload, a crash or a closed lid needs to put the party back together: the
   * session code (so phones can find the same peer id again), when it started, and
   * whether it was still live. Pages and their ocrStatus already live in `pages`.
   */
  async saveRunState(state) {
    const db = await this.db();
    await idbPut(db, 'kv', state, 'run');
  }

  async loadRunState() {
    try {
      const db = await this.db();
      return (await idbGet(db, 'kv', 'run')) || null;
    } catch (e) {
      this.log.warn('run state read failed', e);
      return null;
    }
  }

  /* -- folder ------------------------------------------------------ */
  static fsSupported() {
    return typeof window.showDirectoryPicker === 'function';
  }

  async pickFolder(log = this.log) {
    if (!Archive.fsSupported()) throw new Error('This browser cannot write to a folder. Use Chrome or Edge on the desktop.');
    const dir = await window.showDirectoryPicker({ id: 'scanblitz-archive', mode: 'readwrite', startIn: 'documents' });
    const ok = await this._verifyWritable(dir, log);
    if (!ok) throw new Error('That folder is not writable.');
    this.dir = dir;
    try {
      const db = await this.db();
      await idbPut(db, 'kv', dir, HANDLE_KEY);
    } catch (e) { log.warn('could not remember folder handle', e); }
    log.ok('archive folder ready:', dir.name);
    return dir;
  }

  async restoreFolder(log = this.log) {
    try {
      const db = await this.db();
      const h = await idbGet(db, 'kv', HANDLE_KEY);
      if (!h) return { state: 'none' };
      const perm = await h.queryPermission({ mode: 'readwrite' });
      if (perm === 'granted') {
        this.dir = h;
        log.ok('archive folder restored:', h.name);
        return { state: 'granted', name: h.name };
      }
      this.pendingHandle = h;
      log.info('archive folder needs re-permission:', h.name);
      return { state: 'prompt', name: h.name };
    } catch (e) {
      log.warn('folder restore failed', e);
      return { state: 'none' };
    }
  }

  async regrantFolder(log = this.log) {
    if (!this.pendingHandle) return false;
    const perm = await this.pendingHandle.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') { log.warn('permission denied'); return false; }
    this.dir = this.pendingHandle;
    this.pendingHandle = null;
    log.ok('archive folder re-granted:', this.dir.name);
    return true;
  }

  async _verifyWritable(dir, log) {
    try {
      const fh = await dir.getFileHandle('.scanblitz-write-test', { create: true });
      const w = await fh.createWritable();
      await w.write('ok');
      await w.close();
      await dir.removeEntry('.scanblitz-write-test');
      return true;
    } catch (e) {
      log.error('folder write test failed', e);
      return false;
    }
  }

  get writable() { return !!this.dir; }

  /** Reads the on-disk manifest, so a reload can pick the session back up. */
  async readManifestFromDisk() {
    if (!this.dir) return [];
    try {
      const fh = await this.dir.getFileHandle('archive.jsonl');
      const file = await fh.getFile();
      const text = await file.text();
      this._jsonlOffset = file.size;
      const rows = text.split('\n').filter(Boolean).map((l) => {
        try { return JSON.parse(l); } catch { return null; }
      }).filter(Boolean);
      this.log.info('read disk manifest', rows.length, 'rows');
      return rows;
    } catch (e) {
      if (e && e.name !== 'NotFoundError') this.log.warn('manifest read failed', e);
      return [];
    }
  }

  /* -- ids --------------------------------------------------------- */
  nextDocId() {
    const re = new RegExp(`^${this.collection.prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`);
    let max = 0;
    for (const p of this.pages) {
      const m = re.exec(p.docId || '');
      if (m) max = Math.max(max, parseInt(m[1], 10));
    }
    return `${this.collection.prefix}-${String(max + 1).padStart(4, '0')}`;
  }

  pagesInDoc(docId) {
    return this.pages.filter((p) => p.docId === docId);
  }

  /* -- write ------------------------------------------------------- */
  /**
   * @param {{pageId:string, docId:string, seq:number, blob:Blob, thumb:Blob|null,
   *          stationId:string, volunteerName:string, quality:object}} capture
   * @returns {Promise<object>} the archive record
   */
  async addPage(capture) {
    const rec = {
      pageId: capture.pageId,
      docId: capture.docId,
      seq: capture.seq,
      relativePath: `images/${capture.docId}/p${String(capture.seq).padStart(4, '0')}_${capture.pageId}.jpg`,
      stationId: capture.stationId,
      volunteerName: capture.volunteerName,
      bytes: capture.blob.size,
      capturedAt: capture.capturedAt || new Date().toISOString(),
      savedAt: null,
      status: 'accepted',
      collection: {
        title: this.collection.title,
        source: this.collection.source,
        rights: this.collection.rights,
      },
      quality: capture.quality || null,
      sha: capture.sha || '',
      repeatOf: null,
      duplicates: [],
      ocrStatus: this.collection.ocrEnabled ? 'pending' : 'off',
      ocrText: '',
      piiFlags: [],
      reviewCleared: true,
    };

    await this._serial(async () => {
      if (!this.dir) throw new Error('No archive folder selected');

      const images = await this.dir.getDirectoryHandle('images', { create: true });
      const docDir = await images.getDirectoryHandle(capture.docId, { create: true });
      const fh = await docDir.getFileHandle(rec.relativePath.split('/').pop(), { create: true });
      const w = await fh.createWritable();
      await w.write(capture.blob);
      await w.close();

      rec.savedAt = new Date().toISOString();

      const line = JSON.stringify(rec) + '\n';
      const jh = await this.dir.getFileHandle('archive.jsonl', { create: true });
      const jw = await jh.createWritable({ keepExistingData: true });
      await jw.seek(this._jsonlOffset);
      await jw.write(line);
      await jw.close();
      this._jsonlOffset += new Blob([line]).size;
    });

    this.pages.push(rec);
    try {
      const db = await this.db();
      // 'pages' uses an in-line keyPath, so no explicit key may be passed.
      await idbPut(db, 'pages', { ...rec, thumb: capture.thumb || null, ocrText: '' });
    } catch (e) { this.log.warn('index persist failed', e); }

    this._scheduleViewer();
    this.log.ok('page on disk', rec.relativePath, rec.bytes, 'bytes');
    return rec;
  }

  /**
   * A repeat of a page that is already in the archive.
   *
   * The bytes go to `duplicates/<docId>/…` — outside `images/`, so the viewer, the PDFs and
   * the Dublin Core CSV never see them — and the page they repeat carries the record, so
   * `archive.jsonl` still accounts for every file on disk.
   */
  async addDuplicate({ pageId, docId, seq, blob, stationId, volunteerName, capturedAt }, ofPage) {
    const name = `p${String(seq || ofPage.seq).padStart(4, '0')}_${pageId}.jpg`;
    const relativePath = `duplicates/${docId}/${name}`;

    await this._serial(async () => {
      if (!this.dir) throw new Error('No archive folder selected');
      const dupDir = await this.dir.getDirectoryHandle('duplicates', { create: true });
      const docDir = await dupDir.getDirectoryHandle(docId, { create: true });
      const fh = await docDir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(blob);
      await w.close();
    });

    const entry = {
      pageId,
      stationId: stationId || '',
      volunteerName: volunteerName || '',
      relativePath,
      bytes: blob.size,
      capturedAt: capturedAt || new Date().toISOString(),
    };
    await this.updatePage(ofPage.pageId, { duplicates: [...(ofPage.duplicates || []), entry] });
    this.log.info('repeat page kept aside as a copy of', ofPage.pageId, relativePath);
    return { relativePath, of: ofPage.pageId };
  }

  /** Persist an OCR/PII update for one page (index + rewrite of the jsonl is deferred). */
  async updatePage(pageId, patch) {
    const i = this.pages.findIndex((p) => p.pageId === pageId);
    if (i < 0) return null;
    Object.assign(this.pages[i], patch);
    try {
      const db = await this.db();
      const prev = await idbGet(db, 'pages', pageId);
      await idbPut(db, 'pages', { ...(prev || this.pages[i]), ...this.pages[i], ...patch });
    } catch (e) { this.log.warn('index update failed', e); }
    this._scheduleViewer();
    return this.pages[i];
  }

  /**
   * Rewrites archive.jsonl + archive-data.js + viewer.html from memory.
   * Debounced; called after page writes and OCR updates.
   */
  _scheduleViewer() {
    this._viewerDirty = true;
    if (this._viewerTimer) return;
    this._viewerTimer = setTimeout(() => {
      this._viewerTimer = null;
      if (!this._viewerDirty) return;
      this._viewerDirty = false;
      this.writeManifest().catch((e) => this.log.warn('manifest write failed', e));
    }, 1200);
  }

  async writeManifest() {
    if (!this.dir) return;
    const jsonl = this.pages.map((p) => JSON.stringify(p)).join('\n') + (this.pages.length ? '\n' : '');
    const data = `window.__SB_ARCHIVE = ${JSON.stringify({
      generatedAt: new Date().toISOString(),
      collection: this.collection,
      pages: this.pages,
    })};`;
    const viewer = buildViewerHtml();

    await this._serial(async () => {
      const jh = await this.dir.getFileHandle('archive.jsonl', { create: true });
      const jw = await jh.createWritable();
      await jw.write(jsonl);
      await jw.close();
      this._jsonlOffset = new Blob([jsonl]).size;

      const dh = await this.dir.getFileHandle('archive-data.js', { create: true });
      const dw = await dh.createWritable();
      await dw.write(data);
      await dw.close();

      const vh = await this.dir.getFileHandle('viewer.html', { create: true });
      const vw = await vh.createWritable();
      await vw.write(viewer);
      await vw.close();
    });
    this.log.debug('manifest + viewer written', this.pages.length);

    if (typeof this.onManifestWritten === 'function') {
      Promise.resolve()
        .then(() => this.onManifestWritten())
        .catch((e) => this.log.warn('manifest fan-out failed', e));
    }
  }

  async clearIndex() {
    try {
      const db = await this.db();
      await idbClear(db, 'pages');
    } catch (e) { this.log.warn('index clear failed', e); }
    this.pages = [];
    this._jsonlOffset = 0;
  }
}

/* ------------------------------------------------------------------ *
 * generated viewer.html (works from file://, no server, no network)
 * ------------------------------------------------------------------ */
export function buildViewerHtml() {
  // Closing script tags are escaped so this template can never terminate its own script.
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ScanBlitz archive</title>
<style>
:root{color-scheme:light dark;--bg:#fff;--fg:#14181a;--mut:#5b666c;--line:#dcdfda;--sf:#f5f6f4}
@media (prefers-color-scheme:dark){:root{--bg:#0c0f11;--fg:#e8ecee;--mut:#a9b4ba;--line:#2a3237;--sf:#14181b}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif}
.wrap{max-width:1100px;margin:0 auto;padding:20px 16px 60px}
h1{font-size:1.3rem;margin:0 0 4px}
h2{font-size:1rem;margin:26px 0 8px}
.mut{color:var(--mut);font-size:.88rem}
.doc{border:1px solid var(--line);border-radius:12px;padding:14px;margin:14px 0;background:var(--sf)}
.pages{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;margin-top:10px}
figure{margin:0;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:var(--bg)}
figure img{width:100%;display:block}
figcaption{padding:4px 6px;font-size:.7rem;color:var(--mut);font-family:ui-monospace,Menlo,monospace}
.flag{color:#8a5a00}
@media (prefers-color-scheme:dark){.flag{color:#f0c267}}
a{color:inherit}
</style></head><body><div class="wrap">
<h1 id="t">ScanBlitz archive</h1>
<div class="mut" id="m">Loading…</div>
<div id="out"></div>
<p class="mut" style="margin-top:40px">Generated by ScanBlitz. No server required.</p>
</div>
<script src="archive-data.js">\x3C/script>
<script>
(function(){
  var A = window.__SB_ARCHIVE || {pages:[],collection:{}};
  var esc = function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
  var t = A.collection && A.collection.title ? A.collection.title : 'ScanBlitz archive';
  document.getElementById('t').textContent = t;
  var docs = {};
  (A.pages||[]).forEach(function(p){ if (p.repeatOf) return; (docs[p.docId] = docs[p.docId] || []).push(p); });
  var ids = Object.keys(docs).sort();
  var total = (A.pages||[]).filter(function(p){ return !p.repeatOf; }).length;
  var repeats = (A.pages||[]).length - total;
  document.getElementById('m').textContent = ids.length + ' document' + (ids.length===1?'':'s') + ' · ' + total + ' page' + (total===1?'':'s')
    + (A.collection && A.collection.source ? ' · ' + A.collection.source : '')
    + (A.collection && A.collection.rights ? ' · ' + A.collection.rights : '')
    + (repeats ? ' · ' + repeats + ' repeat page' + (repeats === 1 ? '' : 's') + ' left out' : '');
  var out = document.getElementById('out');
  if (!ids.length) { out.innerHTML = '<p class="mut">No pages yet.</p>'; return; }
  var html = ids.map(function(id){
    var pages = docs[id].slice().sort(function(a,b){return a.seq-b.seq;});
    var imgs = pages.map(function(p){
      var flag = (p.piiFlags && p.piiFlags.length) ? ' <span class="flag">⚑ needs review</span>' : '';
      return '<figure><img loading="lazy" src="' + esc(p.relativePath) + '" alt="' + esc(p.docId + ' page ' + p.seq) + '">'
        + '<figcaption>p' + String(p.seq).padStart(4,'0') + flag + '</figcaption></figure>';
    }).join('');
    return '<div class="doc"><strong>' + esc(id) + '</strong>'
      + '<div class="mut">' + pages.length + ' page' + (pages.length===1?'':'s') + '</div>'
      + '<div class="pages">' + imgs + '</div></div>';
  }).join('');
  out.innerHTML = html;
})();
\x3C/script>
</body></html>`;
}

/* ------------------------------------------------------------------ *
 * exports
 * ------------------------------------------------------------------ */
let pdfLib = null;
async function loadPdfLib() {
  if (pdfLib) return pdfLib;
  pdfLib = import('https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/+esm');
  return pdfLib;
}

/** Reads a page's JPEG back off disk so exports never depend on memory. */
export async function pageBlob(archive, rec) {
  if (!archive.dir) return null;
  try {
    const images = await archive.dir.getDirectoryHandle('images');
    const docDir = await images.getDirectoryHandle(rec.docId);
    const fh = await docDir.getFileHandle(rec.relativePath.split('/').pop());
    return await fh.getFile();
  } catch {
    return null;
  }
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Multi-page PDFs, one per document, written into the archive folder (or downloaded).
 * @returns {Promise<{files:number, skipped:number}>}
 */
export async function exportPdfs(archive, log, onProgress = null) {
  const { PDFDocument } = await loadPdfLib();
  const docs = {};
  for (const p of archive.pages) {
    if (p.repeatOf) continue;        // the same page scanned twice is one page in the PDF
    (docs[p.docId] = docs[p.docId] || []).push(p);
  }

  const ids = Object.keys(docs).sort();
  let files = 0;
  let skipped = 0;

  const out = archive.dir ? await archive.dir.getDirectoryHandle('pdf', { create: true }) : null;

  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const pdf = await PDFDocument.create();
    pdf.setTitle(`${archive.collection.title} — ${id}`);
    pdf.setSubject(archive.collection.source || '');
    pdf.setCreator('ScanBlitz');

    const pages = docs[id].slice().sort((a, b) => a.seq - b.seq);
    for (const rec of pages) {
      const blob = await pageBlob(archive, rec);
      if (!blob) { skipped++; continue; }
      const buf = await blobToArrayBuffer(blob);
      let img;
      try {
        img = await pdf.embedJpg(buf);
      } catch {
        skipped++;
        continue;
      }
      const page = pdf.addPage([img.width, img.height]);
      page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    }

    if (pdf.getPageCount() === 0) { skipped++; continue; }
    const bytes = await pdf.save();
    const name = `${id}.pdf`;
    if (out) {
      const fh = await out.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(bytes);
      await w.close();
    } else {
      download(new Blob([bytes], { type: 'application/pdf' }), name);
    }
    files++;
    if (onProgress) onProgress((i + 1) / ids.length);
    log.info('pdf written', name, pdf.getPageCount(), 'pages');
  }
  return { files, skipped };
}

/** Dublin Core CSV, the shape Internet Archive and Omeka both accept. */
export function buildDublinCoreCsv(archive, { publicOnly = false } = {}) {
  const cols = ['identifier', 'title', 'creator', 'date', 'description', 'subject',
    'coverage', 'rights', 'type', 'format', 'source', 'language', 'relation'];

  const q = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const rows = [cols.join(',')];
  const pages = archive.pages
    .filter((p) => (publicOnly ? p.reviewCleared && !(p.piiFlags || []).length : true))
    .filter((p) => !p.repeatOf)      // a detected repeat is not another page of the document
    .slice()
    .sort((a, b) => (a.docId + String(a.seq).padStart(6, '0')).localeCompare(b.docId + String(b.seq).padStart(6, '0')));

  for (const p of pages) {
    rows.push([
      p.pageId,
      `${p.docId} page ${p.seq}`,
      p.volunteerName || '',
      (p.capturedAt || '').slice(0, 10),
      (p.ocrText || '').slice(0, 1200).replace(/\s+/g, ' '),
      archive.collection.title || '',
      p.docId,
      archive.collection.rights || '',
      'Text',
      'image/jpeg',
      archive.collection.source || '',
      'en',
      p.relativePath,
    ].map(q).join(','));
  }
  return rows.join('\r\n') + '\r\n';
}

export async function exportDublinCoreCsv(archive, log, opts = {}) {
  const csv = buildDublinCoreCsv(archive, opts);
  const name = `${(archive.collection.prefix || 'scanblitz')}-dublin-core.csv`;
  if (archive.dir) {
    const fh = await archive.dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(csv);
    await w.close();
  } else {
    download(new Blob([csv], { type: 'text/csv' }), name);
  }
  log.ok('dublin core csv written', name);
  return name;
}

export async function exportJsonl(archive, log) {
  const jsonl = archive.pages.map((p) => JSON.stringify(p)).join('\n') + '\n';
  const name = 'archive.jsonl';
  if (archive.dir) {
    const fh = await archive.dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(jsonl);
    await w.close();
  } else {
    download(new Blob([jsonl], { type: 'application/x-ndjson' }), name);
  }
  log.ok('jsonl written', name);
  return name;
}
