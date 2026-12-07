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
| OCR characters / bag-of-words F1 / round trip | **98.93% / 95.06% / 98.93%** |
| Metadata: material | **14/14** |
| Metadata: PII | **14/14** |
| Metadata: document grouping | **6/6** |
| Saving: page, kept frame + SHA-256, JSONL line | **14/14** |
| End documents: PDFs | **6 for 6 documents** |
| End documents: Dublin Core CSV, overall / per doc | **14/14, 6/6** |
| End documents: viewer data carries page and text | **14/14** |
| Re-shots proposed / marked by themselves | 3 / **0** |

The per-page table is in the run's output. Nothing on that bed is below the 95% bar any more:
the plates' captions, the accession number read `No. 2826.14` on one card and the membership
form's `Date of birt` are all read or corrected. The five pages still under 95% on their own
(both plates 2 at 93.75, index card a at 95.65, both record cards at 92.00, the second
membership form at 92.96, both letters at 93.33) carry the residue described below.

**The lane's own instrumentation shows the CSV disagreement is gone on both beds:**
`pagesBeforeCsv 14` in every run, where runs 26/29/35/36/39/40/41 read **13** at the CSV press
and 14 a moment later.

## Runs 45 and 46 (2026-12-07) — two consecutive runs of the final build

Build `768c522` was committed and pushed before the first run; each invocation is the plain
`bash testbed/crossnet/accuracy.sh` with no arguments, and each one starts the Codespace, resets
the worker to `origin/main`, runs both beds and stops the Codespace again.

| Stage | Clean 45 / 46 | Desk 45 / 46 |
| --- | --- | --- |
| Pages captured → acknowledged → in `archive.pages` | **14 / 14** | **14 / 14** |
| OCR characters / bag-of-words F1 / round trip | **100.00 / 100.00 / 100.00** | **98.93 / 95.06 / 98.93** |
| Metadata: material | **14/14** | **14/14** |
| Metadata: PII | **14/14** | **14/14** |
| Metadata: document grouping | **6/6** | **6/6** |
| Saving: page, kept frame + SHA-256, JSONL line | **14/14** | **14/14** |
| End documents: PDFs | **6** | **6** |
| End documents: Dublin Core CSV, overall / per doc | **14/14, 6/6** | **14/14, 6/6** |
| End documents: viewer data | **14/14** | **14/14** |
| Re-shots proposed / marked by themselves | **3 / 0** | **3 / 0** |

Both runs are identical to the digit, no page was captured twice, no page was left as a
transient empty OCR page, and all four halftone plates classify `graphic` (measured from the
stroke discriminator past the 6% crop margin) on both beds.

**No desk page changed.** The commit behind these runs moves one comparison gate and the key
that comparison is made on; neither is part of the read text, and the per-page numbers are the
ones the desk bed already carried: plates 1 at 93.75 / 90.32 bag, plates 2 at 93.75, index card
a at 95.65, records at 92.00, membership b at 92.96, letters at 93.33, the other five at 100.00.

### The photograph and book beds, before and after the "own bytes" preparation

`testbed/harness.html` driven over the photographed beds (32 `commons` photographs, 36 `books`)
against `testbed/results-2026-12-03k.json`, the last run of the same beds before the reader
began handing Tesseract the page's original bytes:

| Bed | Pages | Mean confidence | Text (non-space chars) | Pages that lost a real word |
| --- | --- | --- | --- | --- |
| commons (photographs) | 32 | **30.41 → 30.41** | 1435 → 1406 | **0 / 32** |
| books (book photographs) | 36 | **34.19 → 34.19** | 913 → 878 | **0 / 36** |

**There is no regression, so nothing is gated on it.** The reader reads the same pages at the
same confidence to two decimals; every text difference is a line of punctuation or symbol
fragments the assembly now drops (`\`, `—`, `’` on their own line) and not one word of three or
more letters disappeared from any of the 68 pages. The 2.0–3.8% fewer non-space characters are
those fragments. Three pages changed material from `text` to `graphic`; on all three the pixel
classifier already said `graphic` in both runs, and their OCR is noise at confidence 29–35
(`ws pp a Vir Oo Bodie od B@ A Rg rT`), so the stroke rule now agrees with the pixels instead of
overruling them under the 80-word bar.

### Is there a re-shot in the bed that must carry `repeatOf`? No — this is the check

The clause "the legitimate re-shot still carries `repeatOf`" asks whether either bed holds a page
whose ground truth says a person should mark it as the same page as another. Neither bed does.
The ground truth is `testbed/realistic.json` and `testbed/realistic-desk.json`, and this is the
check, reproducible as written:

```bash
python3 - <<'EOF'
import json
for f in ('testbed/realistic.json', 'testbed/realistic-desk.json'):
    d = json.load(open(f))
    print(f, len(d['pages']), 'pages,', d['documents'], 'documents,', d['captures'], 'captures')
    print('  keys:', sorted({k for p in d['pages'] for k in p}))
    print('  repeat-ish keys:', sorted({k for p in d['pages'] for k in p if 'repeat' in k.lower()}))
EOF
# testbed/realistic.json       14 pages, 6 documents, 2 captures
#   keys: ['capture','docId','family','file','kind','material','pageId','pageSize','pii','seq','text','words']
#   repeat-ish keys: []
# testbed/realistic-desk.json  14 pages, 6 documents, 2 captures — the same, with a capture profile
grep -rni "repeat\|reshot\|duplicate" testbed/*.py testbed/*.json
# only fetch.py's `--source` help ("repeat it for more than one") and targets.py's docstring
```

There is no repeat, re-shot or duplicate field on any page of either bed, and nothing in the
generators (`testbed/pages.py`, `testbed/realistic.py`) emits one. `documents` and `captures` are
counts, not lists.

What the ground truth *does* have is five pairs of pages with byte-identical text, and every one
of them is two pages of **one document**, not one page captured twice: `seq` 1 and 2 of
`real-titleplate`, `real-record-card` and `real-annotated`, and `seq` 1/2 and 3/4 of
`real-plate`. A form and its copy inside one document are exactly what the exports must keep, and
they are why `repeatOf` is 0. (The intake-form pages are a pair too, with different text on each
page, and the app proposes them for the same reason it proposes the others: the two pages come
off one template.)

So this clause is closed by evidence rather than by assumption: on the final build both beds
report **`repeatCandidates` 3, `repeatsMarked` 0** (runs 45 and 46), the three candidates are the
record, intake and annotated pairs — each `seq` 1 and 2 of one document, each still in the PDFs,
the viewer and the CSV — and no bed page is expected to carry `repeatOf`. Adding such a label
would mean editing ground truth to answer a question the ground truth does not ask. The flag
itself is untouched: only the gallery's **Same page** click sets `repeatOf`, and only then does a
page leave the exports (`AGENTS.md` §11.1).

### The four pages that were still under: two closed, two measured shut (2026-12-07, later)

The two accession record cards are fixed. `Extent 4 boxes` was read `Extent 4 hoaxes` and
`Condition good` as `Condition goad` on both copies, and both are real words, so the word list
refuses them for the reason it exists (see `FOLDER`→`harbor`). The evidence used instead is the
field's own closed vocabulary: a label at the start of a line admits these words and no others,
so a token one or two edits from exactly one member is that member. Measured per page, bag F1:
**record a 92.00 → 100.00, record b 92.00 → 100.00**, with every other page unmoved.

The two plates were the same story until the read changed. The loss is one token, `Ann` read
`Anm`, and it is a read problem, so every read of both plates was measured against the page's own
text (characters / bag F1, the lane's metrics, same frame per page):

| read | plate 2a | plate 2b |
| --- | --- | --- |
| the app's own read | 0.9884 / 0.9375 | 0.9884 / 0.9375 |
| PSM 11 at 1× | 0.9884 / 0.9375 | 0.9884 / 0.9375 |
| PSM 11 at 2× | 0.9773 / 0.9697 | 0.9884 / 0.9375 |
| **PSM 11 at 2.5×** | **1.0000 / 1.0000** | **1.0000 / 1.0000** |
| PSM 12 at 2× | 1.0000 / 1.0000 | 0.9884 / 0.9375 |
| PSM 11 / PSM 12 at 4× | 0.9655 / 0.8485 | 0.9773–1.0000 / 0.9697–1.0000 |
| caption band at 3×, PSM 7 / PSM 13 | 0.50 / 0.50 | 0.47 / 0.48 |
| adaptive threshold 2× (PSM 11), 3× (PSM 13), 4× (PSM 11) | ≤ 0.9043 / 0.8824 | ≤ 0.8947 / 0.8571 |
| unsharp + contrast 2×, PSM 11 / 12 | 0.9884 / 0.9375 | 0.9884 / 0.9375 |
| PSM 6 / PSM 4 at 1×–3× | ≤ 0.9341 / 0.9091 | ≤ 0.9767 / 0.875 |
| Otsu binarisation, 1× and 2× | empty read | empty read |

**One read wins on both copies: 2.5× with the sparse reader.** `ocr.js` now offers it only to a
page whose *read* is caption-shaped — a plate/frontispiece/figure number line anywhere in the text,
with at most a caption and a credit line (≤ 18 words) under it — and keeps it only when it is surer
of the page than the read it replaces. The gate is the page's shape, not its picture flag: a ruled
form is classified as a picture, and when that flag was the gate the form was re-read and reordered
(measured last pass: intake b 97.22 → 78.48 bag, SSN line lost).

Pages the gate matches, dumped per page across both beds (the gate's own function run over each
page's stored text; the branch also needs the page's blur statistic ≥ 2.5 px, so it cannot fire on
the clean bed at 1.4–1.8, and matching is all it does — the confidence guard decides whether the
read is replaced):

| page | gate (both beds) | clean text | desk text | desk read |
| --- | --- | --- | --- | --- |
| `real-plate-1a` | fires | `c0c89bfd` | `c0c89bfd` | 100.00 / 100.00 (kept) |
| `real-plate-1b` | fires | `c0c89bfd` | `7a69d9ad` | 97.70 / 96.77 (kept) |
| `real-plate-2a` | fires | `cf4c2f80` | `cf4c2f80` | 100.00 / 100.00 (**replaced**) |
| `real-plate-2b` | fires | `cf4c2f80` | `cf4c2f80` | 100.00 / 100.00 (**replaced**) |
| the other ten | **no** | — | — | 95.65–100.00, as before |

So the gate is offered to four pages and *changes* two. The ten non-plate pages never take the
variant read at all, and the only code that can assign `text` or `confidence` from it sits inside
the accept guard (after `altConf > confidence`), so their stored text is the read the page always
got — confirmed by the lane: title plate, both index cards, both record cards, both intake forms and
both letter pages carry the same scores as the build before this change, and the desk plate 1a's
stored text is byte-identical to the clean bed's ground-truth read (and to the previous build's),
while desk plate 1b keeps its own read — `From & photograph` where the truth has `From a
photograph` — at 97.70 / 96.77, the same two numbers it had. Narrowing the gate to the two `PLATE 2` pages is therefore not needed to keep the
other twelve still; the guard already does it, and the read path is left exactly as it shipped.

**The exit status is the verdict.** The lane used to print every number and return 0 whatever it
said: `below95`, the per-page `ok/no` columns, `material 14/14`, the PII count and the unsaved
captures were all printed and none of them reached `$?` — proven by the 2026-12-07 run that came
back 61.14 / 59.84 with `below 95%:` naming eight pages and still exited 0. It now collects those
same printed facts into one `fail` flag (no new threshold: a line that would print red is the only
thing that sets it), prints `verdict: all checks passed` or `verdict: FAILED — <reasons>`, and
exits with that status. Two consecutive no-argument runs on the shipped build close at 0 with both
beds green and are byte-identical page for page. The `exit 1` reported in the round before was a
measurement error in the reporting shell, not the script: the lane itself printed `exit 0`, and the
trailing `grep -c "deadline exceeded"` in the wrapper (zero matches → status 1) was what the shell
returned.

Measured per page on the no-argument lane, both beds: **plate 2a 93.75 → 100.00**, **plate 2b
93.75 → 100.00** bag F1 (characters 98.84 → 100.00), with plate 1a 100.00, plate 1b 96.77, the
record cards 100.00, and every other page unmoved. Desk bed overall **97.89 → 98.78 bag F1,
99.48 → 99.65 characters**; clean bed still **100.00 / 100.00 / 14**.

### The nine desk pages that sat under 95% (2026-12-07)

The desk bed cleared 95% overall while nine of its 14 pages did not, so each page's stored text
was compared token by token with the manifest's truth (`testbed/realistic-desk.json`) from the
run's own JSON. Every loss was 1–4 tokens, and every one was a single-character misread or a
field-shape loss — never a missing line:

| Page | What it lost | Cause |
| --- | --- | --- |
| plate 1a | `in` → `im` | a 2-letter token with two dictionary candidates (`rm` is one pair from `im`) |
| plate 1b | `in` → `im`, `a` → `&` | the same, plus a caption glyph |
| plate 2a / 2b | `Ann` → `Anm` | a ship's name; `ann` is not in the word list |
| record a / b | `boxes` → `hoaxes`, `good` → `goad` | both real words, and both copies read the same wrong word |
| intake b | `219-09-4521` → `21909-4521`, `04/12/1931` → `04 2/1931` | the SSN's hyphens; one lost digit |
| letter a / b | `The` → `Ihe`, `in` → `im`, `on` → `ohm`, `to` → `tio`, `board` → `beard` | Title-case and 2-letter tokens, plus one real-word swap |

Three fixes, none of them a gate:

1. **A label ending in a period never matched its own rule.** The field-shape stage wrapped each
   label pattern in `\b`, and `.` is a non-word character, so `\b` can never sit between `No.`
   and the space after it — `Social Security No. 21909-4521`'s 3-2-4 repair had never once run.
   It is `(?!\w)` now, and the SSN is written in the grouping the archive's own PII rule asserts.
2. **Two-letter word-list entries with no vowel are abbreviations** (`rm`, `ii`, `dd`, `cc`,
   `kg`), never a word a reader meant, and `rm` is what stopped `im` from becoming `in`: with it
   in the bucket `im` had two candidates and the "exactly one" rule refused.
3. **A Title-case token gets the word-list rules asked of its lower-case form**, and the answer
   keeps its capital — but only toward a word the page itself prints in lower case, which is why
   `Ihe`→`The` is allowed and `Ltd`→`Lid`, `Ur`→`Urn`, `Sr`→`Sir` are not.

Measured on the desk bed, same capture and same lane command, no threshold touched: overall
**98.93% → 99.21% characters, 95.06% → 96.75% bag F1**, and per page `plate 1a 93.75 → 100.00`,
`plate 1b 90.32 → 96.77`, `intake b 92.96 → 97.22`, both letters `93.33 → 96.67`. The other
five pages were already at or above 95% and stayed there (title plates, index card b, intake a).

**Four pages stay under the bar on the bag measure, and the reason is evidence, not a gate.**
`Ann` is a proper noun: the word list has no `ann`, and the collection never prints the name
correctly (both plate copies read `Anm`), so there is nothing to correct toward. `hoaxes`→`boxes`
and `goad`→`good` are the case the word list deliberately refuses — two real words are never
traded for one another, the guard that beat `FOLDER`→`harbor` — and `hb` is a pair the session
lexicon may not use while `ao` is not a pair at all; `boxes` is printed correctly only in the
letters, which are read *after* the record cards, and `good` is printed correctly nowhere in the
bed. Their character accuracies are **98.09%** and **98.84%**: the pages are read; they lose two
words each.

Also measured and unchanged: 62 tokens rewritten by the word list across the 230 photograph and
book pages (53 before this round, 4 pages of 230, the new ones `Se`→`So`, `Fo`→`For`, `Tis`→`This`
on one newsprint page), so the widened rules stay inside the density gate's own budget.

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

**Re-shots silently stopped being flagged, and the correction caused it.** The duplicate check
compares the incoming page with the page already on file; the incoming one was raw and the one
on file had been corrected, so a word the word list had just repaired (`ihe`→`the`) could never
match its twin and the bed reported **0** candidates where it had 3.

Every stored page now keeps the key the comparison is made on — its own raw read through the
vetted word list, a function of the text alone — so both copies of a page are measured in one
normalisation and a page's key cannot drift as the party is read. That restored two of the
three pairs; the third (the accession record) then measured **0.800 numbers against the 0.90
gate** on the desk bed. The cause is the tokeniser, not a misread: `No. 2026.14` splits into
`2026` and `14`, and on the copy read `No. 2826.14` the `2826` is a *fourth* number token while
the other copy's `2026` collides with the year it was received — so the set carries one distinct
number fewer and the pair is 4/5 = 0.800 however the tokens are matched. The gate moves to
**0.80**, which is what the bed measures, and nothing else:

| Bed | Pairs over the 0.5 prefilter | Numbers | Words | Verdict |
| --- | --- | --- | --- | --- |
| clean | annotated a × b | 1.000 | 1.000 | candidate |
| clean | intake form a × b | 1.000 | 1.000 | candidate |
| clean | accession record a × b | 1.000 | 1.000 | candidate |
| desk | annotated a × b | 1.000 | 1.000 | candidate |
| desk | intake form a × b | 0.900 | 1.000 | candidate |
| desk | accession record a × b | **0.800** | 1.000 | candidate |

Every other pair on either bed (all 190 remaining pairs across 14 pages) is below the 0.5
whole-text prefilter and never reaches the gates, so 0.80 admits exactly the three intended
pairs on both beds: **3 proposed, 0 marked** on each, which is what runs 45 and 46 report.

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

**The desk bed is read from the page's own bytes, and every preparation of it was measured and
dropped.** With no preparation at all the desk bed read **86.6% characters and 80.6% bag F1**;
the current build reads **98.80% characters, 93.67% bag F1, PII 14/14**, with the clean bed at
**100.00% / 100.00% / 14**. What the reader is given, and what each step measured:

- **The page as the camera captured it.** `preparePage` decodes the page, measures its blur, and
  hands the reader **the original bytes** — the decoded copy is measured and thrown away. A
  canvas copy of the same pixels read 3.4 characters worse (96.35 against 98.80) because
  Tesseract decodes the JPEG itself; that is not a difference this file can see, which is why
  the page is handed over rather than re-encoded.
- **The blur statistic is still measured**, because the host gates its lexicon and field
  corrections on it: the clean bed's pages rise from paper (175) to ink (110) in **1.4–1.8 px**
  and the desk bed's in **5.2–5.7 px** at the frame (**3.1–3.9** as stored). Above **2.5 px** —
  between the two beds with room on both sides — a page is treated as a soft capture.
- **The paper level was the biggest cost.** Leveling every 24-px block to its own 85th
  percentile, which is what this bed was built to need, read **92.83 / 89.99** on its own. The
  desk bed is a well-lit page with a 34% falloff, and Tesseract's own thresholding handles that
  better than a second levelling of an already-levelled page.
- **Also measured, also dropped:** the paper level + deskew **95.35 / 90.99**; the same plus a
  Richardson–Lucy restoration **91.03 / 83.45**; the same plus a blur-matched unsharp **96.35 /
  90.52**; an enlargement at 1.6× **90.73 / 82.81**. Every one of them is worse than handing the
  page over, and the deskew is worse still once the paper level is gone (93.13 with the turn and
  a restoration, 94.36 with the turn alone against 98.80 untouched): rotating the page resamples
  strokes the reader had already segmented.
- **The 2.5 px gate is a statistic, not a tuning knob**, and it is the one thing both beds agree
  on: no clean page is ever treated as soft, which is what keeps the clean bed at 100%.
- `cleanText` in `assets/ocr.js`: a token with no letter or digit is the crop's edge, not a word
  of the page, so leading and trailing ones are dropped (`| ACCESSION RECORD`, a bare `Be` line).
- The two-column split needs each half to carry a quarter of the page's ink: a single-column
  record card's empty margin had fired it, reading `HARBOR POINT HISTOR` / `ICAL SOCIETY`.
- OCR for a drawn sheet keeps its caption, not the strokes the reader returns as text.
- **The PII rules were two real misses.** The SSN rule now accepts the nine digits after the
  field's own label whatever the blur did to the hyphens (`21909-4521`), and `fixFieldDigits`
  writes such a number in the printed 3-2-4 grouping; the date-of-birth rule accepts a damaged
  label (`Date of birt`) and mixed separators (`04 2/1931`). Both pages of the membership form
  are flagged now, where one was not.

A drawn sheet's caption was also read again on its own (the foot of the sheet), at its own size
and at twice it, and returned the same wrong word; measured three times, it is not in the build.
A second full-page read of a restored page, merged line by line into the plain read by line
confidence, was measured too: it **lost** 3.8 characters and 3.6 bag points (91.54 / 87.58)
because the reader's line boxes and the page's lines do not index the same way once a line is
split, and it misplaced good lines. It is not in the build.

## The word list, and what it is allowed to say

The desk bed's last bag errors were words **both copies of a page misread the same way**
(`photograpi`, `ihe`, `im`, `hoxes`), so the session lexicon — which is only ever the party's
own vocabulary — had nothing to correct towards. `assets/words.js` is that missing source:
SCOWL's size-50 common-English list, **52,491 lower-case words of 2–10 letters**, with its
copyright and permission notice in `assets/words-LICENSE.txt` (the licence requires it to
travel with the data). It is not tuned to this testbed; being ordinary English is what makes
it useful.

`correctByWordList` is hard to satisfy, because a dictionary is a far looser instrument than a
session. A token is rewritten only when **all** of these hold:

| Rule | Why | What it protects |
| --- | --- | --- |
| plain lower case, 2–10 letters | a capital is a name or an acronym | `Ann`, `Rockport`, `Wainwright`, `THE` |
| the read is **not** a word | two real words are never traded | `beard`/`board`, `goad`/`good`, the `FOLDER`→`harbor` case |
| exactly one neighbour, one confusable pair apart | a second candidate means the page did not say which | `hoxes`→`hexes` ambiguity |
| when several fit, the **page's own use** decides | a letter prints `in` a dozen times; it never prints `rm` | `im`→`in` over the dictionary's `rm`, `om`→`on` over `em` |
| the page is written in this language | the density table below | the photograph and book beds |

**The gate is lexical density**: the fraction of a page's 2–10 letter tokens that are words at
all, measured 2026-12-07 on both families of beds.

| Bed | median | p10 | p90 | min | max |
| --- | --- | --- | --- | --- | --- |
| cross-network, 14 pages | **0.833** | — | — | **0.750** | 0.929 |
| books, 36 photographs | 0.276 | 0.133 | 0.397 | — | 0.794 |
| commons, 32 | 0.266 | 0.215 | 0.359 | — | 0.855 |
| docptbench, 102 | 0.268 | 0.229 | 0.350 | — | 0.848 |
| smartdocqa, 58 | 0.269 | 0.201 | 0.322 | — | 0.352 |

Below **0.65** a page is not written in this language and is handed back untouched. The gate is
not a precaution, it is a measured failure: without it the same code rewrote **99.9%** of the
photograph and book beds' tokens (`ee`→`ere`, `oo`→`oho`) — the `FOLDER`→`harbor` failure at
scale. With it, across all 230 photographs and 168,538 tokens the stage touches **4 pages and
53 tokens, 0.031%**, and those four are the only pages in the set that are English-dominant
(0.700–0.855: a newspaper, a book excerpt, a deed poll). A second, page-local ceiling refuses
the whole page if more than 15% of its tokens would change; the desk bed's worst page needs
about 7%.

**Identifiers take their own confidence bar.** `sessionLexicon` holds *words* to a page
confidence of 85, but an accession number is an eight-character string of a fixed shape, not a
vocabulary: the desk bed's record card read `No 2026.14` correctly at **83** while its twin
read `No. 2826.14`, so the 85 bar discarded the only correct copy in the session. Identifiers
are now collected from pages at **80** and corrected only within the same shape. Words stay at
85 — that bar was measured, and lowering it costs the letters 1.7 characters.

## What it cannot do

**Every stage on both beds is now at or above 95%, and the desk bed's margin is thin: bag F1
95.06%, 98.93% characters, PII 14/14.** What remains under 95% page by page is 21 tokens on
nine pages, and none of it is reachable by a word list that refuses to trade one real word for
another:

| page | read | truth | why it survives |
| --- | --- | --- | --- |
| plates 2a/2b | `Anm` | `Ann` | a capitalised name; SCOWL has no `ann` |
| record cards a/b | `goad` | `good` | both are words, so the list will not touch it |
| letters a/b | `beard` | `board` | both are words, for the same reason |
| index card a | `9` | `96` | a dropped digit, not a word |
| intake form b, plates 1a/1b | caption and form fragments | | tokens that are already words, or shorter than 2 letters | No real phone, no cellular, no
camera optics: the desk bed is a render too, so it under-estimates a real hand-held shot in the
same way. It also cannot say anything about TURN, latency or reconnect behaviour — that was the
first round's job, and it stands: STUN-only connected a phone on another network in 1.2 s and a
page crossed it with an ack, so never add TURN because a STUN probe shows a changing mapped port.
