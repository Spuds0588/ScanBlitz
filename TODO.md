# TODO — ScanBlitz

Live: https://spuds0588.github.io/ScanBlitz/
Legend: `[ ]` todo · `[~]` in progress · `[x]` done · `[!]` blocked

---

## Phase 1A — Ingestion, zero-typing UX, leaderboard  (current milestone)

### Foundation
- [x] Read the planning doc, extract Phase 1 scope, write `AGENTS.md` / `TODO.md` / `HISTORY.md`
- [x] Design tokens: flat, minimalist, OLED-friendly, dark mode automatic + manual override
- [x] Landing page (`index.html`): Host / Worker laptop / About
- [x] Shared core module: logger + debug drawer, chunked DataChannel transfer, PeerJS wiring

### Host (`host.html`)
- [x] Pre-session setup: collection title, source, rights, doc prefix, PII toggle, OCR toggle, next-event URL
- [x] Folder pick (`showDirectoryPicker`), handle persisted in IndexedDB, permission re-grant on reload
- [x] 6-char session code + QR code, `sb-XXXXXX` PeerJS id, collision retry
- [x] Live station list + leaderboard ranked by **accepted pages** (quality-gated, not raw taps)
- [x] Live gallery of accepted pages with thumbnails, per-document grouping
- [x] Disk writes under one serialized mutex: `images/<docId>/pNNNN_<pageId>.jpg`, `archive.jsonl`, `viewer.html`, `archive-data.js`
- [x] `ack` only after `createWritable().close()` resolves; `nack` on failure
- [x] End Session: confirmation, pending-flush guard, summary card, Web Share, next-event link
- [x] Debug log drawer + copy logs

### Phone (`scan.html`)
- [x] Camera preview, `autoplay playsinline muted`, rear camera preference, torch off
- [x] Capture gate at ~5 fps on 160×120: Laplacian sharpness, luminance, glare ratio, stability
- [x] Auto-capture with cooldown + scene-change re-arm (page-turn detection)
- [x] Downscale to 2400 px long edge, JPEG 0.86, IndexedDB persist before send
- [x] 32 KB chunked upload with `bufferedAmount` backpressure, retry, delete only on `ack`
- [x] Giant "New Document" button (96 px), "Capture now" fallback, mute toggle
- [x] Wake Lock + `visibilitychange` re-acquire, muted video fallback
- [x] **Sound cue on accepted capture = "turn the page"** (distinct cue for new document)
- [x] Haptic pulse on accepted capture (where supported)
- [x] End-of-session personal impact card + native share

### Verification
- [x] Headed Chromium: host boots, peer opens, QR renders
- [x] Headed Chromium: fake-camera phone connects over PeerJS and streams a page
- [x] Files land on disk via OPFS-shimmed harness; `archive.jsonl` parses
- [x] Pixel-level: every JPEG has SOI/EOI, decodes, > 8 KB, and `bytes` matches disk
- [x] Dark + light scheme checked at 390×844 and 1280×860
- [x] Tap-target floor asserted in the harness (96 px primary, 56 px others)
- [x] Build + push to `main`, verify the production URL
- [ ] Real phone on real Wi-Fi (iOS Safari + Android Chrome) — **not yet done**
- [x] Host-side duplicate detection: SHA-256 for a re-sent capture, OCR-text similarity proposes a re-shot page
- [x] Repeat candidates need a human: "Same page" / "Keep both" in the gallery; nothing leaves the exports until clicked
- [x] Boilerplate guard: number tokens (dates, amounts, case numbers) must match, so two contracts off one template are not flagged
- [ ] Thresholds checked against real volunteer captures — `testbed/` now carries 149 photographed documents (1324–2025) to tune against, but no page from an actual scanning party yet
- [x] Photographed-document test bed: 194 photos of 113 documents from three openly licensed sources (`testbed/`)
- [x] Find faces in photographs (MediaPipe BlazeFace, off by default) — detection only; names come from a person
- [x] Person records + face links persisted: `persons.json`, `archive.jsonl`, `archive-data.js`, CSV `subject`
- [x] Viewer: click a face → every photo of that person, who they are pictured with, search by name or text
- [ ] Automatic same-person linking (face embeddings + clustering) — needs a licence and consent decision first (§13)
- [ ] Rename a person, merge two people, undo a wrong link
- [ ] Face crops in the "Who is this?" dialog instead of a list of names
- [ ] Face detection accuracy on real historical photographs — two generated portraits measured 0.919 and 0.961, and the gate now skips deeds and blanks before the model runs
- [ ] A very sparse sketch (measured 0.4% ink) still measures `blank` and never gets described — needs a real sketch fixture before the threshold is tuned
- [x] Classify what a sheet is (text / graphic / blank) from ink, colour, spread and row gaps; CSV `type` follows
- [x] Maps and blueprints keep their labels without being turned into documents (colour/ink wins over word count)
- [x] Flag a graphic sheet with no readable text: `needsCitation`, gallery badge, header count, CSV column
- [ ] A citation/caption field per page so the flag can be satisfied inside the app
- [ ] Clear `needsCitation` from the gallery once a citation is written elsewhere
- [x] Describe a graphic page with a local vision model (off by default, host only, `caption` column)
- [x] Run SmolVLM in a headed browser on the bench's verified CPU/WASM path (20–33 s per page, stored page — a 768 px copy was rejected)
- [x] Cast the dashboard to a big screen (code, QR, counts, leaderboard)
- [x] Fix page: straighten, even out the light, contrast/brightness, black and white, with
      Reset that re-derives the page from the frame the phone sent
- [ ] Fixing a page on a real photographed sheet, and a correction landing in a backup folder
- [x] Cast asks the browser for a display (`PresentationRequest.start()`, `defaultRequest` for
      the Cast menu) with the big-screen window as the fallback
- [x] Reading pages card: queue length, progress bar, page being read, ETA, reader state
- [x] A reader that fails to load no longer marks pages `error`; `Try again` re-queues them
- [x] Session code in the address bar (`?code=`), and a refresh waits for a held `sb-CODE`
- [ ] Check a real refresh against the PeerJS cloud: same code back, phones rejoin, no rescan
- [ ] Cast to a real Chromecast or TV; if the receiver must be a registered Cast app, decide
      between a registered receiver and the Chrome presentation-display path
- [ ] Vendor the ONNX weights (env.allowRemoteModels = false) for a fully offline install
- [ ] Test on real handwritten pages: the 256M checkpoint describes, it does not transcribe
- [ ] A "re-describe" / edit action for a caption that is wrong (not just re-run the pipeline)
- [x] Try bigger vision models on the dev machine on the same pages: SmolVLM-500M and 2.2B both run on WASM (489 MB / 1.76 GB, 20.7 s / 72.9 s load; 2.2B costs ~3 GiB of RAM)
- [x] Offer the caption checkpoint as a choice (`collection.vlm.model`): 500M reads a printed title 256M invents, at about six times the time (267 vs 489 MB, ~20 s vs ~2 min a page)
- [x] Send the chosen checkpoint with every caption job, so a lending laptop reads with the organizer's model, not its own default
- [ ] No model choice for classification: one-word material was 2/4, 1/4 and 0/4 with size against `classifyPage`'s 26/26 — settled, not an open question
- [ ] 2.2B is not offered (155 s for 60 tokens); revisit only with a WebGPU adapter and an explicit warning
- [ ] Re-check the 500M caption on a photographed page: the ladder used the rendered bed only
- [ ] Describe one page again after switching checkpoints — today a page keeps the first caption it gets
- [ ] Try LFM2.5-VL-450M (~385 MB, q4f16) on the same pages, as the next checkpoint to measure
- [ ] Clear a `caption` from the gallery, and re-run one page after a model or address change
- [ ] A caption/title field for an untitled print or map — without it a graphic page is findable only as `graphic`
- [ ] Capture size for fine detail: 2400 px long edge is access-grade; offer a larger mode for blueprints and engravings
- [ ] Detect map vs art print vs diagram (needs a model or a stronger layout test; today both are `graphic`)
- [ ] Deduplicate photos with no text — needs feature matching (ORB/AKAZE), not a coarse hash
- [ ] Let the organizer bulk-confirm candidates ("all same page" / "all keep") once there are enough to be tedious

---

## Phase 1B — OCR workers, PII gate, multi-portal exports

- [x] OCR wrapper (`assets/ocr.js`): Tesseract.js lazily loaded, shared by Host and Worker
- [x] Host local OCR queue, one page at a time, idle-scheduled, cancellable
- [x] Worker laptop page (`worker.html`): join by 6-char code, pull jobs, return text JSON
- [x] Written from the lender's side — "Lend this laptop to the scanning party" — and after joining it
      shows its **own** dashboard: a count, *Pages read*/*Pages checked*, and a table of the pages this
      laptop handled with what it did to each (2026-12-02)
- [ ] The host still reads every page on its own laptop and dispatches no `kind:'ocr'` job, so the
      worker's read row has only ever been rendered from a synthetic entry; §11/§15 note the gap
- [x] Job lease timeout (60 s) with re-queue on worker loss
- [x] PII heuristic flagger over OCR text (SSN, DOB, account/routing, medical, "confidential")
- [x] `reviewCleared` gate: flagged pages block public export until cleared by the organizer
- [x] Export: multi-page PDF per document + master PDF (`pdf-lib`, lazy)
- [x] Export: Dublin Core CSV (Internet Archive / Omeka mapping)
- [ ] Export: open-data AI training format (deferred, schema not agreed)
- [x] Export: multi-page PDF per document — verified, real files on disk
- [ ] Verify real Tesseract weights end-to-end (deliberately deferred — 4 MB download + RAM)
      The plumbing (lazy load, worker lease, fallback to host, PII flagging) is written and
      wired, but no page has actually been recognised yet. Treat OCR output as unverified.

---

## Phase 2 — Direct cloud push adapters
- [x] Decoupled upload queue that never holds a capture: copies run behind the disk write
      and the phone is acked first (`assets/targets.js`)
- [x] Google Drive adapter scaffolded with the `drive.file` scope — jobs park as
      "waiting for app registration", nothing pretends to upload
- [x] OneDrive adapter scaffolded with the app-folder scope, same parking behaviour
- [x] Desktop-sync-folder path documented as the zero-OAuth alternative (a backup folder
      inside the Drive/OneDrive desktop sync app; `AGENTS.md` §10)
- [ ] Google Drive: OAuth popup + resumable upload body (`CloudTarget.write`, then flip
      `ready`) — **blocked: client id**
- [ ] OneDrive: same, against the app folder — **blocked: app registration**

## Phase 3 — Multi-target storage redundancy
- [x] Mirror writes to a second directory handle (external USB / SD card / sync folder),
      live as pages are acked
- [x] Independent per-target retry queue with its own ack state, backoff 3/10/30/90/180 s,
      a manual Retry, and persistence in IndexedDB so a reload resumes mid-copy
- [x] Manifests re-copied to the backup (`archive.jsonl`, `archive-data.js`, `viewer.html`)
      via `Archive.onManifestWritten`, so the backup opens on its own from `file://`
- [x] Verified with a five-page fixture run: real OCR, PII flags, CSV gate, PDFs, mirror,
      a simulated drive error retried independently (HISTORY 2026-12-01 destinations)
- [ ] Real USB stick on the target machine (only an OPFS handle was used so far)
- [ ] Restore practise: open the backup folder on a second machine and check `viewer.html`

---

## Landing page — "the scanning party"  (v2, 2026-12-01)

- [x] Hero rewritten around the equation: laptop + friends with phones = a scanning party
- [x] One CTA on the home page: **Start a Scanning Party** (→ `host.html`)
- [x] Join-as-worker / join-with-phone option cards removed. `worker.html` is now only
      reachable from the FAQ answer "Do I need a second laptop?" so the page stays simple
- [x] How it works: four steps — start a party → friends scan the QR → the host collects,
      reads and saves where you choose → export into any archive or digital format
- [x] Gear section: phone holder arm, multi-port USB charger, long USB-C/Lightning cables
- [x] FAQ section on the page, mirrored 1:1 as `FAQPage` structured data
- [x] Brand mark + favicon: SVG Repo party hat (CC0) restyled and badge-cropped so it
      reads at 16 px
- [x] Hero headline in Caveat (self-hosted, SIL OFL) and the palette pulled from the icon:
      deep green, mint, amber-as-fill, white
- [x] Hero fills the column (`13.9cqw`) and is centred, with the lede and the one CTA centred
      under it; "Scanning party" eyebrow, "Host on a laptop…" caption, the 1–4 step numbers
      and the gear "Optional" labels removed (2026-12-01)
- [x] Primary button stays deep green with white type and a 2 px white outline in dark mode
- [x] OCR on by default, still lazy — the engine loads when a session starts, not on page load
- [x] Landing-page confetti: 20 CSS pieces behind the hero, 22–34 s fall with a 900° twirl,
      masked, paused on hidden tabs, 8 on phones, **runs even under
      `prefers-reduced-motion`** (owner's call — the only layer that ignores the setting)
- [ ] Check the confetti in a real browser at 390×844 and 1280×800 (only a headless pass
      has been done)
- [x] SEO/AEO: canonical, OG/Twitter cards, 1200×630 `assets/og.png`, `llms.txt`,
      `sitemap.xml`, JSON-LD (`WebApplication` + `HowTo` + `FAQPage`)
- [x] "How it works" heading set in Caveat; each gear card has an inline 2 px line
      illustration (holder arm, multi-port charger, coiled cable), drawn in-house so there
      is no stock licence to carry; gear buttons say "Find one on Amazon" with a
      hand-drawn smile-arrow pointer (2026-12-01)
- [x] Phone hero CTA: on a touch device without `showDirectoryPicker` the one button becomes
      "Ask a friend to host" and shares the page (share sheet → clipboard → prompt).
      `?cta=share` forces it for testing (2026-12-01)
- [x] Footer: GitHub mark + "Open source on GitHub" linking to the repo (2026-12-01)
- [x] PWA: `manifest.json`, `sw.js` (network-first, same-origin only), 192/512/maskable
      icons, apple-touch-icon and standalone meta, registered from `index.html` (2026-12-01)
- [ ] Check the installed app on a real phone (manifest parse, standalone window, offline
      shell) — only a desktop Chromium check has been done
- [ ] Real affiliate/referral tags on the three gear links, plus the "As an Amazon
      Associate" disclosure line (placeholder search URLs today)
- [ ] Animated setup walkthrough on the landing page — deferred on purpose: the battery
      budget in `AGENTS.md` §4 bans decorative animation, so this needs its own design pass
- [ ] Submit `sitemap.xml` in Google Search Console and re-check rich results / sitelinks

---

## Resilience — the party survives the laptop (2026-12-01)

- [x] Host run state in IndexedDB (`kv` → `run`): code, start, active
- [x] Auto-resume on boot under the **same code**, so phones rejoin untouched; waits for the
      one-tap folder re-grant when the handle lost its permission
- [x] Reading queue derived from `ocrStatus`, so a reload mid-sweep loses nothing
- [x] Setup hint naming pages that are still waiting for text when no run is live
- [x] Phone link layer: 5 s ping/pong heartbeat, 14 s dead-link timeout, close/error/
      peer-unavailable detection, `online`/`offline` and foreground hooks
- [x] Backoff 1/2/4/8/15 s with 0–400 ms jitter; status chip is `aria-live` and names the
      state ("Reconnecting in 4s", "2 saved on this phone")
- [x] `hello` on reconnect carries `resumeDocId`, so the volunteer keeps their document
- [x] Camera start falls back to any camera, and names the front camera when that is what ran
- [x] Verified on localhost with two browser tabs: resume after reload, phone join, host
      restart → close → retry in 1327 ms → reconnect on the same doc, heartbeat pong +5 s
- [ ] Real phone on real Wi-Fi: capture, kill the host, confirm the queue flushes after the
      phone reconnects (**not yet done — the test browser has no camera**)
- [ ] Sustained outage of minutes: confirm the backoff caps at 15 s and recovery is automatic
- [ ] Two hosts open at once (accidental second tab): decide whether to adopt the existing
      peer or refuse the second tab, instead of silently minting a new code

## Manual classification and the audit queue (2026-12-02)

The pipeline has always assumed the machine is right. The test-bed run showed where it is
not, and the "To review" counter had no way to be cleared.

- [x] Shared rules in `assets/audit.js`: what needs a person, what an answer writes, manual over OCR
- [x] Host review dialog: read the page, set text / picture / blank, clear a flagged page
- [x] Worker laptop "Check pages" mode: the same decisions taken on a spare laptop
- [x] Manual verdicts survive a later OCR pass (`materialSource: 'manual'`)
- [x] **The worklog and the review queue agree** — the worklog counted every page with no `auditAt` as waiting for a person (36 on the 2026-12-03 folder) against a queue of 26. `auditReason`/`needsAudit` now live once in `assets/archive.js` and `audit.js` re-exports them; after the fix 34 = 34, needs `['person','weak']` only where true
- [x] `refineMaterial`: words×confidence decides text vs graphic; ink/colour only win on a saturated sheet under 200 words (8 of 10 photographed pages corrected on a seeded mix; controls hold)
- [x] A page refined to `text` leaves the caption queue
- [x] Caption prompt A/B measured on six pages; the stricter wording was reverted (no gain, new inventions)
- [ ] Volunteer portraits for the face audit — the test bed still has none
- [ ] Exercise the peer-to-peer handoff with a real Host folder and a real worker laptop (both ends were tested separately)

## Test bed run — what the 194 photographs broke (2026-12-02)

Result: `testbed/report.md`; per-page rows: `testbed/results-2026-12-02.json`.

- [ ] **`classifyPage` on photographs.** 193 of 194 pages read `graphic` (ink ≥ 0.34 on 114, colour ≥ 0.18 on 72, spread 1.00, rowGap 0.00). The OCR-side decision is fixed (above), but the 128 px ink measure is still absolute; a relative or local-contrast measure would let `material` at commit time be right too. Note the caption queue is set from this verdict.
- [x] **`refineMaterial` never ran on photographs** — ink/colour no longer short-circuit; words×confidence decides (tuned 2026-12-02).
- [x] **Auto-crop to the sheet** (`assets/crop.js`): stored page is the cut, the frame is kept as `_orig`, both copied to backups; 6 of 10 bed pages cropped, three checked by eye
- [x] **Classification measured**: 27 hand-labelled pages, 26 correct (96.3%) — line shape, dense-token and ink-floor rules; one Cyrillic handwriting miss
- [x] **Second classification pass**: 48 labelled pages (45 bed + 3 controls), 45 correct (93.8%), controls 3/3 — `testbed/results-2026-12-02b.json`. The ink floor now runs before the row-gap shortcut (line art at 1.4% ink was being filed as text).
- [x] **The cut keeps a 6% light margin**: a page flush to its own edge read 69 words where the frame read 321; with a margin it reads 288
- [ ] **Judge a cut by what it removes.** Both content losses found by eye (the Golden Bull's six wax seals below the cords, two panels of a three-picture Nobel frame) pass every current guard. Measure ink *outside* the cut — seals and cords live there, a tabletop does not
- [ ] **Take the dense-token rule off a hard 80 words.** A 77-word page passes on the frame and fails on the cut; total characters over lines (400+ for that page, nothing on this bed reaches it) is the stabler measure
- [ ] **Show the original frame in the review dialog** when the page was cut: `originalPath` is on the record and the seals are one click away, but nothing surfaces it
- [ ] **OCR is unstable on tilted phone photos.** The same page measured 1052 / 543 / 240 words from the frame, the cut and the cut plus a border — pages within ±20% of a word threshold flip run to run (see the OCR pre-processing item above)
- [x] **OCR pre-processing.** The page is greyscaled and its paper level flattened in 24-px
      blocks (a desk capture's lamp falloff and the table at the edge), and its tilt is measured
      from the sharpness of the horizontal projection, refined in tenths and turned square
      (2026-12-06). Measured on the realistic capture bed, not the 194-page photograph bed yet.
- [x] A realistic desk capture of the same 14 ground-truth pages (`testbed/realistic-desk.json`)
      and a lane command that runs both beds with no arguments; desk bed **98.23% characters**,
      clean bed **100%** — `testbed/crossnet/README.md`
- [x] **The desk bed's reader, measured part by part (2026-12-07).** `preparePage` threw on an
      unassigned `base`, so the paper level, deskew and restoration had never reached the reader.
      Every preparation was then measured on the desk bed and **every one read worse than handing
      the page over** (paper level 92.83, +deskew 95.35, +RL 91.03, +unsharp 96.35, against
      **98.80 untouched**). The build now measures the page's blur and gives the reader the
      page's own bytes. Desk bed **98.80% characters, 93.67% bag F1, PII 14/14**; clean bed
      **100.00 / 100.00 / 14**.
- [x] **The desk bed's OCR bag F1 over the bar (93.67 → 95.06, 2026-12-07).** The sixteen
      one-character substitutions the session could not answer were given a source that can:
      SCOWL's common-English list (`assets/words.js`, 52,491 words), used only where the read is
      **not** a word, is plain lower case, and has exactly one neighbour one confusable pair
      away — with the page's own usage deciding when two fit. Gated on **lexical density**, a
      statistic measured on both beds (cross-network 0.750–0.929 against books/photos median
      0.27): without that gate the same code rewrote 99.9% of the 230 photographs' tokens, with
      it 53 tokens in 168,538 (0.03%). Accession identifiers also took their own confidence bar
      (80, not the words' 85). Desk bed **98.93% characters, 95.06% bag F1, PII 14/14**; clean
      bed **100.00 / 100.00 / 14**. Measured and reverted, do not repeat: a per-line merge of a
      second restored read (91.54 / 87.58), a median, two gammas, PSM 6 and 4, two restoration
      strengths and two kernel widths.
- [ ] **The desk bed's margin is 0.06 points.** What is left is nine pages, 21 tokens, none of it
      reachable while the corrector refuses to trade one real word for another (`beard`/`board`,
      `goad`/`good`) or to touch a capital (`Anm`/`Ann` needs a proper-name source). The honest
      next lever is a name list plus page context, not a wider confusable set.
- [x] **One membership form's PII on the desk bed (13/14 → 14/14)** — a damaged label
      (`Date of birt`) and a hyphenate the blur merged (`21909-4521`); both fixed by pattern,
      the label and the field's own 3-2-4 grouping.
- [ ] **Word count is not a text test.** 1,153 noise "words" on an unreadable page suppress `needsCitation`, veto face detection in `photoLike()` and feed dedupe. Ignore text below ~55–60 conf for the word threshold, search and dedupe.
- [x] **Caption gating** — pages refined to `text` leave the queue; the prompt wording was measured on the same pages and left as it was (captions still invent, so the audit flow is the guard).
- [ ] **Faces are untested.** The bed has no portraits; add a portrait subset before claiming anything about the detector. 5 pages passed the gate, 0 faces.

## Book photographs — the subject the app is for (2026-12-03)

## A typed bed with transcripts — what 95% costs (2026-12-03)

Mission: expand the bed to the documents the audience actually scans, run it, and tune OCR and
metadata towards 95%. Result: `testbed/report.md`, rows in `results-2026-12-03e.json`.

- [x] `testbed/targets.py`: 13 typed documents (letters, deed, ledger, title page, index,
      minutes, three privacy pages, two drawings, blank) rendered and photographed twice — 26
      pages with exact transcripts, expected material/PII and two captures each; `targets.json`
      is the record and `score.py` prints a run's table
- [x] **Baseline measured, not guessed:** 90.3% characters / 97.1% bag F1 over the 20 transcript
      pages — the losses were a two-column index read row-major (27%) and display type, not the
      reader's accuracy on a normal page (17 pages at 99–100%)
- [x] **Sheet-aware pixels:** `classifyPage` finds the paper level, measures ink inside the sheet
      (`sheetInk`) and a sharp-edge density (`edges`); a blank sheet on a table measured 36% ink
      before and both blank controls now file `blank`
- [x] **Noise does not outvote pixels:** a `graphic` page under `READ_CONF` that is not
      text-shaped stays `graphic`; the book pages that legitimately promote are unaffected
- [x] **Column reading:** a ≥6%-wide centred gutter inside the sheet is read column-major — the
      index went 27.2% → 98.5% character accuracy
- [x] **`needsCitation` counts readable words**, not a whitespace split; both drawings flagged,
      nothing else
- [x] **Folder write of the 26 pages:** 26/26 bytes and texts, 22 searchable at confidence 55+,
      13 PDFs / 26 pages / 0 skipped
- [x] **The rotated two-column page reads column-major**: the gutter is searched at
      half-degree steps (-4..+4) and the halves are cut from the deskewed page — 0.282 → 0.996
      on the tilted capture, reading order exact on all 20 transcript pages
- [x] **A plate with a caption files `graphic`**, and so do the drawings; the blanks were
      already right. The separator is `textCover`/`textSpan`: how much of the page's ink lies in
      the lines the reader found (plate 0.07–0.17, title page 0.38, letter 0.93), against a
      per-block ink level so a shadow is not ink
- [x] **Display type is recovered**: sparse text (PSM 11) in its own worker, asked only for
      pages under 30 words — the title page went 0.887 → 1.000 on both captures. Its own worker
      because re-parameterising the page worker collapsed its line boxes for later pages
- [x] **PII 1.000 recall / 1.000 precision** — `Routing number 01 1000015` (a space inside the
      number) counts, and the letter's fixture now lists the account line the page carries
- [ ] **A real phone scan of these document types.** Every number above is a rendered-page
      number; the photographed bed still has no transcripts
- [ ] **A page photographed sideways is not recovered.** A book close-up at ~75° still reads
      177 words at confidence 29 (it is not split — the gutter floor keeps it whole). Deskewing
      display text beyond ±4° is the next experiment, not a promise
- [ ] **The sparse pass costs a second worker** (~40 MB) that is created on the first page under
      30 words and disposed with the page worker. Worth revisiting if memory on a phone bites

Result: `testbed/report.md` (sixth pass); rows: `testbed/results-2026-12-03.json`,
`results-2026-12-03b.json`. 36 photographs of open books and book pages from Commons
(Open books 22, Book pages 10, Old books 4), added to the bed as its fourth source.

- [x] `testbed/fetch.py --only books`: camera EXIF, reuse licence, 900 px, no painting or
      shelf in the title, then the 128 px ink/colour test (12 of 48 candidates dropped)
- [x] **30 of 36 pages of a book are filed `text`** after OCR — the second pass's shape rule
      holds on a source that is not a document, while 36 of 36 still read `graphic` at 128 px
- [x] **Searchable = 784 of 10,364 tokens (7.6%).** The generated folder viewer was built over
      the 36 records and searched: a junk token in the stored text (`BVSDRAGHI`) returns 0 pages,
      a word from a page read at 84 (`Hindustan`) returns 1; 36 of 36 images load, all 36
      thumbnails made
- [ ] **Judge a cut by the words it costs.** On the eight pages read twice, frames held 3,193
      words and cuts 2,563 (−20%); the same open item as "judge a cut by what it removes"
- [x] **Page segmentation mode measured and rejected** (PSM 6/4). Words up, confidence down
      (24 on one page, 5 and 9 on the two that read); nothing crosses `READ_CONF`
- [ ] **A confidence with no words is not evidence.** Two book pages reported confidence 95 on
      zero words at auto layout. Decide whether a record with no words should store 0 confidence
      rather than 95, so a later pass is not misled by the number alone
- [ ] **Book photographs still have no ground truth.** Every read here was judged by reading it.
      Six hand-labelled book pages (or SmartDoc-QA's transcripts) would make an OCR score
      possible instead of an opinion
- [ ] **Still nothing on a real phone since the capture fixes** — the book set is a third
      independent capture that reads at 31, so the next real scan is the measurement that decides
      whether `openCamera`/`grabJpeg` changed anything

## The realistic bed — what a volunteer's phone actually hands over (2026-12-03)

Mission: grow the bed to the documents the audience photographs, run the whole app over it,
and hold every stage at 95%. Result: `testbed/report.md` (third and fourth passes,
2026-12-03), rows in `results-2026-12-03h.json` and `results-2026-12-03i.json`.

- [x] `testbed/realistic.py`: 6 documents / 14 pages — a title plate, two captioned plates,
      an index card, an accession record card, a membership form (SSN, DOB, account) and a
      typed letter with a stamp and a signature — each shot mild and harsh on a table with a
      shadow, uneven light, blur, noise and the phone frame the app receives
- [x] Machine-readable truth per page: exact text, material, privacy flags, docId + seq; from
      them the expected folder path, the expected PDF name and its page count
- [x] **One harness run over the complete bed** (`harness.html`): OCR characters and words,
      material, privacy flags, citation, folder naming, file identity, PDF pages/size/title,
      CSV Dublin Core fields and type, viewer page/text/search — per case, per family, overall
- [x] **The app fixed:** `recognize` adopts the sparse read when it is ≥8 points surer and
      keeps most of its words (a harsh plate reads 21 junk tokens at 70 by default and 16
      clean at 91 sparse; the old rule demanded more words). Typed: 0.9903/0.9929 →
      0.9955/0.9943
- [x] **Renderer fixed, not the app:** the shadow falls around the sheet instead of across
      it; printed rules are light rather than read as words; the harness sends the phone's
      frame (a page crop made a captioned drawing read `text`); caption and card type larger
- [x] **Every stage and family at or above 95%:** characters 1.0000/0.9958, words
      1.0000/0.9955, material 14/14 and 26/26, privacy, citation, naming, identity, PDF,
      CSV and viewer 1.000; `score.py` exits 0
- [ ] **A real phone photograph of these documents** — every realistic page is still rendered
- [x] **The 230-photograph bed re-run on the edited reader** — 230/230 pages, 0 splits,
      0 sparse in both runs; the second look never fires on a photograph, and 30 pages read by
      the previous build came back identical (`results-2026-12-03j.json`, `…k.json`, fifty-sixth
      round)
- [x] **The two-column page that slipped** (`target-index-01-a` 0.9847 → 0.9828) is back at
      **0.9885 characters / 0.9783 bag**: not the sparse rule (a split page never reaches it) and
      not variance — the half's deskew resample lost the first digit of a right-aligned value
      (`Bonds 17, 23` → `7, 2¢` at line confidence 42, `3` → `&)` at 49), so each half is now
      read twice and a line already under 60 is replaced by the sharpened line in its place
      (fifty-fifth round, `results-2026-12-03i.json`)

## The photograph bed, end to end (2026-12-03)
Mission: prove the split change never fires on a photograph, and hold the app's material
labels over all 230. Result: fifth pass in `testbed/report.md`, scorer `testbed/score_photos.py`,
rows `results-2026-12-03j.json` (before the blank fix) and `results-2026-12-03k.json`.

- [x] **All 230 photographs through `classifyPage` + `recognize`** — 230/230 pages, 0 errors,
      0 splits, 0 sparse passes in both runs
- [x] **The split change changes no photograph** — the branch is unreachable on these pages,
      and 30 pages read by the previous build (`ocr.js` at 274cdee) are identical 30/30 on text,
      words and confidence
- [x] **Fixed: 11 harsh SmartDoc-QA captures filed `blank`** — `sheetInk` measured 0 on a photo
      that fills the frame; blank now also needs `colourfulness < 0.1`
- [x] **The app's folder over all 230 photographs** — naming, bytes, JSONL text+conf, CSV rows,
      viewer pages, PDFs and the viewer search all 230/230
- [x] **`classifyPage` labels 230/230 as the recorded runs**; words and confidence medians equal
      per family except books (259.5 vs 215.5 words, 30.5 vs 31 confidence)
- [ ] **Book photographs: the recorded run read a cropped page.** Its rows carry `cut`/`frame`, so
      its words and labels are a different page from the frame the app now writes; the books
      family needs a re-record or a transcript before its numbers can be compared
- [ ] **One page is still `blank` on purpose** — `smartdocqa-…-d20` reads 2 words at confidence
      32 with text coverage 0.07. Decide whether `graphic` is the honest answer before any
      threshold moves; there is no truth label for it
- [ ] **Photographs still have no transcripts,** so no OCR accuracy number exists for the 230:
      hand-label a dozen (or use a set that ships ground truth) to turn the read into a score
- [ ] **A real phone photograph** — still nothing from a real camera since the capture fixes

## The reading follows the page (2026-12-03)
Owner: *"refine the approach to increase accuracy of OCR text as well as metadata being tied to it."*

- [x] `correctionPatch()` in `archive.js`: a corrected page re-measures its pixels and, if it
      had been read, re-queues the reading and clears the old text/confidence/PII/repeat
      candidate; a manual `material` answer and a repeat page keep what they had
- [x] `applyAdjust` calls it after `rewritePage`, then `enqueueOcr()`, and the toast says the
      page is being read again; 15 checks in a browser harness
- [x] **Automatic straightening measured and rejected.** 14 pages read twice: 9/12 books and
      both controls flat, the two turns it made cost confidence (−6, +2), and the whole-degree
      oracle (−4°…+4°, six pages) never crosses `READ_CONF` — `testbed/report.md`
- [ ] **The angle estimator cannot say how sure it is.** Best and second angle sit 99–100% on
      the same energy for a flat page, so its own confidence number is not usable. A different
      measure (a Hough-style line vote) would have to beat this data before a "Straighten"
      button is offered, and the Fix dialog already has the slider
- [ ] **The VLM is a caption model and nothing more.** It never sees geometry; a prompt asking
      it for rotation/crop/kind would be a second output, and there is no measurement for it.
      Do not describe it as "the model fixing the page"
- [ ] **The OCR accuracies are still capture-limited.** The book set reads at confidence 31 with
      2 pages read; the next real phone run is the measurement that decides whether
      `openCamera`/`grabJpeg` changed anything

## Workers must not outlive their work  (2026-12-03)
Owner: *“we aren't closing the worker processes when jobs finish… add aggressive worker handling.”*

- [x] `assets/ocr.js`: `dispose()` was dead code and nothing called it. Now idle unload after 45 s,
      plus `pagehide`/`freeze`; an in-flight guard defers a terminate instead of failing a page
- [x] `assets/vlm.js`: no teardown existed at all. Now `dispose()` (kills the worker, rejects the
      queue), idle unload after 60 s, `pagehide`/`freeze`, and a reload before the next caption
- [x] `assets/vlm.js`: the request timeout is cleared when a job settles, so a finished load no
      longer leaves a 10-minute timer armed
- [x] `assets/host.js`: the model is handed back when the caption pile is described, not held for a
      session that is over (`releaseCaptionModel`)
- [x] Leftover from an earlier round removed: `python3 /tmp/sb-nostore-server.py` (port 8126) had run
      for 3 h 20 m after its round; §8 now lists it in the finish-a-session block
- [x] Production run on `spuds0588.github.io/ScanBlitz/` (2026-12-03, `c8c739c`): the real engine
      spun one worker, read at confidence 95, and was killed at exactly 45,000 ms; after that unload a
      second page made one new worker and was killed 1 s after a `pagehide`; `loadModel()` spun the
      model worker and `dispose()` terminated it with the load rejected “the local model was unloaded”
- [x] Correction from that run: a dedicated worker lives **inside the page's renderer**, so `ps`
      counts the same processes before and after a terminate — the heap and threads go, not a PID
- [ ] Real phone: scan two pages, wait past the idle unload, and confirm the next page still reads
      (the re-init path is proven in production, but only with a synthetic canvas)
- [ ] A real model load end to end in production: download the 265 MB once, then confirm a caption
      still comes back after an idle unload (the run killed the load on purpose to avoid the download)

## When the link leaves before the work does  (2026-12-03)
Owner’s question: *“when the tab running the AI workload unexpectedly leaves or disconnects, what
tells it to stop and terminate?”*

- [x] `worker.js` / `lend.js`: a closed link now force-terminates the reader, disposes the model
      and drops half-received buffers, instead of finishing a page or a description for nobody
- [x] `assets/ocr.js`: `dispose({force:true})` kills a read in flight (the page rejects); the plain
      `dispose()` still waits for it, so a bfcache close never fails a page somebody scanned
- [x] The Host pings every model-running station every 5 s; a description stops after 20 s of
      silence, for a host tab that crashed or lost Wi-Fi without closing the link
- [x] Documented the three cases in `AGENTS.md` §8, including the one nothing can help: a
      closed or crashed tab is the browser’s to clean up
- [x] Found on production: a forced stop terminated the worker but Tesseract's `recognize()`
      never settled, so the reader looked busy forever and the idle clock never re-armed; fixed
      with a generation counter and aborts (the page rejects “the reader was stopped”)
- [x] Production re-check after the fix (`8d9c1d9`): force stopped in 1 ms, the page in flight
      rejected “the reader was stopped”, a read right after worked in 427 ms, and the idle unload
      fired again 45,019 ms later
- [ ] A real Host disconnect with a real lending laptop: check the model generation actually
      stops mid-description (only wiring was checked in production)
- [ ] A caption longer than 20 s while the host is *alive* must not be cancelled by the silence
      watchdog — needs a real 265 MB model and a real page to prove the ping outpaces it
- [ ] Energy Saver freezing the host tab stops its pings: decide whether lending laptops should
      wait, or whether the host must hold a wake lock *and* say it is alive another way

## A second machine on another network  (2026-12-06, measured)

`testbed/crossnet/` runs the real pages on a GitHub Codespace against the host on this laptop —
the first test in this project that is two networks, not two tabs. What it measured is in
`testbed/crossnet/README.md` and `HISTORY.md` (1.20 s to a channel, 48 ms of ICE, a 22,638-byte
page acked 1.17 s after capture, and a lender that read 4 pages in 2.87 s). No app module
changed: nothing it measured is a threshold.

- [x] A phone on another network joins, sends a page, and the laptop writes it + `archive.jsonl`
- [x] STUN-only holds between two real networks — no TURN, no relay (§2.1 measured, not assumed)
- [x] A lending browser on another network downloads the reader and reads pages for the host
- [x] The same frame from another network is caught by its SHA-256 (`repeatOf`-style match)
- [x] **The second machine carries real pages.** `build-y4m.py` replays `testbed/realistic.json`
      at 1800×2400 (the app's stored page size), captures on the frame rather than on a clock, and
      `accuracy.sh` prints per-document and overall numbers: 2026-12-06, 14/14 pages, OCR 100%
      characters and bag F1, PII 14/14, documents 6/6, saving 14/14 with the frame and its SHA,
      PDFs 6/6, viewer data 14/14. Reproduced identically twice.
- [x] **Material: a plate is filed as a typed page (10/14 → 14/14).** The plates are drawings
      and their ink, edges and mid-tone share sit inside the typed-page range; the largest
      connected stroke that does not touch the sheet's edge is 0.51 of the page's height on
      every plate and at most 0.135 on every typed page (measured on the source imagery at
      800 px; README has the table). Applied in `classifyPage` and kept in `refineMaterial`
      under 80 words. The stored page's 6% table margin framed every page at 0.92–0.97 until
      the sheet was found inside the crop, and a capture taken before the ack could duplicate
      a page — both are the lane's, not the app's.
- [x] **The Dublin Core CSV dropped two real pages (12/14 → 14/14).** Not a re-shot at all:
      `repeatOf` stays 0 and 3 candidates wait for a person. `runExport('csv')` handed the
      whole file to `publicOnly` when any page was flagged, so the two membership forms left
      it; the export now writes every page and says how many are flagged.
- [x] **The lane's exit status was not its verdict (0 on a red run → 0 when green, non-zero
      when not).** Every check the lane printed — `below95`, the per-page `ok/no` columns,
      `material`, PII, unsaved captures — was disconnected from `$?`: a run that came back
      61.14 / 59.84 with `below 95%:` naming eight pages still exited 0, and the "exit 1" reported
      on 2026-12-07 was a reporting-shell `grep -c` with zero matches, not the script (both runs'
      logs say `exit 0`). One `fail` flag now collects those same printed facts, the block prints
      `verdict: all checks passed` or `verdict: FAILED — <reasons>`, and the script exits with it;
      both branches unit-checked on fixture JSON, then two no-argument runs at exit 0, both beds
      byte-identical page for page. No threshold, guard, read or printed number changed.
- [x] **The plates' caption re-read fires on four pages and changes two, proven per page.** The
      gate matches exactly the four plate pages on both beds and none of the other ten; the
      confidence guard replaces only the two `PLATE 2` reads (`cf4c2f80`, 100.00 bag F1), keeps
      desk `PLATE 1A` byte-identical to the clean bed's text (`c0c89bfd`) and `PLATE 1B` at its own
      97.70 / 96.77. No narrowing was needed and the read path is unchanged from `4c9fa7a`.
- [x] **The desk bed's third re-shot came back (2 → 3 candidates, 0 marked, both beds).**
      Every stored page keeps its own comparison key (raw read through the vetted word list), so
      both copies are measured in one normalisation and the key cannot drift as the party is
      read. The accession-record pair then measured 0.800 numbers: `No. 2026.14` splits into
      `2026` and `14`, and the copy read `No. 2826.14` carries a fourth number token while the
      other copy's `2026` collides with the year received, so the pair is 4/5 = 0.800 however
      tokens are matched. The gate moved to **0.80**, which is what the bed measures and nothing
      else does: 3 candidates on both beds, `repeatOf` 0. Runs 45/46 identical, desk
      **98.93 / 95.06 / 14**, clean **100.00 / 100.00 / 14**. `testbed/harness.html` over the
      32 photograph and 36 book pages against `results-2026-12-03k.json`: confidence
      **30.41 → 30.41** and **34.19 → 34.19**, **0 of 68** pages lost a word of three letters or
      more, so the "own bytes" preparation regressed nothing and is not gated.
- [x] **"The legitimate re-shot still carries `repeatOf`" — no bed page carries a repeat label,
      so nothing is missing.** Checked in `testbed/realistic.json` and `testbed/realistic-desk.json`:
      14 pages each, 6 documents, 2 captures, page keys `capture, docId, family, file, kind,
      material, pageId, pii, seq, text, words` and **no** repeat/reshot/duplicate field anywhere;
      the only `repeat` matches in `testbed/*.py|*.json` are `fetch.py`'s `--source` help and
      `targets.py`'s docstring. Five pairs share byte-identical text and each is `seq` 1/2 (or
      1–4) **of one document**, not a second capture of one page. Runs 45/46 on the final build
      therefore report `repeatCandidates` 3 and `repeatsMarked` 0 on both beds, with the record,
      intake and annotated pairs as the three candidates. Recorded in `testbed/crossnet/README.md`;
      no testbed page, threshold or ground-truth token was changed.
- [x] **The nine desk pages under 95%, measured page by page (5 fixed, 4 explained).** A token
      diff of each page's stored text against `testbed/realistic-desk.json` gave 1–4 lost tokens
      per page. Fixes: the field-label wrapper's `\b` never matched a label ending in `.`
      (`Social Security No.` skipped its own 3-2-4 repair — now `(?!\w)`); vowel-less 2-letter
      word-list entries (`rm`, `dd`) are no longer candidates, which unblocked `im`→`in`; and
      Title-case tokens get the word-list rules when the page itself prints the candidate in
      lower case (`Ihe`→`The`, but not `Ltd`→`Lid`). Desk bed **95.06 → 96.75 bag F1, 98.93 →
      99.21 chars**; plates 1 at 100.00/96.77, intake b 97.22, letters 96.67. Still under on bag:
      plate 2a/2b (`Ann`, a proper noun absent from the list that the collection never reads
      correctly) and the record cards (`boxes`/`good`, protected by the never-trade-two-words
      guard; `boxes` is only printed after the records are read).
- [x] **The accession records' two real-word losses (`hoaxes`, `goad`).** Closed with the
      field's own vocabulary: `Extent`/`Condition` admit a closed set, and a token within two
      edits of exactly one member is that member. Both record cards 92.00 → 100.00 bag F1.
- [x] **The plates' `Ann` read as `Anm`.** Closed on the read: 2.5× with the sparse reader
      reads both copies at 1.0000 bag F1, gated on the caption's shape (a plate number line with
      at most a caption and credit line under it) and kept only when surer of the page than the
      read it replaces. The gate matches the four plate pages and accepts on the two `PLATE 2`
      pages; the `PLATE 1` pair keeps its own read and its text is unchanged. Desk bed 98.78 /
      99.65 with no page under 95.

- [ ] **`unhandled message pong`, once per station every 5 s.** The host never handles a pong and
      logs every one at debug; it is the last line in the drawer whenever anyone looks.
- [ ] **A lender that joins a party where the host keeps up reads nothing**, and nothing on its
      screen says so. Decide what it should say ("waiting for pages" is the honest one) and check
      it by joining a host whose reading is on and idle.
- [ ] **Test the states that are not "connected".** Across two networks, kill the host mid-page
      and see what the phone says after the 20 s of silence; join a code that does not exist and
      see that it keeps retrying instead of claiming a host.
- [ ] **Two lenders at once.** `nextWorker()` is least-recently-used, so a queue of pages should
      be split; that has never been run with two lending browsers from two networks.
- [ ] **A real phone is still the one thing no box replaces** — iOS Safari and Android Chrome on
      real Wi-Fi, the oldest open item in this file.
- [x] **The CSV came up one row short (13/14 in runs 26, 29, 35, 36, 39, 40, 41) — fixed.**
      It was not the repeat filter: page commits were fire-and-forget, so the last page could
      still be committing when Export was pressed (`pagesBeforeCsv 13`, `pagesAfterCsv 14`).
      Commits now run behind one tail and every export awaits it; the lane waits for the whole
      scheduled archive to be in and read. Runs 42–44: 14 CSV rows for 14 pages, every stage
      100%, three in a row.

## Host dashboard  (2026-12-02)
- [x] Join code and QR sized for a table, QR 340 px beside the code, no Copy-link button
- [x] Rankings pinned to the top right; the four counts as individual cards
- [x] Page images out of the live view, behind a `Pages` tab with a live count
- [ ] A short join link for a laptop that would rather type than scan
- [ ] Listen to the raised page cue on a real phone at room volume, and check it is not harsh

## What the owner's four-page test run exposed  (2026-12-02, measured)
- [ ] **The crop follows brightness, not the sheet.** On the four real pages the box kept 39–72% of the frame, one page now decides not to crop at all on a re-run, another is a full-width band of tabletop with the receipt at the bottom. Re-cut the same page and `classifyPage` flips graphic → text. Needs a real sheet test (a rectangular paper assumption, or the phone's own guidance) before trusting it
- [ ] **A page too small in the frame is accepted silently.** The sheet filled 31–72%; the receipt's print was a few pixels tall and OCR lost 10 of 13 fields. Record the crop box's area share and warn ("move closer") on the phone, and show it in the review queue
- [ ] **OCR says `done` on garbage.** 687 chars on a receipt, 157 "words" of tabletop on a blank note, at confidence 26–33. Gate text below a confidence floor (or mark it `ocrNoise`) so it does not reach search, the CSV or the viewer
- [ ] **`needsCitation` counts punctuation as words** — `wordsOf` is a whitespace split, so a page with `—! \ \ \ %` is not flagged. Count real word tokens
- [ ] **A failed frame write leaves a 0-byte `_orig.jpg`** and only logs. Delete the orphan and say so in the UI
- [ ] **Face false positive** on a receipt at score 0.413. Consider a higher floor
- [ ] **PDF pages come out at each image's pixel size** (532×1901 vs 1226×1901 pt), so one document's PDF has pages of different sizes
- [ ] **Empty token sets compare as identical** in `strongSimilarity` (no numbers on two pages → 1.0), safe only because the 0.5 whole-text prefilter rejects them first

## Sessions, export and resume  (2026-12-02)
- [x] Done on the host summary returns to the start screen (Escape too); Done on a phone leaves the session
- [x] `Export` button in the host top bar, open during or after a session
- [x] Resume card: this browser's pages (same code) or the folder's archive (`archive-data.js` / `archive.jsonl`)
- [ ] Real `showDirectoryPicker` + reload, so the granted and re-granted resume paths are exercised for real
- [ ] Export into a real folder and open the PDFs (the dialog was opened and read, no PDF written this round)
- [ ] A "new archive" path: resuming always continues the same collection, so a fresh archive means choosing an empty folder

## Checking pages on a phone  (2026-12-02)
- [x] Role choice at scan start: **Start scanning** / **Check pages instead**, computer still recommended
- [x] Wizard checker (`check.html`): sheet pinned, material, privacy question only when flagged, skip
- [x] Same host protocol as the review laptop; live handoff measured with a real PeerJS session
- [x] Single-flight `connect()` — the reconnect storm (60 stations / 2 min) is fixed
- [ ] Real phone hardware and iOS Safari; the headed test was desktop Chrome at a narrow width
- [ ] A genuine Wi-Fi drop mid-page: the outbox and the host's `lateVerdicts` are only stub-tested
- [ ] Should a phone checker be able to see the page *after* the host clears it (an undo)? Not built

## Scanning on a laptop and the printed join sheet  (2026-12-02)
- [x] Join card: **Open a scanner on this laptop** and **Print join info** — both `target="_blank"`
      links, so the dashboard is never navigated and never interrupted
- [x] `join.html`: one letter page (8.5 × 11 in, `@page` with no margin), 4.3 in QR, 62 pt code,
      three steps, prints itself when opened with `?print=1`, falls back to words if the QR cannot draw
- [x] `scan.html` laptop layout at ≥900 px: preview on the left (`object-fit: contain`), controls in
      a 380 px column, start-screen steps rewritten for a camera on a stand
- [x] Camera picker when `enumerateDevices()` lists more than one video input; the choice is kept in
      `localStorage['sb-camera']` and restored on the next start
- [x] Keyboard shortcuts, printed on the buttons as `<kbd>` chips: `Space`/`N`/`M`/`F` and `1–9` for
      cameras on `scan.html`; `1–3`/`Y`/`S` in the host Review dialog, the checking laptop and `check.html`
- [ ] A real USB document camera, a real laptop camera switch and a real print on paper: driven with a
      synthetic canvas stream and a stubbed `window.print` (2026-12-02)
- [ ] The initial highlight of the open camera relies on `getSettings().deviceId` matching
      `enumerateDevices()` — true in Chromium, not provable with a canvas stream
- [ ] The shortcuts were driven with synthetic `KeyboardEvent`s, not a physical keyboard. The
      **cards** in `check.html` / `worker.html` were never rendered live (they need a host sending a
      review job), so their numbers were confirmed in source; those pages' Skip chips and keys were
      driven, and the host dialog's cards were seen with 1–3 on them

## Phase 4 — Bulk upload of files that are already pages  (built 2026-12-02)
Asked for as "a bulk upload page that takes in images or pdfs or zips", with the two document shapes
and a keyboard speed mode. `bulk.html` + `assets/bulk.js`, linked from the host's join card; the
contract is `AGENTS.md` §17.

- [x] Pick a folder of images, PDFs or ZIPs exported by the scanner's own software and feed them into
      the same archive: the page joins as a phone (`hello`, `new-doc`), so `docId`/`seq` are still
      minted host-side and the existing OCR → caption → audit pumps pick the pages up unchanged
- [x] Rasterise PDFs in the page (`pdfjs-dist@4.10.38`, one page rendered at a time, 400-page ceiling,
      `doc.destroy()` in `finally`) — measured on a 2-page PDF built from DCTDecode JPEGs
- [x] ZIPs read in the page from the central directory + `DecompressionStream('deflate-raw')`, no
      library; non-image entries counted and shown as ignored, password-protected ones refused
- [x] Two shapes only — one document, or one document per file — and a plain statement that parts of
      several documents in one batch are not supported (send two batches instead)
- [x] Join is a **gate**, not a step; two numbered steps — shape, then files-and-send — with the shape
      asked before any files exist (2026-12-02, the owner's call: "join is not a step in the 1-2-3-4 part")
- [x] One workbench screen: the drop zone keeps its own rectangle, dropped files append to a table
      under it, and Send sits above the table, so a stack is drop → send → drop again with nothing moving
- [x] Speed mode: `Enter` at the gate, `1`/`2` on step 1, `A`/`S`/`C` on step 2, inert elsewhere,
      remembered in `localStorage`
- [ ] There is no web API that drives a scanner: WebUSB/WebHID see a device but cannot run TWAIN/WIA/
      SANE, and each vendor ships its own protocol. Paper goes through the scanner's own software first
      (§16) — that is why this is a file upload and not a "Scan" button
- [ ] Not measured yet: a file picked through the real OS dialog (the key was driven with a synthetic
      event — the input received the click, no picker opened), a PDF in the hundreds of pages against
      the 400-page ceiling, a multi-hundred-megabyte ZIP, and `DecompressionStream` on Safari/Firefox
- [ ] Worth doing next: drag a folder (not just files) and keep its subfolders in the listed order —
      right now a folder drop arrives as individual files in whatever order the OS gives them

## Phase 5 — catalogue matching for title pages and covers  (not scheduled, 2026-12-02)
Asked for after the laptop-scanning round: "if our VLM would support it, we could consider wiring in
Google image search for title page or cover matching — add to a future phase if possible and would
have high accuracy."

**The image half is both blocked and inaccurate for our material.** Google sells no reverse-image
API (Lens has none public). The official substitute is Cloud Vision **Web Detection** — web entities
with scores, full and partial matching images, pages with matching images, similar images, a
best-guess label — at $3.50 per 1,000 after 1,000 free a month, needing a Cloud project and
credentials, i.e. a key in a static page (§2.6 forbids it, so this is architecture, not policy).
Bing's Visual Search was retired 11 Aug 2025; TinEye sells prepaid bundles from $200 / 5,000;
Yandex sells search-by-image through Yandex Cloud. And the question Web Detection answers is "where
else on the web is this picture": a photographed 19th-century title page or a hand-written cover
usually has no indexed twin, so the reply is generic entities and "title page / old book" — no
measurement to claim here, but that is what the shape of the answer allows. It *would* be strong for
what has an indexed twin: modern covers, pamphlets already scanned by Internet Archive / HathiTrust /
Google Books, postcards, prints.

**The half that can be accurate, and is allowed:** a title page is text, and we already read text.
- [ ] When a page reads as `text` and looks like a title page (short lines, a date, a publisher
      line — or the VLM's own caption), query **Open Library** with the page's own words. Free, no
      key, no account, 1 request/s (3 with an identifying `User-Agent`), and
      `access-control-allow-origin: *` — verified live 2026-12-02 on `search.json` and `/api/books`,
      so a static page can call it directly. The same check measured `title:"brown's almanac"` →
      *Brown's almanac, no. XXIV [for] 1861* and the 1868 pocket memorandum, publisher
      `D.B. Brooks & Brother`.
- [ ] Offer it as a **suggestion**, not a write: `titleSuggestion`, `titleSource`, `titleScore` on
      the page/record and a column in the CSV; confirming sets the title, rejecting clears it, and
      a person's title is never overwritten. Same rule as the audit queue (§15).
- [ ] Only behind an explicit per-session switch, and only the words — no image leaves the laptop.
- [ ] Google Books is not a fallback for this: keyless requests now return HTTP 429 with a daily
      quota of 0 (reported 15 Nov 2026), so it needs a key too.
- [ ] If a cover search is ever tried, compare **against a known catalogue cover**
      (`covers.openlibrary.org` by ISBN/OLID) instead of hunting the open web: a local perceptual
      hash is defensible against a reference image, the opposite direction from the
      capture-vs-capture test §2.8 forbids — and it stays a candidate generator, never a decision.
- [ ] Any image route needs the join sheet's promise reworded for the sessions that enable it and a
      consent switch that names Google (AGENTS §2.6).

## Community lending — the public link and the iframe  (built 2026-12-02)

- [x] `lend.html` + `assets/lend.js`: public page, `?host=CODE` prefills the box, nothing connects
      until *Lend this computer* is pressed.
- [x] Joins as `role:'worker', mode:'ocr'` only; review jobs are dropped, `docId`/`seq` are dropped,
      and the log drawer carries no page id (`BufferSink` gets a logger that swallows `transfer start`).
- [x] The lender's dashboard is their own work only — and since the 2026-12-02 trim, exactly two
      numbers: pages read and total processing time. Stop keeps them and offers *Lend this computer
      again*.
- [x] **Two screens and no reading.** Approval is the CPU/RAM warning in its own card plus one
      button (the code box only appears when the link had no code); the contribution screen is those
      two numbers and Stop. Characters, elapsed time, station name and engine state are gone.
- [x] Host: **Lend laptops…** in the join card opens `#lend-dialog` with the public URL and an iframe
      snippet (copy buttons), and a live count of lending laptops.
- [x] `#ocr-line` says *2 lending laptops* instead of *1 extra laptop (Name)*.
- [x] `nextWorker()` gives the page to the worker that waited longest, so many laptops take turns.
- [x] **Describing pictures is delegated** (2026-12-02): a laptop announces `capable: ready` and the
      host dispatches `kind:'caption'` jobs to it instead of loading its own 265 MB model.
- [x] **Keep-awake that just works** (2026-12-02): `assets/wake.js` holds a screen wake lock and,
      where the browser refuses it (measured: this Chromium on Linux), runs a 21 kHz −26 dBFS tone —
      silent audio earns nothing from Chromium's exemptions, an audible-but-inaudible tone does.
      Verified on the accept path and over a hidden 7-minute tab; the OS-instruction footer is
      collapsed at the bottom of both lending pages.
- [x] **The link is the job** (2026-12-02): no role switch anywhere — the scanner cannot become a
      checker and the checking page cannot become a scanner. Organizers hand out `check.html?host=`
      (link, copy button, QR) from the Review dialog.
- [ ] **See the trend line with a real sweep.** It was measured as geometry and a flat path with no
      pages arriving; nobody has watched it climb while a phone sends pages.
- [x] **Link without the code, code on its own line** (2026-12-02): join card, printed sheet footer,
      role hashes without codes, and a join box on the landing page to receive the typed code.
- [x] **A join link and a printed sheet for each job** (2026-12-02): four copy buttons in the tools
      strip, `roleLink()` so the hash names the job, and a four-role print dialog. AGENTS §11.
- [ ] **Check one sheet on paper.** The browser geometry is measured; nobody has printed one yet, so
      the ink coverage of the green band and whether 64 pt code reads from two paces are still
      unverified.
- [x] **Short link in production** (2026-12-02): `bit.ly/scanningparty`, verified 301 to the site
      root; shown as `bit.ly/scanningparty/#CODE` on the join card and the printed sheet, on the
      deployed origin only (`?short=1` forces it locally). AGENTS §11 has the contract.
- [x] **Dashboard: a sign, not a manual** (2026-12-02): join card cut to code + short link + QR,
      the four tools moved to a strip underneath, trend bars under Pages/Documents/Volunteers, and
      the explaining text moved to `how.html` (linked from the dashboard and the landing footer).
      Short link is `…/#CODE`, redirected by `index.html`.
- [x] **`lend.html` installs as a PWA** (2026-12-02): manifest link + its own service-worker
      registration, `sb-shell-v9` knows the page and its modules, and the manifest carries *Lend this
      computer* / *Host a scanning party* shortcuts. Install gives no throttling or sleep exemption —
      that reasoning is in AGENTS §12 and §18.3.
- [x] **Document PiP / popup as a keep-awake route — considered, rejected** (2026-12-02): code in a
      PiP window is unthrottled, the opener is not (Document PiP §6.2), and it costs a click plus a
      floating window. Reasoning in AGENTS §18.3. A PiP *status* window for the host remains a maybe.
- [ ] **No-tone control for the keep-awake measurement**: hide the same lending page with the tone
      suppressed and compare ticks past the five-minute mark, so the exemption can be attributed to
      the tone rather than to the open data channel.
- [x] **After the tap, only the receipt** (2026-12-02): the public page shows *This computer* — pages
      read, processing time, Stop — and hides its pitch; the laptop page keeps three stat cards and
      the stop button, and lost its per-page table, engine line and status line. No document id is
      visible to a lender anywhere.
- [x] **Lending is one acceptance, not a job menu** (2026-12-02): the mode buttons, the caption tick
      box and the whole review card are gone from `worker.html`; `lend.html` lost its picture button.
      Accept → text engine, then the picture model, then whatever the host sends. The approval copy
      names both downloads (4 MB + 265 MB). Manual classification stays where it belongs: the host's
      Review dialog and `check.html`.
- [x] **A laptop that stops answering is retired from the pool** on lease expiry, measured on a
      closed tab: the page was read locally 0.3 s later instead of the sweep stalling 60 s a page.
- [x] **One tab per computer** (`assets/instance.js`): a Web Lock held by the host *or* a lending
      page, so a second tab shows a blocking card and loads nothing — no archive, no reader, no
      265 MB model, no connection. `bulk.html` and `scan.html` stay unguarded on purpose.
- [!] **Crop and classification stay on the host, deliberately.** Measured on a 464 KB page:
      `classifyPage` 27 ms, `findPageBox` 47 ms — and both run before the `ack`. Moving them would
      trade a fraction of a megabyte's work for a peer round-trip in the one place that must not
      have one (§2.5). The 20–33 s pass is the model, and that one now moves.
- [ ] **Concurrent fan-out.** `pumpOcr` still awaits one job before claiming the next, so ten lending
      laptops read at the speed of one. A pool — claim a page per free worker, apply results through
      one serialized writer, keep the engine-missing and per-page-error paths intact — is what makes
      a crowd faster. This is the next real step for the feature, not a polish item.
- [ ] **The lender cannot see which party it joined** once connected (the code lives in the consent
      card, which hides). One small line — *Reading for ABC123* — would let a person tell two tabs apart.
- [ ] The host's top toolbar (log / export / end session) still overflows at 390 px. Pre-existing and
      out of scope for the host, which is a desk page; recorded so nobody blames the lend button.

## Product follow-ups (not scheduled)
- [ ] Real two-phone live session: a page arriving before the phone's `hello` frame used to
      nack a page that was already saved (fixed 2026-12-01) — confirm the ordering on real
      hardware, and check the ack arrives once and only once
- [ ] Drop the `Beta` chip (landing header + host top bar) and the `llms.txt` status line
      when the owner calls the release stable
- [ ] Host-side "Split document here" / "Merge documents" correction UI
- [ ] `?mode=` deep links for reproducible demo sessions
- [ ] Wiring a VLM (WebGPU Transformers.js or WebLLM) for title suggestion + PII bounding boxes
      — see HISTORY 2026-12-01 note on Local-AI-Test-Bench findings
- [ ] Offline-first PWA shell (service worker) so a venue Wi-Fi drop cannot strand a session

## Broken by the 2026-12-02 eighteenth-round pass (all measured, none fixed)
- [ ] **Done on a phone rejoins the room.** `scheduleReconnect()` has no `S.left` guard, so
      `conn.on('close')` after `finishAndLeave()` welcomes the page back and the host gains a ghost
      station (AGENTS §11). One-line guard plus a test in the headed harness.
- [ ] **A failed start wedges the host.** `startSession()` disables `#start-session` and relabels it
      "Opening session…" before `openPeer`; a throw never restores either. Do it in a `catch`, not
      only in `maybeAutoResume`, and put the real reason on screen ("the code is still busy") instead
      of "check the network".
- [ ] **Resume needs a shorter, honest busy-code path.** After the signalling socket dropped at end
      of session, `sb-RFCSHX` stayed taken for about a minute; five 2.5 s holds all missed and the
      fallback code failed too. Say the code is busy, keep retrying in the background, and do not
      blame the network.
- [ ] **No host-side liveness.** A closed phone stays `live` on the leaderboard and in the second End
      question; add a ping timeout (the phone already pings) and drop the station.
- [ ] **Duplicate station names.** Two bulk tabs are both "Bulk upload", so the confirm sentence reads
      "Bulk upload, Volunteer-02, Bulk upload and 1 more". Number the joiners.
- [ ] **Auto-deskew needs a real estimator.** Row-profile variance answered 0° on all three
      35°-rotated bed pages, at ±12° and again at ±40° with a centre-cropped profile. Measure a Hough
      or gradient-orientation estimate on the same pages before shipping any rotation in `recognize`.
- [ ] **Read the frame for shape, not the cut.** The 77-word notes page fails the dense rule that the
      60-word map control sits beside (234 vs 228 characters). The frame read 147 words on the page
      that the cut read at 77.
- [x] **A read under 55 confidence is not text.** `READ_CONF` gates `photoLike`, the repeat test, the
      viewer's search and the citation flag; 182 of 194 bed pages carried junk over the old 25-word bar.
- [ ] **Re-run the whole bed with the confidence gate in place.** The 182-page number is from the
      recorded first-run rows, not a fresh pass, and faces remain untested (no portraits in the bed).
- [ ] **OCR noise must not overrule a strongly inked pixel verdict.** A 12-page live book run saw
      `refineMaterial` promote 11 pages from `graphic` to `text` on `words × conf/100` = 185 while
      the words were noise (`PS ern, XC ey be ply od …`). The candidate rule: when the pixel verdict
      is `graphic` with ink ≥ 0.8 and confidence is under `READ_CONF`, record `mixed` instead of
      promoting. Costs one abstention on the 48-page labelled set (the wax tablet).
- [ ] **The phone gate cannot see a dim page.** It measures the frame mean (floor 52); the live run's
      pages measured 125–149 while their paper sat near 150–190. Measure the paper level (a high
      luminance percentile) instead of the mean before letting a capture through.
- [ ] **Label the twelve live-run pages.** Whether they are pictures or text decides which of the two
      fixes above is right; the record alone cannot tell (word-shape share is 0.06 for a photograph
      and 0.07 for the bed's handwriting).
- [ ] **Two live books read nothing, and the capture is the reason.** 20 pages, confidence 23–32,
      while a fixture in the same folder read at 95. The stored pages are 1350×2400 — a *video* frame.
      Shipped: a 4032×3024 request, `ImageCapture.takePhoto` before the preview fallback, the lens
      torch on by default, and a paper-level hint in the gate. **Not yet tried on a real phone**: the
      next real scan is the measurement that decides whether any of it worked.
- [ ] **A folder imported with text but no `ocrConf` is not searchable.** `readableText` needs a read
      it can trust, and an archived page that carries text without a confidence counts as unread — the
      five fixture pages of the earlier session contribute nothing to the 23-token search index.
      Decide whether an imported record should carry a nominal confidence or a flag.
- [ ] **The viewer's search is worth a look once pages read.** 23 tokens across 24 real pages today,
      so nothing can be said about ranking, stemming or highlighting yet.
- [ ] **A reconnect mints a new document.** `hello` re-runs `mintDocId`, so a phone that reconnects
      after typing a name opened a second station (`Test User 1`, 0 pages) beside its own
      (`Volunteer-01`, 8 pages). Rename in place is fixed; a re-hello on the same peer should keep
      its station and document too.
- [ ] **The start button keeps the label "Reopening session…"** after a resumed session ends —
      `finishSummary()`/`updateStartState()` never reset `textContent`.
- [ ] **PDF export skips missing files in silence.** A document whose images are absent writes no PDF
      and says nothing; count them and report "2 documents skipped — their files are not in this
      folder".
- [ ] **The privacy question has no "no".** Both the desk dialog and `check.html` offer only "Yes, it
      can be published"; refusing means "Skip this page", which re-queues. Record a refusal
      (`reviewHeld`/`publishDeclined`) so a page can be withheld once and stop coming back.
- [ ] **The worker's "Nothing private" is sent on its own**, so material and privacy cannot travel in
      one verdict on the laptop (AGENTS §review). Make it a toggle that a material tap carries, like
      the phone wizard.
- [ ] **`sealed` false positive** — "signed sealed and delivered" is read as confidential. Require a
      capitalised heading or a line of its own for the seal vocabulary, and re-check the CSV.
- [ ] **Scanner page pill does not reset with a new document** (`paintMeta()` uses the session total).
- [ ] **Laptop keys bind only at boot** — rebind on crossing 900 px instead of asking for a reload.

---

## Phase 6 — EPUB as a final format?  (asked 2026-12-02, deliberately not built)

Short answer: **no, not as a final format — and probably not yet as any format.**

- **What we hold is a photograph of a sheet.** EPUB is a reading format: its whole value is text
  that reflows, changes size and can be read aloud. Our record is the page image; a map, a seal, a
  receipt, a hand-written will and a blueprint have no reflow in them.
- **Our text is not good enough to stand in for the page.** The 2026-12-02 bed run measured OCR
  confidence at a median of 26 over 194 camera photographs. An EPUB built on that would present
  garbage as the document's words, which is worse than an image-only page: it makes a claim the
  data cannot support, and a screen reader would read the claim.
- **PDFs are already the deliverable, and one gap matters more than EPUB.** `exportPdfs()` writes
  one image-only PDF per document, so the PDFs are not searchable and not screen-reader friendly.
  A hidden OCR text layer behind each page (or a `.txt`/Markdown sidecar per document) buys most of
  what an EPUB would, for a fraction of the work, and cannot lie about layout.
- **If somebody does need e-reader copies, the shape is:** one EPUB per document, `text` pages only,
  gated on `ocrConf` plus `auditAt` (a person checked it), page image + OCR XHTML, `dc:` metadata
  from the Dublin Core CSV we already write, fixed-layout spine when any page is `graphic`. EPUB is
  a STORE-only zip with `mimetype` first — about 80 lines, no dependency (§2.2 holds).
- [ ] **PDF text layer** (the cheaper win): draw each page's `ocrText` invisibly behind its image,
  and only for pages whose `ocrConf` says it is worth having.
- [ ] **Revisit EPUB** when OCR is good enough to gate on, or when a real collection asks for
  e-reader copies.
