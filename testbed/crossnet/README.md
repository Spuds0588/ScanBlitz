# The second machine — a volunteer on another network, measured for accuracy

Every PeerJS test in `testbed/` before 2026-12-06 was two tabs on this laptop, which cannot
say whether a party works between two networks — the only case a scanning party is ever in.
This folder is that second network: a GitHub Codespace with a real Chrome, running the app's
own `scan.html` and `lend.html` while the host runs `host.html` here.

It was built to check the plumbing (2026-12-06, first round) and then, the same day, turned
into an **accuracy lane**: real documents from `testbed/realistic.json` are replayed through
the real phone page, cross the network, are saved by the real host page, read by the host's
reader and by a lending volunteer on the second machine, and every stage is compared with the
ground truth — OCR text, the metadata the app extracts, the saved files, the end documents
(CSV, JSONL, PDFs, viewer) and the round trip back.

The box is `sb-crossnet-gvpg959j9j7cpgr4` (`provision.sh` rebuilds Chrome without root). It
is 2 vCPU / 8 GB, Ubuntu 24.04, Azure, and it is stopped between runs so it does not bill.

## Run it

```bash
bash testbed/crossnet/accuracy.sh                 # one command: builds the clip, starts the
                                                  # box, runs the phone lane, scores, prints
SB_KEEP=1 bash testbed/crossnet/accuracy.sh       # leave the box running while iterating
```

The command:

1. starts the Codespace through the API (`gh api -X POST /user/codespaces/<name>/start`; this
   `gh` has no `codespace start`), polling until it is `Available`;
2. builds one clip per capture profile with `build-y4m.py` — `testbed/realistic.json` (the
   clean bed) and `testbed/realistic-desk.json` (the desk bed, below) — a Y4M at the app's own
   page size (1800×2400, the app's stored JPEG q0.86), one frame per page, **5 s apart**, with
   a 4 s dark lead-in; landscape pages are letterboxed, which is what a phone held upright sees;
3. uploads it by ssh stdin (`gh codespace cp` mangles the destination);
4. starts the real `host.html` here in a throwaway profile with a `no-store` server, sets the
   collection up through its own form, and puts the folder on OPFS with a shim (Chrome's folder
   dialog cannot be driven);
5. starts Chrome on the second machine with `--use-file-for-fake-video-capture=<clip>`, opens a
   lender first (waited for `text reader ready`), then the phone page;
6. `accuracy-phone.mjs` clicks **New document** when the source document changes, captures on
   the **first new frame** the camera shows after that (a page turn), waits for the ack before
   the next page, and records what the host acked;
7. `accuracy-host.mjs` waits until **every page of the schedule is in the archive and read**
   (not just "nothing is queued" — the last page is not queued before it lands), exports PDFs /
   CSV / JSONL through the host's own dialog, reads the folder back, and prints the per-document
   and overall table;
8. stops the box (unless `SB_KEEP`), kills its own Chromes by pid file, and deletes `/tmp/sb-*`.

## Ground truth

`testbed/realistic.json`: 14 pages in six documents, each an exact 1800×2400 / 2400×1500 sheet
carrying the text a Harbour Point volunteer would photograph. `testbed/realistic-desk.json`: the
same 14 pages, same ids and same text, captured on the desk bed (`testbed/realistic.py --profile
desk`) — the ground truth does not change between profiles, only the capture does.

| # | page | document | material | PII | what it is |
| --- | --- | --- | --- | --- | --- |
| 1 | `real-titleplate-a` | `real-titleplate` | text | — | 1890s pamphlet title page |
| 2 | `real-titleplate-b` | `real-titleplate` | text | — | the same title page, second copy |
| 3 | `real-plate-1a` | `real-plate` | **graphic** | — | plate, *The harbor at Rockport* (a drawing) |
| 4 | `real-plate-1b` | `real-plate` | **graphic** | — | the same plate, second copy |
| 5 | `real-plate-2a` | `real-plate` | **graphic** | — | plate, *The schooner Ann and Elizabeth* |
| 6 | `real-plate-2b` | `real-plate` | **graphic** | — | the same plate, second copy |
| 7 | `real-index-card-a` | `real-index-card` | text | — | index card, handwritten |
| 8 | `real-index-card-b` | `real-index-card` | text | — | the same card, second copy |
| 9 | `real-record-card-a` | `real-record-card` | text | — | accession record card |
| 10 | `real-record-card-b` | `real-record-card` | text | — | the same card, second copy |
| 11 | `real-intake-form-a` | `real-intake-form` | text | ssn, dob, acct, confidential | membership form with private text |
| 12 | `real-intake-form-b` | `real-intake-form` | text | ssn, dob, acct, confidential | the same form, second copy |
| 13 | `real-annotated-a` | `real-annotated` | text | — | annotated photograph mount |
| 14 | `real-annotated-b` | `real-annotated` | text | — | the same mount, second copy |

Each document is one source document a volunteer would scan as one session, so `New document`
is the real product flow — and it is what the doc grouping, the folder names, the PDFs and the
CSV are checked against.

## The capture profiles

A phone on a desk is not a flatbed: the lamp is on one side, the shot is taken off-axis from
above, the page has been handled, and the reader sees a JPEG. `testbed/realistic.py` renders
one named profile of the same 14 ground-truth pages per run, so a number can be compared with
the clean bed's and with an earlier profile's:

| Profile | What it renders | Why it is representative |
| --- | --- | --- |
| `clean` | the sheet as the app's own page at 1800×2400 / 2400×1500, JPEG q0.86 | the floor: a page that never met a camera, the bed the lane always measured |
| `mild` | the daylight bed: soft window light, a 1–3° shelf tilt, a light gaussian and JPEG | a careful volunteer at a bright table, the best a desk photo gets |
| `desk` | the reading-room desk: 34% light falloff from one warm lamp, a 5% keystone, a 1.4–2.6° tilt, a 26% page curl over the near edge, 3 px hand motion, gaussian noise 8, JPEG 58, off-centre framing | a volunteer's page under a table lamp in December, held in one hand and shot with the other |

The desk capture is chosen to be *hard but real*: the loss thresholds are the ones a phone
shows at 200 dpi on an 1800-px sheet, not a new degradation invented to break the reader.
The curl is over the near edge only (where a table's edge turns up in the photo), the lamp is
warm (a reading-room incandescent), and the motion is one hand's shake at a 1/15 s exposure.
Anything worse than this — a page past legibility, a pencil rubbing — is not in the bed, and
is not something to tune a threshold on.

## What it measured (2026-12-06, final build)

The lane's no-argument command now runs **both beds**, unresettable, and prints one table for
each: `clean` is the floor, `desk` is the capture the app exists for.

**Clean bed: every stage at 100%**, each with 14 CSV rows for 14 pages, `repeatOf` 0 and 3
flagged candidates still candidates:

| Stage | Runs 42 / 43 / 44 |
| --- | --- |
| Pages captured → acknowledged → in `archive.pages` | **14 / 14 / 14** |
| OCR characters / bag-of-words F1 / round trip | **100.00% / 100.00% / 100.00%** |
| Metadata: **material** | **14/14 / 14/14 / 14/14** |
| Metadata: PII | **14/14** each |
| Metadata: document grouping | **6/6** each |
| Saving: page, kept frame + SHA-256, JSONL line | **14/14** each |
| End documents: PDFs | **6 for 6 documents** each |
| End documents: Dublin Core CSV, overall / per doc | **14/14, 6/6** each |
| End documents: viewer data carries page and text | **14/14** each |
| Re-shots proposed / marked by themselves | 3 / **0** each |

**Desk bed (two consecutive runs of the final build, b and f agree):**

| Stage | Desk bed |
| --- | --- |
| Pages captured → acknowledged → in `archive.pages` | **14 / 14** |
| OCR characters / bag-of-words F1 / round trip | **98.23% / 91.37% / 98.23%** |
| Metadata: material | **14/14** |
| Metadata: PII | **13/14** — one membership form, short |
| Metadata: document grouping | **6/6** |
| Saving: page, kept frame + SHA-256, JSONL line | **14/14** |
| End documents: PDFs | **6 for 6 documents** |
| End documents: Dublin Core CSV, overall / per doc | **14/14, 6/6** |
| End documents: viewer data carries page and text | **14/14** |
| Re-shots proposed / marked by themselves | 3 / **0** |

The per-page table is in the run's output. What is short is the reader on blurred small type:
the plates' captions (`Rockport` read `Reckpert`, `Ann` read `Anm`, 77–81% of their words) and
one record card's digits (`No. 2026.14` read `Neo. 2826.14`). Everything else on that bed is
at 100%.

**The lane's own instrumentation shows the CSV disagreement is gone on both beds:**
`pagesBeforeCsv 14` in every run, where runs 26/29/35/36/39/40/41 read **13** at the CSV press
and 14 a moment later.

## What was wrong, and where it was fixed


**The CSV disagreement (13 rows for 14 pages) was an app race, not the measurement.** Page
commits were started fire-and-forget as each frame arrived, so the last page could still be
committing when somebody pressed **Dublin Core CSV**. Measured directly: at the press the
archive held **13** pages and 1.5 s later **14** (runs 39–41: `pagesBeforeCsv 13`,
`pagesAfterCsv 14`); the CSV was a correct snapshot of a half-ingested archive.

- **App fix:** every commit runs behind the one before it (`pageCommits` in `host.js`), and
  `runExport` awaits that tail before building any end document. The export and the check now
  read the same, fully ingested archive. Runs 42–44: `pagesBeforeCsv 14`, CSV **14/14**.
- **Lane fix (the measurement's precondition, not an extra second):** the wait was `pending
  === 0`, which is true while the last page is not yet in the archive at all. It now waits
  until every page of the schedule is in the archive *and* read.

**Material (a plate filed as a typed page) stays fixed by the measured stroke:** the largest
connected ink component that does not touch the sheet's edge, found inside `cropToBox`'s sheet
(past its 6% table margin) and sent through a 9% inset so the crop's dark frame cannot win.
Measured on the source imagery at the app's resolution: **0.51 of page height on every plate,
at most 0.135 on every typed page**; the rule is `strokeShare ≥ 0.3 && strokeWidth ≥ 0.15` in
`classifyPage`, kept in `refineMaterial` under 80 words. Before 10/14, after **14/14**.

**The second copy of a two-page document stays in the CSV:** `runExport('csv')` no longer
passes `publicOnly` when a page carries private text, so the two membership forms are written
and the toast says how many are flagged; `repeatOf` is only ever set by a person. Before
12/14, after **14/14, 6/6 per document**.

**Lane instability classes, removed by the 5 s page clip** (the 3 s clip lost a page to the
fake camera's window in runs 31/33; the 5 s clip has run four times since with no lost page and
no duplicated page) and by the export/readiness fixes above (no transient empty OCR page since
run 34).

**The desk bed was read as a clean page, and the reader was given the camera's damage.** Before
any preparation the desk bed read **86.6% characters and 80.6% bag F1**; the same page prepared
reads **98.23% and 91.37%**. What preparation does, and why each part is what it is:

- `preparePage` in `assets/ocr.js` measures the paper level in 24-px blocks (each block's own
  85th percentile) and divides by it, so a 34% lamp falloff and a shadow across one corner are
  taken out, not turned into glare. A block far below the *frame's* own paper level is the table
  the crop left at the edge; it is clamped to 55% of it, because dividing by the table turned it
  into a white bar whose edge the reader read as `|` at the start of every line.
- **Nothing else.** An enlargement and a light unsharp of the same page cost the clean bed up to
  30 points (a crisp index card read as `EE, STR I TE i RR Ne I`; a plate's `PLATE 1` heading was
  cut by a 2% trim; and 2.2× read 96.7% where 1.6× read 98.2%). On a page that is already the
  frame (a render, a shared copy) the paper level is the page's own, so the page comes back
  unchanged — that is what keeps the clean bed at 100%.
- `cleanText` in `assets/ocr.js`: a token with no letter or digit is the crop's edge, not a word
  of the page, so leading and trailing ones are dropped (`| ACCESSION RECORD`, a bare `Be` line).
- The two-column split now needs each half to carry a quarter of the page's ink: a single-column
  record card's empty margin had fired it, reading `HARBOR POINT HISTOR` / `ICAL SOCIETY`.
- OCR for a drawn sheet keeps its caption, not the strokes the reader returns as text.
- The SSN rule accepts the space a reader puts inside a number, on the measured `219-09-452 1`.

A drawn sheet's caption was also read again on its own (the foot of the sheet), at its own size
and at twice it, and returned the same wrong word; measured three times, it is not in the build.

## What it cannot do

**The desk bed's OCR bag F1 is 91.37% and one membership form's PII is missed (13/14), both
from blurred small type, and neither is papered over.** The reader was given the page with the
camera taken out of it (see below), which took the bed from 86.6% to 98.2% characters; the
words the blur dissolved are still wrong. A second look at a drawn sheet's caption, at its own
size and at twice it, returned the same wrong word, so it is not recoverable by re-reading the
same pixels — a word list or a deconvolution is the next thing to measure, not another
threshold. No real phone, no cellular, no camera optics: the desk bed is a render too, so it
under-estimates a real hand-held shot in the same way. It also cannot say anything about
TURN, latency or reconnect behaviour — that was the first round's job, and it stands:
STUN-only connected a phone on another network in 1.2 s and a page crossed it with an ack, so
never add TURN because a STUN probe shows a changing mapped port.
