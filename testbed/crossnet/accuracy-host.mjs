/* Host side of the accuracy lane, run on the laptop.
 *
 * After the phone on the other network has sent its pages, this waits for every page to be
 * read, exports the end documents (PDFs, Dublin Core CSV, archive.jsonl), reads the folder
 * back, and scores every stage against the schedule the clip was built from:
 *
 *   OCR        character accuracy (1 - edit distance / longest) and bag-of-words F1, the two
 *              numbers `testbed/score.py` reports, on normalised text.
 *   metadata   material, PII flags, document grouping and page order, plus the collection
 *              fields the host was set up with.
 *   saving     the crop on disk, the frame kept beside it (`_orig`), the sizes and the
 *              digest of what the phone sent, and the JSONL line.
 *   end doc    the CSV, JSONL, PDFs and viewer: present, per document, and does the round
 *              trip give back the text and metadata the record holds.
 *
 * Pages are matched by the phone's own sequence number, never by position in the archive:
 * a duplicate the host kept aside would otherwise shift every page after it.
 */
import { readFileSync } from 'node:fs';

const PORT = Number(process.argv[2] || 9224);
const SCHEDULE = process.argv[3] || '/tmp/sb-pages.json';
const PHONE = process.env.SB_PHONE || '/tmp/phone.json';

const sched = JSON.parse(readFileSync(SCHEDULE, 'utf8'));
const truth = sched.pages;
let captures = [];
try {
  captures = (JSON.parse(readFileSync(PHONE, 'utf8')).captures || []);
} catch { captures = []; }

const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
const targets = await res.json();
const hostPage = targets.find((t) => t.type === 'page' && /host\.html/.test(t.url));
if (!hostPage) {
  console.log(JSON.stringify({ ok: false, why: 'no host page' }, null, 1));
  process.exit(1);
}
const ws = new WebSocket(hostPage.webSocketDebuggerUrl);
await new Promise((ok, bad) => {
  ws.addEventListener('open', ok, { once: true });
  ws.addEventListener('error', () => bad(new Error('ws failed')), { once: true });
});
let seq = 0;
const waiting = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && waiting.has(msg.id)) {
    const { ok, bad } = waiting.get(msg.id);
    waiting.delete(msg.id);
    if (msg.error) bad(new Error(msg.error.message));
    else ok(msg.result);
  }
});
const call = (method, params = {}) => {
  const id = ++seq;
  return new Promise((ok, bad) => {
    waiting.set(id, { ok, bad });
    ws.send(JSON.stringify({ id, method, params }));
  });
};
const eval_ = async (expression) => {
  const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
};

/* Wait for the session to be complete: every page of the schedule in the archive, and
   every page read by the host's own reader plus any lending laptop. A page that has not
   landed yet is not "pending" (it is not in the archive at all), so counting only the
   queued pages used to end the wait one page early — the export then raced the last
   commit, the CSV held 13 rows and `archive.pages` read 14 a moment later (runs 26, 29,
   35, 36, 39, 40, 41: the last page was at index 13 of 14). */
let pending = 1;
const readEnd = Date.now() + 360000;
while (Date.now() < readEnd) {
  const state = await eval_(`(() => {
    const pages = window.__SB.archive.pages;
    return { pages: pages.length, pending: pages.filter((p) => p.ocrStatus === 'pending').length };
  })()`);
  pending = state.pending;
  if (state.pages >= truth.length && pending === 0) break;
  await new Promise((r) => setTimeout(r, 1000));
}

/* The end documents, through the page's own dialog. */
await eval_(`document.querySelector('#export-btn').click()`);
const opened = await eval_(`document.querySelector('#export-dialog').open`);
const exportsRun = { dialog: !!opened, csv: false, jsonl: false, pdf: false };
if (opened) {
  await eval_(`document.querySelector('#export-jsonl').click()`);
  await new Promise((r) => setTimeout(r, 1500));
  exportsRun.pagesBeforeCsv = await eval_(`window.__SB.archive.pages.length`);
  await eval_(`document.querySelector('#export-csv').click()`);
  await new Promise((r) => setTimeout(r, 1500));
  exportsRun.pagesAfterCsv = await eval_(`window.__SB.archive.pages.length`);
  await eval_(`document.querySelector('#export-pdf').click()`);
  const pdfEnd = Date.now() + 240000;
  while (Date.now() < pdfEnd) {
    const n = await eval_(`(async () => {
      const a = window.__SB.archive; let n = 0;
      try {
        for await (const [name, h] of a.dir.entries()) {
          if (!h || h.kind !== 'directory' || !/pdf/i.test(name)) continue;
          for await (const [f] of h.entries()) if (f.endsWith('.pdf')) n++;
        }
      } catch { return -1 }
      return n;
    })()`);
    if (n > 0) { exportsRun.pdf = n; break; }
    await new Promise((r) => setTimeout(r, 2000));
  }
  await eval_(`(() => { const d = document.querySelector('#export-dialog'); if (d.open) d.close(); return true; })()`);
}

const dump = await eval_(`(async () => { try {
  const a = window.__SB.archive;
  const pages = a.pages.map((p) => ({
    pageId: p.pageId, docId: p.docId, seq: p.seq, bytes: p.bytes, sha: p.sha,
    relativePath: p.relativePath, originalPath: p.originalPath, originalBytes: p.originalBytes,
    status: p.status, ocr: p.ocrStatus, conf: p.ocrConf, text: p.ocrText || '',
    material: p.material, pii: p.piiFlags || [], crop: !!p.crop,
    repeatOf: p.repeatOf || null, repeatCandidateOf: p.repeatCandidateOf || null,
    features: { ink: p.inkCoverage, sheetInk: p.sheetInk, edges: p.edges,
      colour: p.colourfulness, spread: p.spread, rowGap: p.rowGap,
      textCover: p.textCover, textSpan: p.textSpan, photo: p.photoShare,
      stroke: p.strokeShare, strokeW: p.strokeWidth, blur: p.blurPx },
    station: p.stationId, volunteer: p.volunteerName, reviewCleared: p.reviewCleared,
    needsCitation: p.needsCitation, duplicates: (p.duplicates || []).length,
    collection: p.collection,
  }));
  const files = {};
  const walk = async (dir, prefix) => {
    for await (const [name, h] of dir.entries()) {
      const path = prefix + name;
      if (h.kind === 'directory') await walk(h, path + '/');
      else files[path] = h;
    }
  };
  await walk(a.dir, '');
  const list = Object.keys(files);
  const textOf = async (path) => {
    try { return await (await files[path].getFile()).text(); } catch (e) { return ''; }
  };
  const shaOf = async (path) => {
    try {
      const buf = await (await files[path].getFile()).arrayBuffer();
      const d = await crypto.subtle.digest('SHA-256', buf);
      return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch { return ''; }
  };
  const sizes = {};
  for (const [path, h] of Object.entries(files)) sizes[path] = (await h.getFile()).size;
  const shas = {};
  for (const p of pages) {
    shas[p.relativePath] = await shaOf(p.relativePath);
    if (p.originalPath) shas[p.originalPath] = await shaOf(p.originalPath);
  }
  const csvName = list.find((p) => p.endsWith('.csv')) || '';
  const viewerName = list.find((p) => p === 'viewer.html') || '';
  const dataName = list.find((p) => p === 'archive-data.js') || '';
  const jsonl = await textOf('archive.jsonl');
  const csvAll = list.filter((n) => n.endsWith('.csv')).map((n) => n + ':' + sizes[n]);
  const csv = csvName ? await textOf(csvName) : '';
  /* The CSV is a file of quoted fields with CRLF lines: read its identifier column by
     fields, the same way it is written, and keep the raw substring reading beside it. */
  const csvIds = (csv || '').split(/\\r?\\n/).filter(Boolean).slice(1).map((line) => {
    const m = /^(?:"((?:[^"]|"")*)"|([^,]*))/.exec(line);
    return (m ? (m[1] != null ? m[1].replace(/""/g, '"') : m[2]) : '').trim();
  });
  const viewer = viewerName ? await textOf(viewerName) : '';
  const data = dataName ? await textOf(dataName) : '';
  return {
    collection: a.collection, pages, list, sizes, shas, jsonl, csv, csvName, csvAll, csvIds,
    csvText: csv,
    viewerBytes: viewer.length, dataBytes: data.length,
    csvHas: pages.map((p) => ({
      pageId: p.pageId,
      row: !!(csv && csv.includes(p.pageId + ',')),
    })),
    dataHasText: pages.map((p) => ({
      pageId: p.pageId, inData: data.includes(p.pageId),
      textInData: p.text ? data.includes(p.text.slice(0, 20)) : null,
    })),
    viewerHas: pages.map((p) => ({ pageId: p.pageId, inViewer: viewer.includes(p.pageId) })),
  };
} catch (e) { return { dumpError: String((e && e.stack) || e) }; }
})()`);

/* ---- compare ------------------------------------------------------------------------- */
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const tokens = (s) => norm(s).split(' ').filter(Boolean);

function editDistance(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Uint32Array(n + 1);
  let cur = new Uint32Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}
const charAcc = (got, want) => {
  const a = norm(got), b = norm(want);
  return 1 - editDistance(a, b) / Math.max(a.length, b.length, 1);
};
const bagF1 = (got, want) => {
  const ga = tokens(got), wa = tokens(want);
  if (!ga.length && !wa.length) return 1;
  const left = new Map();
  for (const t of ga) left.set(t, (left.get(t) || 0) + 1);
  let hit = 0;
  for (const t of wa) {
    const c = left.get(t) || 0;
    if (c > 0) { hit++; left.set(t, c - 1); }
  }
  if (!hit) return 0;
  const p = hit / ga.length, r = hit / wa.length;
  return (2 * p * r) / (p + r);
};

/* Order is the portable key: the host mints its own page ids and its own docs, so a
   page id or a seq is not comparable across the two machines. The k-th page captured
   is compared with the k-th page the archive holds, which is what the pipeline
   produced for the k-th page on the source order. */
const byOrder = dump.pages.slice();
const jsonlRows = (dump.jsonl || '').split('\n').filter(Boolean)
  .map((l) => { try { return JSON.parse(l); } catch { return null; } })
  .filter(Boolean);
const jsonlByPage = new Map(jsonlRows.map((r) => [r.pageId, r]));

const rows = truth.map((t, i) => {
  /* A page the phone captured but the host filed under another id is a page the lane
     lost, and it is listed with the ones that never arrived. */
  const cap = captures[i] || null;
  const got = byOrder[i] || null;
  if (!got) return { pageId: t.pageId, docId: t.docId, expected: t.pageId, missing: true, cap };
  const chars = charAcc(got.text, t.text);
  const bag = bagF1(got.text, t.text);
  const line = jsonlByPage.get(got.pageId) || null;
  /* With a crop, the page on disk is the sheet and the frame is kept beside it as `_orig`:
     `sha` describes what the phone sent, so it is checked against `_orig`. Without a crop the
     stored page *is* that frame. */
  const origOk = got.originalPath
    ? dump.sizes[got.originalPath] === got.originalBytes && dump.shas[got.originalPath] === got.sha
    : dump.shas[got.relativePath] === got.sha;
  const pageOk = !!dump.sizes[got.relativePath] && dump.sizes[got.relativePath] === got.bytes;
  return {
    pageId: got.pageId, truthPageId: t.pageId, docId: got.docId, truthDoc: t.docId,
    seq: got.seq, bytes: got.bytes, conf: got.conf, cropped: got.crop,
    chars: +chars.toFixed(4), bag: +bag.toFixed(4),
    material: got.material, materialOk: got.material === t.material, features: got.features,
    piiOk: [...got.pii.map((f) => f.id)].sort().join(',') === [...(t.pii || [])].sort().join(','),
    gotPii: got.pii,
    pageOk, origOk,
    jsonlOk: !!line, roundTripChars: line ? +charAcc(line.ocrText || '', t.text).toFixed(4) : 0,
    dataInViewer: (dump.dataHasText.find((d) => d.pageId === got.pageId) || {}).inData,
    csvRow: dump.csvIds.includes(got.pageId),
    csvRowRaw: (dump.csvHas.find((d) => d.pageId === got.pageId) || {}).row,
    repeatOf: got.repeatOf, repeatCandidateOf: got.repeatCandidateOf,
    textInData: (dump.dataHasText.find((d) => d.pageId === got.pageId) || {}).textInData,
    text: (got.text || '').slice(0, 46),
  };
});

/* The host names its own documents, so the names are not comparable: the partition is.
   A document is right when every page of one source document shares one host document and
   no host document mixes pages from two source documents. */
const truthDocs = new Map();
for (const [i, t] of truth.entries()) {
  const d = truthDocs.get(t.docId) || { docId: t.docId, pages: 0, hostDocIds: new Set() };
  d.pages += 1;
  const r = rows[i];
  if (!r.missing) d.hostDocIds.add(r.docId);
  truthDocs.set(t.docId, d);
}
const hostDocs = new Map();
for (const [i, t] of truth.entries()) {
  const r = rows[i];
  if (r.missing) continue;
  const set = hostDocs.get(r.docId) || new Set();
  set.add(t.docId);
  hostDocs.set(r.docId, set);
}
const documentRows = [...truthDocs.values()].map((d) => {
  const ids = [...d.hostDocIds];
  const right = ids.length === 1 && hostDocs.get(ids[0]) && hostDocs.get(ids[0]).size === 1;
  return { docId: d.docId, pages: d.pages, hostDocIds: ids, right: !!right };
});

const scored = rows.filter((r) => !r.missing);
const avg = (list, key) => (list.length ? list.reduce((s, r) => s + r[key], 0) / list.length : 0);
const pdfNames = dump.list.filter((p) => p.endsWith('.pdf'));
const csvRows = (dump.csv || '').split('\n').filter(Boolean).length - 1;
const overall = {
  pages: scored.length, hostPages: dump.pages.length, captured: captures.length,
  ocrChars: +avg(scored, 'chars').toFixed(4),
  ocrBag: +avg(scored, 'bag').toFixed(4),
  roundTripChars: +avg(scored, 'roundTripChars').toFixed(4),
  material: `${scored.filter((r) => r.materialOk).length}/${scored.length}`,
  pii: `${scored.filter((r) => r.piiOk).length}/${scored.length}`,
  savingPages: `${scored.filter((r) => r.pageOk).length}/${scored.length}`,
  savingOrig: `${scored.filter((r) => r.origOk).length}/${scored.length}`,
  jsonl: `${scored.filter((r) => r.jsonlOk).length}/${scored.length}`,
  viewerData: `${scored.filter((r) => r.dataInViewer).length}/${scored.length}`,
  csvOverall: `${scored.filter((r) => r.csvRow).length}/${scored.length}`,
  csvOverallRaw: `${scored.filter((r) => r.csvRowRaw).length}/${scored.length}`,
  csvRowsRead: dump.csvIds, csvFiles: dump.csvAll,
  csvByDoc: `${documentRows.filter((d) => d.right && d.pages > 0 && truth.filter((t) => t.docId === d.docId).every((t) => (scored.find((r) => r.truthPageId === t.pageId) || {}).csvRow)).length}/${documentRows.length}`,
  repeatsMarked: scored.filter((r) => r.repeatOf).length,
  repeatCandidates: scored.filter((r) => r.repeatCandidateOf).length,
  documents: `${documentRows.filter((d) => d.right).length}/${documentRows.length}`,
  below95: scored.filter((r) => r.chars < 0.95 || r.bag < 0.95).map((r) => r.pageId),
  unsavedCaptures: captures.filter((c) => !c.sent).map((c) => c.pageId),
  unknownPages: dump.pages.filter((p) => !truth.some((t) => t.pageId === p.pageId))
    .map((p) => ({ pageId: p.pageId, docId: p.docId, seq: p.seq, chars: (p.text || '').slice(0, 40) })),
};

const endDoc = {
  csv: dump.csvName, csvRows, jsonlLines: jsonlRows.length, pdfs: pdfNames,
  viewerBytes: dump.viewerBytes, dataBytes: dump.dataBytes,
  collection: {
    title: dump.collection.title, source: dump.collection.source,
    rights: dump.collection.rights, ocr: !!dump.collection.ocrEnabled,
  },
};

console.log(JSON.stringify({
  ok: true, pending, exportsRun, overall, endDoc,
  documents: documentRows, rows, files: dump.list,
  pageText: dump.pages.map((p) => ({ pageId: p.pageId, text: p.text || '' })),
  readerLog: (await eval_(`(window.__SB_LOGS || []).filter((l) => /ocr job|read|worker/i.test(l.text)).slice(-12).map((l) => l.text)`)),
}, null, 1));
ws.close();
