# The second machine — a volunteer on another network, measured for accuracy

Every PeerJS test in `testbed/` before 2026-12-06 was two tabs on this laptop, which cannot
say whether a party works between two networks — the only case a scanning party is ever in.
This folder is that second network: a GitHub Codespace with a real Chrome, running the app's
own `scan.html` and `lend.html` while the host runs `host.html` here.

It was built to check the plumbing (2026-12-06, first round) and then, in the same day, turned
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
2. builds the clip with `build-y4m.py` from `testbed/realistic.json` — a Y4M at the app's own
   page size (1800×2400, the app's stored JPEG q0.86), one frame per page, 3 s apart, with a
   4 s dark lead-in; landscape pages are letterboxed, which is what a phone held upright sees;
3. uploads it by ssh stdin (`gh codespace cp` mangles the destination);
4. starts the real `host.html` here in a throwaway profile with a `no-store` server, sets the
   collection up through its own form, and puts the folder on OPFS with a shim (Chrome's folder
   dialog cannot be driven);
5. starts Chrome on the second machine with `--use-file-for-fake-video-capture=<clip>`, opens a
   lender first (waited for `text reader ready`), then the phone page;
6. `accuracy-phone.mjs` clicks **New document** when the source document changes, captures on
   the **first new frame** the camera shows after that (a page turn), and records what the host
   acked;
7. `accuracy-host.mjs` waits for every page to be read, exports PDFs / CSV / JSONL through the
   host's own dialog, reads the folder back, and prints the per-document and overall table;
8. stops the box (unless `SB_KEEP`), kills its own Chromes by pid file, and deletes `/tmp/sb-*`.

## Ground truth

`testbed/realistic.json`: 14 pages in six documents, each page an exact 1800×2400 / 2400×1500
sheet carrying the text a Harbour Point volunteer would photograph.

| # | page | document | material | PII | what it is |
| --- | --- | --- | --- | --- | --- |
| 1 | `real-titleplate-a` | `real-titleplate` | text | — | 1890s pamphlet title page |
| 2 | `real-titleplate-b` | `real-titleplate` | text | — | the same title page, second copy |
| 3 | `real-plate-1a` | `real-plate` | **graphic** | — | halftone plate, *The harbor at Rockport* |
| 4 | `real-plate-1b` | `real-plate` | **graphic** | — | the same plate, second copy |
| 5 | `real-plate-2a` | `real-plate` | **graphic** | — | halftone plate, *The schooner Ann and Elizabeth* |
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

## What it measured (2026-12-06, last run of the day)

Two identical runs (the numbers below reproduced exactly):

| Stage | Result |
| --- | --- |
| Pages captured → acknowledged → in `archive.pages` | **14 / 14 / 14** |
| OCR characters / bag-of-words F1 | **100.00% / 100.00%** |
| OCR round trip (record text vs source text) | **100.00%** |
| Metadata: material | **10/14 (71.4%)** — the four plate pages |
| Metadata: PII | **14/14** |
| Metadata: document grouping (partition, names ignored) | **6/6** |
| Saving: page on disk with the recorded size | **14/14** |
| Saving: the phone's frame kept beside a crop (`_orig`) and its SHA-256 | **14/14** |
| Saving: `archive.jsonl` line for every page | **14/14** |
| End documents: PDFs | **6 for 6 documents** |
| End documents: Dublin Core CSV rows | **12 / 14** |
| End documents: viewer data carries the page and text | **14/14** |
| OCR confidence | 93–95 |

The pipeline, on this corpus, is at or above 95% at every stage but material (71.4%) and the
CSV (85.7%) — both diagnosed below, not guessed.

## What the numbers found

**1. A halftone plate is filed as a typed page (material 10/14).** The four `real-plate`
pages are photographs of the plate, which the source labels `graphic`; the app files all four
`text`. The measured features say why: the plate pages sit inside the typed-page distribution —
ink 0.067–0.085 against 0.072–0.115, edges 0.085–0.093 against 0.084–0.107, mid-tone share
0.004–0.007 against 0.006–0.027 (recorded as `photoShare` this round, deliberately *not* used
by the verdict yet). A 19th-century halftone print is high-contrast dots that look like type
edges at 128 px; no pixel statistic the classifier has separates them. **Next fix: measure the
halftone screen itself (dot periodicity at full resolution) and record it for a run before the
rule changes.** A caption-text heuristic (`PLATE 1`, "From a photograph in the society's
collection") would pass this corpus and is exactly the kind of overfit that fails the next one.

**2. `buildDublinCoreCsv` drops two real pages (CSV 12/14).** The CSV skips pages with a
`repeatOf` flag; the second copy of each two-page document reads the same text as the first,
so the text-based re-shot detection marks it a repeat and the catalogue loses a page. **Next
fix: require image similarity (the per-page perceptual hash the host already needs for re-shots)
in addition to similar text, and check the flag on the JSONL before changing the CSV.**

**3. The lane's own traps, paid for (all fixed in the harness):**

- The host is **one per browser**: a second tab makes it refuse to boot. Each run uses a fresh
  throwaway profile.
- The phone's **start button is only enabled after the host has welcomed it**; a click before
  that does nothing and the camera never opens — an entire run was lost to it.
- **Capture on the frame, not on the clock**: a clock-driven capture grabbed the previous
  frame twice and the host correctly kept it aside as an exact duplicate, so four pages never
  landed. The lane now captures on the first new frame after a page turn.
- **A page is identified by its own id, not by position**: the host mints its page ids and its
  documents, and its `seq` restarts with every document, so a position matches nothing across
  machines. The k-th page captured is compared with the k-th page archived; the document
  grouping is compared as a partition, not as names.
- **A lender only gets work when the host's reader is behind**: it is opened first and waited
  for (`text reader ready`) before pages exist, or the host reads everything itself and the
  lend link is never exercised.
- Chrome's **fake video file has to be the real page size** (1800×2400), or downscaling hides
  OCR defects behind the app's own JPEG re-encode.
- The earlier "blank" pages were a **textureless test pattern**, not a document; the camera now
  replays real pages from `testbed/realistic.json`, which is what makes the OCR numbers mean
  anything.

## What it cannot do

No real phone, no cellular, no camera optics: a frame is a clean render, so OCR sees a
perfect scan. A number above 95% here is the floor of the pipeline's accuracy, not a promise
about a dim phone photo of a curled page. It also cannot say anything about TURN, latency or
reconnect behaviour — that was the first round's job, and it stands: STUN-only connected a
phone on another network in 1.2 s and a page crossed it with an ack, so never add TURN because
a STUN probe shows a changing mapped port.
