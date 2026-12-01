# ScanBlitz

Turns any room of volunteer smartphones + one plugged-in Host laptop into an instant,
privacy-preserving digitization pipeline.

**Live:** https://spuds0588.github.io/ScanBlitz/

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
| 7 | Host laptop | **End session** → multi-page PDFs, Dublin Core CSV, `archive.jsonl`. |

Optional: other laptops open **Join as a worker** and enter the same code to share the
text-recognition load.

## What you get on disk

```
<your folder>/
├── images/
│   └── Doc-0001/
│       ├── p0001_<pageId>.jpg
│       └── p0002_<pageId>.jpg
├── archive.jsonl          one JSON record per page
├── archive-data.js        same records, loadable from file://
├── viewer.html            open it directly — no server, no network
├── Doc-dublin-core.csv    Internet Archive / Omeka mapping
└── pdf/
    └── Doc-0001.pdf       one multi-page PDF per document
```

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
index.html        Landing: Host / Worker laptop / Scanner
host.html         Host dashboard  (Chrome or Edge desktop)
scan.html         Phone capture terminal
worker.html       Extra compute laptop
assets/theme.css  Design tokens: flat, battery-minded, dark mode built in
assets/core.js    Logger + debug drawer, ids, chunked DataChannel transfer, PeerJS
assets/archive.js Folder writes, page index, generated viewer, PDF / CSV exports
assets/scan.js    Camera, capture loop, IndexedDB queue, uploads
assets/host.js    Session, leaderboard, gallery, OCR queue, exports
assets/gate.js    Frame-quality gate (sharpness, glare, stability, page-turn detection)
assets/ocr.js     Lazy Tesseract wrapper + PII heuristics
assets/sound.js   Synthesized cues — no audio files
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
- **Built for battery.** A flat, motionless theme, zero CSS animation, no blur, and a gate
  that samples 160×120 at 5 fps instead of watching full-resolution video.
- **Dark mode out of the box.** Follows the OS, with a manual Auto/Light/Dark override that
  the device remembers.

## Browser support

| | Chrome / Edge desktop | Safari iOS | Chrome Android |
|---|---|---|---|
| Host (folder writes) | ✅ | ❌ no File System Access | ❌ |
| Scanner | ✅ | ✅ | ✅ |
| Worker laptop | ✅ | limited | ✅ |

## Phase status

Phase 1A (ingestion, zero-typing UX, leaderboard) and Phase 1B (OCR pool, PII review gate,
PDF / Dublin Core / JSONL exports) are built. See `TODO.md` for what is deliberately still
open and `HISTORY.md` for the reasoning behind each decision.

## License

MIT — see `LICENSE`.
