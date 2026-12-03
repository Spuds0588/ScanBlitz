# ScanBlitz

Turns any room of volunteer smartphones + one plugged-in Host laptop into an instant,
privacy-preserving digitization pipeline.

**Live:** https://spuds0588.github.io/ScanBlitz/ · **Status:** public beta. Capture, text
recognition, the PII gate, the exports and the backup mirror are in use; the cloud
uploaders are still waiting on their app registrations.

Bound books, deeds and fragile records can't go through a sheet feeder, and a commercial
scanning rig costs tens of thousands. ScanBlitz uses the cameras already in the room:
volunteers prop a phone over a page, the page captures itself when it's sharp, and the file
lands on one laptop's disk. No installs, no accounts, no server, no uploads.

---

## How a session works

| Step | Where | What happens |
|---|---|---|
| 1 | Host laptop | Pick a save folder, name the collection, **Start session**. |
| 2 | Host laptop | A 6-character code and a QR code appear. |
| 3 | Volunteer phone | Scan the QR. No typing, no login — the Host names you (`Volunteer-01`). |
| 4 | Volunteer phone | Tap **Start scanning** once. Then just place pages and turn them. |
| 5 | Volunteer phone | A sharp, steady page captures itself and **chimes** — that sound means *turn the page*. |
| 6 | Host laptop | Pages appear live, ranked by accepted pages, written straight to disk. |
| 7 | Host laptop | **End session** → multi-page PDFs, Dublin Core CSV, `archive.jsonl`. Possible repeats are flagged for a one-tap decision. |
| + | Host laptop | Anything the pixel pass was unsure of waits in **Review pages…** — a person sets text / picture / blank and clears flagged pages. |

Optional: other laptops open **Join as a worker**, enter the same code, and pick **Read text**
to share the text-recognition load or **Check pages** to work through the review queue
(themselves — nothing is classified automatically on that laptop).

## What you get on disk

```
<your folder>/
├── images/
│   └── Doc-0001/
│       ├── p0001_<pageId>.jpg
│       └── p0002_<pageId>.jpg
├── duplicates/            a page that arrived twice, kept and out of the exports
│   └── Doc-0001/
│       └── p0003_<pageId>.jpg
├── archive.jsonl          one JSON record per page
├── persons.json           people: id, name, when they were linked
├── archive-data.js        same records, loadable from file://
├── viewer.html            open it directly — no server, no network
├── Doc-dublin-core.csv    Internet Archive / Omeka mapping
└── pdf/
    └── Doc-0001.pdf       one multi-page PDF per document
```

### Repeat pages

A page that arrives twice is kept, never deleted. The **same capture** arriving again — a
phone that lost its ack and re-sent — is matched on the bytes, written to `duplicates/` and
recorded on the page it repeats, so `archive.jsonl` accounts for every file on disk.

A **re-shot page** is only ever *proposed*. If the recognised words match an earlier page on
the numbers (dates, amounts, case numbers) and on the long words, the gallery marks it
`possible repeat` and offers **Same page** and **Keep both**. Until someone clicks, the page
stays in the PDFs, the viewer and the CSV: a contract off the same template differs by three
fields, and it must never disappear from the exports on its own. Photos carry no text, so two
shots of the same photograph are not deduplicated.

### People in photographs

When the job is photographs, setup can switch on **Find faces in photographs** — off by
default, a ~2 MB detector that runs on the host laptop. Only sheets measured as pictures go
to it: a typed deed and a blank sheet are skipped before the model runs, and so is anything
whose text was read and runs to 25+ words. Faces are detected, not identified: each one is
stored as a box on its page with no name. In the Host gallery, tap a face and say who it is
(or add a new name), and that link is saved. `persons.json` keeps the people, `archive.jsonl`
keeps the links, and the Dublin Core CSV puts the names in `subject`.

Open `viewer.html` from the folder and click a face: it lists every photo of that person, and
who else is pictured with them. The search box takes a name or any recognised text.

### Not everything is a page of text

Art prints, maps, diagrams and blueprints are captured exactly like documents — the camera
gate only checks focus, light and movement, never that a sheet is white with lines of type.
Each page is measured as it lands (how much of it is inked, how much is coloured, how much of
the sheet carries a mark, how many scanlines are empty) and recorded as `text`, `graphic` or
`blank`, with those numbers kept next to it. The Dublin Core CSV then says `Still Image`
rather than mislabelling a lithograph `Text`, and the gallery marks it `· image`.

Text is still read wherever there is any: OCR runs on every page, so a caption under an
engraving, the legend of a map and the dimensions on a blueprint end up in the record and in
search. Forty labels never turn a map into a document, though: a colour-heavy or ink-heavy
sheet stays `graphic` however many words the reader found on it.

A bigger picture is handled by a local vision model instead: switch on *Describe pictures
with a local model* in setup, and the host runs a SmolVLM checkpoint **inside this page** —
transformers.js from a CDN, ONNX weights (q4) fetched once into the browser's cache, then
inference on this laptop's CPU/WASM (the path the bench verified; on the page as stored — a
downscaled copy was tried and is not used, because it made small type legible enough that
the model invented dates that are not on the sheet). Two checkpoints are offered: **256M**
(267 MB, 20–33 s a page, the default) and **500M** (489 MB, 1–2 min a page), which reads a
printed title the small one invents — measured, both still guess dates, so a caption is still
not a transcription (`testbed/report.md`). The chosen checkpoint travels with every caption
job, so a lending laptop reads with the organizer's model. It runs in a worker, so the
dashboard keeps acking phones while a sheet is described. No server, no account, no key,
nothing uploaded. It writes one sentence about what it can see and never invents a name —
measured, it describes and does not reliably transcribe a page of small type, so do not count
on it for a caption.
The text shows under the sheet in the gallery and viewer, is searchable, and travels in a
`caption` column. A model that cannot load or does not answer in time is an error on that
page, not a retry loop, and the dashboard never waits on it.

On a big screen, press **Cast** in the dashboard: `cast.html` shows the join code in very
large type, the QR, the pages/documents/volunteers counts, the leaderboard and the last few
pages. It is a same-origin broadcast from the host once a second, never a second connection
to the phones, and it never touches the folder.

A sheet with no readable text at all is rare, and it is flagged rather than guessed at:
`needsCitation` is set for it, the gallery says `no text · cite`, the header counts how many
need a citation, and the CSV has a `needsCitation` column. Open `viewer.html` and search
`graphic` to find the pages at all.

These are access images: a 2400 px long edge reads a map, it does not hold the hairlines on a
large blueprint.

### Where else the pages go

Setup takes an optional **backup folder** — a USB stick, an SD card, or a folder inside the
Google Drive / OneDrive **desktop sync app**. Every page is copied there as it arrives, and
`archive.jsonl`, `archive-data.js` and `viewer.html` are re-copied whenever the Host rewrites
them, so the backup opens on its own from `file://`. That sync folder is the zero-OAuth way
to get pages into the cloud.

Direct uploads to Google Drive (`drive.file` scope) and OneDrive (app folder) are
scaffolded and sit at *waiting for app registration* — there is a real adapter and the right
scope, but no token exchange until a client ID exists, so the UI never offers a Connect
button that cannot work. Each destination owns its queue, backoff and ack state, and every
page is written to the save folder **first**: a dead stick or an unconfigured account costs
a warning line, never a page and never a stalled capture.

## Run it locally

The camera and the folder picker need a secure context, so `localhost` or HTTPS — **not**
`http://192.168.x.x`.

```bash
python3 -m http.server 8080 --bind 127.0.0.1
# open http://127.0.0.1:8080/
```

To test from a real phone on the same Wi-Fi, put it behind an HTTPS tunnel:

```bash
npx cloudflared tunnel --url http://127.0.0.1:8080
```

No build step and no dependencies — it is plain HTML, CSS and ES modules.

## Project layout

```
index.html        Landing: one CTA, how it works, gear, FAQ (+ JSON-LD, PWA registration)
host.html         Host dashboard  (Chrome or Edge desktop) — setup, session, destinations
scan.html         Phone capture terminal
worker.html       Extra laptop: reads pages, or shows them to a person to classify and audit
bulk.html         Already-scanned files (images, PDFs, ZIPs) into a running session, with a speed mode
assets/theme.css  Design tokens: flat, battery-minded, dark mode built in
assets/core.js    Logger + debug drawer, ids, chunked DataChannel transfer, PeerJS
assets/archive.js Folder writes, page index, generated viewer, PDF / CSV exports
assets/targets.js Extra destinations: live backup-folder mirror + cloud adapter scaffolding
assets/scan.js    Camera, capture loop, IndexedDB queue, uploads
assets/host.js    Session, leaderboard, gallery, OCR sweep, review dialog, exports
assets/bulk.js    File intake: ZIP reader, PDF rasteriser, the two document shapes, acks
assets/audit.js   Manual classification: review queue, a person's verdict, manual over OCR
assets/gate.js    Frame-quality gate (sharpness, glare, stability, page-turn detection)
assets/ocr.js     Lazy Tesseract wrapper + PII heuristics
assets/sound.js   Synthesized cues — no audio files
manifest.json     PWA manifest — standalone, 192 / 512 / maskable icons
sw.js             Offline shell — network first, same-origin only (never touches a CDN)
llms.txt          Plain summary + FAQ for answer engines; sitemap.xml for crawlers
AGENTS.md         Engineering rules (read this before changing anything)
TODO.md           Task list and phase status
HISTORY.md        What broke, what was learned
```

## Why it holds up in a real room

- **STUN only, never TURN.** Pages travel phone → laptop over WebRTC. Audio/video relays are
  explicitly forbidden in `AGENTS.md`, so no third party can ever see a scan.
- **Never drops a page.** Every capture is written to the phone's IndexedDB before the
  network is touched, and deleted only after the Host acks that the bytes hit disk.
- **Quality gated, not tap gated.** A variance-of-Laplacian sharpness measure, a glare
  ratio and a stability window decide when to shoot. It re-arms only after the scene
  actually changes, which is what a page turn looks like.
- **Built for old hands.** The primary phone action is a full-width 96 px button; nothing
  interactive is under 56 px. Every state is a word, never a colour alone.
- **Built for battery.** A flat, motionless theme, no blur, and a gate that samples 160×120
  at 5 fps instead of watching full-resolution video. The only animation anywhere is the
  landing page's CSS confetti, which pauses on hidden tabs and never runs on the scanner.
- **Dark mode out of the box.** Follows the OS, with a manual Auto/Light/Dark override that
  the device remembers.
- **Survives the laptop.** The archive, every page's reading status and the destination queues
  live in IndexedDB, and a reloaded or reopened host resumes its **old session code**, so
  phones reconnect without anyone touching them. Phones watch a heartbeat, retry with backoff
  and keep every capture on the device until the host acks it.
- **Installable, and honest offline.** A manifest plus a network-first service worker give an
  offline shell without ever serving yesterday's page while the site is online.
- **The archive is the work queue.** Text recognition reads whatever is still `pending` on
  the archive records, so a page can be retried rather than forgotten.

## Browser support

| | Chrome / Edge desktop | Safari iOS | Chrome Android |
|---|---|---|---|
| Host (folder writes) | ✅ | ❌ no File System Access | ❌ |
| Scanner | ✅ | ✅ | ✅ |
| Worker laptop | ✅ | limited | ✅ |

## Phase status

| Phase | What | State |
|---|---|---|
| 1A | Ingestion, zero-typing UX, leaderboard | Built and in use |
| 1B | OCR pool, PII review gate, PDF / Dublin Core / JSONL exports | Built; OCR is on by default and lazy |
| 2 | Direct cloud push adapters | Queue, per-target ack state and adapter scaffolding done; upload bodies wait on app registrations |
| 3 | Multi-target storage redundancy | Done — live mirror to a second folder, its own retry queue and ack state |

See `TODO.md` for what is deliberately still open and `HISTORY.md` for the reasoning behind
each decision, including the two bugs the first live beta run found.

## License

MIT — see `LICENSE`.
