# AGENTS.md — ScanBlitz Engineering Guidelines

**Read this file first, every session. Then read `TODO.md` and the tail of `HISTORY.md`.**
Those three files are the project's memory. If a decision, a gotcha, or a half-finished
thread is not in one of them, it is lost.

---

## 1. Project identity

ScanBlitz turns a room of volunteer smartphones plus one plugged-in Host laptop into an
instant, privacy-preserving digitization pipeline. Phones capture pages hands-free and
stream them peer-to-peer to a desktop Host, which writes them straight to local disk.

**Stack:** zero build step, zero backend. Pure static HTML/CSS/ES-module JavaScript.
Deployed on GitHub Pages (`main` branch, repo root). `https://spuds0588.github.io/ScanBlitz/`

**Source of truth for product scope:** `MASTER_SPEC.md` (the planning doc that shipped as
`chat-distributed-hardware-compute-c-google-ai-studio-2026-12-01-1438.md`). Where the spec
and this file disagree, this file wins; where this file is silent, ask the spec.

---

## 2. Architectural non-negotiables

1. **Zero TURN relays (privacy invariant).** Never put a `turn:` server in the PeerJS
   `iceServers`. STUN only (`stun:stun.l.google.com:19302`). Scans must never traverse a
   third-party media relay. Worker laptops get images host→worker over the same P2P
   DataChannel; nothing goes to a server.
2. **Zero build step (YAGNI).** Static files, CDN libraries, native ES modules via
   `<script type="module">`. No bundler, no `npm install`, no transpile. If a task seems to
   need a build, it needs a smaller design instead.
3. **Never drop a captured page.** `scan.html` persists every capture to IndexedDB *before*
   attempting the network, and deletes it only after the Host sends an `ack` confirming the
   bytes hit disk. A mis-tap, a Wi-Fi hiccup, or a dropped peer must never lose a page.
4. **Host-side truth.** The phone proposes a page; the Host mints the canonical `docId`,
   `seq`, and `pageId`. Phones never invent archival IDs.
5. **Ack means saved.** The Host only acks after `createWritable().close()` resolved. If
   disk write fails, the Host sends `nack` and the phone keeps the page in its queue.
6. **No secrets, no accounts, no cloud.** Phase 1 has no OAuth, no tokens, no server. If you
   find yourself adding a backend, you have misread the phase.
   - **A third-party lookup is a product decision, not a wiring detail.** Anything that sends a
     captured page to somebody else's server (reverse image search, a hosted vision API, cloud
     OCR) contradicts the line printed on the join sheet: "Pages go straight to the host laptop.
     Nothing is uploaded anywhere." Such a feature ships switched off, one page at a time, behind
     a per-session consent switch that names the service, never for a page carrying private-text
     flags — and the copy for that session says what leaves the laptop.
   - **Google sells no reverse-image-search API.** Lens has none public; Cloud Vision **Web
     Detection** is the official substitute (web entities, matching images, pages with matching
     images, best-guess label) at $3.50 per 1,000 after 1,000 free a month, and it needs a Cloud
     project plus credentials — a key in a static page is exactly what this section forbids.
     Bing's Visual Search was retired in August 2025. Details, and the keyless route that *is*
     allowed, are in `TODO.md` → "Phase 5 — catalogue matching".
7. **The archive is the work queue.** OCR work is derived from `ocrStatus` on the archive
   records, never from a side queue: anything still `pending` gets read, in capture order.
   A side queue can lose a page (it did, twice, on 2026-12-01) and a page nobody reads is
   invisible to the organizer.
8. **A repeat is kept, and nothing is hidden without a person's say-so.** Nothing captured is
   ever deleted, and nothing is quietly dropped from the deliverables either.
   - The **same capture** arriving twice (a phone that lost its ack and re-sent, a queue
     flushed after a reconnect) is matched by a SHA-256 of the bytes and written to
     `duplicates/<docId>/`, outside `images/`. The page it repeats records the copy in its
     `duplicates[]`, so `archive.jsonl` still accounts for every byte on disk. That match is
     exact, so the copy is the one thing kept out of the exports automatically.
   - A **re-shot page** is only ever *proposed*. After OCR, `findRepeatCandidate` needs all
     of: whole-text shingle similarity ≥ 0.5 (a cheap prefilter, not a decision), number
     tokens (two or more digits — dates, amounts, case numbers) ≥ 0.80, and long-word tokens
     ≥ 0.92 with a two-edit tolerance for OCR damage. The number gate is 0.80 because the
     tokeniser splits `No. 2026.14` into `2026` and `14`, so one copy of a card whose accession
     number collides with a year on it carries one distinct number fewer and the pair measures
     0.800 — measured on the cross-network beds 2026-12-07, where that pair is the only thing
     between 0.55 (boilerplate) and 1.000. It then sets `repeatCandidateOf` plus
     the scores, and the page **stays in the PDFs, the viewer and the CSV**. The gallery shows
     "possible repeat" with **Same page** and **Keep both**; only that click sets `repeatOf`
     and takes the page out of the exports.
   - Boilerplate is why. Two leases off one template differ in a name, a date and a rent
     figure; whole-text similarity alone puts them far above 0.82 and would hide a real page.
     Measured on fixtures: re-shot 1.00 numbers / 0.97 words, three fields changed 0.33 / 0.86,
     another party entirely 0.40 / 0.84.
   - Do not reintroduce an image hash: a lookalike deed with the same layout sat **7 bits**
     apart while the same page re-shot 6 px over sat **49**, so a perceptual hash answers the
     question backwards. Text is the signal.
   - State the limit plainly: photos carry no text, so two shots of the same photograph are
     not deduplicated.

---

## 3. Browser and WebRTC gotchas (do not regress)

- **Chunk everything at 32 KB.** Convert `Blob`→`ArrayBuffer`, send `<= 32*1024` slices, and
  throttle on `conn.dataChannel.bufferedAmount > 262144`. Single large messages fail
  unpredictably on iOS Safari.
- **Secure context required.** `getUserMedia`, `showDirectoryPicker`, and WebGPU all fail
  outside `https://` or `localhost`. Never test camera features over `http://192.168.x.x`.
- **iOS `<video>`** must always carry `autoplay playsinline muted` (and `muted` as an
  attribute, plus `el.muted = true` in JS — some builds ignore one of them).
- **Audio unlock.** `AudioContext` starts suspended. It must be `resume()`d from inside a
  real user gesture (the Start button). Never assume sound works on first paint.
- **Wake Lock.** `navigator.wakeLock.request('screen')` + re-acquire on `visibilitychange`.
  Never use the Notifications API to keep a phone awake — it does not work on mobile web.
  When Wake Lock is unavailable, keep a muted `getUserMedia` video element playing.
- **File System write mutex.** Chain every Host disk operation (`archive.jsonl`, images,
  `viewer.html`, `archive-data.js`) through one serialized promise mutex, or concurrent
  phone uploads throw `InvalidStateError` / interleave JSONL lines.
- **Embedded HTML escaping.** When generating `viewer.html` from a JS template string,
  write closing tags as `\x3C/script>`, never raw `</script>`.
- **`showDirectoryPicker` handle persistence.** A stored handle survives reload but its
  permission does not — always `queryPermission()` and offer a one-tap re-grant.
- **GitHub Pages is a subpath.** Never write `/scan.html`. Always build URLs from
  `new URL('scan.html', location.href)`.

---

## 4. Performance and battery budget (mobile-first)

The phone is a volunteer's personal device on battery, sitting on a table for hours. Treat
every millisecond of GPU wake-up as a cost.

- **No animated decoration, with one exception: the landing-page confetti.** The home page
  may run the `.confetti` layer (a party cue the product owner asked for): CSS only, at most
  20 pieces, only `transform` and `opacity`, masked to the top of the page, paused when
  `document.hidden`, 8 pieces below 520 px, and **exempt from `prefers-reduced-motion`** by
  the owner's explicit call (see HISTORY, "confetti must move"): its duration and delay are
  `!important` because `theme.css` collapses every animation under that setting. That
  exemption applies to this one layer only — never copy it to another animation, and never
  to the phone scanner. Nothing else animates: no parallax, no blur
  (  `backdrop-filter` is a per-frame GPU read — banned), no box-shadow stacks, no gradients
  as decoration. Honour `prefers-reduced-motion` everywhere — and remember it is a real
  setting people (and this dev box) actually run with, so a design that only exists while
  animation is allowed will look broken to them.
- **Capture gate runs at ~5 fps**, not 30. One `setInterval` at 180–220 ms on a 160×120
  offscreen canvas. Do not run per-frame analysis on full-resolution video.
- **Stop the pipeline when it isn't needed.** Pause the gate when the tab is hidden, when a
  page is mid-upload, and after the session ends. `track.applyConstraints` and
  `video.pause()` on `visibilitychange`.
- **One JPEG encode per page**, at most. Capture at the sensor's resolution, downscale once
  to a 2400 px long edge, encode at quality 0.86. Do not re-encode for thumbnails on the
  phone — the Host makes its own thumb.
- **Sound is synthesized, not loaded.** WebAudio oscillators with a 90–140 ms envelope.
  No audio files, no `<audio>` tags, no looping.
- **Theme is flat.** 1 px borders, solid fills, a system font stack. Dark mode is a real
  power feature on OLED; near-black surfaces (`#0c0f11`), never pure `#000` on light text
  at scale (halation).
- **Never autoplay media.** A model may only load for a feature the organizer left
  switched on: OCR is now on by default, so its ~4 MB engine comes down when a session
  starts — never on page load, and never for a feature that is off.

---

## 5. Accessibility and the "old fingers" rule

Many volunteers are elderly, disabled, or gloved. This is a hard requirement, not polish.

- **Minimum tap target 56×56 CSS px.** The primary action ("New Document") is at least
  96 px tall and full width. Nothing important lives within 12 px of another control.
- **Base font 18 px on phones**, 16 px floor everywhere. Body copy ≥ 4.5:1 contrast; every
  interactive label ≥ 4.5:1 against its own fill.
- **Never rely on colour alone.** Pair every state with a word and a shape/glyph.
- **No hover-only affordances.** Everything reachable by tap. `:focus-visible` outlines are
  always visible and never removed without a replacement.
- **No dropdowns.** A choice of five or fewer is a row of buttons, so every option is visible
  and the answer is filled in rather than hidden behind a tap. The owner's words: "I don't like
  dropdowns from a UX perspective." `Rights` on the host setup is the model — five `.choice__btn`
  buttons with `aria-pressed` on the chosen one, 56 px tall, and picking one collapses the rest so
  the card stays short and the decision reads at a glance. A collapsed choice keeps a
  "Change the rights statement…" button, because hiding the others must never mean you cannot
  change your mind.
- **A field people cannot be expected to know gets an explainer of its own.** `Rights` carries
  "Which one do I pick?" opening `#rights-dialog`, which says in plain words what each statement
  means, what to do when the paperwork is missing, and that it is not legal advice. Blurbs and
  the options themselves live in one `RIGHTS` table in `host.js`, so the buttons and the
  explainer cannot drift apart.
- **Icon-only is the exception, not the rule.** Exactly one control earns it: the colour-scheme
  toggle, a borderless 20 px sun / moon / half-circle in the header corner. It keeps the 56×56
  hit area and carries its state in `aria-label` and `title` ("Colour scheme: light. Tap to
  change."). Everything else gets a word.
- **No typing required on the phone.** Never ask a volunteer to type an ID, a name, or a password
  as a condition of scanning. The host still names everyone (`Swift-Owl-04`) when no name is given.
  - **An optional name field, remembered.** The owner asked for it (2026-12-02: "scan.html should be
    saving the volunteer name in local storage and reloading each time"): one field on the start
    screen, labelled optional, saved to `localStorage` under `sb-name` as it changes and prefilled
    from there on every visit, sent in the `hello`. It is 56 px tall and never required; the host
    clamps what arrives (control characters out, runs of spaces collapsed, 24 characters, blank →
    its own name), because a name is now text from outside the app.
- **Announce state changes** with `aria-live="polite"` on the status line.

---

## 6. Logging and debugging contract

Every log line is `[SCANBLITZ][MODULE] message` where MODULE is one of
`HOST`, `SCAN`, `PEER`, `GATE`, `IDB`, `FS`, `OCR`, `UI`.

- Mirror to `console` **and** to the on-screen **Debug Log Drawer** with a one-tap
  **Copy logs** button. Mobile testing has no attached DevTools; the drawer is the only
  telemetry a volunteer can send back.
- Log every critical transition: peer open/close/error, ICE state, gate threshold crossings
  (rate-limited to 1/2 s), chunk upload start/ack/nack, IDB queue depth, FS write failure,
  OCR job lease expiry.
- Never log page bytes, image data URLs, or collection contents.

---

## 7. Testing protocol

1. **Headed Chromium, always, for anything involving camera, canvas, audio, or PeerJS.**
   Headless runs report green while the real thing is broken. Use
   `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream` for camera, and
   `--autoplay-policy=no-user-gesture-required` for audio.
2. Serve over **HTTPS or `localhost`** before touching camera code.
3. Test the Host strictly in Chrome or Edge desktop. Verify `viewer.html` opens from
   `file://` with no CORS errors.
4. Test the scanner at **390×844** (phone) and **1280×800** (host). Check both colour schemes.
5. Re-read the console log array from the page (`window.__SB_LOGS`) and assert zero `error`
   level entries before calling anything done.
6. **Tune against photographs, not drawings.** `testbed/` holds 230 camera photographs of
   149 documents (1324–2025) with their capture details in `manifest.json`; `testbed/fetch.py`
   rebuilds it. Read those files through the real modules before changing a threshold in
   `classifyPage`, `refineMaterial`, `photoLike` or the caption prompt — a drawn fixture
   cannot show a colour cast, a hand on the page or a curved binding.
   First run over the whole bed (**2026-12-02**): 193 of 194 pages read `graphic`, OCR
   confidence median 26, 4 of 13 sampled captions invented content — `testbed/report.md`
   says which thresholds miss and why. The 61-words-at-confidence-95 carbon copy below was a
   drawn fixture; it does not predict a photograph.
   The book set (**2026-12-03**, 36 photographs of open books and book pages — the subject
   the app exists for): 36 of 36 read `graphic` at 128 px, 30 of 36 were filed `text` by the
   shape rule after OCR, confidence median 31, and **2 pages read** (84 and 75) — the same
   wall the two live books hit. No threshold moved; the page segmentation mode was measured
   there and rejected (`testbed/report.md`, sixth pass).
   **The rendered set is the only one with transcripts** (`testbed/targets.py`, 26 pages of 13
   typed documents, `targets.json`, driven by `testbed/harness.html`, scored by `score.py`). It
   is a measurement of the reader and of the metadata rules, not of capture: use it to score OCR
   accuracy, never to justify a colour or ink threshold — those still come from the photographs.
   **A word list is not a threshold — gate it on lexical density before you trust it.** The
   reader's post-corrections (`correctByWordList`, `assets/words.js`) fire only on pages whose
   2–10 letter tokens are mostly words: measured 2026-12-07 at 0.750–0.929 on the cross-network
   beds against a median of 0.27 on these photograph and book beds. Ungated, the same code
   rewrote 99.9% of the 230 photographs (`ee`→`ere`); at the 0.65 gate it changes 62 tokens in
   168,538 (4 pages of 230). If you widen the pair set or the word list, re-run this bed's `text`
   through `correctByWordList` and count rewritten tokens before anything else.
   Three shape rules the desk bed's own pages proved (2026-12-07): a label that ends in a period
   needs `(?!\w)` and not `\b` in the field wrapper (`Social Security No.` never matched, so its
   3-2-4 repair never ran); a 2-letter word-list entry with no vowel is an abbreviation (`rm`,
   `dd`) and must not be a correction candidate (`rm` blocked `im`→`in`); and a Title-case token
   may be corrected only toward a word the page itself prints in lower case (`Ihe`→`The` yes,
   `Ltd`→`Lid` no). What still cannot be fixed is named in the cross-network README too: a proper
   noun the collection never reads correctly, and two real words one misread apart.
   Two more shape rules the same bed proved: a labelled field whose value is a closed vocabulary
   (`Extent`, `Condition`) can be repaired from that vocabulary alone — a token within two edits
   of exactly one member is that member, which is how `hoaxes`→`boxes` and `goad`→`good` were
   closed without letting the word list trade one real word for another. And a read that gets a
   small caption right is not always the surer read: the plate's `Anm` scores 91 and its `Ann`
   87, so before widening a re-read rule, measure the confidence margins on the page's own lines
   — so gate a re-read on the page's *shape*, never on the picture flag: a ruled form is
   classified as a picture, and the flag-scoped version reordered one (intake b 97.22 → 78.48).
   A plate's caption is re-read at 2.5× with the sparse reader, gated on a plate number line with
   at most a caption and credit line under it, and kept only when it is surer of the page than the
   read it replaces — 2a/2b go 93.75 → 100.00 bag F1 and the two `PLATE 1` pages, whose own read
   is surer, keep theirs. Also: a lane number you cannot explain after a cold Codespace start is
   suspect — the clip upload can fail (`error getting ssh server details … context deadline
   exceeded`) and the worker then reads a stale clip, permuting whole pages (desk 61.14 that day). **A lane's status must be its verdict, and a `$?` you did not
   measure in the lane itself is not the lane's.** The no-argument lane returned 0 on a run that
   printed `below 95%:` for eight pages (`material 10/14` as well), because every check it printed
   was never connected to `$?`; the "exit 1 on two green runs" reported on 2026-12-07 was that same
   gap seen through a wrapper whose last command was a `grep -c` with zero matches. It now collects
   the facts it already prints into one flag, prints `verdict: all checks passed` or
   `verdict: FAILED — <reasons>`, and exits with it — so read the verdict line, and if you are
   scripting a run, end the compound with `exit $RC` or you will report the status of whatever `grep`
   you left behind.
   **Gate a re-read on the page's shape and let a confidence guard decide replacement, never on the
   picture flag** — proven per page on both beds 2026-12-07: the gate matches the four plates and
   the guard replaces exactly the two `PLATE 2` reads (`cf4c2f80` on both, 100.00 bag), while desk
   `PLATE 1A` keeps a text byte-identical to the clean bed's (`c0c89bfd`) and `PLATE 1B` keeps its own
   (`7a69d9ad`, 97.70 / 96.77, the same numbers as before the change); the ten non-plate pages never
   take the variant read at all.
   Current run (**2026-12-03**, fourth pass, both beds): typed **99.55% characters, 99.43%
   bag F1**; realistic captures **100% / 100%**; whole bed **99.73% / 99.65%**, whole-line
   98.3%, reading order exact on 36/36, material 40/40, PII 1.0/1.0, and folder naming, file
   identity, PDFs, CSV and the viewer all 100% (`testbed/report.md`, third pass).
   The realistic bed is `testbed/realistic.py` — the documents a volunteer photographs, in the
   phone's own frame — and one harness run now scores both families and every stage.
   Getting there changed how pages are read: the gutter is searched for at half-degree steps and
   the halves cut from the deskewed page; pages under 30 words get a sparse-text pass (PSM 11) in
   its own worker, kept when it finds more words at equal-or-better confidence or a read at
   least 8 points surer that keeps most of the page's words; a `graphic` page keeps its verdict
   when its ink lies outside the lines that were read. The first pass's losses were layout, not
   glyphs.
7. **A second machine is a GitHub Codespace, and only a second network is new.** Two tabs on
   this laptop cannot say whether a party works between networks. `testbed/crossnet/` holds a
   dependency-free CDP harness that runs the real `scan.html` and `lend.html` on a Codespace
   against the host here; its README carries the 2026-12-06 numbers and the traps. The box is
   `sb-crossnet-gvpg959j9j7cpgr4` (stopped between runs; `provision.sh` rebuilds Chrome without
   root). What it established: STUN-only connected a phone on another network in 1.2 s and a page
   crossed it with an ack, **so never add TURN because a STUN probe shows a changing mapped
   port**. It now **measures accuracy**, not plumbing: the fake camera replays
   `testbed/realistic.json` at the app's own page size, so the lane prints per-document and
   overall OCR, metadata, saving and end-document numbers against the source (2026-12-06,
   three consecutive runs 42, 43, 44: OCR 100%, **material 14/14**, PII 14/14, documents 6/6,
   saving 14/14 with the kept frame and its SHA, CSV 14/14 overall and 6/6 per document,
   PDFs 6/6 — all three identical). Three app fixes came out of it: a plate is a drawing, told
   apart by the largest ink stroke that does not touch the sheet's edge (0.51 of the page's
   height against at most 0.135); a page carrying private text no longer takes the whole CSV's
   rows with it; and **page commits run behind one tail that every export awaits**, because
   the export used to build its snapshot while the last page was still committing (13 rows for
   14 pages, measured). **The lane now runs two beds, and a number only counts on both**
   (2026-12-06): `testbed/realistic.json` is the clean render and `testbed/realistic-desk.json`
   is the same 14 ground-truth pages photographed on a desk (34% lamp falloff, 5% keystone, a
   1.4–2.6° tilt, a 26% curl over the near edge, 3 px hand motion, noise 8, JPEG 58,
   off-centre, warm lamp); `bash testbed/crossnet/accuracy.sh` with no arguments runs both.
   Clean bed: **100% at every stage, PII 14/14**. Desk bed: **98.80% characters, 93.67% bag F1,
   PII 14/14**, everything else 100% — bag F1 is **1.33 points under the bar**, and every
   remaining error is a one-character substitution on a word the session never reads correctly,
   so no session evidence can answer it (an English word list is the next thing to measure; a
   caption re-read at its own size and at 2× returned the same wrong word, measured, reverted).
   **The reader is given the page's own bytes.** Every preparation of the desk page was measured
   and every one read worse than handing it over: paper level 92.83, + deskew 95.35, +
   Richardson–Lucy 91.03, + blur-matched unsharp 96.35, + 1.6× enlargement 90.73, against
   **98.80 untouched** — and a canvas copy of those same pixels read 96.35, because Tesseract
   decodes the JPEG itself. What survives is the *measurement*: the blur statistic the host gates
   its lexicon and field corrections on, at 2.5 px between the beds (clean 1.4–1.8 px, desk
   3.1–3.9 as stored). **A stage that throws is invisible in the numbers**: `preparePage` used an
   unassigned `base` for months, and later a restoration kept a signature its only call site no
   longer matched, so six "experiments" produced identical results. Assert that the prepared page
   is the page read, and change one thing at a time. Three traps it cost: the host is **one per browser**
   (close other tabs or it refuses to boot), a **lender only gets work when the host is behind**
   (wait for its `text reader ready` before pages exist), and `ocrEnabled` is **fixed at session
   start** — a session started with reading off queues nothing at all.

---

## 8. Memory hygiene — the dev environment is memory-limited

This box runs an editor, a language server, a browser, and an agent at once. Chromium
profiles are the single biggest consumer. **Clean as you go, not at the end.**

### Before a test run
```bash
free -h                      # want > 4 GiB available before launching Chromium
pgrep -c chrome              # should be 0 or a small number
du -sh /tmp/sb-* 2>/dev/null # stale profiles from earlier runs
```

### Rules
- **One headed Chromium at a time.** Never run two test browsers concurrently. Close the
  previous context (`await context.close(); await browser.close()`) in the same script —
  do not rely on the process exiting.
- **Use a throwaway profile** in `/tmp` (`--user-data-dir=/tmp/sb-chrome-$RANDOM`) so a
  crash never leaves a locked profile behind, and so `rm -rf` is always safe.
- **Never run `npm install` inside the repo.** This project has no dependencies. Test
  harnesses live in `/tmp/sb-test/` and their `node_modules` are deleted after the run.
- **Cap browser flags:** `--disable-dev-shm-usage --disable-extensions --no-first-run
  --no-default-browser-check --disable-background-networking`. Skip WebGL unless the test
  needs it (`--disable-gpu` for anything that does not touch WebGPU).
- **A module is cached for the tab's lifetime, whatever the server sends.** Chrome's module map
  keeps the first `assets/*.js` a page imported, so an edited module silently does not run —
  diagnosed 2026-12-03, when the app looked fixed twice while the tab ran the previous file.
  Serve with `no-store` *and* version the import: `testbed/harness.html` imports with `?v=N`,
  and bump it whenever an app module changes.
- **Serve previews with `Cache-Control: no-store`.** A bare `python3 -m http.server` sends no cache
  headers, so Chrome applies heuristic freshness and will serve an edited ES module from cache —
  diagnosed 2026-12-02 as `SyntaxError: The requested module './core.js' does not provide an export
  named 'shortLinkBase'` on a page whose file on disk was correct. `testbed`-style helper or a
  `no-store` handler on a spare port; do not spend an hour debugging code the browser never loaded.
- **Don't download models during routine checks.** Tesseract/Transformers weights are
  50–400 MB. Verify the OCR *plumbing* with a stubbed engine; only pull real weights in a
  dedicated, deliberate run.
- **Free the heap on the page.** For long soak tests, call `page.goto('about:blank')` and
  reopen rather than holding ten tabs.
- **A worker must not outlive its work.** `assets/ocr.js` unloads the Tesseract worker 45 s after
  the last page and `assets/vlm.js` unloads the model 60 s after the last caption; both also die on
  `pagehide`/`freeze`, and the Host hands the model back when the picture pile is described. None
  of them may be kept “warm” between jobs: each holds 100 MB+ of WASM heap or ~300 MB of
  weights, and a tab left open after a party is how this box gets slow. Re-loading is cached, so
  the price is a second, never a download. Never drop the in-flight guard in `ocr.js`: a terminate
  under a running page fails a page somebody just scanned.
- **A lost link must stop the work, and a close is not the only way to lose it.** Three
  different events, three different answers: (1) the tab closes, crashes or is discarded — the
  browser takes its dedicated workers with it, and `pagehide`/`freeze` handle the tidy cases;
  (2) the link drops or the Host tab dies — `conn.on('close')` calls `stopWork()` on
  `worker.js` and `stop()` on `lend.js`, which force-terminate the reader and dispose the
  model, because that page is now for nobody; (3) the link dies *silently* — the Host pings
  every lending station every 5 s from its elapsed tick, and a description stops after 20 s
  of silence (a page read never needs this: it is seconds, not minutes). Phones get no ping
  from the Host here; `scan.js` has its own heartbeat. A lending page re-loads both engines
  from cache on the next join, so stopping costs a second and never a download.
  A forced stop must also settle its own bookkeeping: measured 2026-12-03 in production,
  **Tesseract's `recognize()` promise never settles after a `terminate()`**, so `ocr.js`
  keeps a generation counter (`gen`) and a set of aborts — a forced stop rejects every page
  in flight, clears `inFlight`, and the abandoned page's `finally` leaves the count alone.
  Without that, a stopped reader looked busy forever and the idle unload never re-armed.
- **A dedicated worker is not a separate process.** Measured 2026-12-03 in production: the OCR
  terminate fires 45 s after the read and on `pagehide`, but `ps` counts the same renderer
  processes before and after, because Chromium hosts a dedicated worker inside the page's own
  renderer (Tesseract.js and the model are dedicated workers, never shared or service workers).
  So talk about the heap and the threads a terminated worker gives back, not about a PID that
  vanishes — and do not claim a memory drop you have not measured.

### Before you finish a work session
```bash
pkill -f "user-data-dir=/tmp/sb-"     # only our throwaway profiles
pkill -f "sb-nostore-server.py"      # our no-store preview server on a spare port
rm -rf /tmp/sb-* /tmp/sb-test
free -h && echo "clean"
```
Never `pkill -f chrome` — that kills the user's real browser. Always match the
`--user-data-dir=/tmp/sb-` token so you only touch throwaway profiles.

### Code hygiene that also saves memory
- Keep each page's JavaScript in its own module; do not ship one 4000-line `index.html`.
- Free large buffers aggressively: `URL.revokeObjectURL` after every thumbnail, and null out
  the assembled page `ArrayBuffer` in the Host the moment it is written to disk.
- Never keep base64 copies of pages in memory. Blobs and object URLs only.

---

## 9. Working agreement

- **Update `TODO.md` before you start** (move the item to "In progress") and **`HISTORY.md`
  when you finish** (what changed, what broke, what you learned). Small, honest entries.
- Keep changes scoped. No unrequested refactors, no new dependencies, no extra pages.
- If a check fails, fix the cause. Never weaken an assertion, skip a test, or add a lint
  suppression to make a run go green.
- Report honestly: say what you actually ran, and say plainly what you did not test.

---

## 10. Destinations — the archive is not one folder any more

The save folder chosen in setup is the primary archive and `Archive` writes it first.
Everything else is a **target** in `assets/targets.js`, and a target only ever copies *out
of* that folder. Never invert that direction.

- **A copy can never block a capture.** `commitPage` acks the phone as soon as the primary
  write closes; copies queue behind it. A dead USB stick or an unconfigured cloud account
  costs a warning line, never a dropped page and never a stalled image.
- **Every target owns its queue and its ack state**, persisted in IndexedDB (`kv` →
  `destinations`) and resumed on reload; a job caught mid-`writing` goes back to `queued`.
  Backoff is 3 s → 10 s → 30 s → 90 s → 180 s, then `failed` with a manual **Retry**. One
  target failing must never touch another's queue.
- **A target that is not ready parks its jobs** in `waiting` with a reason shown in the UI.
  It does not retry into a wall and it does not fake success. That is how Google Drive and
  OneDrive ship: `CloudTarget.ready` is false until an installed adapter sets it.
- **No half-installed OAuth.** When the registrations land, the token exchange and upload
  body go into `CloudTarget.write` and `ready` flips. Until then the UI must never offer a
  Connect button that cannot work.
- **The zero-OAuth answer is the backup folder.** A second directory handle can point at a
  USB stick, an SD card, or a folder inside the Google Drive / OneDrive desktop sync app.
  Say so in the setup card; it is the recommended path for anyone who would rather not
  authorize anything.
- **Uploads go in groups, and a group is resumable.** When a cloud adapter lands, a target sends
  pages in batches (bounded by count *and* bytes), records each batch's page ids in its own queue,
  and on failure re-sends from the first page id that did not land. A party of 500 pages must never
  become one giant request, and a dropped connection must never mean starting over.
- **The backup is complete, not partial.** Images land as copies arrive, and the three
  generated manifests are re-copied whenever the host rewrites them
  (`Archive.onManifestWritten`), so the backup opens on its own with `file://`.

---

## 11. Sessions survive the laptop — durability and the link

The host laptop will be refreshed, crash, or have its lid closed mid-party. None of that may
cost a page, a reading job, or a phone's place in the session.

- **State lives in IndexedDB before it lives in memory.** `pages` (with `ocrStatus`,
  `ocrText`, `piiFlags`), the destination queues (`kv` → `destinations`), the collection
  (`kv` → `session`) and the run (`kv` → `run`: `code`, `startedAt`, `active`).
- **A live run auto-resumes on boot.** `maybeAutoResume()` reopens the session under the
  **same code**, so the PeerJS id `sb-CODE` is unchanged and phones that are already
  retrying find the laptop again with no one touching anything. If the folder handle lost
  its permission it waits for the one-tap re-grant, then resumes. Ending a session on
  purpose sets `active:false`; closing the tab or crashing never does — that is the case
  being recovered from.
- **The reading queue is not a queue.** OCR work is derived from `ocrStatus` (§2.7), so a
  refresh in the middle of a sweep just means the resumed session reads the rest.
- **The folder carries a worklog, and it is derived, never truth.** `worklog.json`
  (`format: scanblitz-worklog/1`) is rewritten at most every 2 s and immediately on a session
  start or end: counts (pages, waiting for review, waiting for parsing, failed, repeats set aside)
  plus up to 400 waiting page ids with their file paths, capped and marked `truncated`. Its job is
  the case §11 exists for — a laptop that died, or a browser whose IndexedDB is gone — because
  pointing at the folder then still says what was unfinished and under which code. The resume card
  reads it (`Archive.readWorklog()`) and adds one sentence; backup targets copy it with the other
  manifests (`MANIFEST_FILES` in `targets.js`). Never let a reader treat it as the archive.
- **Page bytes never live in the index.** `Archive.addPage` writes the JPEG into
  `images/<doc>/…` inside the write mutex **before** the phone is acked (§2.5); the IndexedDB
  record keeps metadata, OCR text and a 220 px thumbnail, never the page image. The receive buffer
  is per peer, assembled at `bin-end`, handed to `commitPage`, and dropped — `sink.pending.clear()`
  on close. localStorage holds four small preferences (theme, camera id, mute, bulk speed) and no
  scan data at all.
- **Resuming may load the engine.** A cold page still must not pull 4 MB (§4), but a session
  that is genuinely resuming is a session start and may.
- **The phone is always the dialler; the host only listens.** That is what makes a host
  restart recoverable, and nothing on the host may ever dial a phone.
- **The host screen is for a room, not for a person at the keyboard.** Nobody stands at the
  host laptop: it sits on a table and volunteers read it from a pace away. So the live view is
  the join code and QR large enough to scan from there, the counts as separate cards, and the
  **rankings held to the top right** where they are the second thing anyone looks for. There is
  no Copy-link button and no long URL on the screen — a short link for laptops that would
  rather type one is a later addition. The page images are **not** on the live view at all;
  they live behind their own **Pages** tab (the same `#gallery` element, so nothing in the
  archive code had to move), and the tab carries the page count. Adding a view means adding a
  tab, not another column on the dashboard.
- **A big screen is a snapshot, not a second connection.** The host posts a small snapshot
  (`castSnapshot`: code, counts, leaderboard, last six pages as ids, never images) once a
  second to whatever is showing it. It never reads the folder, so a cast screen can never hold
  a page or a write.
- **Cast asks the browser for a display; it does not just open a window.** The owner's words:
  pressing Cast in production opened a new window instead of looking for a cast source. The
  button now makes a `PresentationRequest([cast.html])` and calls `start()`, which is what
  raises the browser's own display picker (TV, second screen, Chromecast), and the request is
  registered as `navigator.presentation.defaultRequest` at boot so the browser's Cast menu also
  offers this page. The picker's answers are all handled: a connection attaches and snapshots
  go down it as JSON strings; `NotFoundError`/`NotSupportedError` (no device) says so and opens
  the big-screen **window** instead; `AbortError` (picker dismissed) is a no, not a failure; a
  second press while connected just says "already casting".
- **Two routes, because the two receivers differ.** A popup window is another window of this
  browser and is fed by the same-origin `BroadcastChannel` (`hello` at boot answers a window
  opened first). A presentation display runs `cast.html` on the *other* device, where the
  channel cannot reach the host, so the same snapshot goes over the `PresentationConnection`
  and `cast.js` listens on `navigator.presentation.receiver` as well. `postCast()` sends on
  whichever route is alive, and the one-second loop stops when neither is.
- **`window.__SB.cast`** exposes the request, the attach, a manual post and the connection, so a
  headed run can check both branches with a stubbed `start()` and no cast hardware (done
  2026-12-02: fallback and connected paths both, 5 snapshots over the fake connection).
- **The join card is sized by the card, never by the viewport.** Measured 2026-12-02 in the live
  view at 1280 px: the card was 670 wide, the QR was `min(420px, 38vw)`, and the six characters got
  162 px for 318 px of text — the code rendered as `BDZX` and the link broke as `bit.ly/scanni /
  ngparty`. The QR is now `min(290px, 30vw)` with 12 px padding, the code is
  `clamp(2rem, 4.6vw, 3.8rem)` with `white-space: nowrap`, and the link is `nowrap` at
  `clamp(0.95rem, 1.5vw, 1.2rem)`. Measured after: code 296 px in a 296 px column, link the same,
  QR 316. **Any sizing here that grows with the window will clip the code on a laptop.**
- **The join card is a sign, not a control panel.** It carries three things: the six-character
  code, the short link under it, and the QR. Every button that used to sit there — print the join
  sheet, a scanner on this laptop, upload files, lend laptops — moved to a quiet `.tools` strip
  under the dashboard, which since round 33 is **one row per job** (Scanner, Checking pages,
  Uploading files, Lending laptops) with `Copy link`, `Open` where the job has a page to open, and its
  own `Print sheet`. Measured at 877 px wide: code 66 px tall, QR 339 px square, **zero buttons
  inside the card**, no horizontal overflow. The owner's words: the buttons were "getting in the way
  of making the qr code and join code and short link as big and easy to read from far away as
  possible". Anything added to that card competes with the code from across a table — add it to the
  tools strip instead.
- **A shortener works only if it points at the site root.** The typed link is `<short>/#CODE`:
  the fragment survives a cross-origin redirect when the `Location` header carries none of its own
  (HTML's redirect handling inherits the original fragment), and `index.html` turns it into
  `scan.html?host=…`. Measured 2026-12-02 against a local 302 server: `127.0.0.1:8125/short#7AVJV4`
  → `…:8124/` → `scan.html?host=7AVJV4`. So the **destination must be
  `https://spuds0588.github.io/ScanBlitz/` exactly** — HTTPS, trailing slash, no `scan.html`, no
  query. A destination of `scan.html?host=` cannot carry a code, and one that sets its own fragment
  breaks the chain. There is no per-party short link: minting one per code needs a shortener API and
  a key in a static page (§2.6), which is why it is one link plus the six characters.
- **The short link is `bit.ly/scanningparty`** (owner, 2026-12-02: no custom domain for this project).
  It 301s to `https://spuds0588.github.io/ScanBlitz/`, so `bit.ly/scanningparty/#CODE` lands on the
  scanner. `SHORT_LINK` and `shortLinkBase()` live in `core.js`; the join card and the printed sheet
  show the short form **only on the deployed origin**, because a typed short link always resolves to
  the live site — on localhost it would send a tester to production carrying a local code.
  **`?short=1` forces it**, which is how the production sign is checked without a deploy.
- **The sign carries two things, not one: the link and the code.** The join card shows
  `bit.ly/scanningparty` and the six characters on separate lines, and **the code is never appended
  to the link** (owner, 2026-12-02: “Just show the short link and the code, and users should be
  expecting if they don't scan the qr code to enter the short link and then enter the join code”).
  A link with `#CODE` says the code twice on one sign and is not something anyone reads aloud.
  - `#CODE` in the hash still works — sheets and links already printed depend on it — and the
    head script in `index.html` still turns it into `scan.html?host=…` before anything paints.
- **Every job has its own join link, and the hash carries the job — not the code.** `roleLink(role)`
  in `core.js` is the one place these are built: `bit.ly/scanningparty` scans, and
  `bit.ly/scanningparty/#check`, `/#upload`, `/#lend` reach the other three. A role-only hash is
  deliberately **not** redirected by the head script; it stays on the landing page, whose join box
  knows which page to open (below). Locally the same function returns the plain page with `?host=`,
  because the short link is production-only, and a copied link in development has to land somewhere
  useful. **A copied link must never be able to do the wrong job** — role confinement (§15) seen
  from the organizer's side.
- **Joining somebody else's party is a page, not a box on the landing page.** The home page's
  second button, *Join an existing party*, goes to `joincode.html`: one 76 px monospaced field at
  32 px, one button, and nothing else to decide. It strips anything that is not a letter or number,
  upper-cases as you type, refuses anything but six characters with a toast, then goes to
  `scan.html?host=CODE`. `?role=check|upload|lend` (which the role-only hash redirects onto) changes
  the heading and sends it to that job instead, so a checking sheet still lands on checking.
  The owner's instruction was explicit: the landing page gets a button, the code gets its own page.
  Without that page the sheet's own instruction ("go to … and enter the code") was a dead end.
- **The printed sheet is printed for one job.** `join.html?host=CODE&role=scan|check|upload|lend`:
  the chip, the headline, the three steps and the QR all change. **The code and the short link share
  one block** (owner, 2026-12-02: they are one instruction — big code, then "or go to *link* and
  enter it"), and the footer carries one sentence, the privacy promise. The sheet is letter size in
  full colour (deep green band with the **logo mark beside the wordmark**, deep green QR frame,
  amber step numbers and role chip, mint footer) with `print-color-adjust: exact`. Steps are three
  short actions, not an explanation of the machinery — the how lives on `how.html`. **Every tools row
  carries its own `Print sheet`** (owner, 2026-12-02), which opens that role's sheet in a new tab;
  the four-button dialog that asked which role was wanted is gone, because the row already says. Measured 2026-12-02: 816×1056 px with no overflow, QR 4.1 in, content spread down
  the page with `justify-content: space-between` so the footer sits at the bottom instead of a dead
  hand-width of white under it.
- **The short link is a real address, not a caption.** `spuds0588.github.io/ScanBlitz/#7AVJV4`:
  `index.html` runs a tiny classic script in the head that turns a six-character hash into
  `scan.html?host=…` before anything paints (anchors such as `#faq` do not match the shape), so the
  line under the code is something a person can type. It is built from `location.host` plus the
  folder, never hard-coded, and follows §2.9.
- **The trend strips are a line, not a chart** (the owner asked for trend lines, 2026-12-02). Under
  Pages, Documents and Volunteers: one inline SVG polyline, one point per 15-second sample, 26 of
  them (about six minutes), in memory only, no axis, no hover, no canvas. It is a 100×28 viewBox
  stretched to the card with `preserveAspectRatio="none"` and `vector-effect: non-scaling-stroke`,
  so the ink stays 2 px at any width; the area under it is `currentColor` at 12% and a faint axis
  sits at the bottom. **A series with no movement yet draws one dashed muted line across the
  middle** — a solid line 2 px off the bottom read as a stray underline under the number (measured,
  then fixed). Scale is 0..max, so a quiet party is a flat line and a climbing one touches the top.
  Each bar is the count at that sample scaled to the window's maximum with a 6% floor, so a party
  that stops is a flat line at the top of the card and freshly arriving pages step it up. The number
  above is the truth; the strip only answers "is it moving?". Reset when a session starts or ends.
- **Explanations live on `how.html`, not on the buttons.** What the host does with a page, where the
  files end up, why pages survive a dead laptop: all of it sits on one page linked at the bottom of
  the dashboard and in the landing footer. The dashboard keeps instructions (what to do) and drops
  the mechanism (how it works) — the reader's own state line was deleted outright, because the
  progress bar, the retry button and the log already say what it said.
- **The host has to look like it is working, because the owner could not tell.** Reported from
  production: "I didn't see the host laptop running the model or parsing any of the documents."
  The dashboard's health card is **Reviewing pages** (owner, 2026-12-02 — “reading” described the
  machine, and the card tracks the job a person sees through) — a real progress bar, `N of M
  reviewed` in the head, `N queued · N failed · about 2 min left`, the page in the reader right now
  (`Reviewing p0014 · phys-0193 · 3s`), and the reader's own state: *downloading … 62%*, *ready on
  this laptop*, *off for this session (setup switch)*, or *failed to load — <reason>*. The bar
  counts **reads that landed**, so 100% never means "all nine tried"; a failure has its own line
  and its own button.
  - **Everything is derived from `ocrStatus`,** like the queue itself (§2.7): `ocrCounts()` reads
    the archive, so a reload mid-sweep shows the same numbers, and `paintOcrLine()` is called from
    `paintStats()`, after every page, and once a second while a sweep is running (for the elapsed
    seconds on the current page).
  - **The ETA comes from the last twelve pages actually read,** not from a fixed guess.
  - **With automatic parsing off, the card hands out the reviewer's job.** `paintManualReview()`
    shows a block under the progress line — “4 of 4 pages still need a person to check them.” — with
    *Copy reviewer link* and *Print sheet*, both for the **checking** role (§15), because when nothing
    reads by machine every page is a person's job. The count is pages without `auditAt` (a person
    answered its questions), **not** `reviewCleared`, which the private-text audit sets for pages
    that have nothing to clear — the first version counted that and reported zero. The audit line
    underneath says “Hand the link out, or open the pages here” instead of “Nothing to look at by
    hand”, which contradicted the block above it.
  - **One loader.** `ensureReader()` is a single shared promise: the session start, a page that
    arrives before the engine is ready, and the retry button all wait on the same download.
- **A missing reader is not a failed page.** `runLocally` throws an error tagged `engine`, and
  `pumpOcr`'s catch stops the sweep and leaves the page `pending` instead of stamping it
  `error`. Before this, a blocked CDN cost the whole archive: every page was marked `error` by
  an engine that never loaded, and nothing said so. Measured with the CDN deliberately blocked:
  three pages stayed `pending`, the card read `Reader: failed to load — Could not load the OCR
  engine from the CDN.` / `Stopped: the pages below are still queued, not lost.`, the retry
  button appeared, and clicking it once the reader was back read all three (3 of 3, bar 100%).
  - **`Try again`** loads the reader again when the engine is the problem, and re-queues the
    failed pages when it is not (`ocrStatus: 'error'` → `'pending'`).
- **The session code lives in the address bar.** `host.html?code=ABC234` is written with
  `history.replaceState` when a session starts and removed when one is ended. A refresh then
  knows the code before IndexedDB is read, and at boot a code in the URL is trusted when there
  are already pages from a session in this browser (`archive.writable && archive.pages.length`),
  so a cleared database or a crashed tab can still reopen the same session. Never trust it on a
  browser with no archive: a shared link must not steal a code.
  - **A held code is waited for, not replaced.** `openPeer({ holdCode: true })` retries the same
    `sb-CODE` every 2.5 s while the signalling server still says `unavailable-id` — the normal
    state for a few seconds after a refresh — and only mints a new code when the waits run out.
    That is what "pick up where it left off" means to the room: the same code, no rescan.
- **Done on the summary puts the host back on the start screen, because the session is already
  over by the time anybody reads it.** Ending a session used to leave a dead dashboard on the
  table — timers stopped, peer destroyed, no way back except a refresh. Done (and Escape) now
  closes the summary, hides the live view, clears the code pill and the station list, and
  repaints the start screen with the folder still chosen and the pages still on disk. Ending a
  session ends the *session*, never the archive.
- **Ending a session asks twice when people are still in the room.** The first question is
  "are you done?" (it names any pages still uploading, because those stay queued on the phones).
  If `liveVolunteers()` finds stations whose connection is still open, a second question names
  how many and who — "5 volunteers are still connected · Volunteer-01, Volunteer-02,
  Volunteer-03 and 2 more" — and its button says *Disconnect them all and end* in the danger
  colour, with *Keep the session open* as the way back. Two separate taps: a laptop open on a
  table takes stray clicks, and one stray click should not empty a room mid-page. Backing out
  of the second question leaves the session exactly as it was (nothing is torn down before both
  answers are in: no `sessionActive = false`, no `peer.destroy()`).
- **Export is its own button, open at any time.** `Export` in the top bar opens a dialog with
  the three exports (PDFs, Dublin Core CSV, `archive.jsonl`); the summary keeps one
  *Export pages…* that opens the same dialog. The export dialog is the only place that holds
  those three buttons — do not put a second copy in the summary, or `runExport` picks up the
  wrong element.
- **Resume is a card on the start screen, and the folder is the truth.** After boot, after a
  folder is chosen or re-allowed, and after a session ends, `paintResume()` reads
  `archive.jsonl` and says what it found. Two branches: this browser's IndexedDB still has the
  pages → *Resume this session*, which reopens under the **same code**; the folder holds more
  pages than this browser knows (a refresh that lost IndexedDB, a folder carried in from
  another laptop, a run that ended) → *Load this folder's archive*, which reads
  `archive-data.js` (collection, people, pages) with `archive.jsonl` as the fallback, indexes
  it into IndexedDB and then starts the session. `Archive.openFromDisk` only ever reads: the
  jsonl offset is moved to the end of the file so the next page appends instead of overwriting.
  With no writable folder the button is disabled and says why — a resume into nowhere is worse
  than a button that explains itself.
- **Fill the form from the archive before starting a resumed session.** `startSession` reads
  the setup form, and the form is filled from memory at boot. Measured: without an explicit
  `fillForm()` after a disk resume, the archive came back as *Untitled collection* with OCR
  forced on — the form's defaults had overwritten what was just loaded.
- **Done on the phone leaves the session.** The finish dialog's Done used to only close the
  dialog: the camera was stopped but the tab kept retrying, the host still listed the station,
  and the only way out was a refresh. It now hides the scanner, tears the link down, cancels the
  retry timer and the heartbeat (`S.left` guards `online`, `visibilitychange` and the keep-alive
  tick), and brings the start screen back with the code and "It is safe to close this tab".
  Start is disabled because there is nothing left to send to.
- **Reconnect is loud, bounded and honest.** The phone watches `conn.close`, `peer.error`,
  `peer-unavailable`, a 5 s ping/pong heartbeat (14 s of silence = dead link), `online` /
  `offline` and `visibilitychange`; retries back off 1/2/4/8/15 s with 0–400 ms of jitter so
  a roomful of phones never stampedes the signalling server; and the status chip says what is
  actually happening ("Reconnecting in 4s", "2 saved on this phone") — it is `aria-live`.
  Captures keep landing in IndexedDB throughout and flush on the next `welcome`, which carries
  `resumeDocId` so the volunteer keeps their document.

---

## 11.1 Repeat pages — what the two tests are for

Two questions, two answers, and neither of them throws a page away (§2.8).

| Question | Test | Who decides |
| --- | --- | --- |
| Is this the same capture again? | SHA-256 of the JPEG bytes | automatic — it is exact |
| Might this be the same sheet? | prefilter ≥ 0.5, numbers ≥ 0.90, words ≥ 0.92 (two-edit tolerance) | a person, in the gallery |
| Is it really a repeat? | the **Same page** button | a person — this is what sets `repeatOf` |

The exact test catches the lost-ack re-send and costs one digest. The text test can only raise
a question, because the failure modes are asymmetric: a false positive hides a page the
organizer never sees again, while a false negative costs one duplicate in a PDF. So the
candidate keeps its place in every export until a human confirms, and `Keep both` clears the
flag. Pages under 25 recognised words are never candidates — a blank sheet would otherwise
match every other blank sheet.

Measured on fixtures (numbers / words): re-shot page 1.00 / 0.97, same template with three
fields changed 0.33 / 0.86, same template with different parties 0.40 / 0.84, lookalike deed
(whole-text 0.37, prefiltered). That gap is the whole design: the words that change in a
contract are the tokens that say which contract it is.

Measured again on the cross-network beds' own 14 pages (2026-12-07), which is what the 0.80
gate is set on: exactly three pairs clear the 0.5 whole-text prefilter on either bed and
nothing else does. Clean bed 1.000 / 1.000 / 1.000 (letters, intake form, accession record);
desk bed 1.000 / 0.900 / 0.800 (same three, in that order). All three are proposed on both beds
and none is marked, because only a person's click sets `repeatOf`.

---

## 12. Landing page voice and the brand mark

The product name in copy is **ScanBlitz**; the thing a user runs is a **scanning party**.
That phrase is deliberate — it tells a volunteer this is social and quick, not a chore.

- **Lead with the equation.** "Laptop + friends = a scanning party." It says what the
  product needs (hardware they already own) before it says what it does. The phones are
  named in the paragraph underneath, so the headline stays short. The headline fills the
  column (sized in container units, capped in rem) and is centred, with the lede and the
  single CTA centred under it — no eyebrow above it and no caption under the button.
- **One front door, two labels — plus the join button.** The home page has one call to action,
  *Start a Scanning Party*, pointing at `host.html`; on a phone that cannot host it becomes *Ask a
  friend to host* (see the phone rule below) and no second button appears. Worker and
  scanner pages are reachable from the host flow and from the FAQ, never as equal choices
  on the landing page. A visitor should never have to decide what role they are before they
  understand the idea.
- **One mark, everywhere.** `assets/icon.svg` is the header mark on every page — host, how, lend,
  bulk, worker, cast, join code. Six pages shipped an “SB” text tile instead (found headed
  2026-12-02) and the owner had already asked why the logo was missing next to the name; a
  monogram beside a hat on the next screen reads as two products. **`.topbar` and `.brand` are not
  in `theme.css`** — a page that uses them must define them or its header stacks down one edge
  (that is exactly what happened to `how.html`).
- **The mark is the idea.** The party hat from SVG Repo (`svg/296775/party-hat`, CC0, no
  attribution required), restyled to the palette: amber hat and brim, a white band, mint
  streamers. It is cropped around the hat and inset into the brand badge, because the
  uncropped artwork is too fine to read at 16 px. `assets/icon.svg` is the single source:
  favicon, header mark, and the share card glyph. Keep the shapes bold; no text in the glyph.
- **Copy is short, literal, and specific.** No growth-hype vocabulary, no exclamation
  marks, no "revolutionize". Say what lands on disk.
- **The palette comes from the icon** and those are the only brand colours: deep green
  `#0e6650`, mint `#4ddba5`, amber `#f2b53c`, white. Use them tactically — deep green for
  ink accents, the CTA and step arrows; mint for accent text on dark and for the format
  chips (on the light tint); amber only as a **fill or marker** (step numbers, the FAQ
  glyph, confetti, the hat), never as text on white, where it lands near 2:1 contrast.
- **Type:** system stack for everything, with two exceptions, both display headings in
  **Caveat** (self-hosted, SIL OFL, licence in `assets/fonts/OFL.txt`, so the landing page
  makes no third-party requests): the hero headline and the "How it works" heading. Those
  are the only two. Handwriting is a display face: never set body copy, controls or the
  scanner UI in it — the volunteers this serves are often elderly, and cursive body text is
  a legibility tax.
- **Gear links are honest.** They are plain Amazon *search* links until real referral
  links arrive, labelled "Find one on Amazon" with a hand-drawn smile-arrow mark (a
  destination pointer, not Amazon's logo asset). When tags are added, swap in the approved
  Associates button graphics and add the disclosure in the same change.
- **Gear art is drawn in-house.** Three inline SVGs in `index.html`, 2 px stroke,
  `currentColor`, `aria-hidden`, matching the flow icons. Stock icons were tried first; the
  usable ones carried attribution and did not match the line weight.
- **Phones get their own door.** Hosting needs the File System Access API, which no mobile
  browser ships, so on a touch device without `showDirectoryPicker` the hero button reads
  *Ask a friend to host* and shares the page (`navigator.share`, clipboard fallback). A
  desktop browser that merely lacks the API (Safari, Firefox) keeps the normal button — the
  host page tells it what it needs. `?cta=share` forces the phone button for testing.
- **PWA.** `manifest.json`, `sw.js` and `assets/icon-192/512/maskable-512`. The worker is
  network-first and same-origin only: it must never intercept PeerJS, Tesseract or any CDN,
  and it must never serve yesterday's HTML from cache while the site is online. Registered from
  `index.html` **and `lend.html`** — somebody handed the lending link never sees the landing page,
  and without a registration from the page itself the install prompt never appears there. Scope is
  the whole site either way.
  - **Shortcuts name the two doors.** The manifest's `shortcuts` carry *Lend this computer*
    (`./lend.html`, works standalone with the code box) and *Host a scanning party*, so an installed
    app offers them on right-click / long-press instead of dropping everyone on the landing page.
  - **An install buys an icon, not an exemption.** A standalone app window is still a window: the
    same visibility rules, the same timer throttling, the same freeze under Energy Saver (see
    §18.3). A service worker cannot run the work either — the spec lets a user agent kill it at
    nearly any time and Chromium stops it after ~30 s idle, so OCR can never live there. Install is
    a convenience for people who lend often, and the answer to “keep this awake” is still the wake
    lock, the tone and the OS setting.
- **SEO/AEO assets live in the repo:** `llms.txt` (plain summary + FAQ for AI answer
  engines), `sitemap.xml`, and JSON-LD on `index.html`. Keep FAQ answers on the page and
  in the JSON-LD identical — never let them drift.
- **It is a public beta, and says so.** A `Beta` chip (`.beta` in `theme.css`, accent-soft fill, deep green or mint text) sits beside the wordmark in the landing header and the host top bar. It is a word, not a colour code, and it is never hidden behind a tooltip alone — the tooltip only adds the longer sentence. Remove it when the owner calls the release stable, in the same change that drops the line from `llms.txt`.
- **Do not regenerate the share card from an image model.** It is rendered from a real
  HTML file with headless Chrome so the text is exact; a generated image cannot spell.

---

## 13. People, faces, and the line we do not cross

Photographs of people are the one part of this product that can hurt someone. The rules
below are not caution for its own sake; they are what makes the feature shippable at all.

- **Detection is not identification.** `assets/faces.js` answers only "where are the faces
  and how sure is the model". It never decides who anybody is. A detected face is stored with
  `personId: null` and stays that way until a person on the host types a name. Do not add an
  embedding or clustering model without an explicit product decision, a licence check
  (InsightFace's pretrained weights are non-commercial) and a look at §13's legal note.
- **The relationship is the data, and it lives in the archive.** A face is a box on a page
  that points at a person: `page.faces[] = {faceId, x, y, w, h, score, personId}` with
  coordinates normalized to the stored image. People are archive-level
  `{personId, name, createdAt}`. Everything else is derived — "photos of Ruth" is pages whose
  `faces[]` names her, and "pictured with" is the other `personId`s on those same pages. No
  second index, no hidden table, nothing that a reader of the folder cannot reconstruct.
- **It leaves the app in the folder.** `persons.json` is written beside `archive.jsonl`,
  `persons` rides in `archive-data.js`, and the Dublin Core CSV puts names in `subject`
  after the collection title. The viewer in that folder is the exploration surface: click a
  face, get every photo of that person.
- **Off by default, and never on the phone.** `collection.facesEnabled` starts false; the
  detector (~2 MB, MediaPipe over CDN) downloads only when the organizer switches it on
  (§4). Detection runs on the host laptop against the page already on disk. Nothing about
  photography touches `scan.html`.
- **Photographs only.** `photoLike()` (in `archive.js`) decides from the sheet's own shape
  first: `text` and `blank` never reach a detector, `mixed` (classification failed) and
  `graphic` do, and once OCR has read the page 25+ words still rule it out. Measured before
  this rule: with OCR off a typed deed was "photo-like" and got a detector run on every page
  (57 ms and no box), and so did a blank sheet. The pump is archive-driven on `faceStatus`,
  exactly like OCR (§2.7), so a reload mid-sweep costs nothing.
- **The legal note, in one paragraph.** A photograph becomes *biometric data* only when it is
  processed to uniquely identify someone — which is precisely what clustering would do. That
  puts it under GDPR Art. 9 (explicit consent or another special-category condition; the
  Council of Europe's guidelines say a public image is not a lawful basis), and in the US
  under BIPA (written notice, stated purpose and retention, written release, private right of
  action) and Texas CUBI. Naming a face from a human who knows the collection is curation;
  a model deciding "this is the same person" is biometric processing. Keep the first, and   do not ship the second without consent handling and a retention story.

---

## 14. Not everything is a page of text

Art prints, maps, diagrams, blueprints and photographs are in scope. They are captured the
same way — the gate only measures sharpness, brightness and movement, it never looks for a
white page with lines of type — so the failures to avoid are all downstream.

- **Never assume a page has text.** `Archive.addPage` records what the sheet looks like using
  `classifyPage` (128 px sample): `inkCoverage`, `colourfulness`, `spread` (how much of the
  sheet carries ink) and `rowGap` (share of scanlines with no ink). `material` is one of
  `text`, `graphic`, `blank`, `mixed`, and those four numbers are stored beside it so a later
  decision can be re-checked instead of re-guessed.
- **A read the engine was not sure of is not text.** `READ_CONF = 55` in `archive.js` gates every
  place that counts words — `photoLike`, both sides of the repeat test, the generated viewer's search
  and the citation flag — through `readableText`/`readableWords`. Measured on the bed: **182 of 194
  photographs carry 25+ junk tokens under 55 confidence**, so the old "fewer than 25 words" test was
  answering "not a photo" for nearly every page; the reads that were real measured 82 and 84
  (`testbed/report.md`, third pass). Do not delete the gate to make a count look better.
- **The capture is a video frame unless the lens is asked for a still.** Measured on the owner's two
  live books (2026-12-02): the app asked for 2560×1440, the phone answered 1440×2560, and the stored
  pages are 1350×2400 — a preview frame. **20 of 20 pages read as noise** (confidence 23–32, word
  counts 320–613 of junk) while a stored fixture page in the same folder read at **confidence 95** in
  the same tab seconds later. `openCamera` now asks for 4032×3024 (4:3, the sensor's own shape) and
  `grabJpeg` prefers `ImageCapture.takePhoto()` before falling back to the preview; both log what
  they got. Neither has been run against a real phone yet — say so when reporting it.
- **A page in a dim room is the normal case, so light it.** Those same 20 pages measured a frame mean
  of 124–134 and a **paper level (95th percentile) of 153–182** — no white anywhere in the frame —
  against 211–255 on the bed photographs that actually read. The phone switches the lens's torch on at
  start wherever the hardware reports it (remembered in `sb-torch`, with a 56 px *Light on / Light
  off* button, hidden on lenses without a flash), and the gate carries `paper` so `guidance()` can say
  *"The page is dark — add light, or turn the flash on"* instead of *"Hold still"*. The level is a
  sentence, never a veto: a photograph of something dark is still a page somebody wants.
- **The CSV never exports text the reader did not stand behind.** `description` used `ocrText`
  directly; on the two live books that put **33,963 characters of noise** into a catalogue field.
  It uses `readableText(p)` now, so those pages export an empty description instead of invented text.

- **No pre-processing before Tesseract.** Greyscale + tone stretch was measured on eight bed pages
  and is a wash (confidence median 0, words down on six of eight), and a row-profile deskew found 0°
  on the 35° pages in both a ±12° and a ±40° window. Tesseract 5 already binarises. If prep is ever
  added, it must beat that measurement on the same pages, and it belongs in the reading path behind
  a measurement — never as a default that costs every page 3 s.
- **Page segmentation mode is not the fix either, measured.** Single uniform block (PSM 6) on
  six unreadable book pages and the two bed pages that read: words +26 to +739, confidence
  −70 to +4, and it dropped both good reads by 5 and 9. Single column (PSM 4) moved nothing.
  Two pages that read *nothing* at auto layout reported confidence 95 on zero words — a
  confidence is only evidence beside a word count (`testbed/report.md`, 2026-12-03).
- **A correction changes the page, so it changes the reading.** A straightened or
  light-evened page is a different image: `correctionPatch()` re-arms `ocrStatus` and
  clears the text, confidence, PII flags and repeat candidate once the pixels are
  re-measured, because the CSV and the folder's search must describe the page that is on
  disk. A person's `material` answer and a repeat page keep what they had. And no automatic
  straightening: measured on fourteen pages (nine flat, two wrong turns, −6…+2 confidence,
  whole-degree oracle +7 at best), nothing crosses `READ_CONF`.

- **OCR refines the verdict, it does not get to ignore it.** `refineMaterial` rules, in
  order: fewer than 5 words is `graphic` (a line drawing); a saturated sheet (colour ≥ 0.5)
  with fewer than 200 words is `graphic` — the poster and map case, where 40 street names
  must not turn a map into a letter; **otherwise a page the reader actually read is `text`,
  where "read" is `words × confidence/100 ≥ 60`; **long lines are writing** — 25+ words over
  4+ lines averaging 20+ characters is a page of writing however badly it was read (measured:
  handwriting lands at 22–35% confidence), and 80+ words over 12+ lines likewise, because a
  map's labels measured 57 words over 16 lines; then ink confined to a block (`spread < 0.8`)
  or a ladder of lines (`rowGap ≥ 0.3`) is `text`; a clean `rowGap ≥ 0.2` at 80+ confidence
  is `text`; anything else keeps the pixel verdict. The shape branches need ink to be there
  at all (`inkCoverage ≥ 0.05`): a diagram whose six labels OCR picked off has 1.4% ink
  against a photographed diploma's 9%, and reading it as a letter is a real false positive
  that was measured and fixed. A `blank` sheet with 5+
  real words at 60+ confidence is `text` — a faint pencil page or a carbon copy: measured, 61
  words at confidence 95 on a sheet that measured 0% ink. A record with no pixel spread (an
  older archive, or a failed classification) keeps the verdict it recorded instead of being
  forced by a default; the row gap still answers when it can.
  - **Ink and colour no longer short-circuit to `graphic`.** That rule was right on a flat
    scan and wrong on every photograph of a page: the 2026-12-02 bed run measured **193 of
    194 camera photographs as `graphic`** (median ink 0.55–1.00, spread 1.00, rowGap 0.00 —
    a photo's paper is dimmer than the fixed threshold and the sheet fills the frame).
    `testbed/report.md` has the run. Measured after the change on a seeded random mix of 12
    bed pages: 8 of 10 pages the machine had called `graphic` refines to `text` (a second,
    independent draw of 9: 7 of 9, the two that stayed `graphic` having 1 and 2 readable
    words), and the synthetic controls hold — typed page `text`, map `graphic` (94 words at 27), line
    drawing `graphic` (3 words), blank `blank`.
  - **A page refined to `text` is taken out of the caption queue** (`captionStatus: 'off'` at
    the OCR update), because describing a page whose text we already have was 70 wasted
    minutes on this bed. A person who marks it `graphic` by hand queues it again.
  - Measured on fixtures: typed 0.64 spread / 0.68 gap, dense typed 1.0 / 0.445, thin-line map
    0.875 / 0.008, line drawing 0.56 / 0.922. Those are flat scans; the photograph numbers
    above are the ones that matter for a phone capture.
  - **Second pass, measured 2026-12-02b on 48 labelled pages** (45 bed photographs — the 25
    from the first pass plus 20 fresh draws — and three synthetic controls): **45 of 48,
    93.8%**, controls 3 of 3. The three misses are the shape of the problem, not a threshold
    to nudge: a page at 77 words against the 80-word dense line, the known Cyrillic
    handwriting case, and a frame that is three photographs side by side where the cut kept
    one panel and that panel read as a single word. Two lessons: **the ink floor must come
    before the row-gap shortcut** (`inkCoverage > 0 && inkCoverage < 0.05 → graphic`; the
    line-drawing control's clean row gaps had filed 1.4%-ink line art as text), and the `> 0`
    guard is load-bearing because an older record stores 0 for "not measured". And **word
    count is only as stable as the reader**: the same page measured 1052 / 543 / 240 words
    from the frame, the cut, and the cut with another border, so a page within ±20% of a word
    threshold will flip run to run. `testbed/report.md` has the tables.
  - **Accuracy, measured 2026-12-02 on 27 labelled pages** (25 from the bed, stratified by
    kind, plus a synthetic street map and a synthetic line drawing): **26 of 27, 96.3%**. The
    label rule is written down with the harness — `text` is a document page carrying a body of
    readable text (a seal, a border or illumination does not change that), `graphic` is a
    sheet whose content is an image, `blank` is nothing on it. The run went 20/25 before the
    line-shape rule, 21/25 after it, and 26/27 after the ink floor and the dense-token rule.
    The single miss is a handwritten Cyrillic will read as 14 junk tokens at 30%: nothing in
    these features separates that from a picture carrying a few labels, so it lands in the
    review queue as a weak read and a person settles it. Do not expect the pixel verdict to
    help here — after cropping it still read `graphic` on every one of the 25 bed pages.
- **The frame is cut down to the sheet, and the frame is kept.** `assets/crop.js` finds the
  page before anything else looks at it: Otsu threshold on a 384 px sample → bright,
  unsaturated mask → largest four-connected blob → its bounding box plus 1.2% of margin. It
  reports nothing (and the frame is stored whole) when there is no clearance between a dark
  and a bright end of the histogram, when the blob is under 6% or over 99.5% of the frame,
  when the blob fills under half its own box, or when the cut would remove under 3%. The
  cropped image *becomes* the page, re-encoded at the capture's own 0.86 — a 0.92 re-encode
  measured *larger* than the frame it came from — and the frame as received is written beside
  it as `..._orig.jpg`, listed as `originalPath`, and copied to every destination, so a bad
  box costs a file and never a page. `sha` stays the digest of the received bytes, so a
  re-sent capture still matches itself exactly. Measured on 40 bed pages (seed 9): 23 cropped,
  median 30% of the frame removed, 7% of the bytes saved; checked by eye on a till receipt on
  a red table, the Golden Bull and a framed manuscript (frame kept, display case gone).
  - **The cut keeps a 6% light margin, because a page flush to its own edge loses its
    paragraphs.** Measured with Tesseract: `d11` read 321 words from the frame, 69 from a
    tight cut and 288 from the cut with a margin; `d9` 463 → 25 → 291; `s-d1` 1325 → 638 →
    1070. Fill it light, not with the sheet's own corner colour (a corner sample came out dark
    on a red-table photo and cost nine tenths of the words).
  - **On a book the cut costs words, measured 2026-12-03.** Of the first eight book
    photographs read from the frame and from the cut, the eight frames held 3,193 words and
    the eight cuts 2,563 — **20% gone**, `book-237-copy` 748 → 285 from a 12% cut. So a cut
    is not free on a spread, and a guard must judge it by what it removes.
  - **Two guards for bad cuts were written, measured and dropped.** "The strip inside the cut
    has ink, so it crossed writing" measured 0.29–0.95 on ordinary pages — it reads the
    sheet's own shadow — and rejected 36 of 36. "The sheet runs out of the frame" rejected 6
    of 36, one of them a page that reads perfectly, and still kept the cut it was written for.
    What is left is accepted: a cut can be wrong, and the frame is always kept.
  - **A cut can still cost content, and these are the measured cases.** The Golden Bull's six
    wax seals hang below the cords and were cut off (30% removed); the Nobel will's frame is a
    triptych where the cut kept one panel (70% removed). Both are ordinary cuts by every
    guard. If you tighten this, measure ink *outside* the cut — a page's own seals and cords
    live there and a tabletop does not.
- **A person can fix a page after it is on disk, and the fix is drawn from the frame.** The
  Pages tab gives every page a **Fix page** button (`assets/enhance.js` + the `#adjust-dialog`
  in `host.html`): straighten ±15°, contrast and brightness ±100, *even out the light*, and
  *black and white*, previewed live on a canvas at most 900 px on the long edge.
  - **Drawn from the frame, never from the page as it stands.** The source is
    `originalPath` — or, for a page that was never cropped, the page itself, which is copied
    to `..._orig.jpg` *before* anything is written (`archive.keepFrame`). Applying a correction
    twice therefore cannot double the contrast, and **Reset** means what it says: re-draw the
    frame with no correction at all and the page comes back byte-for-byte as it arrived
    (measured: tilt −32 px, paper 189/252 before, back to −32 px and 189/252 after Reset).
  - **The page is replaced in place.** `archive.rewritePage` writes the new JPEG under the same
    name, in the same folder, under the write mutex, and appends a line to `archive.jsonl`;
    `pageId`, document, sequence, repeats, citations, faces and the `sha` of the received bytes
    all stay put, so exports, the viewer and the destinations pick the page up unchanged, and
    the record carries `correction` plus `correctedAt`. A thumb is regenerated and
    `destinations.enqueue` re-copies it.
  - **"Even out the light" divides, it does not stretch.** The page is shrunk to ~1/48 to blur
    the writing away and leave only the lamp, then every pixel is multiplied by
    `mean / local` (bilinear, clamped 0.4–2.5×) before the tonal stretch. A histogram stretch
    alone was measured first and left the shadow exactly where it was: paper 154/227 before and
    169/241 after. With the divide it comes back 209/206 — measured on a page shaded 38%→0%
    left to right — and the red heading keeps its colour (channel spread 231).
  - **Straightening expands the canvas and fills the corners with paper**, not black: a page
    made 5° off returns to a 0 px heading tilt, and a cropped page at 4° gives exactly the
    expanded box (720×960 crop → 785×1008, the arithmetic of a 4° rotation).
  - **`window.__SB` does not expose it**; the headed check drives the real dialog through its
    own buttons and sliders, with a stub archive folder, and measures the stored bytes rather
    than trusting the preview.
- **`type` comes from the sheet, not from hope.** `dcmiType()` maps `graphic` and `blank` to
  `Still Image` and everything else to `Text`. Never hard-code `Text` in the CSV again.
- **Grab the text that is there, with its confidence.** OCR runs on every page regardless of
  material; `ocrConf` is stored so a set of badly-read labels is not mistaken for body text.
  Search covers the recognised text, the person names and the material word, so a map with no
  readable caption is still findable as `graphic`.
- **Say what it is not.** This is access digitization: 2400 px on the long edge reads a map,
  it does not hold the hairlines on an A0 blueprint. Never describe the output as
  preservation-grade.
- **Most graphics do carry text, so take it.** A print has a caption, a plate number, an
  engraver's line; a map has a legend and street names; a blueprint has dimensions. That text
  is the citation, so OCR runs on every page regardless of material, `ocrConf` is stored, and it
  is what makes the page findable and describable. `needsCitation` is only ever set for the rare
  sheet that is `graphic` with fewer than 5 words — it is a flag for a person to write one, the
  gallery shows `no text · cite`, the count line says how many, and the CSV carries a
  `needsCitation` column of `yes`. Never invent a caption for a sheet; never set the flag when
  OCR was off, because then nobody knows.
- **A local model describes what OCR cannot.** With describing switched on, the host sends only
  `graphic` pages, one at a time after the ack, to **a SmolVLM checkpoint running inside the
  page**: `transformers.js` from a CDN and the ONNX weights (q4) cached by the browser. There
  is no server of any kind, no account and no key. It runs in `vlm-worker.js`, a module worker,
  on the **CPU/WASM** path — the same path Local-AI-Test-Bench verified for this checkpoint,
  and measured here at 0.7–21 s to load and 17–37 s per page. The worker keeps the dashboard
  that acks phones responsive.
  - **Two checkpoints, chosen by the organizer, one in the worker at a time.**
    `collection.vlm.model` names one: `'256m'` (SmolVLM-256M, 267 MB, 20–33 s a page, the
    default) or `'500m'` (SmolVLM-500M, 489 MB, 1–2 min a page). Measured on the typed bed
    (`testbed/report.md`, 2026-12-03): 256M invents a name the sheet does not carry ("Elliott",
    1872), 500M reads the printed title ("The schooner Ann and Elizabeth") and still guesses the
    date, and 2.2B reads title and year and mangles the plate. A bigger checkpoint is a better
    description, never a trustworthy transcription, so the choice is a trade in time — never
    present it as an accuracy upgrade, and do not offer 2.2B (six minutes a page).
  - **The choice is a row of buttons, not a dropdown** (§5): `#opt-vlm` shows `#vlm-model` with
    two `.choice__btn`, `aria-pressed` on the chosen one, and the label with its MB and pace. The
    key travels in every caption job (`{t:'caption'}` meta), so a lending laptop loads the
    organizer's checkpoint and `captionBy` names it; a caption's quality must never depend on
    which machine happened to read the page. Classification gets **no** model option: the
    checkpoints scored 2/4, 1/4 and 0/4 on material where `classifyPage` scores 26/26.
  - **Prompt wording was tried and reverted.** A stricter one-liner ("…from what is clearly
    visible. Do not guess names, places, dates or languages…") was measured on the same six
    bed pages against the original: no page got more accurate, one invented a title
    ("Bibliothek") the old wording had not, and one produced a long invented Chinese
    transcription with dates and a headcount. A 256M model invents regardless of wording, so
    the fix is gating (above) and the manual audit, not the sentence.
  - **Send the page as stored.** A 768 px copy was tried and rejected on measurements: the
    processor resizes whatever it is given (a photo took the same ~20 s), and the smaller
    copy made small type *more* legible — the model then transcribed and invented dates
    (1894, 1871) that are not on the sheet, where the stored page gives a vague but true
    sentence ("the text is written in a standard, cursive font").
  - **Shape matters.** `AutoModelForImageTextToText`, and the processor takes a **RawImage**
    (`RawImage.fromBlob`), not a Blob: a Blob's `.size` is its byte count and the image
    processor destructures it as `[width, height]`. Pass `{ add_special_tokens: false }` and
    the declared `text-image` argument order (with the reverse as a fallback).
  - **No brief in the prompt.** Measured: a collection brief came straight back as a title
    ("titled Travis County deeds and plat maps") that was nowhere on the sheet. The caption
    comes from the image alone.
  - **Greedy decoding loops.** Measured: "a deed, a deed, a deed…" on a typed page. Keep
    `repetition_penalty: 1.1` and `no_repeat_ngram_size: 4`.
  - **It describes, it does not transcribe.** Measured on a rendered page: "The text is written
    in a standard, clean, and easy-to-read format" — no deed text. Do not promise OCR-quality
    transcription from this checkpoint; only the staging text it can actually read.
  - **Stop is real.** The model state lives in the worker: a page that times out sends
    `cancel`, the worker interrupts at the next token (`InterruptableStoppingCriteria`), and the
    queue waits for that answer — otherwise the next page hits `Session already started`.
  The model is stored with the text (`captionBy`), the description shows under the sheet in the
  gallery and viewer, is included in search, and is exported in a `caption` column. A refusal,
  a load failure or a timeout (10 min to load, 3 min per page) is an error on that page, never a
  retry loop.
- **Text dedupe cannot see graphics.** Two shots of the same print have no words to compare
  and are not deduplicated; that needs the feature-matching item in `TODO.md`, not a looser
  threshold here.

---

## 15. A person can overrule the machine

The pixel pass and OCR are good at the common case and wrong at the edges — the 2026-12-02 run
over 194 photographs read **193 of them as `graphic`** (`testbed/report.md`). Classification
therefore has a manual half, and it is a product surface, not a debug panel.

- **One set of rules, two surfaces.**   `assets/audit.js` holds what belongs in the review queue (`auditReason`, `needsAudit`), what a person's answer writes (`auditPatch`), and the one place a manual verdict outranks OCR (`materialAfterOcr`). The Host's **Review pages…** dialog and a phone in **Check pages** mode (`check.html`) are two views on the same queue; an organizer can finish at the desk, or hand the stack to a helper — neither path is the only way. The lending pages do **not** offer it: lending compute and classifying pages are different jobs, and the owner of the laptop decides only whether to lend.
- **The queue is derived from the archive**, exactly like OCR and faces: private text not yet
  cleared, a `mixed` pixel verdict, a picture with no words (`needsCitation`), a possible repeat,
  or a read under 55% confidence with real words. `auditAt` settles a classification; only
  `reviewCleared` settles the privacy question. A class answer must never clear a flag by itself.
- **A manual verdict is sticky.** It writes `materialSource: 'manual'`, `materialBy`, `materialAt`,
  and every later OCR pass keeps `rec.material` instead of refining over it.
- **The privacy answer is a person's, recorded as theirs.** `auditBy` names the laptop or "the
  host". The detector never clears a flag, and nothing here identifies anybody.
- **A laptop that stops answering cannot spin the queue.** A skip or a dead link puts the page in
  `reviewHeld` for that pass, and it waits for a person on the Host.
- **The original frame is on disk, and nothing yet shows it in the dialog.** A page that was
  cut carries `originalPath`; the person reviewing the page is the one who would notice a
  seal row under the cut, and the frame is one click away in `_orig`. Not built as of
  2026-12-02b — the manual pass found the seals case with the file open in a second tab.
- **The link decides the job, and there is no role menu anywhere.** The owner's call, 2026-12-02:
  “the url or QR code the organizer provides you determines the job that your device can do and does
  not give you options.” So `scan.html` has **no** “Check pages instead” button, `check.html` has no
  “Rather scan pages?” link, and neither page can reach the other's job. What a volunteer gets is
  the page the organizer handed them, and the six-character code inside that URL is the only thing
  that changes.
  - **The organizer hands the checking link out** from the Review dialog: a disclosure — *Hand the
    checking to somebody else* — with the `check.html?host=CODE` address, a copy button, an *Open it
    on this laptop* link and a 148 px QR. That panel is the only place the checking job is offered,
    because the person who decides whether volunteers classify anything is the organizer.
  - **The checking page still joins as** `{role:'worker', mode:'review'}` — the same handshake the
    host already answers — so `reviewWorker()`/`pumpReview()`/`applyAudit()` needed no change. If
    somebody opens `check.html` with no code they can type one, but they cannot turn it into a
    scanner from there.
- **A wizard, with the sheet pinned.** One question at a time and the page stays above the
  buttons (42% of the viewport; tap to take it full-screen, Escape closes). Question 1 is the
  material; question 2 — "May the private text above be published?" — appears only when the page
  carries flags, and both travel in one verdict, so a class answer still cannot clear a flag.
  "Skip this page" is how a checker holds a page for someone else.
- **One link at a time.** `connect()` in `check.js` is single-flight with an attempt token —
  only the newest attempt may finish — because boot, `back online` and the retry timer could all
  fire inside 300 ms, and each call destroyed the previous peer. Measured before the fix: 60
  stations in two minutes, each closing 0.2 s after opening. Do not remove the guard.
- **A late answer still counts.** When a review job's link dies the host keeps it in
  `lateVerdicts` for ten minutes and applies a verdict that arrives afterwards; the phone keeps
  its last verdict in an outbox and re-sends it on the next `open`, clearing it when the next page
  arrives. Losing a person's answer to a two-second Wi-Fi blip is not acceptable.
- **One decision at a time.** The desk dialog disables its buttons while a write lands and
  re-enables them for the next page; a second click is never silently dropped (both bugs were
  found by the headed test, see HISTORY).
- **Measured 2026-12-02:** 60 headed-Chrome checks — queue rules, patch semantics, the desk dialog
  on a seeded archive, the laptop card and its `{t:'verdict'}` frames, mode switching, and the
  non-AI `classifyPage` on three bed photographs. **Not exercised:** a live PeerJS handoff between
  a real Host and a real worker *laptop*; each end was driven on its own.
- **Measured 2026-12-02 (tenth round):** a stub folder holding a 3-page `archive.jsonl` +
  `archive-data.js` — the resume card offered *Load this folder's archive* with the right count,
  loading it restored the collection (*Old probate run*, prefix `phys`, OCR off) and the pages,
  and the session opened under the session's old code. Export opened mid-session with
  "3 pages"; the summary's *Export pages…* closed the summary and opened the same dialog; Done
  returned to the start screen with the code pill hidden and the resume card showing. The phone's
  Done was driven on `scan.html` with `__SB.finishAndLeave`: app hidden, start screen back, note
  "Finished — 3 pages…", peer and connection null, no retry pending.
- **Measured 2026-12-02, live:** a real Host session (PeerJS cloud) and `check.html` in a second
  tab, three pages. Flagged page → two questions, one verdict, host wrote `material: 'text'`,
  `materialSource: 'manual'`, `materialBy: Volunteer-01`, `reviewCleared: true`. Plain page → one
  tap, manual graphic. Skip → nothing written, page still queued. **Not exercised:** a real
  phone, a real network drop mid-page (the outbox and `lateVerdicts` were only driven by stubs),
  and iOS Safari.

### 15.1 The laptop that lends itself — `worker.html`

- **Write it from the lender's side.** The page is somebody handing their own machine to the party,
  so it says "Lend this laptop to the scanning party" (heading), "Lend this laptop" (the join
  button) and "Stop lending this laptop" (leaving). "Borrow this laptop to the scan room" put the
  party in the wrong grammatical seat and named a room nobody had mentioned; the owner asked for
  this wording on 2026-12-02 and it should not drift back.
- **It shows its own work, not the party's.** `#dash-card` — *What this laptop has done* — carries a
  count pill and a three-column table (*Page · Done here · Took*), newest first, capped at 40 rows:
  one row per page this laptop read (`Read 226 characters`, with the milliseconds) or checked
  (`Marked page of text`, `Private text cleared`, `Skipped — left for the Host`). The Host's screen
  remains the party's dashboard; this is the only place the person who lent the machine can see that
  it was worth lending, and the copy says so under the heading.
- **One tally, two labels.** The first stat card reads **Pages read** in Read text mode and **Pages
  checked** in Check pages mode, counting those kinds of rows — a mode never claims work the laptop
  did not do. **Reading time** is OCR time only, so it stays 0s on a checking laptop.
- **The read row is not reachable from the host in this build.** The host pumps OCR on its own
  laptop and never dispatches `kind:'ocr'` jobs, so `runJob`'s history push is exercised only by a
  synthetic entry (measured 2026-12-02: row renders, label switches, checked count unaffected). The
  check-page row was driven end to end against a real host.
- **Measured 2026-12-02:** joined `7AVJV4` from `worker.html`, took a real review job (`WT-0011 p2`,
  "It may repeat another page"), answered it, and the dashboard showed `WT-0011 p2 · Marked page of
  text` with the count at 1 and the Host recording `materialBy: Volunteer-02`. At 390×845 the table
  fits with no horizontal scroll.

---

## 16. Scanning on the laptop, and the sheet for the table

The primary use case is a room of phone cameras with the host laptop doing the reading. A laptop
with a camera can also be a scanner — an organizer with a document camera, or a second pass over a
stack nobody photographed — and it has to be able to do that **without disturbing the dashboard**.

- **Nothing on the host navigates the host.** `Open a scanner on this laptop`, `Upload scanned
  files…` and `Print join info` on the join card are `<a target="_blank" rel="noopener">` links
  (not `window.open`), so
  they can be middle-clicked and are never popup-blocked, and the dashboard — the code, the QR,
  the live counts, the OCR pump, the running session — keeps going in the tab it was in. Do not
  "improve" either of them into a same-tab navigation, and do not put them behind a confirm: they
  are additive.
- **The join sheet is a page of paper, not a web page.** `join.html` is one letter sheet
  (`@page { size: letter; margin: 0 }`, `.sheet` exactly 8.5 × 11 in), a 4.3 in QR, the code at
  62 pt and three steps — for the case where the host laptop is busy scanning or checking pages
  and cannot be turned round to face the room. It reads its code from `?host=`, prints itself
  once when opened with `?print=1`, and always prints from its own button. A dead QR (CDN blocked)
  falls back to the printed URL plus the code in words, so a laminated sheet still works. Anything
  added to it must still fit one page — measure the blocks, do not eyeball them.
- **`scan.html` is two layouts, and the laptop one is not a bigger phone.** At ≥900 px with a
  fine pointer the preview takes the left half, the controls move to a 380 px column, the video
  becomes `object-fit: contain` (a camera on a stand must show the whole sheet, not a crop), and
  the start-screen steps talk about aiming a camera instead of propping a phone. `isLaptop()` —
  width plus `(hover: hover) and (pointer: fine)` — decides, never a user-agent string.
- **A laptop can have two cameras, and the second one is the point.** When `enumerateDevices()`
  lists more than one `videoinput` and `isLaptop()` is true, the dock shows one button per camera
  with `aria-pressed` on the open one, and the choice is remembered in `localStorage['sb-camera']`
  and restored on the next start. Switching swaps `srcObject`, stops the old tracks and rebuilds
  the `Gate`: a new camera must not be compared with the last camera's frame.
- **Keyboard shortcuts are a laptop courtesy, printed on the button that has them.** Space
  captures, N starts a document, M is the chime, F finishes and 1–9 pick a camera on
  `scan.html`; 1–3 pick the sheet, Y clears the privacy flag and S skips a page in the host's
  Review dialog, on the checking laptop (`worker.html`) and in `check.html`. The key is drawn as
  `<kbd class="kbd">` inside the button (`kbd--corner` for the tall classification cards, which a
  nested label would otherwise break), and the CSS only shows it at ≥900 px with a fine pointer —
  the same test `isLaptop()` applies in JS, so a phone never shows a key it cannot press and the
  handlers are never bound there either. `wireShortcuts()` in `core.js` is the one binding per
  surface: it ignores modified keys, auto-repeat, keys typed into a field, Space on an
  already-focused button (the browser presses that itself — a second press captures the page
  twice), and everything while its `allow()` says the surface is not the active one (start screen,
  closed dialog, no page on screen).
- **A scanner is not a camera, and the web cannot drive one.** No browser reaches a flatbed or an
  ADF: WebUSB/WebHID can *see* a device but cannot run TWAIN, WIA or SANE, and every vendor ships
  its own protocol. Paper goes through the scanner's own software first; what comes out of that is
  a folder of images or a PDF, and **that** is what `bulk.html` takes (§17).

---

## 17. Files that are already pages — `bulk.html`

An organizer who already owns the scans (a flatbed session, an ADF run, a emailed PDF) has no
reason to photograph the paper again. `bulk.html` feeds those files into the same running session
as a volunteer phone, over the same DataChannel, with the host still minting every id. It is the
third link on the host's join card, opened with `?host=CODE` so it joins itself.

- **Joining is a gate in front of the wizard, not a step in it.** There is nothing to decide at a
  code box, and numbering it made the two real questions look like the third and fourth thing you
  do. `#gate` is its own card with its own pill ("Not joined" / "Joining…" / "Joined"); the rail,
  the steps and the keys hint stay inside `#workbench`, which is `hidden` until a session opens.
  `showGate()` / `showWork(step)` replace what used to be "step 1", and `goStep()` never leaves
  1–2.
- **No standing title, no standing blurb.** This page is used in a loop with a stack of files beside
  it, so the visible screen is the rail plus the choice for the step you are on and nothing else.
  The `<h1>` is `.visually-hidden` (the tab and a screen reader keep a name; nothing paints), each
  step's heading is what is actually seen, the shape question has no introductory sentence, the
  caveat is two lines, the files step has no "no files yet" line — the drop zone is right there and
  says it — and the speed-mode block is the key line only. Measured 2026-12-02: 227 characters of
  visible copy at the gate, 389 on the shape step, 393 on the workbench including the table. Before
  the change the page carried a standing eyebrow, heading and three-line paragraph above every step.
  When this page needs to explain something, put the words *inside* the control that needs them or
  in the step's own heading line; do not reintroduce a page-level block.
- **Two steps, because the shape is the only question.** `1` *What this batch is*, `2` *Files and
  send*. Only the current `<section class="step">` is on screen (`hidden`, with
  `.step[hidden]{display:none}` so the class cannot beat the attribute), the rail carries
  `aria-current="step"` and marks the visited one, and each step's heading takes focus on arrival.
  The shape is still asked *before* files exist, because it decides where the pages land.
  - **The workbench does not move.** Step 2 is one screen: heading, the drop zone at a fixed height,
    the actions, and the table of files underneath. Adding files never navigates — it appends rows
    to the table (`#files` is a `<tbody>`), so the zone keeps its own rectangle (measured at
    35,396 720×300 before and after a drop, after a send, and after the next drop). Send sits above
    the table precisely so a stack is **drop → send → drop again** with the pointer never losing its
    place, and the picker is still one `A` away.
  - **A send clears the batch and stays on step 2**, with a note saying what landed ("2 pages sent
    in 1 document. Drop the next batch…"). The shape answer is kept, because a stack of files is
    usually the same shape; *Change what this batch is* is the button next to Clear.
  - **Send waits for the reader.** The button is disabled while any file is still being read, so a
    batch half-decoded can never be sent as "whatever is ready so far".
  - **A dropped link goes back to the gate and never strands the batch.** `conn.on('close')` shows
    the gate, says how many pages are still in the browser, keeps the code in the box and focuses
    it; pressing Enter rejoins and lands straight on the workbench with the rows intact (measured:
    1 file / 1 page survived a deliberate `conn.close()`, rejoined by Enter, zone in the same place).

- **Two shapes, and no third one.** *One document* — every file is another page, in the order
  listed, a PDF's own pages keeping their order. *One document per file* — each file starts its own
  document at page 1 (images inside a ZIP count as files; a PDF stays one document). Anything like
  "files 1–2 are one book and file 3 is another" is **two batches**, and the page says so in a
  `.caveat` block under the buttons instead of leaving people to discover it after sending. There
  is no per-file document picker, because the host has nothing finer than a document to attach a
  page to (§2.4) and a half-applied grouping would be worse than a second batch.
- **It is a phone, so it speaks `hello`.** `{t:'hello', role:'phone', name:'Bulk upload'}` on open,
  `new-doc` for every fresh document, `sendBuffer(conn, buf, {id, kind:'page', docId, seq,
  capturedAt, quality})` for every page, and it waits for `{t:'ack'}` before sending the next one
  (§2.5). The bytes go host → disk exactly as a camera page does, so OCR, cropping, the viewer, the
  PDFs and the audit pumps need no change at all.
- **`docId` comes from the host, never from here.** A page carries the id the host answered
  `new-doc` with. `seqByDoc` remembers the last seq per document for the life of the batch, so a
  send that dies half way and is retried continues the *same* document instead of minting a new one
  and cutting a book in two; same for `item.docId` in per-file mode.
- **Everything is a JPEG by the time it leaves.** `commitPage` wraps received bytes as
  `image/jpeg`, so the page re-encodes each page on a canvas — long edge ≤ 2400, `quality 0.86`,
  white fill first (a transparent PNG must not encode black). Nothing here writes to the archive
  itself: no `createWritable`, no `archive.pages.push`.
- **PDFs are rendered one page at a time.** `pdfjs-dist@4.10.38` pinned from jsdelivr (ESM build +
  worker), `isEvalSupported: false`, viewport scaled to the 2400 px edge, `page.cleanup()` after
  each page and `doc.destroy()` in a `finally`. Over 400 pages is refused with a message rather
  than a tab that dies: 400 bitmaps is already the edge of what a laptop will hold.
- **ZIPs are read here, not by a library.** `readZip()` walks the central directory (scanning back
  for `0x06054b50`), `unzipEntry()` takes method 0 as-is and method 8 through
  `DecompressionStream('deflate-raw')`. Entries that are not `jpeg/png/webp` are counted and named
  as ignored (`__MACOSX/`, a stray `.txt`), password-protected ZIPs and entries with no stored
  compressed size are refused with a message. Do not add StuZip/JSZip for a format that has not
  changed since 1993; do not silently skip the ignored-file count either.
- **One file is read at a time, on purpose.** A batch of twelve PDFs decoded together is a memory
  spike (§8). The list is a per-file row; progress counts pages within the file being read.
- **A batch can be cleared, but not by accident.** `Clear` is one press once every page is sent and
  two presses while pages are unsent (the second press is armed for 5 s and the button turns
  `btn--danger`); `beforeunload` asks before a reload or close that would drop unsent pages.
- **Speed mode is the point of the page, and every key means the one thing on the screen in front
  of you.** At the gate `Enter` joins. Step 1: `1`/`2` answer the shape. Step 2: `A` choose files,
  `S` send, `C` clear. Anywhere else those keys do nothing (a key that silently meant something
  else a step later is how a batch gets sent twice). Wired
  through `wireShortcuts()` (§16), gated on the `Speed mode` checkbox, remembered in
  `localStorage['sb-bulk-speed']`; the help line under the wizard changes per step. The checkbox,
  the `<kbd>` chips and the help block only exist at ≥900 px with a fine pointer — the same test
  `.kbd` and `isLaptop()` use — so a phone gets the drop zone and the buttons and is never shown a
  key it cannot press.
- **A page the host already has is reported, not hidden.** An exact repeat is kept in
  `duplicates/` (§2.8) and acked with `duplicate:true`; the row says *1 repeat* and the status line
  says how many of the batch the host already had. A duplicate measured as "sent, 6 of 6 repeats" is
  not the same thing as "6 new pages", and the organizer has to be able to tell.
- **`nextDocId()` keeps a high-water mark.** A document is minted before its first page is
  committed, and a page that turns out to be a repeat never joins `pages`, so counting only
  committed pages handed the same id out repeatedly — measured: four `new-doc` frames in one batch
  all minted `Doc-0002` and every file's pages piled into one document. `archive._docHigh` is the
  fix; do not go back to deriving the counter from `pages` alone.
- **Logging is `UI` on this page.** §6's module list has no `BULK` and inventing one splits the
  log filter for nothing; the file reader logs under `UI` like the rest of the shell.
- **Constants that the boot path reads go above the boot calls.** This page has now been bitten
  twice by the temporal dead zone — `attemptSeq` (the auto-join died silently, chip stuck on *Not
  connected*) and `KEYS_HELP` (`goStep` ran at boot and threw). Anything a function called at the
top of the module touches must be declared above it.

## 18. Lending a computer to the party — `lend.html`

The party's own laptop is not the only one with spare cycles. A session with a glut of pages can
borrow other browsers: `lend.html` is a public page, and it is also designed to sit inside an
`<iframe>` that somebody pastes into their own website. The host hands out both from **Lend laptops…**
in the join card — `#lend-dialog` carries the public URL and the iframe snippet, each with a copy
button, and says how many are lending right now.

- **Consent first, always.** The link carries the code (`?host=ABC123`) and the code does nothing but
  fill the box. No peer is opened, no model downloaded and no `hello` sent until the person presses
  *Lend this computer*. An iframe that auto-joined would spend a stranger's battery before they had
  looked at the page. The code box is hidden entirely when the link carried the code, so a person who
  arrived from a shared link sees a warning and one button and types nothing.
- **The lender never sees a page.** `lend.js` joins as `{t:'hello', role:'worker', mode:'ocr'}` and
  never anything else; a review job puts a page in front of somebody, and this person agreed to
  spend cycles, not to read the mail. Any job whose `meta.kind` is not `ocr` is dropped, and the
  `docId`/`seq` the host sends are dropped on the floor.
- **Say what it costs, before they agree.** The approval screen carries a warning in its own card
  and it names the price rather than hinting at it: reading pages keeps the processor and memory
  busy, **the computer may slow down significantly while it runs**, and it is recommended not to lend
  while the person is trying to work on that machine or needs it for anything else demanding. A
  favour that costs somebody an afternoon is not a favour; the sentence is part of the consent.
- **After the tap the page is a receipt, not a report.** `lend.html` shows *This computer* with pages
  read and processing time and a **Stop lending** button; the pitch and the consent card are hidden
  and the session code, the station name, the engine's state and the picture model's state are never
  shown. `worker.html` shows three numbers (*Pages read*, *Characters*, *Reading time*), a Connected
  pill and *Stop lending this laptop* — no engine line, no per-page table. The drawer gets no page id
  either: `BufferSink` is handed a logger that swallows its routine `transfer start <pageId>` debug
  line.
- **Nothing on either page names a document.** No `docId`, no `pageId`, no sequence number, no
  thumbnail, no recognised text — measured on the lender's DOM and its log after real pages. A person
  who lent their computer gets a total, and the party's documents are none of the browser's business.
- **Stopping keeps the receipt.** Stop closes the peer, brings the consent card back as *Lend this
  computer again*, and leaves the numbers on screen. Somebody who lent for twenty minutes should
  still see what they did.
- **It must work framed.** No `target="_top"`, no fixed positioning, no assumption about width. It
  was measured inside a 420 px iframe (405 px of usable width) with no horizontal scroll.
- **Who reads next.** `nextWorker()` in `host.js` picks the live OCR worker that has waited longest
  (`st.lastJob`), so two lending laptops alternate instead of the first one taking the whole queue.
  The queue is still read **one page at a time** — `pumpOcr` awaits each job before claiming the
  next — so a crowd shares the pages but does not multiply throughput. Concurrent fan-out is the
  next step, and it is written down in `TODO.md` rather than implied here.
- **Logging is `OCR`**, the module `worker.html` already uses; §6 has no `LEND`.

### 18.1 What a lending computer can actually be asked for

Reading text is the default job. **Describing pictures** is the second one, and it is the only pass
that genuinely costs the host minutes a page, so it is the one worth handing out.

| Pass | Per page on the host | Where it runs |
| --- | --- | --- |
| the sheet cut (`findPageBox` + `cropToBox`) | 47 ms + a decode/re-encode | host, at ingest, before the ack |
| `classifyPage` (`material`, ink, spread, gap) | 27 ms | host, at ingest, before the ack |
| OCR | 0.4–6 s | host, or any lending laptop |
| **describing a picture (SmolVLM)** | **20–33 s (256M) / 1–2 min (500M)** | host, **or a lending laptop that has the model** |
| faces | ~57 ms | host |

Measured 2026-12-02 on a 464 KB 2400×3200 page: `classifyPage` 27 ms, `findPageBox` 47 ms. So the
two passes somebody would most like to move are **ingest-time and in the millisecond range**, and
moving them would put a peer round-trip between the capture and the `ack` — the one ordering §2.5
exists to protect — to save a fraction of the time it takes to write the file. They stay on the host.
The pump that *is* worth spreading is the model: 20–33 s a page, hundreds of pages, on the laptop
that also has to keep writing and acking.

- **A laptop announces what it can do; the host never assumes.** `{ t:'capable', caption:'loading' |
  'ready' | 'failed' }` after `hello`. Dispatched to only when `ready`: a laptop still downloading
  a 489 MB checkpoint would park the whole caption queue behind one connection, and the host would have loaded
  its own model in the meantime.
- **One acceptance, no job menu.** Lending a computer is a single decision, and it covers
  everything the party can ask a borrowed machine to do: read pages, describe pictures, whatever is
  next. Both pages load the text engine first, then the picture model, and take what the host sends.
  No mode buttons, no opt-in tick box — measured in the DOM and in the copy. Choosing a *role* is a
  different product surface entirely: a scanner is `scan.html`, and a person who classifies pages is
  `check.html` (`{role:'worker', mode:'review'}`). Neither lending page shows a page, so neither can
  be the classifier.
- **The price of broad acceptance is stated on the approval screen.** Two one-time downloads — a
  text reader (4 MB) and a picture model (267 or 489 MB), cached after the first visit — plus the CPU/RAM
  warning above. Both lenders in the headed run announced `describing: loading` and then `ready`
  within 13 s of each other, the second reusing the first one's cache.
- **A lost job retires the laptop, it does not stall the queue.** A lease expiry (`worker lease
  expired` / `description lease expired`) sets `station.state = 'left'` before the host falls back
  to reading the page itself. Measured without it: a closed tab stayed in the pool, the host
  dispatched a page to it, and the sweep sat for the full 60 s lease before anything was read. With
  it: `lending laptop stopped answering; out of the pool Volunteer-01`, the page read locally 0.3 s
  later, the next page 0.2 s after that, and `liveWorkers()` empty. A page that never arrives is
  still a page lost, so this guard is not optional.
- **A page a lender describes keeps that lender's name, and the checkpoint's label:**
  `captionBy: 'SmolVLM-500M on Volunteer-03'`, and `#caption-line` says *SmolVLM-500M on
  Volunteer-03* instead of naming this laptop. Who did the work, and with which model, is part of
  the record.

### 18.2 One tab doing the work per browser — `assets/instance.js`

A second host or lending tab is not "a bit more work": it is a second archive writer on one folder,
a second 4 MB reader, a second picture model (267 or 489 MB), and two connections — on one
keyboard. That is
the crash the owner asked to prevent, so it is guarded.

- **One lock for both roles, taken at boot.** `holdWork({ role })` uses the Web Locks API
  (`navigator.locks.request(..., { ifAvailable: true })`), so the lock **follows the tab's life**:
  closing, crashing or force-quitting releases it. No heartbeat, no `localStorage` flag to go stale,
  no “another instance is running” ghost after a crash. Without Web Locks the guard fails open — an
  old browser behaves as it did before rather than refusing to start.
- **Host and borrowing share the lock on purpose.** A laptop that hosts and also lends in a tab is
  the same processor doing the same work twice; the host already reads pages itself. `bulk.html` and
  `scan.html` are **not** guarded — they load no model and the host actively invites them to open
  beside it.
- **The refused tab does nothing at all.** It shows a full-screen `instanceBusy()` card and `boot()`
  returns before the archive is opened, `openPeer`, or any engine load. Measured: the second host tab
  had 0 pages and no connection, the second lending tab had `engine: not loaded`, `join-form` hidden
  and the button disabled — **no model download**. The card says *Nothing is running in this tab: no
  reader, no model, no connection.*
- **It names what is already open.** A `BroadcastChannel` answers `who`, so the second tab reads
  *“Another tab in this browser is hosting the scanning party”* rather than a generic complaint, and
  *Try again* reloads once the other tab is closed.
- **Measured both directions:** host open → second host refused; host open → `worker.html` refused;
  host open → `lend.html?host=…` refused with the host wording and nothing downloaded; closing the
  host tab, then opening `host.html` again → boots normally with the archive's 27 pages intact.

### 18.3 Keeping the machine awake — `assets/wake.js`

A party runs for hours on machines nobody is touching, and the first thing that stops one is the
machine deciding it is idle. `holdAwake(log)` is held for exactly as long as the page has work: from
the accept on `lend.html`, from the join on `worker.html`, from the start of a session on `host.html`;
released on Stop / Host left / End session. `scan.js` keeps its own copy for the camera.

**Mechanism 1 — a screen wake lock.** `navigator.wakeLock.request('screen')`, re-acquired on
`visibilitychange` because the platform drops it the moment the tab hides. It holds only while the
document is visible, and there is **no wake lock type that keeps the machine awake with the screen
off** (`system` was removed from the spec, implemented nowhere). `scan.js` and the wake module both
carry that note; do not add a `system` request that quietly resolves to nothing.

**Mechanism 2 — an inaudible tone, because the owner asked for “just works”.** Where the lock is
refused, the module plays a continuous **21 kHz sine at −26 dBFS** through WebAudio. 21 kHz is above
adult hearing and past the top of most laptop speakers; the amplitude is chosen for the browser's
audibility monitor, not for the room.

- **Why a tone and not silence.** Chromium only exempts a hidden tab from throttling — and only takes
  a power-save blocker — **when the tab is audible**. The Chrome team's own note: “silent audio
  streams do not grant exemptions.” A silently playing `<audio>` (or a muted `<video>`) therefore
  does nothing at all, which is why this is an oscillator and not a media file.
- **This is an owner-approved exception to §4.** §4's “no audio files, no `<audio>` tags, no
  looping” is about sound effects; this is a synthetic oscillator, inaudible by design, running only
  while the page has work. Nothing else may use sound this way, and it must never be audible: keep
  the frequency at the top of the range and the gain at `TONE_GAIN`.
- **A gesture is needed once.** An `AudioContext` created before any interaction starts suspended, so
  the module installs a one-shot `pointerdown`/`keydown` gate that resumes it. The lending pages have
  that gesture in the accept tap; a host that auto-resumed a session on boot resumes on the first
  click anywhere. There is no way around it, and no page may pretend otherwise.
- **Measured 2026-12-02 (headed, incognito, this Chromium on Linux).** The lock is refused —
  `NotAllowedError: Wake Lock permission request denied`, on a charging battery at 94 %, in a focused
  and visible tab, and again from a trusted click — so the fallback is the live path.
  On `lend.html`, tapping **Lend this computer** logs `wake lock refused, tone on` then
  `keep-awake tone running at 21000 Hz` 5 ms later, and the text reader comes up on the same tap.
  The tab was then hidden for **7 minutes 20 seconds**: its 500 ms counter read **902 ticks**, i.e.
  nothing was clamped and intensive throttling never bit. **Caveat, stated plainly:** that page also
  holds an open RTC data channel, which is another exemption signal, and no no-tone control was run,
  so the ticks show the tab kept working, not that the tone is the reason.
- **Document Picture-in-Picture was considered and is not the answer.** A doc-PiP window *is* a
  visible window, so code inside it is unthrottled — but the spec is explicit that the opener does not
  inherit that: user agents throttle windows that are not visible, and “developers are encouraged to
  execute application logic within the picture-in-picture window itself” (Document PiP §6.2). Chrome
  keeps a PiP-driving opener in a *hidden but painting* state, which buys frames, not our worker
  messages; Firefox's equivalent bug (2008334) says the same thing. It also costs a transient
  activation (a click), an always-on-top window on a stranger's screen, and a second document plus a
  second module graph. It would be a UI feature for the host (a floating party status), never the
  keep-awake mechanism. `window.open` is worse still: background windows are throttled harder and
  popups are blocked.
- **What actually keeps the work running is already in place.** Pages are worker-driven (workers are
  not visibility-throttled), the peer link is WebRTC — which MDN lists as an explicit no-throttle
  exemption — and the tone covers the audibility exemption. Measured: 902 ticks over 7 min 20 s hidden.
- **The OS is still the only real answer on some machines**, so both lending pages end with a quiet
  `details.foot-note` — “Screen still going to sleep?” — carrying the two-tap setting for Windows,
  macOS, GNOME and KDE. It is collapsed, 56 px to tap, and says that a browser cannot override it.
  The owner's assessment: 99 % of people will never open it, which is why it is the last line on the
  page and not a warning above the button.

