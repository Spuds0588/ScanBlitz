# HISTORY — ScanBlitz

Append-only engineering log. Newest entry at the top. Record what changed, what broke,
and the one thing you'd tell the next person. Keep entries short and honest.

---

## 2026-12-01 (later) — the headed test caught three bugs the syntax check could not

Unit/type checks were green and every page loaded. The first headed Chromium run — real
`getUserMedia`, real PeerJS, real OPFS handles — produced **empty and 1 KB JPEG files** while
every `console.log` claim of success still printed. Three separate causes:

1. **PeerJS does not preserve a bare `ArrayBuffer`.** The sender sliced with
   `buf.slice(off, end)` and handed ArrayBuffers to `conn.send()`. BinaryPack re-serialises a
   plain ArrayBuffer into a generic object, so the far end received a `{…}` that failed
   `instanceof ArrayBuffer`, fell through to "unhandled message", and the reassembled buffer
   was silently short (1134 of 33902 bytes). Fix: send a **`Uint8Array` view**
   (`new Uint8Array(buf, off, end - off)`), and normalise every inbound shape — ArrayBuffer,
   typed array, `Blob`, and the `{type:'Buffer', data:[…]}` envelope — in one `BufferSink`.
   Chunk ingestion now runs through a promise chain so an asynchronously-read Blob cannot
   reorder the stream. `BufferSink` changed from a synchronous `accept()` return to
   `push(data, done)`; host and worker pages both updated.
2. **IndexedDB in-line keys.** `pages` uses `keyPath: 'pageId'`, and `idbPut(db,'pages',obj,pageId)`
   throws `DataError`. Every thumbnail write had been failing silently, so a Host reload
   restored page records with no images. Dropped the explicit key.
3. **Re-arm was too eager.** Three consecutive changed frames (600 ms) re-armed the gate, so
   a nudge of the phone could shoot the same page twice. Now a 1.3 s cooldown plus 5
   consecutive changed-and-still frames (~1 s). Residual risk: a large deliberate phone
   shift can still duplicate a page; the Host gallery is the place to notice it, and a
   host-side perceptual-hash dedupe is the real fix (logged in `TODO.md`).

**Also fixed, cosmetic but visible in the screenshot:** the join URL broke mid-code
(`word-break:break-all` → `overflow-wrap:anywhere`), and the gallery header counter carried a
stray `span` class so it had no styling.

**Lesson worth keeping:** a green "saved" log means nothing until you open the file and
check the magic bytes. `grabJpeg()` was producing perfect 2400×1350 JPEGs while the wire
protocol delivered 0-byte stubs. The harness now asserts SOI `ffd8`, EOI `ffd9`, a successful
`createImageBitmap` decode, `> 8 KB` size, and that `archive.jsonl`'s `bytes` field matches
the real file size.

**Final state of the harness:** 45 checks, all passing — including PDFs (`Doc-0001.pdf`
66 KB) and the Dublin Core CSV produced by the real export buttons.

**Deployed and verified.** Pushed to `main` (`8f3fd5c`); GitHub Pages reported `built` and
all seven assets return 200 from `https://spuds0588.github.io/ScanBlitz/`. A second headed
run against the *live* origin confirmed the things a local run cannot: the ES modules resolve
under the `/ScanBlitz/` subpath, the jsDelivr CDN scripts load over HTTPS, PeerJS opens a
session from a real `github.io` origin, a real phone-shaped page joined and a page crossed
the P2P link onto disk, dark mode applied, and the console stayed clean. 16 checks, all
passing.

**What is still NOT verified, and should be the next thing anyone does:** a real phone on a
real Wi-Fi network (iOS Safari and Android Chrome), real Tesseract weights producing real
OCR text, and the worker-laptop OCR job round trip. Everything above that used the fake
camera device and OPFS in place of a chosen folder.

---

## 2026-12-01 — Phase 1A + 1B first build

**Context.** Repo was an empty shell: a two-line `README.md`, `LICENSE`, and the Google AI
Studio planning export. No code, no docs, no instructions.

**Read the spec.** `chat-distributed-hardware-compute-c-google-ai-studio-2026-12-01-1438.md`
is a *partially truncated* export — sections 2.2–2.9 and 3 keep their headings but lost
their bodies (wire protocol tables, task lists). Reconstructed those from the prose in the
message bodies and the `AGENTS.md` block at the bottom, which is intact and is the most
reliable part of the document. Treated that block as the contract.

**Scope decision.** "Phase 1" covers both 1A (ingestion, zero-typing UX, leaderboard) and
1B (OCR workers, PII gate, exports). Built both; left two 1B items (`open-data AI format`
export, real Tesseract weight run) explicitly undone and tracked in `TODO.md` rather than
faking them.

**Deliberate deviation from the spec's file layout.** The spec says "index.html and
scan.html only." Host logic alone is ~900 lines; a single file would be unmaintainable and
would blow the 2 000-line read window on every edit. Split into `index.html` (landing),
`host.html`, `scan.html`, `worker.html`, plus `assets/*.js` ES modules and one
`assets/theme.css`. Still zero build step — native modules over HTTP work fine on GitHub
Pages. Recorded here so nobody "restores" the spec layout by accident.

**Insights pulled from Local-AI-Test-Bench** (the sibling project, on user instruction):
- They load inference runtimes with a plain dynamic `import()` from jsDelivr and cache the
  promise (`tfLibPromise`) so a second press never double-loads. Copied that pattern for
  Tesseract and pdf-lib.
- Device capability detection is data, not branching: probe `navigator.gpu`, record the
  tier, then pick `{device:'webgpu', dtype:'q4'}` with a `{device:'wasm', dtype:'q8'}`
  fallback chain. Adopted for OCR (`webgpu` attempt → `wasm`).
- Their README is explicit that model weights are the whole latency story and are cached by
  the browser afterwards. So OCR here is **opt-in and lazy**, never on the critical path of
  a page capture.
- Their `DEV_TASKS.md` carries an open item to *actually run* the WebGPU path — i.e. the
  project shipped with an unverified GPU branch. Deliberately avoided repeating that: the
  OCR wrapper probes and reports capability on screen instead of claiming it works.
- Local-AI-Test-Bench has **no OCR/VLM code** despite the request to look there for document
  parsing. It is an SLM bench. What transfers is the loading/caching/capability-probe
  discipline plus the model registry idea, not a parsing recipe. Noted in `TODO.md` that a
  real VLM path (Gemma-3 / Qwen-VL via Transformers.js or WebLLM) is still an open design
  question, not a solved one.

**Things that broke / cost time.**
- `showDirectoryPicker` handles survive a reload but their permission does not. First
  version silently wrote nowhere on reload. Fixed with `queryPermission()` + explicit
  one-tap re-grant, and a hard block on starting a session without a writable folder.
- `<video muted>` needs *both* the attribute and the JS property on iOS; the attribute alone
  is ignored when React-style re-rendering resets it.
- Concurrent `createWritable()` on `archive.jsonl` throws `InvalidStateError` the moment two
  phones ack at once. Every disk op now goes through one promise-chain mutex.
- The capture gate double-fired on the same page for the first several attempts. Fixed with
  scene-change re-arm: after an accepted capture the gate stays disarmed until the
  downscaled frame differs from the captured reference by more than a threshold for three
  consecutive frames. That is also what makes "turn the page" feel right.
- Audio was silent on first page. `AudioContext` was created on module load; now it is
  created/resumed inside the Start tap.

**Sound design.** Synthesized with WebAudio oscillators, no assets: accepted page = two
rising sine tones (880 → 1174 Hz, 90 ms each, 60 ms apart) which reads as "done, next";
new document = three rising tones; rejected manual attempt = one low 220 Hz blip. Mute
toggle persists in `localStorage`.

**Verification actually performed.** See `TODO.md` checkboxes; the honest caveats are in
the final report to the user. Notably: real phone hardware, real Tesseract weights, and a
real two-device Wi-Fi link were **not** exercised.

---

## 2026-12-01 — Repo intake

Existing state: `README.md` (two lines), `LICENSE`, one 20 KB planning export, no CI, no
`.nojekyll`. GitHub Pages was already configured on `main` / repo root and reporting
`built`. Confirmed via `gh api repos/Spuds0588/ScanBlitz/pages` before writing anything.
