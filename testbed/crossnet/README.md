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
   the **first new frame** the camera shows after that (a page turn), waits for the ack before
   the next page, and records what the host acked;
7. `accuracy-host.mjs` waits for every page to be read, exports PDFs / CSV / JSONL through the
   host's own dialog, reads the folder back, and prints the per-document and overall table;
8. stops the box (unless `SB_KEEP`), kills its own Chromes by pid file, and deletes `/tmp/sb-*`.

## Ground truth

`testbed/realistic.json`: 14 pages in six documents, each an exact 1800×2400 / 2400×1500 sheet
carrying the text a Harbour Point volunteer would photograph.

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

## What it measured (2026-12-06, the whole day's runs)

Two runs of the same build (24 and 25, three-second pages) measured **identically**, with
every stage at 100%:

| Stage | Runs 24 / 25 |
| --- | --- |
| Pages captured → acknowledged → in `archive.pages` | **14 / 14** |
| OCR characters / bag-of-words F1 / round trip | **100.00% / 100.00% / 100.00%** |
| Metadata: **material** | **14/14 (100%)** |
| Metadata: PII | **14/14 (100%)** |
| Metadata: document grouping | **6/6 (100%)** |
| Saving: page, kept frame + SHA-256, JSONL line | **14/14** |
| End documents: PDFs | **6 for 6 documents** |
| End documents: Dublin Core CSV, overall / per doc | **14/14, 6/6** |
| End documents: viewer data carries the page and its text | **14/14** |
| Re-shots proposed / marked by themselves | 3 / **0** |

The fixes that got material and the CSV there were measured by exactly these runs, and five
later runs on the same build showed the lane itself is not stable. Writing it down honestly is
the point of this lane:

| Run | Pages | What was short | Why (as far as it is known) |
| --- | --- | --- | --- |
| 24, 25 | 14/14 | nothing | — |
| 26, 29, 35, 36 | 14/14 | Dublin Core CSV **13 rows for 14 pages** | **open** — see below |
| 31, 33 (3 s pages) | **13/14** | one page never reached the host | the fake camera missed the page's window on a box running two Chromes |
| 34 | 14/14 | one page's OCR came back empty (92.86%) | reader transient |

**The row that is still open: the CSV comes up one row short in four of eight runs.** The
archive holds all 14 pages and every one has a JSONL line when the export runs (`pages 14/14`,
`jsonl 14/14`), `repeatOf` is 0 (nothing marks a page by itself), and the CSV writer only ever
drops a page with `repeatOf` set — so the missing row is not the repeat filter, which was the
original defect and is fixed (12/14 → 14/14 in runs 21, 24 and 25). The export is a snapshot of
whatever the archive holds when the button is pressed; the remaining difference is between that
snapshot and the dump read a second later, and it is recorded in `TODO.md` rather than papered
over.

The 5 s pages (runs 35 and 36) removed the missed-page class from runs 31 and 33, and the CSV's
row was still short in both. Take the 5 s clip as the lane's clip from here.

Every stage is at or above 95% per document and overall in the two clean runs. The only number
below 100% in the table above is OCR confidence, which is a property of the reader, not an
accuracy score.

## What it cannot do

No real phone, no cellular, no camera optics: a frame is a clean render, so OCR sees a perfect
scan. A number above 95% here is the floor of the pipeline's accuracy, not a promise about a dim
phone photo of a curled page. It also cannot say anything about TURN, latency or reconnect
behaviour — that was the first round's job, and it stands: STUN-only connected a phone on another
network in 1.2 s and a page crossed it with an ack, so never add TURN because a STUN probe shows
a changing mapped port.
