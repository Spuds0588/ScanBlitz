/* ScanBlitz — targets.js
   Extra destinations for the archive, each with its own queue and its own ack state.

   The save folder chosen in setup is the primary archive and Archive writes it first.
   A target only ever *copies out of that folder*, never the other way round, so an
   unplugged USB stick or an unconfigured cloud account can never make the host drop a
   page or stall a capture.

   Two kinds ship here:

     FolderTarget — a second directory handle (external USB, SD card, or a folder inside
                    a desktop-sync app). Phase 3: redundancy with no account and no
                    network, which is also the zero-OAuth answer to Phase 2.

     CloudTarget  — Google Drive (drive.file) and OneDrive. Scaffolded only. Jobs pile up
                    in `waiting` with a visible reason; nothing pretends to upload.
                    The upload body is the one thing left for the day the app
                    registrations exist.
*/

import { idbPut, idbGet, sleep } from './core.js';
import { pageBlob } from './archive.js';

export const MAX_ATTEMPTS = 5;
const BACKOFF_MS = [3000, 10000, 30000, 90000, 180000];
const STATE_KEY = 'destinations';
/* The files that make a folder self-describing. `worklog.json` rides along so a backup also says
   what was still unfinished when it was made. */
const MANIFEST_FILES = ['archive.jsonl', 'archive-data.js', 'viewer.html', 'worklog.json'];

/* ------------------------------------------------------------------ *
 * base
 * ------------------------------------------------------------------ */
export class Target {
  constructor({ id, label, kind, note = '' }) {
    this.id = id;
    this.label = label;
    this.kind = kind;
    this.note = note;
    this.jobs = [];
    this.pumping = false;
    this.timer = null;
    this.lastError = '';
  }

  /** Can this target accept bytes right now? */
  get ready() { return false; }

  /** Why jobs are parked instead of failing. Empty when ready. */
  get waitingReason() { return ''; }

  /** Called by the manager once the bytes are known to be fetchable. */
  async write(job, blob) {
    throw new Error(`${this.label} has no writer installed`);
  }

  counts() {
    const c = { queued: 0, writing: 0, done: 0, failed: 0, waiting: 0 };
    for (const j of this.jobs) c[j.state] = (c[j.state] || 0) + 1;
    return c;
  }

  /** One short line for the UI. Never claims success it cannot show. */
  summary() {
    const c = this.counts();
    const total = this.jobs.length;
    if (!total) return 'no pages yet';
    if (c.done === total) return `${c.done}/${total} copied`;
    if (c.waiting === total) return `${total} waiting — ${this.waitingReason}`;
    const bits = [`${c.done}/${total} copied`];
    if (c.queued || c.writing) bits.push(`${c.queued + c.writing} queued`);
    if (c.failed) bits.push(`${c.failed} failed`);
    return bits.join(', ');
  }

  resetFailed() {
    let n = 0;
    for (const j of this.jobs) {
      if (j.state === 'failed') { j.state = this.ready ? 'queued' : 'waiting'; j.attempts = 0; n++; }
      else if (j.state === 'waiting' && this.ready) { j.state = 'queued'; n++; }
    }
    return n;
  }
}

/* ------------------------------------------------------------------ *
 * folder target — Phase 3, live mirror
 * ------------------------------------------------------------------ */
async function verifyWritable(dir, log) {
  try {
    const fh = await dir.getFileHandle('.scanblitz-write-test', { create: true });
    const w = await fh.createWritable();
    await w.write('ok');
    await w.close();
    await dir.removeEntry('.scanblitz-write-test');
    return true;
  } catch (e) {
    if (log) log.error('backup folder write test failed', e);
    return false;
  }
}

export class FolderTarget extends Target {
  constructor(opts = {}) {
    super({
      id: opts.id || 'backup',
      label: opts.label || 'Backup folder',
      kind: 'folder',
      note: opts.note
        || 'A second drive — a USB stick, an SD card, or a folder inside a sync app. Kept in step with the save folder as pages arrive.',
    });
    this.dir = null;
    this.pending = null;
    this.handleKey = `${this.id}-handle`;
  }

  get ready() { return !!this.dir; }
  get waitingReason() {
    if (this.pending) return 'needs permission';
    return 'no folder chosen';
  }

  async pick(db, log) {
    try {
      const dir = await window.showDirectoryPicker({ id: 'scanblitz-backup', mode: 'readwrite', startIn: 'documents' });
      if (!(await verifyWritable(dir, log))) throw new Error('That folder is not writable.');
      this.dir = dir;
      this.pending = null;
      if (db) {
        try { await idbPut(db, 'kv', dir, this.handleKey); } catch (e) { log.warn('could not remember backup folder', e); }
      }
      this.resetFailed();
      log.ok('backup folder ready:', dir.name);
      return dir;
    } catch (e) {
      if (e && e.name === 'AbortError') { log.info('backup folder pick cancelled'); return null; }
      throw e;
    }
  }

  async restore(db, log) {
    try {
      const h = await idbGet(db, 'kv', this.handleKey);
      if (!h) return { state: 'none' };
      const perm = await h.queryPermission({ mode: 'readwrite' });
      if (perm === 'granted') {
        this.dir = h;
        log.ok('backup folder restored:', h.name);
        return { state: 'granted', name: h.name };
      }
      this.pending = h;
      log.info('backup folder needs re-permission:', h.name);
      return { state: 'prompt', name: h.name };
    } catch (e) {
      log.warn('backup folder restore failed', e);
      return { state: 'none' };
    }
  }

  async regrant(log) {
    if (!this.pending) return false;
    const perm = await this.pending.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') return false;
    this.dir = this.pending;
    this.pending = null;
    this.resetFailed();
    log.ok('backup folder re-granted:', this.dir.name);
    return true;
  }

  async write(job, blob) {
    if (!this.dir) throw new Error('No backup folder is available');
    const images = await this.dir.getDirectoryHandle('images', { create: true });
    const docDir = await images.getDirectoryHandle(job.docId, { create: true });
    const fh = await docDir.getFileHandle(job.file, { create: true });
    const w = await fh.createWritable();
    await w.write(blob);
    await w.close();
  }

  /** Copies the generated manifest files too, so the backup opens on its own. */
  async writeManifest(sourceDir, log) {
    if (!this.dir || !sourceDir) return 0;
    let n = 0;
    for (const name of MANIFEST_FILES) {
      try {
        const fh = await sourceDir.getFileHandle(name);
        const file = await fh.getFile();
        const out = await this.dir.getFileHandle(name, { create: true });
        const w = await out.createWritable();
        await w.write(file);
        await w.close();
        n++;
      } catch (e) {
        if (!(e && e.name === 'NotFoundError')) log.warn('backup manifest copy failed', name, e && e.message);
      }
    }
    return n;
  }
}

/* ------------------------------------------------------------------ *
 * cloud targets — Phase 2, waiting on app registration
 * ------------------------------------------------------------------ */
export class CloudTarget extends Target {
  constructor({ id, label, scope, registration, note }) {
    super({ id, label, kind: 'cloud', note });
    this.scope = scope;
    this.registration = registration;
  }

  /* Flipped to true by an installed adapter. Left false on purpose: an adapter that
     half-uploads is worse than one that says it is not ready. */
  get ready() { return this.registered === true; }

  get waitingReason() { return 'waiting for app registration'; }

  async write(job, blob) {
    // TODO(phase 2): OAuth token exchange in a popup, then a multipart resumable upload
    // with this scope. Until a client id exists there is nothing honest to send.
    throw new Error(`${this.label} uploads are not installed (${this.registration})`);
  }
}

export function defaultTargets() {
  return [
    new FolderTarget(),
    new CloudTarget({
      id: 'drive',
      label: 'Google Drive',
      scope: 'https://www.googleapis.com/auth/drive.file',
      registration: 'needs a Google Cloud OAuth client',
      note: 'Off until a client ID exists. The drive.file scope means ScanBlitz only sees files it created itself.',
    }),
    new CloudTarget({
      id: 'onedrive',
      label: 'OneDrive',
      scope: 'Files.ReadWrite.AppFolder',
      registration: 'needs an Azure app registration',
      note: 'Off until an app registration exists. Uses the app folder, so it cannot read the rest of the drive.',
    }),
  ];
}

/* ------------------------------------------------------------------ *
 * manager
 * ------------------------------------------------------------------ */
export class DestinationManager {
  constructor(archive, log) {
    this.archive = archive;
    this.log = log;
    this.targets = [];
    this.onChange = null;
    this._saveTimer = null;
  }

  add(target) { this.targets.push(target); return target; }
  get(id) { return this.targets.find((t) => t.id === id) || null; }
  db() { return this.archive.db(); }

  async restore() {
    const db = await this.db();
    let saved = {};
    try { saved = (await idbGet(db, 'kv', STATE_KEY)) || {}; } catch (e) { this.log.warn('destination state read failed', e); }

    for (const t of this.targets) {
      const s = saved[t.id];
      if (s && Array.isArray(s.jobs)) {
        // A job mid-write when the tab closed goes back to the front of the queue.
        t.jobs = s.jobs.map((j) => ({ ...j, state: j.state === 'writing' ? 'queued' : j.state }));
        if (t.jobs.length) this.log.info('restored queue', t.label, t.jobs.length, 'jobs');
      }
      if (t.kind === 'folder') await t.restore(db, this.log);
      this._park(t);
    }
    this._changed();
    await this.pumpAll();
  }

  /** Queue a page that has just landed in the primary archive. */
  enqueue(rec) {
    /* A cropped page is two files: the page, and the frame it was cut from — so a backup
       folder is as complete as the primary one and a bad crop is recoverable from it. */
    const files = [
      { relativePath: rec.relativePath, bytes: rec.bytes || 0 },
      rec.originalPath ? { relativePath: rec.originalPath, bytes: rec.originalBytes || 0 } : null,
    ].filter(Boolean);
    let queued = 0;
    for (const t of this.targets) {
      for (const f of files) {
        if (t.jobs.some((j) => j.pageId === rec.pageId && j.relativePath === f.relativePath)) continue;
        t.jobs.push({
          pageId: rec.pageId,
          docId: rec.docId,
          relativePath: f.relativePath,
          file: String(f.relativePath || '').split('/').pop(),
          bytes: f.bytes,
          attempts: 0,
          state: t.ready ? 'queued' : 'waiting',
          lastError: '',
          createdAt: new Date().toISOString(),
        });
        queued++;
      }
    }
    if (queued) this._save();
    this.pumpAll();
    this._changed();
  }

  /** A target that is not ready holds its queue instead of burning retries. */
  _park(t) {
    if (t.ready) {
      for (const j of t.jobs) if (j.state === 'waiting') j.state = 'queued';
    } else {
      for (const j of t.jobs) if (j.state === 'queued') j.state = 'waiting';
    }
  }

  async pumpAll() {
    await Promise.all(this.targets.map((t) => this.pump(t)));
  }

  async pump(t) {
    if (t.pumping) return;
    t.pumping = true;
    try {
      for (;;) {
        if (!t.ready) { this._park(t); break; }
        const job = t.jobs.find((j) => j.state === 'queued');
        if (!job) break;

        job.state = 'writing';
        this._changed();
        try {
          const blob = await pageBlob(this.archive, { docId: job.docId, relativePath: job.relativePath });
          if (!blob) throw new Error('page is not in the save folder');
          await t.write(job, blob);
          job.state = 'done';
          job.doneAt = new Date().toISOString();
          job.lastError = '';
          t.lastError = '';
          this.log.ok(t.label, 'copied', job.relativePath);
        } catch (e) {
          job.attempts = (job.attempts || 0) + 1;
          job.lastError = String((e && e.message) || e);
          t.lastError = job.lastError;
          if (job.attempts >= MAX_ATTEMPTS) {
            job.state = 'failed';
            this.log.error(t.label, 'gave up on', job.relativePath, job.lastError);
          } else {
            job.state = 'queued';
            this.log.warn(t.label, 'copy failed, retrying', job.relativePath, job.attempts, job.lastError);
            this._schedule(t, BACKOFF_MS[Math.min(job.attempts, BACKOFF_MS.length) - 1]);
            this._save();
            break;
          }
        }
        this._save();
        this._changed();
        await sleep(0);   // let the host paint and ack the phone in between
      }
    } finally {
      t.pumping = false;
      this._changed();
    }
  }

  _schedule(t, ms) {
    clearTimeout(t.timer);
    t.timer = setTimeout(() => {
      t.timer = null;
      this.pump(t).catch((e) => this.log.warn('retry pass failed', e));
    }, ms);
  }

  async retry(id) {
    const t = this.get(id);
    if (!t) return 0;
    const n = t.resetFailed();
    if (n) { this.log.info('requeued', n, 'jobs for', t.label); this._save(); this.pump(t); this._changed(); }
    return n;
  }

  /** Copies the generated manifests into every folder target that is ready. */
  async mirrorManifest() {
    let n = 0;
    for (const t of this.targets) {
      if (t.kind !== 'folder' || !t.ready) continue;
      n += await t.writeManifest(this.archive.dir, this.log);
    }
    return n;
  }

  /** Session end: let in-flight copies finish, then report what is left. */
  async flush(timeoutMs = 8000) {
    await Promise.race([this.pumpAll(), sleep(timeoutMs)]);
    return this.targets.map((t) => ({ id: t.id, label: t.label, summary: t.summary(), jobs: t.jobs.length }));
  }

  pending() {
    return this.targets.reduce((a, t) => a + t.jobs.filter((j) => j.state !== 'done').length, 0);
  }

  _changed() {
    if (typeof this.onChange === 'function') {
      try { this.onChange(this); } catch { /* UI errors must not stop a copy */ }
    }
  }

  _save() {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this._persist().catch((e) => this.log.warn('destination state save failed', e));
    }, 250);
  }

  async _persist() {
    const db = await this.db();
    const out = {};
    for (const t of this.targets) {
      out[t.id] = { jobs: t.jobs.map((j) => ({ ...j, state: j.state === 'writing' ? 'queued' : j.state })) };
    }
    await idbPut(db, 'kv', out, STATE_KEY);
  }
}
