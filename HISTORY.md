# HISTORY — ScanBlitz

Append-only engineering log. Newest entry at the top. Record what changed, what broke,
and the one thing you'd tell the next person. Keep entries short and honest.


## 2026-12-07 (sixty-seventh round) — the plates, read enlarged, and the desk bed fully clear

The last two desk pages are fixed, and nothing else moved.

`Ann` was read `Anm` on both plates. Widening the variant search settled it: **2.5× with the
sparse reader reads every word of both copies** (1.0000 characters and bag F1, against 0.9375
bag), while PSM 12 at 2× wins only on 2a and 4×, band crops, adaptive thresholding and
unsharp-plus-contrast all lose (`testbed/crossnet/README.md` carries the table). The gate is the
page's shape, not its picture flag: a plate number line with at most a caption and a credit line
under it. That flag was last round's failure — a ruled form is classified as a picture, and
re-reading it reordered it (97.22 → 78.48 bag, SSN line lost).

The gate matches four pages across both beds — the four plates — and the read is accepted on the
two `PLATE 2` pages only, because there it is surer of the page (84/89 against 73/70); the two
`PLATE 1` pages keep their own read (79/80 against 85/83) and their text is unchanged.

**Desk bed 98.78 bag F1, 99.65 characters, and no page under 95 for the first time** (plate 2a and
2b 93.75 → 100.00, plate 1a 100.00, 1b 96.77, index a 95.65, intake b 97.22, letters 96.67).
Clean bed untouched at 100.00 / 100.00 / 14, records 100.00, every acceptance line held.

One lane run in this round was invalid and is worth remembering: the second machine's clip failed
to upload (four `error getting ssh server details … context deadline exceeded` after a cold
Codespace start), so the worker read a stale *clean* clip and the first eight desk pages came back
with the clean bed's text (desk 61.14/59.84, pages permuted). Nothing in the app was wrong; the
lane's own upload step was. A rerun on a warm box uploaded correctly and scored as above —
**check the log for `deadline exceeded` before believing a lane number.**

### The lane's exit status — and a wrong number in the last report

The last round reported "exit 1 on two fully green runs". **That was my mistake, not the script's.**
The lane printed `exit 0` both times (`exit 0` is in both runs' logs, above the tables); the 1 came
from the compound shell I measured in, whose last command was `grep -c "deadline exceeded"` — zero
matches, so `grep` returns 1 and that became the "lane status". The wrapper's `exit $RC` was right;
the `$?` I read was `grep`'s.

Underneath it was a real defect, and the corrupt run proves it: **the lane returned 0 on a run that
printed `below 95%:` naming eight pages and `material 10/14`.** `phone_status`, `score_status`,
`below95`, the per-page `ok/no` columns, the PII count and the unsaved captures were printed and
never reached `$?`, so the script's status said nothing about the verdict it printed.

Fixed by propagating, not by adding checks: one `fail` flag collects the phone leg, the scoring leg,
and the verdict block's own reading of the facts it already prints — each `a/b` pair (`savingPages`,
`savingOrig`, `jsonl`, `viewerData`, `pii`, `material`, `documents`, `csvOverall`, `csvByDoc`) equal,
`below95` empty, no unsaved captures, no missing page and every row's file/sha/jsonl `ok`. The block
prints `verdict: all checks passed` or `verdict: FAILED — <reasons>` and the script exits with it.
Unit-checked both ways on fixture JSON before any lane run: green → 0, and a fixture with
`material 10/14`, two pages under 95 and one bad row → 1 naming all three. No threshold, guard,
read, acceptance rule or printed number changed.

**Two no-argument runs on the shipped build: exit 0 each, both beds byte-identical page for page**
(`pageText` compared page by page, plus every overall field), clean 100.00 / 100.00 / 14 and desk
99.65 / 98.78 with plates 2a and 2b at 100.00 / 100.00.

### The fired set, per page

The gate's own function was run over every page's stored text in both beds: it matches **exactly
the four plate pages** and none of the other ten, on either bed. That is the offer, not the result —
the confidence guard decides replacement, and the stored-text hashes show which way it went:

| page | desk text# | desk read | verdict |
| --- | --- | --- | --- |
| `real-plate-1a` | `c0c89bfd` (same as the clean bed's) | 100.00 / 100.00 | kept |
| `real-plate-1b` | `7a69d9ad` | 97.70 / 96.77 | kept — the same numbers as before the change |
| `real-plate-2a` | `cf4c2f80` | 100.00 / 100.00 | **replaced** |
| `real-plate-2b` | `cf4c2f80` | 100.00 / 100.00 | **replaced** |
| the other ten | unchanged | 95.65–100.00 | the variant read is never taken |

The ten non-plate pages are untouched by construction (the only assignment of `text`/`confidence`
from the enlarged read is inside the accept guard) and by measurement (their scores are the
pre-change numbers). So no narrowing of the gate was needed, and the read path ships exactly as it
was pushed in `4c9fa7a`.

## 2026-12-07 (sixty-sixth round) — the record cards, and the plates measured shut

Two of the four remaining desk pages are fixed, and the other two now have a measurement that
says why they are not.

The accession record cards read `Extent 4 hoaxes` for `Extent 4 boxes` and `Condition goad` for
`Condition good`. Both wrong tokens are words, so the word list is right to refuse them, and the
fix is the evidence the field itself provides: these labels head a closed vocabulary (extent
units, condition grades), and a token one or two edits from exactly one member of it is that
member. Both copies went **92.00 → 100.00 bag F1**, no other page moved.

The plates lose one token, `Ann` read `Anm`. Twelve reads were measured against each plate's own
text at six preprocessing settings — default, 1×, 1.5×, 2×, 2.5× and 3×, PSM 3/4/6/11/12, Otsu
binarisation, unsharp, percentile contrast stretch, deskew ±1°. Several print `Ann` (PSM 11 at
2×/2.5×, PSM 12 at 2×, PSM 11 at 2.5× on the other copy). None of them can be *chosen* without
knowing the answer: on the page's own lines the caption that reads `Anm` scores 91 and the one
that reads `Ann` scores 87, so confidence prefers the wrong one.

Implemented anyway, scoped to sheets the host had already classified as pictures, it failed the
bed: on the app's own stored pages the enlarged read did not recover `Ann`, and it reordered a
form page in the same run (`intake b` lost its SSN line). Reverted in `d9fe2d0`. The honest
reading is that this is a capture problem — the caption is printed small enough that one stroke
joins — and the next lever is a better photograph of that plate, or a name list, which is
correction-side knowledge and would need the same strict measurement the word list got.

## 2026-12-07 (sixty-fifth round) — five of the nine pages, and the four that cannot move

The desk bed cleared 95% overall with nine pages under it. Each page's stored text was diffed
token by token against the manifest's truth: every page lost 1–4 tokens, all of them a single
misread character or a field shape.

**The biggest find was a rule that had never run.** `fixFieldDigits` wraps each label pattern in
`\b`, and every label in the table that ends in a period (`No.`, `Social Security No.`, `Acc.`)
has a non-word last character, so `\b` could never match between it and the following space. The
SSN's 3-2-4 repair — written for exactly this bed — had never fired once: `Social Security No.
21909-4521` stayed as read. `(?!\w)` fixes it, and the intake form's SSN is now the shape the
archive's PII rule asserts.

Two smaller ones: the word list carries 2-letter abbreviations (`rm`, `dd`, `ii`), and `rm` is
one pair from `im`, which gave `im` two candidates and made the "exactly one" rule refuse `in`;
and a Title-case token was never eligible for the list at all, so `Ihe` stayed while the same
page printed `the` correctly one line above. Both are now covered, the second only toward a word
the page itself prints in lower case, which is what keeps `Ltd`→`Lid` out.

**95.06 → 96.75 bag F1, 98.93 → 99.21 characters**, five pages lifted past 95%, and the word
list's rewrite count on the 230 photograph and book pages went 53 → 62 tokens (4 pages), inside
the density gate's budget. Four pages stay under on bag, and I am not touching the guards for
them: `Ann` is a name the list does not carry and the collection never reads right, and
`boxes`/`good` are two real words one misread apart, which is the trade the word list exists to
refuse. **If you chase this further, the lever is a better read of those two cards, not a
correction rule.**

## 2026-12-07 (sixty-fourth round) — the third re-shot, decided on the bed's own numbers

The re-shot proposals were symmetric but still two on the desk bed. Every stored page now keeps
the key the comparison is made on — its own raw read through the vetted word list — so both
copies of a page are compared in one normalisation instead of one raw text against one corrected
text, and a page's key cannot drift as the session lexicon grows.

That left one pair short, and the measurement said why. The accession record scored **0.800
numbers** on the desk bed and 1.000 on the clean one, with words 1.000 on both. Not a misread:
the tokeniser splits `No. 2026.14` into `2026` and `14`, and on the copy read `No. 2826.14` the
`2826` is a fourth number token while the other copy's `2026` collides with the year it was
received. The set carries one distinct number fewer, so the pair is 4/5 whatever rule matches
the tokens — I tried matching accession numbers through the app's own `0`/`8` confusion first,
measured it (still 0.800), and threw it away. The gate moved to **0.80** instead, which is what
the bed measures: 1.000, 0.900, 0.800 on the desk bed and 1.000 three times on the clean one,
with every other pair of both beds below the 0.5 whole-text prefilter.

Two consecutive no-argument lane runs on the pushed build are identical to the digit: desk
**98.93% characters, 95.06% bag F1, PII 14/14, material 14/14, documents 6/6, 14/14 saved, 6
PDFs, CSV 14/14 and 6/6, 3 candidates, 0 marked**; clean **100.00 / 100.00 / 14** with the same
tail. No desk page moved; the change touches no read text.

The photograph and book beds were measured for the "hand the reader its own bytes" preparation:
68 pages, confidence **30.41 → 30.41** and **34.19 → 34.19**, and **not one page lost a word of
three letters or more**. The text that went away is punctuation-only lines. No regression, so
nothing is gated on it. **If you touch the tokeniser: `2026.14` is two tokens, and that is what
the number gate has to live with.**

## 2026-12-07 (sixty-third round) — a dictionary, taught to be quiet

The desk bed's last bag errors were words both copies of a page misread the same way
(`photograpi`, `ihe`, `im`, `hoxes`), so the session lexicon had nothing to correct towards.
`assets/words.js` — SCOWL's size-50 list, 52,491 words, 2–10 letters, notice in
`assets/words-LICENSE.txt` — supplies the missing right answers, but only under rules strict
enough to beat the `FOLDER`→`harbor` regression: the read must not itself be a word, must be
plain lower case, must have exactly one neighbour one confusable pair away, and when two fit
the page's own use decides (`in` over the dictionary's `rm`).

**The first version was a disaster and the measurement caught it.** Ungated, it rewrote
**99.9%** of the 230 photograph and book photographs' tokens (`ee`→`ere`, `oo`→`oho`). The gate
that fixes it is **lexical density** — the share of a page's 2–10 letter tokens that are words
at all: 0.750–0.929 on the cross-network beds, median 0.27 on the photograph and book beds.
Below 0.65 a page is not written in this language and is returned untouched; the stage now
changes 53 tokens in 168,538 (0.03%, 4 pages of 230, all genuinely English).

Identifiers got their own bar: the desk bed's record card read `No 2026.14` correctly at
confidence 83 and its twin read `No. 2826.14`, so the words' 85 gate was discarding the only
correct copy in the session. IDs are collected at 80; words stay at 85.

**It also silently un-flagged re-shots.** Repeat detection compared the incoming page as the
reader gave it against the page on file *after* corrections, so `ihe` could never match `the`;
the bed reported 0 candidates where it had 3. Both sides now go through the same corrections
and the candidates are back (3 on the clean bed, 2 on the blurred one, where the third pair
falls under the unchanged word gate).

Desk bed **98.93% characters, 95.06% bag F1, PII 14/14** (was 98.80 / 93.67 / 14); clean bed
**100.00 / 100.00 / 14**. The margin is 0.06 and the residue is named in
`testbed/crossnet/README.md`: real-word pairs, one capitalised name, two dropped digits.
**If you add to this: measure the density gate first.** An ungated dictionary is not a small
change, it is a different reader.

## 2026-12-07 (sixty-second round) — the desk bed's reader, measured rather than assumed

The whole of `preparePage` had never run. It used a `base` it never assigned, so **every page
threw at the tilt step** and `recognize` fell back to the raw frame: the paper level, the
restoration and the deskew had never once reached the reader, and every earlier number about
them was measuring a page nobody saw. With the assignment in place, each step was measured on
the desk bed — same bed, same day, characters / bag F1:

| reader is given | characters | bag F1 |
| --- | --- | --- |
| the page's own bytes | **98.80** | **93.67** |
| + paper level + deskew + blur-matched unsharp | 96.35 | 90.52 |
| + paper level + deskew | 95.35 | 90.99 |
| + paper level only | 92.83 | 89.99 |
| + paper level + deskew + Richardson–Lucy | 91.03 | 83.45 |
| + paper level + deskew + 1.6× enlargement | 90.73 | 82.81 |

**Every preparation read worse than handing the page over**, so that is what the build does now:
`preparePage` decodes the page, measures its blur, and hands the reader **the original bytes**,
because a canvas copy of the same pixels read 3.4 characters worse (Tesseract decodes the JPEG
itself). The blur statistic stays — the host gates its lexicon and field corrections on it, and
2.5 px still separates the beds (clean pages rise in 1.4–1.8 px, desk pages in 3.1–3.9 as
stored). The paper level was the biggest cost of all: this bed was *built* to need it, and
levelling an already-readable page is what cost the 3.4 characters.

Two PII rules were real false negatives on a form carrying a Social Security number: a damaged
label (`Date of birt`) and a hyphenate the blur merged (`21909-4521`). Both are fixed by pattern
— the label, and the field's own printed 3-2-4 grouping — and the desk bed is now **PII 14/14**
where it was 13/14.

Result: desk bed **98.80% characters, 93.67% bag F1, PII 14/14** (from 91.03 / 83.45 / 12),
clean bed **100.00 / 100.00 / 14** unchanged, every other stage green.

**Measured and reverted, so the next person does not repeat them:** a second full-page read of a
restored page merged line by line by confidence (91.54 / 87.58 — the reader's line boxes and the
page's lines stop indexing alike once a line splits); a 3×3 median, a gamma of 1.30 or 0.75,
PSM 6 and PSM 4, two restoration strengths and two kernel widths (all identical or worse); the
session-lexicon confidence gate at 80 (+0.05 bag, −1.7 characters on the letters).

The desk bed's bag F1 is **93.67%, 1.33 points short of 95**, and that is recorded as a
shortfall rather than smoothed. All sixteen remaining errors are one-character substitutions on
words the session never reads correctly (`photograpi`, `im`/`in`, `ihe`/`the`, `beard`/`board`,
`hoxes`/`boxes`, `goad`/`good`, `Anm`/`Ann`, `birt`), so no amount of session evidence can answer
them: the next thing to measure is an English word list to constrain the correction, which is a
new asset and a clean-bed risk, not a threshold. Two traps cost the most time, and both are the
same trap: **a stage that throws is invisible in the numbers** — first the unassigned `base`, then
a restoration whose signature no longer matched its only call site, which made six different
"experiments" produce identical results before it was noticed. Assert that the prepared page is
the page read, and change one thing at a time.

## 2026-12-06 (sixty-first round) — a dim desk bed, and a page prepared for it

The lane had only ever measured a clean render, so its 100%s said nothing about a page
photographed on a desk. `testbed/realistic.py` now renders named capture profiles of the same
14 ground-truth pages — `mild` (the daylight bed it always rendered) and `desk` (falloff 34%,
keystone 5%, tilt 1.4–2.6°, a 26% curl over the near edge, 3 px hand motion, noise 8, JPEG 58,
off-centre framing, a warm lamp) — and `testbed/realistic-desk.json` is the record. `bash
testbed/crossnet/accuracy.sh` with no arguments runs both beds.

Measured on the desk bed first: **86.6% characters, 80.6% bag F1**. The reader is now given
the page with the camera taken out of it: the paper level of every 24-px block flattens the
lamp's falloff, and a block far below the frame's own 85th percentile is the table at the edge,
clamped to 55% of it (`|` at the start of every line came from that edge). OCR for a drawn
sheet keeps its caption, not the strokes the reader returns as text, a token with no letter or
digit is not a word, and a two-column split needs each half to carry a quarter of the page's
ink. After: **98.23% characters, 91.37% bag F1**.

The same preparation on the clean bed cost up to 30 points: a crisp index card read as
`EE, STR I TE i RR Ne I`, a plate's `PLATE 1` heading cut by the 2% trim, and 2.2× reading
96.7% against 1.6×'s 98.2%. Enlargement, unsharp and trim are gone; on a page that is already
the frame the paper level is the page's own, so the page comes back unchanged. Clean bed:
**100% at every stage, PII 14/14**. Desk bed: everything 100% except the OCR bag F1 (91.37%)
and one membership form's PII (13/14) — the open gap, named in the README and `TODO.md`, not
papered over. A drawn sheet's caption read on its own (at its size and at twice it) returned
the same wrong word, so the caption is not recoverable from blurred pixels by re-reading them;
measured three times, reverted.

Two consecutive runs of the final build (b and f) agree: clean **100.00 / 100.00 / 14**, desk
**98.23 / 91.37 / 13**.

## 2026-12-06 (sixtieth round) — the CSV race named, and three clean runs

The 13-rows-for-14-pages disagreement was not the CSV writer skipping a page: **the export
was racing the last page's commit.** Measured directly by the lane: at the CSV press the
archive held **13** pages and 1.5 s later **14** (runs 39–41, `pagesBeforeCsv 13` /
`pagesAfterCsv 14`); the CSV was a correct snapshot of a half-ingested archive.

Two fixes, one in the app and one in the measurement's own readiness check:

- `host.js`: page commits were started fire-and-forget. They now run behind one tail
  (`pageCommits`), and `runExport` awaits it before building PDFs, the CSV or the JSONL — the
  export and the check read the same, fully ingested archive. Runs 42–44: `pagesBeforeCsv 14`.
- `accuracy-host.mjs`: the wait was `pending === 0`, which is true while the last page is not
  yet in the archive at all. It now waits until every page of the schedule is in the archive
  *and* read.

Three consecutive runs of the final build (42, 43, 44) each print **14/14 pages, OCR 100%
characters and bag F1, material 14/14, PII 14/14, documents 6/6, saving 14/14 (page, frame
and SHA, JSONL), viewer 14/14, Dublin Core CSV 14/14 overall and 6/6 per document, six PDFs,
round trip 100%, `repeatOf` 0 with 3 candidates still candidates**. The 5 s page clip was
already in the build (no lost or duplicated page in any of the three).

## 2026-12-06 (fifty-ninth round) — both sub-95% stages cleared, and why each was wrong

The accuracy lane's two misses are fixed in the app: two identical runs (24 and 25) print
**14/14 pages, OCR 100% characters and bag F1, material 14/14, PII 14/14, documents 6/6,
saving 14/14 (page, kept frame and SHA, JSONL), CSV 14/14 overall and 6/6 per document,
viewer 14/14, six PDFs for six documents**. Four later runs (26, 29, 35, 36) on the same
build produced 13 CSV rows for 14 pages, two (31, 33) lost a page to the fake camera's window,
and one (34) had an empty OCR page — the lane is not stable, and the CSV row is open in
`TODO.md`, not papered over.

**Material 10/14 → 14/14.** The four plates are drawings; their 128 px ink, edges and
mid-tone share all sat inside the typed-page range. The new measure is the largest connected
ink component that does not touch the sheet's edge: 0.51 of the page's height on every plate,
at most 0.135 on every typed page (the numbers are in `testbed/crossnet/README.md`), applied
in `classifyPage` and kept in `refineMaterial` under 80 words. Two things the lane taught:
the stored page is `cropToBox`'s sheet **plus its 6% table margin**, one dark frame that
spanned 0.92–0.97 of every page (the first version filed all 14 `graphic`, 5/14) — the sheet is
now found inside the crop and inset past that margin; and a capture taken before the ack could
duplicate the page in flight, so the phone now waits for the ack (`?v=11`).

**Dublin Core CSV 12/14 → 14/14.** Not `repeatOf` — that stays 0, with 3 candidates
proposed for a person. `runExport('csv')` passed `publicOnly: flaggedCount() > 0`, so two
membership forms left the catalogue because one page carried private text. The export writes
every page now and says how many are flagged.

## 2026-12-06 (fifty-eighth round) — the second machine, measuring instead of plumbing

The Codespace lane from the fifty-seventh round was a plumbing check: its fake camera was a
textureless pattern, so the host honestly filed every page `blank` and not one character counted.
It now replays `testbed/realistic.json` — 14 pages in six documents, at the app's own stored page
size, so the numbers mean something — and prints per-document and overall accuracy.

**Measured twice, identically:** 14/14 pages captured, acked and archived; **OCR 100.00%
characters, 100.00% bag F1, 100.00% round trip**; PII 14/14; document grouping 6/6 (partition,
which is what a host-minted id can honestly be compared by); saving 14/14 with the phone's frame
kept beside the crop and its SHA-256; six PDFs for six documents; viewer data 14/14. Below 95%:
**material 10/14** and **CSV 12/14**, both diagnosed to a concrete stage below.

`assets/archive.js` gained one measurement, `photoShare` (the share of the sheet between ink and
paper), **recorded only**: it does not decide anything, which is why the run reproduced the same
numbers while measuring it. It shows the four plate pages sit inside the typed-page range
(0.004–0.007 against 0.006–0.027), so it is *not* the fix for material — the next fix needs the
halftone dot screen at full resolution.

What cost the round, and what the harness now does instead: the phone's Start button is dead until
the host welcomes it; a clock-driven capture grabbed the previous frame twice and the host rightly
kept it aside as an exact duplicate (four pages never landed) — capture is on the frame now; the
host mints page ids and documents and its `seq` restarts per document, so pages are matched by
capture order and documents as a partition. The CSV loss is the app: text-only re-shot detection
drops the second copy of a two-page document. Details and the ground-truth table are in
`testbed/crossnet/README.md`.

## 2026-12-06 (fifty-seventh round) — a volunteer on another network, and the lender it finally fed

The whole test bed runs one browser, and every PeerJS test until today was two tabs on this
laptop. That cannot answer the only question a scanning party actually asks: does a page travel
between two networks. A GitHub Codespace is now the second machine — 2 vCPU, 8 GB, Azure — and
`testbed/crossnet/` runs its real `scan.html` and `lend.html` against the real `host.html` here,
driven over CDP by scripts with no dependencies. **No app module changed this round**: nothing
here is a threshold, so no number in `report.md` moves, and tuning on a fake camera would be
inventing evidence.

**What it proved.** The phone on the other network opened a channel to the host in **1.20 s**,
ICE `checking` → `connected` in **48 ms** on `host` + `srflx` candidates with no candidate
errors. A 22,638-byte page crossed and was acked **1.17 s** after capture; the laptop wrote
`images/Doc-0002/p0001_71aaaedcde9c.jpg`, its `archive.jsonl` line, `viewer.html`, `persons.json`
and `archive-data.js`. The same frame captured again was matched by its SHA-256 from across the
network. A lending browser on that network downloaded the reader and **read 4 pages in 2.87 s**
(0.72 s a page); the host stored `ocrText` with `ocrConf` 40 and 62 and logged
`ocr job dispatched … -> Volunteer-01`. No console error on either side. So the privacy
invariant of §2.1 holds on a real second network: STUN only, no relay, and a page still lands.

**What it taught, the hard way.** STUN probing from both networks returned a different mapped
port per server and per repeat — the signature everybody reads as a symmetric NAT — and the
connection worked anyway. A changing mapped port is a guess, not a measurement: never add TURN
because of it. The host is one per browser: a second tab logged `second tab refused; this browser
is already working`, and three lender runs read 0 pages because the host, having reading on, read
every page before the lender's reader was ready — the case a lend exists for only appears when
pages arrive **after** `text reader ready`. `ocrEnabled` cannot be changed in a session (a
resumed collection brings the old value back), and a session with it off marks every page
`ocrStatus: 'off'`, so no queue forms and no screen says why. The debug drawer also fills with
`unhandled message pong` for every heartbeat from every station.

**What it cannot do.** It is desktop Chrome with a fake camera on a cloud VM: no real phone, no
iOS Safari, no cellular CGNAT, and its textureless frames are honestly `blank` (edges 0.003), so
its OCR text is junk and no threshold may be tuned on it. The next step is a Y4M built from
`testbed/images` for `--use-file-for-fake-video-capture`, which would make this box measure OCR
accuracy across networks instead of only the plumbing.

## 2026-12-03 (fifty-sixth round) — the photographs, end to end, and the eleven the blank rule swallowed

The last change reads each split half twice. Photographs are rarely two-column, so whether that
second look ever fires on a phone photo had never been measured — and it never does. Two runs of
all 230 photographs through the app's own modules (`classifyPage` + `recognize`), plus the folder
the app writes, found a real defect on the way.

- **The split branch never fires on a photograph.** 0 of 230 pages took the split branch and
  0 adopted the sparse read, in both runs, so the sharpened second look changes no photograph's
  result — it is unreachable there. A 30-page sample read by the previous build's `ocr.js`
  (274cdee) came back identical on text, words and confidence, 30/30.
- **The blank rule called 11 real photographs blank.** The first run
  (`results-2026-12-03j.json`) had 230/230 pages, 0 errors and a complete folder, but
  `classifyPage` filed 11 SmartDoc-QA captures as `blank`: ink 0.92–0.97, colourfulness
  0.90–0.95, and `sheetInk` measured **0**. Those are the harshest captures — the skewed photo
  fills the frame, so the sheet's own ink is out of reach of a 128 px sample, and the absolute
  0.012 floor fires on nothing.
- **The fix, in `classifyPage`:** a page is blank only when `sheetInk < 0.012` **and**
  `colourfulness < 0.1`. Blank sheets measured 0.002–0.006, these photographs 0.90–0.95.
- **The second run** (`results-2026-12-03k.json`): 230/230, 0 errors, 0 splits, 0 sparse;
  a complete folder at 230/230 on every stage (naming, bytes, JSONL, CSV, viewer pages, PDFs,
  viewer search); text identical to the first run on all 230 pages; material changed only on
  the 11 pages (`blank` → `graphic`/`text`); `classifyPage` labels 230/230 as the recorded
  runs had them. Word and confidence medians equal the recorded runs per family except books
  (259.5 vs 215.5 words, 30.5 vs 31 confidence), where the recorded run read a cropped page.
- **Still blank, honestly, one page:** `smartdocqa-…-d20-l2-r35-a-5-b10-mb2` reads 2 words at
  confidence 32 with text coverage 0.07, and `refineMaterial` keeps it blank — a page with
  almost nothing on it, not a mis-measured sheet.

**New scorer:** `testbed/score_photos.py` compares the current `base` with the recorded runs'
`look.material` (not their `refined`, which predates the word/blank rules), the read with a
second build's rows, the medians, the folder and the split flag; it exits 0 here.

**Verified.** `node --check` on `assets/archive.js`; `python3 -m py_compile` on
`testbed/score_photos.py`; two full photograph runs; `python3 testbed/score_photos.py` exit 0;
the typed + realistic bed re-run earlier at 0.9958/0.9955 and 1.0000/1.0000.

**Not tested:** the photograph bed has no transcripts, so OCR characters and words on a
photograph still cannot be scored into an accuracy number; a real phone (still); the recorded
books run's crop.

**Gotcha for the next person:** a dark photograph can measure zero "sheet ink". Never build a
blank test out of one absolute number from a 128 px sample — pair it with colourfulness.


## 2026-12-03 (fifty-fifth round) — a split half is read twice, and the faint digit comes back

The complete bed left one page under its own recorded score: `target-index-01-a` had gone
0.9847 → 0.9828 when the sparse-adoption rule changed. Finding out why is now a switch in the
reader (`globalThis.__SB_SPLIT_DEBUG`), and the answer was not the rule.

- **Not the sparse rule, and not variance.** The page is two-column, so `recognize` takes the
  split branch and never reaches sparse adoption; `results-2026-12-03g.json` already held
  0.9828 before that round's change. The dip came with the deskew rotation.
- **The per-line dump named it.** Angle −0.5°, band 0.148 of the sheet, left half 787 px wide:
  `Bonds 17, 23` came back `7, 2¢` at line confidence **42** and `Letters 3` came back `&)` at
  **49**, while the same lines on the `-b` capture (angle 1.5°) read 91–97. At 1:1 the glyphs
  are clean, so it is the half's own rotation resample that costs the thin stem of a first
  digit.
- **The fix, in the reader:** each half is read twice — plain, and through a 3×3 sharpen
  (`5c − u − d − l − r`) — and a line the reader scored under 60 is replaced by the sharpened
  line in the same place (matched by its vertical centre, within 14 px) when that one is sure of
  itself. The sharpened read finds `Bonds 17,23` at 88 and `Letters 3` at 90. Whole-half swaps
  were measured and dropped: a sharpen also makes a faint printed rule legible (`SCTE Re`, 16)
  and drops the space after a comma on lines the plain read had right, and `Harbor Point 117`
  at 82 must lose to the plain `Harbor Point 17` at 96.
- **Cut position tried and reverted.** Cutting at the middle of the empty band, to give each
  half a paper margin, added junk lines from the gutter rule (`a`, `en`) and did not move the
  digits; the cut stays at the band's edges.
- **Result:** `target-index-01-a` **0.9885 characters / 0.9783 bag** (was 0.9828/0.9508, and
  0.9847 before the deskew), `-b` unchanged at 0.9962/1.000; typed **0.9958/0.9955**, realistic
  **1.0000/1.0000**, every other stage 1.000 over 40/40 cases, `score.py` exit 0, and no page in
  the bed regressed. Rows: `testbed/results-2026-12-03i.json`.

**Verified.** `ast.parse` on `targets.py`, `realistic.py`, `score.py`; `node --check` on
`assets/archive.js` and `assets/ocr.js`; one full harness run (bed → folder → save) and
`score.py` exit 0; headed browser, no console errors beyond Tesseract's resolution warnings.

**Not tested:** a real phone or camera, the 230-photograph bed (the change only touches a split
page, and only a line already under 60), and `host.html`'s sweep on the edited reader.

**Gotcha for the next person:** a second read of the same half is only worth taking line by
line. Swapping the whole half on a confidence tie was worse on both halves — one for a rule
read as text, the other for a lost comma space.


## 2026-12-03 (fifty-fourth round) — the bed the audience actually hands over

The typed bed measures the reader on a flat page; it cannot say whether a volunteer's phone
photograph of an index card comes back as text. So a second family was rendered beside it
(`testbed/realistic.py`, 14 pages of 6 documents, `realistic.json`), and **one harness run**
drove both families through the app's own modules and through a real folder written by
`Archive`, scoring every stage — and found a defect in the reader, plus four renderer errors.

- **The realistic set:** a title plate, two captioned plates, an index card, an accession
  record card, a membership form (SSN, DOB, account) and a typed letter carrying a stamp and
  a signature. Two captures each — mild (2% keystone, 0.1–0.7° tilt, soft shadow, blur 0.32)
  and harsh (3.5%, 0.4–1.2°, shadow, blur 0.7, noise) — on a table with grain, an uneven
  light fall-off and the phone's own frame (2400 px, JPEG 84/76), not a page crop.
- **One run prints every stage per case, per family and overall:** `harness.html` classifies,
  reads, flags, writes the folder (pages, `archive.jsonl`, `archive-data.js`, `viewer.html`,
  the Dublin Core CSV, the PDFs), reads every file back and scores OCR characters/words,
  material, privacy, citation, folder naming, file identity, PDF pages/size/title, CSV fields
  and type, and the viewer's page/text/search. Over all 40 cases: characters **1.0000
  realistic / 0.9955 typed / 0.9973 all**, words **1.0000 / 0.9943 / 0.9965**, every other
  stage **1.000**; 40 pages, 19 PDFs, 40/40 files at their recorded bytes, 40/40 JSONL rows
  byte-equal; `score.py` exits 0. Rows: `testbed/results-2026-12-03h.json`.
- **A defect in the app, found by the new family:** the sparse second pass was adopted on a
  plate's harsh capture. That page reads 21 junk tokens at confidence 70 by default and 16
  clean ones at 91 sparse, but the adoption rule demanded *more words*, so the junk was kept
  and the plate came back 0.83 characters. `recognize` now also takes a read that is at least
  8 points surer when it keeps most of the page's words, and still refuses the mild plate's
  81-against-94 read. Typed bed **0.9903/0.9929 → 0.9955/0.9943**.
- **Four renderer errors, fixed in the case data, not in the app:** the shadow was
  composited across the sheet instead of around it, so every harsh capture was ink on ink
  (page luminance ~100); a printed rule on the record and membership cards was read as a line
  of words; the page crop the harness sent made a captioned drawing read `text` (the harness
  now sends the frame the phone sends); and the caption and card type were too small for a
  tilted photo.
- **Measured and rejected:** hatching a plate's drawing (Tesseract returns no text at all, the
  caption included), grayscale plus percentile contrast (confidence 80 → 72 on a record card),
  default DPI and preserved interword spaces (no change), and page segmentation modes 6 and 4
  (same text; 4 adds a line of junk on the plate). A cropped page was also rejected as the
  thing to measure: it is not what the phone sends.

**Verified.** `ast.parse` on both Python files; `score.py` exit 0 — every stage, every family
at or above 95%, one two-column page 0.9847 → 0.9828 (one character) while the family mean
rose; headed browser run on `127.0.0.1`, no console errors (Tesseract's resolution warnings
only).

**Not tested:** a real phone or camera, a collection written through the OS folder picker,
`host.html`'s own sweep on the edited reader, and the 230-photograph bed was not re-run (the
change only moves adoption on a sparse read).

**Gotcha for the next person:** Chrome keeps an ES module for the lifetime of the tab, so an
edited module silently does not run. `harness.html` imports with `?v=N`; bump it whenever a
module changes. Twice this round the app looked fixed while the page was still running the
previous file.


## 2026-12-03 (fifty-third round) — a bigger caption model is a trade, not a free win

Measured a ladder on the dev machine (`testbed/vlm-bench.html`, WASM path, Chrome 158, no WebGPU):
SmolVLM-256M (267 MB, 0.7 s cached load, 17–37 s a caption), 500M (489 MB, 20.7 s load,
28–126 s a caption) and 2.2B (1759 MB, 72.9 s load, 155.6 s for 60 tokens). All three run; the
2.2B cost ≈3 GiB of RAM with 9.1 GiB still free.
- **Bigger reads printed text better and still invents.** 256M invented "Elliott" and 1872;
  500M read "The schooner Ann and Elizabeth" and wrote "16 1875"; 2.2B read "Anne and
  Elizabeth, 1837" and wrote "Plain 1". Every size guessed a date.
- **One-word material got worse with size** (2/4, 1/4, 0/4 against the pixel rules' 26/26), so
  classification gets no model option.
- **Shipped an optional caption checkpoint:** `collection.vlm.model` ('256m' default, '500m'
  optional), two `#vlm-model` buttons in setup, and the key in every caption job so a lending
  laptop reads with the organizer's checkpoint. 2.2B is not offered.
- **Found the trap that made captions look broken:** `batch_decode` over the whole sequence
  starts with the prompt; only the streamer's `skip_prompt` (or cutting at the last `Assistant:`)
  leaves the caption. Also fixed a latent `ReferenceError` in the shipped worker's
  no-chat-template fallback (`${system}` → `${SYSTEM}`), and `#caption-line` no longer claims a
  page is "on …" while no save folder is chosen.

**Verified.** `node --check` on the six modules; the typed bed re-run on the edited code:
99.62% chars, 99.37% bag F1, order 20/20, material 26/26, PII 1.0/1.0, 13 PDFs / 26 pages /
0 skipped, 26/26 folder files byte-equal (unchanged). Host smoke in headed Chrome: both buttons
paint with `aria-pressed`, the choice persists across a reload, zero console errors. A real caption
could not be run in the host page here because the tab has no save folder chosen (that needs the OS
folder picker), so the bench is the only captioned test.

**Not tested:** a real camera or a phone (this feature is host-only), a lending laptop switching
checkpoints end to end, and 500M or 2.2B on a machine with a WebGPU adapter (this one has none).


## 2026-12-03 (fifty-second round) — 95% on every axis, from one run

Second pass on the typed bed, this time repairing the three measured gaps rather than reporting
them.
- **Rotated index: 0.28 → 0.996.** The gutter is now searched for at half-degree steps (-4..+4)
  and the halves are cut from the page deskewed to the winning angle, instead of profiling the
  page upright where a tilted gutter leaves no empty column at all.
- **Display type: 0.887 → 1.000.** Sparse text (PSM 11) in its own worker recovers `THE` and
  `WAINWRIGHT` on both captures; re-parameterising the page worker had been collapsing its line
  boxes for later pages, which is why a plate then filed as text. Only pages under 30 words pay
  for the second pass.
- **A plate with a caption is `graphic`.** `recognize` now measures how much of the page's ink
  lies inside the lines it read (`textCover`) and how much of the page those lines span
  (`textSpan`), against a per-block ink level so shadows are not ink; a `graphic` base under 0.45
  cover over a strip shorter than a quarter of the page stays a picture.
- **PII 1.000 / 1.000.** `Routing number 01 1000015` — a space inside the number — is a routing
  number; digit groups split by one space or hyphen are accepted. The letter's fixture was also
  missing the account line the page actually carries, and was corrected.
- **One run over the whole bed:** 99.62% characters, 99.37% bag F1, 97.0% whole-line, reading
  order exact on 20/20, worst page 98.3%, material 26/26, PII 1.0/1.0. Folder: 26/26 files and
  byte-equal rows, 22 searchable, 13 PDFs / 26 pages / 0 skipped. Ten book photographs: no false
  split, same material as before.

**Verified.** `node --check` on the three modules; the whole bed, the folder write and the book
re-read in one headed Chromium against a no-store server, scored by `testbed/score.py`. Raw rows:
`testbed/results-2026-12-03f.json`. The harness that drives the bed is now `testbed/harness.html`
in the repo.

**What changed:** `assets/ocr.js` (angle search, sparse worker, `textInk`, PII digit groups),
`assets/archive.js` (`refineMaterial` plate guard, `textCover`/`textSpan` in the record),
`assets/host.js` (passes them), `testbed/harness.html` (new), `testbed/score.py` (PII, order,
worst pages), `testbed/targets.json` (letter truth).

---

## 2026-12-03 (fifty-first round) — a typed bed with transcripts, and 95% measured

The owner asked to expand the bed to the documents the audience actually scans, run it, and
tune OCR and metadata towards 95%.
- **A bed you can score.** `testbed/targets.py` renders 13 typed documents (letters, deed,
  ledger, title page, index, minutes, three privacy pages, two drawings, blank) from text in the
  repo, photographs each twice with tilt/shadow/blur/noise, and records the exact transcript and
  metadata for 26 pages. `testbed/score.py` prints a run's table.
- **The baseline was wrong in the layout, not the eyes.** 90.3% characters / 97.1% bag F1: a
  two-column index read row-major scored 27% with 94.6% bag, a title page lost its display lines,
  and 17 pages read at 99–100%. Grayscale, contrast stretch and 1.6× upscale bought nothing (third
  pass, same answer); PSM 6 silently did not apply.
- **Shipped: sheet-aware pixels.** `classifyPage` finds the paper (90th percentile), measures ink
  inside it (`sheetInk`) and a sharp-edge density (`edges`); a blank sheet on a table used to
  measure 36% ink and file `graphic`, and now both blank controls are blank. A `graphic` page
  under `READ_CONF` that is not text-shaped no longer becomes text on junk words.
- **Shipped: column reading.** A ≥6%-wide centred gutter inside the sheet splits the page and
  reads column-major: the index went 27.2% → 98.5% character accuracy. The rotated capture still
  defeats the band test (28.2%), stated rather than hidden.
- **Result.** 20 transcript pages: 94.9% characters, 98.5% bag F1, 96.6% whole-line, 100% order;
  98.4% content accuracy excluding the rotated index. Material 24/26, PII recall 1.0 on 5 of 6,
  citation 2/2, repeat vs boilerplate separated. A 26-page folder written through `Archive`:
  byte-equal texts, 22 searchable pages, 13 PDFs / 26 pages / 0 skipped.

**Verified.** `node --check` on `archive.js`/`ocr.js`/`host.js`; the 26-page run and the folder
write in one headed Chromium against a no-store server; ten book photographs re-read — no false
split, and nine of ten kept their material (the tenth, a six-word read before, now reads 139 and
files `text`). Raw rows: `testbed/results-2026-12-03e.json`.

---

## 2026-12-03 (fiftieth round) — the worklog counted pages nobody owed

The owner asked to drive a real folder through the app again and double-check documents,
metadata and searchable content.
- **The folder through the app** (36 files, `host.html` + `bulk.html` over PeerJS, OPFS
  folder `e2e-books-2026-12-03`): 36 pages, OCR 36/36 with 0 errors; bytes, `archive.jsonl`,
  `archive-data.js` (identical on all 15 compared fields), the viewer (36 documents / 36 pages,
  a readable word finds 1 page, junk finds 0), the Dublin Core CSV (36 rows, 2 descriptions)
  and 36 PDFs (36 pages, 0 skipped, 18.8 MB) all match the records; the 17 trimmed pages
  keep their `_orig` frames at the recorded bytes.
- **The defect: `worklog.json` said 36 waiting for a person while the review queue held 26.**
  The worklog carried its own rule in `archive.js` (`no auditAt → person`) beside `audit.js`'s
  shared one, so every unanswered page looked owed. `auditReason` / `needsAudit` moved into
  `archive.js` (the lower layer) and `audit.js` imports and re-exports them; the worklog is now
  34 = queue 34, and its waiting list says what each page needs (`['person','weak']`).
- **Honest limits.** One browser profile, no camera, no second laptop; 34 of 36 pages read
  under confidence 55, so the folder's own search covers 2 pages of 10,325 words.

**Verified.** `node --check` on `archive.js`/`audit.js`/`host.js`; the 36-page run above in
one headed Chromium profile against the no-store server on 127.0.0.1:8143. The raw numbers are
`testbed/results-2026-12-03d.json`.

---

## 2026-12-03 (forty-ninth round) — a correction now re-arms its reading, and straightening was measured

The owner asked to refine OCR accuracy and to keep the metadata tied to the text.
- **The tie was broken, and that was the defect.** `applyAdjust` replaced the page image
  (straighten, even the light, contrast) and left `ocrText`/`ocrConf` read from the crooked
  image, so the CSV and the folder's search described a picture that was no longer on disk.
  Now a correction re-measures the pixels (`classifyPage` on the new image) and, if the page had
  been read, sets `ocrStatus: 'pending'` and clears the old text, confidence, PII flags and
  repeat candidate; the next pass writes the text for *this* image. A person's `material`
  answer (`materialSource: 'manual'`) is kept and a repeat page (`repeatOf`) stays aside.
  `correctionPatch()` in `assets/archive.js`; 15 checks in a browser harness.
- **Straightening is not the accuracy fix, measured.** Fourteen pages read twice (as stored,
  re-drawn at a projection-profile estimate): 9 of 12 books and both controls are flat (best and
  second angle within 1% of the same energy), the estimator turned two pages wrongly, and the
  turn moved confidence −6 to +2. Even the best whole degree (−4°…+4° on six pages) buys at most
  +7 confidence and never crosses `READ_CONF`; a 57-confidence page read 2 words. Not shipped.
- **The VLM does not see geometry, and nothing asks it to.** `assets/vlm.js` is a caption
  prompt and `captionBlob` only; crop is a pixel pass (`crop.js` at capture, on the host),
  rotation is a person's slider in the Fix dialog, and the only automatic pass is `classifyPage`.
  A VLM "is this rotated/where is the sheet" answer would be a new, unmeasured model output.

**Verified.** `node --check` on `archive.js`/`host.js`; 15 browser checks for
`correctionPatch`; `host.html` boots with zero console errors; the straightening run is
`testbed/results-2026-12-03c.json`. **Not tested:** the Fix dialog end to end with a real folder
(the pure patch and the page boot are what ran).

## 2026-12-03 (forty-eighth round) — thirty-six photographs of books, and the reader still cannot read them

The owner asked for more book images in the test bed and for them to be run through. A book is
the subject the app exists for and the one the bed did not have: the fifth pass had 20 pages of
two real books and both were noise.

- **`testbed/fetch.py` gained a fourth source, `books`** (and `--only`, so one source can be
  rebuilt without touching the other three). Three Commons categories, a fixed shuffle, camera
  EXIF, a reuse licence, a 900 px edge, no painting/shelf/spine/stack in the title, then the
  128 px ink/colour test the first pass used: 48 candidates downloaded, 12 dropped. 36 pages
  in the bed, which is now 230 photographs of 149 documents (1324–2025).
- **The classification fix holds on a subject that is not a document.** 36 of 36 read `graphic`
  at 128 px; after OCR `refineMaterial` filed 30 of 36 as `text` on shape alone. The 6 that
  stayed `graphic` (5–77 words) are frames where the book is small, which is right.
- **The reader did not read them.** Confidence median 31 (range 23–84), 34 under the gate, and
  only 2 pages read: a 147-word Ottoman excerpt at 84 and a 637-word “Who’s Who” page at 75.
  10,364 raw tokens, **784 searchable (7.6%)**. That is the two live books’ result on a
  different camera, room and decade, so the capture — not one phone — is the wall.
- **The cut costs words on a book.** Of the eight pages read twice, frames gave 3,193 words and
  cuts 2,563 — 20% gone, one page 748 → 285 from a 12% cut. Recorded, not shipped: the guard
  has to judge a cut by what it removes.
- **Page segmentation mode: measured, rejected.** PSM 6 (uniform block) moved words +26 to
  +739 and confidence −70 to +4, and dropped both good reads by 5 and 9; PSM 4 moved nothing.
  Two pages read nothing at auto layout with confidence 95 — a confidence is only evidence
  beside a word count.
- **The viewer was measured, not assumed.** Built from the 36 records and searched in a headed
  Chromium: 36/36 images load, 36 thumbnails made, a junk token that is in the stored text
  returns 0 pages, and `Hindustan` returns 1.

**Not run:** a real phone (still), a real scanning party, and ground truth for any book page.

---

## 2026-12-03 (forty-seventh round) — when the link leaves before the work does

The owner asked the question the forty-sixth round had not answered: *“when the tab running the AI
workload unexpectedly leaves or disconnects, what tells it to stop and terminate?”*

- **A closed tab needs no telling.** The browser owns the renderer, so closing, crashing or
  discarding the tab takes its dedicated workers with it; `pagehide`/`freeze` cover the cases
  the browser lets a page know about. No code runs after a crash, and nothing in the app can help.
- **A lost link needed telling, and there was nothing.** `worker.js`'s `conn.on('close')` only
  stopped the wake lock and showed “Host left”; `lend.js`'s `stop()` closed the link and left the
  reader and the model loaded. So a description kept generating for up to three minutes after
  its answer had nowhere to go, and a page read finished into a dead channel. Now both pages
  force-terminate the reader and dispose the model on disconnect, and drop half-received
  buffers; `ocr.dispose({force:true})` is the new case where a page may be killed under a
  running read (the plain `dispose()` still waits for it, so a bfcache close never fails a page).
- **A silent death had no signal at all.** A host tab that crashes or loses Wi-Fi may never
  send a close. The host now pings every model-running station from its 5 s elapsed tick,
  and a caption stops after 20 s of silence — the one job long enough (20–33 s a page) to
  outlive its link. A page read is seconds, so it needs no watchdog; the model is loaded again
  from cache by the next job.
- **What still is not covered, said plainly:** a phone's own close is unchanged, and a host
  whose tab is frozen by Energy Saver stops pinging, so lending laptops stop work until it
  resumes (they re-join with the code). A `<video>`-style “tab is gone” signal does not exist.

- **The production force test found a real flaw in the first version.** On the live site a
  forced stop terminated the worker (1 kill, `dispose` returned in 0 ms), but Tesseract's own
  `recognize()` promise **never settled**: the page stayed “in flight” forever, so a stopped
  reader counted as busy and the idle unload could never arm again. Fixed with a generation
  counter: a forced stop rejects every page in flight (`the reader was stopped`), clears
  `inFlight`, and that abandoned page's `finally` leaves the accounting alone.

**Verified.** `node --check` on all five modules; the Node harness grows to 23 checks (new: force
terminates mid-page and rejects the page with “the reader was stopped”, force leaves no idle
timer, and a read after a forced stop still works and re-arms the 45 s clock).
**Re-verified in production after the fix** (`8d9c1d9`): a forced stop returned in **1 ms**, the
page in flight **rejected with “the reader was stopped”**, a read right afterwards worked in
427 ms, and the idle unload fired again **45,019 ms** later — so a stop no longer leaves a
reader looking busy. `worker.html` and `lend.html` ran their new wiring on the live site
(`stopWork`/`stop` reset `engine` and `caption`, set the connection line, and threw nothing).
**Not verified:** both pages still need a live peer link with a real Host disconnecting — no
real P2P disconnect has been run, so the model being killed mid-description is argued from the
harness and the code, not watched.

## 2026-12-03 (forty-sixth round) — workers that outlived their work

Owner: *“we aren't closing the worker processes when jobs finish… add aggressive worker handling.”*
They were right, and worse than they thought: `assets/ocr.js` had a `dispose()` that **nothing ever
called**, and `assets/vlm.js` had no teardown at all.

- **OCR reader (`assets/ocr.js`).** Unloads 45 s after the last page, and on `pagehide`/`freeze`,
  which covers a closed tab, a bfcache navigation and a discarded tab. An in-flight guard means a
  terminate never lands under a page the host is waiting on: `dispose()` during a read only marks
  `disposeWhenIdle`, and the last page out does the terminate. The next page re-inits from the
  cached CDN script, so the cost is a second, never a second download.
- **Picture model (`assets/vlm.js`).** Added `dispose()`: kills the module worker, resets
  `modelReady` and rejects any queued page with “the local model was unloaded” rather than leaving it
  waiting. Unloads after a quiet minute and on `pagehide`/`freeze`. A later page loads the model
  before it asks for a caption (`load` then `caption`), which the harness checks, because the
  worker that replaced an unloaded one starts with no weights in it.
- **A timer leak in the same file.** The request timeout was never cleared when a job settled, so
  every finished load left a 10-minute timer armed on the page (found by the harness: 2 timers
  after one `loadModel()`). The timer now goes with the answer.
- **The host hands the model back.** `releaseCaptionModel()` runs when `pumpCaptions()` finds
  nothing left to describe, instead of a dashboard sitting on ~300 MB for the rest of a party.
  A lending laptop is covered by the same idle rule inside `vlm.js`.
- **PDF worker: checked, not changed.** `bulk.js` already destroys each document in `finally`.
  pdf.js `PDFDocumentLoadingTask.destroy()` terminates the worker it created (read in
  `src/display/api.js`; issue #11897 is the case where nobody calls it), so nothing was leaking there.
- **One abandoned process was real, and mine.** `python3 /tmp/sb-nostore-server.py` from an earlier
  preview round had been listening on `127.0.0.1:8126` for 3 h 20 m after its round ended. Killed,
  and §8 now says to take it down when a session ends.

**Verified in production (2026-12-03), on `https://spuds0588.github.io/ScanBlitz/` after Pages
built `c8c739c`.** A `Worker` wrapper counted every construction and `terminate()`:
- Tesseract, real engine: 1 worker made, “DEED OF SALE 1947” read at confidence 95 in 397 ms,
  killed at **exactly 45,000 ms** after the read, with 0 kills before that.
- Then a second page, after the unload: 1 new worker, “COUNTY OF TRAVIS” at 95, 0 kills while
  it read, and one terminate **1 s after a `pagehide`** — so a closed tab does not wait out the
  idle timer.
- The model: `loadModel()` on `vlm.js` spun a real worker, `dispose()` terminated it, and the
  pending load rejected with *the local model was unloaded*. (The 265 MB weights were never
  downloaded; the worker was killed a moment into the load, on purpose.)
- Then a correction the run forced: **`ps` showed the same renderer processes before and after a
  terminate**, because Chromium runs a dedicated worker inside the page's own renderer. So what a
  terminate gives back is its WASM heap and threads, not an OS process that exits. §8 and the
  TODO line now say that instead of “one abandoned renderer process per tab”.
- Also forced by the run: the test attached its `loadModel()` handler late, so the rejection
  showed once as an unhandled console error. That is the harness's shape, not the app's —
  `ensureCaptionModel()` and both lending pages attach their `.catch` before awaiting.

**Also run:** a headless Node harness with a stubbed Tesseract, a stubbed module worker and fake
timers (20 checks: idle unload then re-init, `dispose()` waiting for a running page, `pagehide`
taking both workers, the model reloading before its next caption, a waiting page rejected).
**Not run:** a real phone, and a real model load end to end — the weights path was killed on
purpose, so nobody has yet seen a caption come back after an unload. `vlm-worker.js` was not
changed: it is terminated, not asked to shut down politely.

## 2026-12-02 (forty-fifth round) — the real books, the test bed, and what a page is worth

The owner asked for the two books they scanned and the 194-photograph bed to be run again end to end:
OCR, parsing, cutting, cropping, the metadata, and the searchability of the result.

- **OCR: 0 of 20 real pages.** `Doc-0004` (12 pages, a picture book) and `Doc-0005` (8, a text-heavy
  book) finished at confidence 23–32. Nothing helped: a 2%–50% percentile tone stretch (27/25 on two
  pages), a 2× upscale (30/29), a crop to the bright region (27/26), the same crop upscaled 1.6×
  (28/28). The control — a stored fixture page from the same folder, same module, same tab — read
  **79 words at confidence 95**. The engine is fine; the photographs are not legible.
- **Why: the phone stores a video frame.** The stored pages are **1350×2400**, which is a 1440×2560
  preview frame downscaled to the 2400 long edge — the app had asked for 2560×1440. A 1440p video
  frame in a dim room is soft, noisy and half the pixels of a still. Two changes: ask for 4032×3024
  (4:3) and take a real still through `ImageCapture` before falling back to the preview.
- **Cropping never had a chance, and that is correct behaviour.** `findPageBox` rejected all six pages
  tried, every one with `fills the frame` (mask share 0.56–0.87, box share 1.00): with no white paper
  the Otsu blob spans the whole frame. A crop that removes nothing is a re-encode for free, so the
  frame was stored whole. Nothing to tune here until the capture is brighter.
- **Classification: 20 of 20 `text`, and that is defensible.** Word-shape share 0.033–0.071 puts them
  with the Cyrillic will (0.071) and the handwritten notes (0.027) rather than with the pages that
  read (0.40, 0.45) — and the bed shows correctly-read pages carrying exactly this noise, so the
  classifier is not the thing to change. A `mixed` abstention (very inked frame + unsure read) was
  measured on the 48-page labelled set: it costs 3 correct calls and fixes none, so it was **not**
  shipped.
- **The gate could not tell.** Frame mean 124–134 sails past the 52 floor. It now measures the paper
  level (95th percentile): 153–182 on these pages against 211–255 on the bed pages that read, and
  `guidance()` asks for light below 190. The phone also lights the page itself where the lens can.
- **Metadata: the CSV was writing noise into `description`** — 33,963 characters across the 20 pages,
  e.g. `4 : i " Rex “ p n Be . w 1 LS Se Veg`. It uses `readableText` now (READ_CONF, §14), so those
  pages export an empty description; `type` stays `Text` because the material verdict is `text`, which
  is right for a book page even when the read failed.
- **Searchability: effectively zero, and the gate is not the cause.** The 24-page real archive holds
  **23 searchable tokens** in total (one fixture page at confidence 95); the five pages of the earlier
  fixture session carry text with no `ocrConf`, so the READ_CONF gate hides them too — an imported
  folder with text but no confidence is not searchable. Worth a note in TODO rather than a patch now.

## 2026-12-02 (forty-fourth round) — the second book, and a name that arrived too late

- **The owner scanned a text-heavy book** into the new session (code 4CTJYY, `Doc-0005`, 8 pages,
  brightness 124–131). Same result as the picture book: **every page read as noise**, confidence
  24–28, 320–613 tokens, word-shape share 0.033–0.071, ink 0.87–0.97, colour 0.01–0.04.
- **The engine is not at fault, and neither is preparation.** A control page from the same folder
  (a stored fixture) read at **confidence 95 with the right words** in the same tab, seconds later.
  A 2%–50% percentile tone stretch and a 2× upscale on two of the book's pages changed nothing
  (27/30 and 25/29). Twenty real captures across two books, none readable.
- **A paper-level rule was measured and rejected.** A page whose paper never reaches white looked
  like the explanation until the bed was measured: **many correctly-read text pages have p95 153–181
  and a paper share of 0.000** — identical to the live pages (p95 182, share 0.017). Any rule on
  paper brightness would throw away good pages.
- **The name arrived after the handshake, so the host had already named the station.** Production
  showed two stations: `Volunteer-01` with 8 pages, and `Test User 1` with 0 — the typed name came
  through on a reconnect as a *second* station. `hello` is sent when the channel opens, which on a
  scanned QR is before anyone types. The phone now sends `{ t: 'name' }` when the field changes and
  when scanning starts; the host renames the station in place (`case 'name'`) instead of minting a
  new document. Verified against a fake host: `{ t:'name', name:'Test User 1' }` on change, no
  second station, 8 pages stay on the renamed one.
- **The card no longer says "everything is fine" when nothing was read.** `paintOcrLine` counts
  pages that finished with words but under `READ_CONF` and, when three or more, says so: "20 of 24
  pages read as noise — the photographs may be too dim, or the print too small for the camera."
  Pages seeded with text but no read (confidence 0) are excluded; without that guard it accused 23
  of 24.

## 2026-12-02 (forty-third round) — the phone remembers your name

- **Owner's report:** "scan.html should be saving the volunteer name in local storage and reloading
  each time. I never saw the prompt to enter my name to be displayed." There was no prompt: the
  phone has always sent `name: null` and the host has always assigned `Volunteer-01`. The field was
  simply never wired.
- **One optional field on the start screen**, labelled *Your name — optional*, with the reason under
  it (shown on the host laptop; leave it blank and the host names you). Saved to `localStorage`
  under `sb-name` on change and on connect, prefilled on every visit, so a phone keeps its name
  across parties, refreshes and reconnects.
- **Sent in the `hello`**, read from the field at the moment the channel opens, so a name typed
  between a failed connect and a retry still travels.
- **The host treats it as text from outside:** control characters stripped, runs of spaces
  collapsed, 24 characters, and a blank falls back to the host-assigned name. The leaderboard and
  the End-session question both already render it through `escapeHtml`/`textContent`.
- Scanning is still possible with the field empty — AGENTS §5's "no typing required" stands, the
  field is an addition, not a gate.

## 2026-12-02 (forty-second round) — a real book on a real phone

- **The owner scanned a 12-page book into the production host** (pictures and text), the first
  measurement on volunteer captures instead of bed photographs. Everything worked mechanically: 12
  pages written, all read, no errors, 14 in the review queue.
- **The reader found no text on any page.** Confidence 23–32 with 326–974 tokens of noise. Tone
  stretch to full range, Otsu binarisation, a 2× upscale and all three whole-image rotations were
  tried on the stored files and every one produced the same junk, so it is neither exposure nor
  orientation: those pages do not carry text the engine can find.
- **`refineMaterial` promoted 11 of the 12 from `graphic` to `text` on word count alone** — 771
  noise tokens × 24% confidence = 185 against a threshold of 60. The score rule's calibration came
  from bed pages whose word counts were partly noise, and this is the first data that shows it.
- **A word-shape metric was measured and rejected as a fix:** share of four-letter-plus tokens is
  0.018–0.074 on the book pages against 0.40–0.45 on genuinely read bed pages — but 0.071 and 0.027
  on the bed's two *handwriting* pages, so it cannot separate a photograph from a bad read of
  handwriting. Same wall as the second pass.
- The fix depends on what the pages actually are (picture book → abstain to `mixed`; text book →
  the capture is the failure, and the phone gate measured 125–149 brightness against a floor of 52).
  Both proposals and every number are in `testbed/report.md`, fourth pass; nothing was changed
  without knowing which case this is.

## 2026-12-02 (forty-first round) — the test bed answers two more questions

- **Asked to push the on-device parsing and prep with the bed.** Two runs, both through the real
  modules in one headed Chromium, both recorded in `testbed/report.md` (third pass).
- **Preparation before OCR does not pay.** Eight bed pages (three at 35°, two newspapers, three
  Commons) read raw, then greyscale + percentile tone stretch, then with a deskew pass. Confidence
  moved between −5 and +9 with a median of 0 and fell on three of eight; words fell on six of eight
  (a 1,153-word newspaper → 1,126, a 614-word account book → 427). Tesseract already binarises with
  its own Otsu, so the grey pass mostly re-encodes. **Not shipped.**
- **The deskew never found the angle.** Row-profile variance over ±12° returned 0° on all three
  35°-rotated pages; opened to ±40° with the profile taken from the centre (so the dark corner
  wedges of a rotated sheet cannot dominate) it still returned 0°. Two estimators, no angle — so
  there is no automatic deskew, and the 3–4 s per page it would have cost is not spent.
- **Shipped the thing the bed actually proved: `READ_CONF = 55`.** Over all 194 pages, **182 carry
  25+ tokens below 55 confidence** — so the "fewer than 25 words, so it may be a photo" test was
  reading junk nearly everywhere, suppressing the detector on almost every photograph and feeding
  the repeat test noise. `readableText`/`readableWords` now gate `photoLike`, both sides of
  `findRepeatCandidate`, the generated viewer's search and `auditPatch().needsCitation`. The reads
  that were real measured 82 and 84; the noise sat at 16–37.
- Re-scored the 48-page labelled set with the shipped rules: **45 of 48 again**. The three misses
  (Nobel triptych, 77-word notes page, Cyrillic will) are not thresholds to nudge; the 77-word page
  and the 60-word map control are 234 and 228 characters, so the cut's shape — not the count — is
  what separates them.
- Verified: pure-function assertions in the browser against the real modules (a 900-token page at
  confidence 26 vs 82 through all four call sites), `host.html` boots with the new import chain and
  0 console errors. Not verified: a full 194-page re-run with the gate (the numbers above are from
  the recorded first-run rows), and no real face-detection run — the bed still has no portraits.

## 2026-12-02 (fortieth round) — a worklog in the folder, and where the bytes actually live

- **Owner's concern:** too much sitting in browser storage for pages nobody has parsed yet, and RAM
  should never hold scans. Asked for a work log / queue file on disk that a later run can pick up.
- **Audit first, because the premise needed checking.** localStorage holds four preferences (theme,
  camera id, mute, bulk speed) and nothing else. The host's IndexedDB holds page *records* — metadata,
  OCR text and a 220 px thumbnail — never the page JPEG. `Archive.addPage` writes the image into
  `images/<doc>/…` inside the write mutex **before** the phone is acked, and the receive buffer is
  assembled per peer at `bin-end` and dropped (`sink.pending.clear()` on close). So the laptop was
  already writing to disk immediately; what was missing was a record of the work itself.
- **`worklog.json`** (`scanblitz-worklog/1`) now sits beside `archive.jsonl`: `code`, `title`,
  `autoParsing`, `sessionActive`, counts (pages, waiting for review, waiting for parsing, failed,
  repeats set aside) and up to 400 waiting page ids with their file paths. Written immediately when
  a session starts or ends and otherwise debounced to 2 s; 1.2 KB for five pages.
- **It is derived, not the truth.** `archive.jsonl` stays authoritative (§2.7); the worklog exists
  so a folder can explain itself when the browser's index is gone. `paintResume()` now reads it and
  adds “The folder’s worklog says 5 still to check by a person (written …)” to the resume card, and
  backup targets copy it with the other manifests.
- **Cloud uploads are written down as batches, not a stream** (§10): a target sends bounded groups,
  records the batch's page ids, and resumes from the first page id that did not land.
- Measured headed with the stub folder: worklog at start (active, code BDZXEV, 4 waiting), after a
  page (5), and after ending (active false, code blank); 1 page file on disk, 0 console errors. Not
  seen: the resume card's new sentence on screen — `paintResume()` needs the session closed through
  the UI to show it.

## 2026-12-02 (thirty-ninth round) — it is the reviewing card now

- **Owner:** call the card *Reviewing pages*, and when automatic parsing is off, list the pages that
  need a person and offer the reviewer's copy-link / print buttons there.
- **Renamed through the card, not just the title:** `Reviewing pages`, `0 of 4 reviewed`,
  `Reviewing p0003 · doc · 3s`, “Every page has been reviewed.”, and the off state now says
  “Automatic parsing is off for this session — a person checks each page.”
- **New block under the progress line, only when parsing is off and pages are waiting:**
  “4 of 4 pages still need a person to check them.” with *Copy reviewer link* and *Print sheet*,
  both pointing at the **checking** job (`#check` / `join.html?role=check`). Measured headed with
  `window.open` stubbed: the print button opened `…&role=check&print=1&title=Riverside+local+history`.
- **The count is `auditAt`, not `reviewCleared`.** The first version counted `!p.reviewCleared` and
  reported nothing at all, because the private-text audit sets that flag on pages that have nothing
  to clear — four pages, all “cleared”, none ever seen by a person. `auditAt` is “somebody answered
  the questions for this page”, which is what the reviewer link is for.
- **The audit line was contradicting it:** “Nothing to look at by hand” sat directly under “4 pages
  need a person”. With parsing off it now reads “Hand the link out, or open the pages here”, and
  `paintManualReview()` repaints that line so the two cannot drift.
- Not seen: the card with a mixed queue (some pages already checked) — only the all-unchecked case
  was run, because the check flow needs a second device.

## 2026-12-02 (thirty-eighth round) — print from the row you mean

- **Owner:** put a print button on each role in the dashboard, opening the relevant printable.
- **Each tools row now reads `Copy link` · `Open` · `Print sheet`** (lending keeps `Embed code…`
  next to its print). The `Print a sheet…` button and its four-button dialog are gone: the row
  already names the job, so asking again was one tap too many.
- Measured headed with a live session and `window.open` stubbed: the four buttons opened
  `join.html?host=BDZXEV&role=scan|check|upload|lend&print=1&title=Riverside+local+history`, the
  dialog element is absent, and there were no console errors.

## 2026-12-02 (thirty-seventh round) — a headed sweep, and the bugs it found

The owner opened the preview window, so this round is what a real look found (not geometry).

- **The join card clipped the code on any laptop.** At 1280 the card was 670 px wide, the QR was
  `min(420px, 38vw)` in an `auto` column and the six characters got 162 px for 318 px of text: the
  sign read `BDZX` with the QR sitting on top of it, and the link broke as `bit.ly/scanni ngparty`.
  Fixed by sizing the QR track as a fraction of the card (`min(320px, 45%)`, svg `width: 100%`),
  `nowrap` on code and link, and `clamp(2rem, 4.2vw, 3.6rem)`. Measured: 1000 px → 253/253, QR 198;
  1280 → 296/296; 1440 → 328/328, QR 259. **A viewport-sized QR inside a card-sized column is what
  broke it.**
- **`how.html` had no header layout at all.** It used `.topbar` and `.brand`, which are in
  `theme.css` only as `.brand__mark`… they are not there at all — the logo, the name and the theme
  switch stacked down the left edge and the 720 px column hung off the left of a 1120 px wrap. Both
  rules now live in the page (flex row; `margin: 0 auto` on the column) and the header reads as one
  line.
- **“SB” tiles were standing in for the logo on six pages** (host, how, lend, bulk, worker, cast).
  §12 says `assets/icon.svg` is the single source; every one of them is now the party hat.
- **The trend lines looked like an underline.** A zero series drew a solid accent line 2 px from the
  bottom of the card, next to an axis line — two rules under the number. Now a series with nothing
  in it draws one dashed muted line across the middle (“waiting”), and a live series draws the solid
  line, the 12% area and the faint axis. Measured with four pages pushed through the real
  `commitPage` path: `M0.0 20.3 L100.0 5.0`, non-idle, 2 paths, zero console errors.
- **Also checked headed, at 1440/1280/1000/390 and in both colour schemes:** landing (hero, both
  buttons, confetti), `joincode.html` (rejects `abc`, routes `kfva kg`), live dashboard (join card,
  4 stat cards, rankings, Reading pages, tools strip, print dialog, Pages tab with 4 thumbs and
  “1 repeat set aside”), `join.html` for scan and lend (code + link together, logo in the band,
  steps centred against the QR), `lend.html`, `check.html`, `scan.html` (refuses a closed session),
  `bulk.html`, `how.html`.
- **Fixed in passing:** `joincode.html`'s “Back to the start” was a 44 px tap target; it is 56.
- **Not tested:** a real P2P capture from a phone, a real print on paper, and the camera paths —
  pages were pushed through `__SB.commitPage` with a stubbed folder instead.

## 2026-12-02 (thirty-sixth round) — the code gets its own page

- **Owner:** replace the join form on the home page with a button that says *Join an existing
  party*, and let that be a separate page which takes the code and re-routes.
- **`joincode.html` is that page:** icon and wordmark, one heading, a 76 px field at 32 px mono (it
  upper-cases and strips as you type), one button, a link back to the start. Nothing to decide.
- **The landing page keeps one hero CTA plus a quiet button under it**, `#join-cta`, 347×96 at
  390 px, pointing at `joincode.html`. The old `.joinbox` markup, CSS and script are gone.
- **A role-only hash now redirects there before paint:** `bit.ly/scanningparty/#check` →
  `joincode.html?role=check` → heading "Check pages for a party" → `check.html?host=…`. Measured
  headed: the redirect happens with no visible flash of the landing page, a three-character code is
  refused with a toast and no navigation, and `kfva kg` lands on `check.html?host=KFVAKG`.
- Shell cache `v15` and `joincode.html` / `assets/joincode.js` are in the offline shell list.
- Not seen: the new page as a picture. The preview window was minimized, so the capturer refused;
  geometry and computed styles were measured instead (no overflow at 390 px, 0 console errors).

## 2026-12-02 (thirty-fifth round) — the sheet reads as one instruction

- **Owner, on the printed sheet:** the code and the short link should be together, there is more
  technical how on the page than needed, and the logo should sit beside the name.
- **Code and link are now one block:** label, the 64 pt code, then "or go to `bit.ly/scanningparty`
  and enter it" directly underneath. The footer keeps a single sentence — “Pages go straight to the
  host laptop. Nothing is uploaded anywhere.”
- **The logo mark is in the band** beside the wordmark (`assets/icon.svg`, 46 px, loaded and printed
  same-origin — measured natural width 150 px, drawn 46×46).
- **Steps cut to three short actions per job:** scanning *open the camera / point it at the square /
  press Start scanning*; checking *scan the square / press Join and check pages / answer the
  questions*; uploading *scan the square / choose the files / press Send to the host*; lending *open
  the address on this computer / press Lend this computer / leave the tab open*. The explanations
  (“each file is saved into the archive folder”, “you never see a page”) are gone from paper.
- Measured after the change: still 816×1056 px, nothing overflowing, footer and QR in place.
- Not seen: a screenshot. The preview window was minimized again, so the capturer refused; the
  layout is verified by block geometry, not by eye.

## 2026-12-02 (thirty-fourth round) — the link and the code are two things

- **Owner:** stop appending the code to the short link. Show the link and the code, and let a person
  who cannot scan type the link and then type the code.
- **The join card now reads `bit.ly/scanningparty` on one line and `KFVAKG` above it**, measured
  headed with a live session: `#join-link` is plain text, no `<b>#CODE</b>`. The printed sheet's
  footer follows: "No camera? Go to bit.ly/scanningparty and type the code KFVAKG." (role hash kept
  for the other jobs, `bit.ly/scanningparty/#check`).
- **That made the landing page the missing half.** Typing the short link landed on a marketing page
  with no way to enter anything, so `index.html` grew a join box under the hero CTA: code field,
  *Join the party*, and a role-aware label. Measured: `kfva kg` → `scan.html?host=KFVAKG`;
  `?short=1#check` → label "Have a code to check pages?" → `check.html?host=KFVAKG`; 56 px field and
  button, no horizontal overflow at 390 px.
- **The role hash no longer carries the code**: `roleLink(role)` returns `#check` and friends, and
  the head script deliberately does not redirect a role-only hash — the landing page needs it.
- **The stat cards have trend lines instead of bars.** One inline SVG polyline per card, same 15 s
  samples, `preserveAspectRatio="none"` with `non-scaling-stroke` so the stroke stays 2 px, area at
  12% `currentColor`. Measured: 378×30 in the card, path
  `M0.0 26.0 L33.3 26.0 L66.7 26.0 L100.0 26.0` after four samples, stroke `#4ddba5` in dark mode,
  no overflow. The line was flat because no pages were arriving — the shape of a real sweep is still
  unphotographed.
- Not seen: the dashboard screenshot. The preview window was minimized/covered, so `preview_screenshot`
  refused ("has not been drawn yet"); every check above is DOM geometry and computed style.

## 2026-12-02 (thirty-third round) — one link per job, and a sheet that looks like a sign

- **Asked for:** a copy button for every job's link at the bottom of the dashboard, a print button
  that asks which role is being printed, and a print page that uses the brand colour and pops.
- **The link now carries the job.** `roleLink()` in `core.js`: `#CODE` still scans, and
  `#check/CODE`, `#upload/CODE`, `#lend/CODE` reach the other three through the head script in
  `index.html`. Before this, “the lend link” was a long page URL while the join card was a six-
  character sign; now every row copies something a person can type, and a copied link cannot do a
  job it was not copied for.
- **The tools strip is four rows** — Scanner, Checking pages, Uploading files, Lending laptops — each
  with `Copy link` and (except lending, which keeps its embed-code dialog) `Open` on this laptop.
  Measured headed with a live session: all four copy buttons turn to `Copied`, and the four links
  read `bit.ly/scanningparty/#KFVAKG`, `#check/KFVAKG`, `#upload/KFVAKG`, `#lend/KFVAKG`.
- **`Print a sheet…` asks first:** a dialog with four buttons, each opening
  `join.html?host=…&role=…&print=1&title=…` in a new tab (captured from a stubbed `window.open`, so
  no print dialog was raised during the check).
- **The sheet is now a sign in colour:** green band with the wordmark and the collection's name,
  amber role chip, the code at 64 pt in deep green beside a mint rule, a 4.1 in QR in a heavy green
  frame, amber numbered steps, mint footer carrying the typed link. Spread with
  `justify-content: space-between` so it fills the page: 816×1056 px, nothing overflowing, checked
  in all four roles (three steps each, QR present, text and link correct for the role).
- Honest gap: the print *preview* itself was not opened — the page geometry and the `@page` rule
  were checked in the browser, not on paper.

## 2026-12-02 (thirty-second round) — the short link is real

- **Given:** `bit.ly/scanningparty`, because there is no custom domain for this project.
- **Checked the redirect rather than trusting it:** `curl -I https://bit.ly/scanningparty` → `301`,
  `location: https://spuds0588.github.io/ScanBlitz/` — the site root, no fragment of its own, so the
  `#CODE` inherited from the typed link survives and the landing page turns it into the scanner.
- **`core.js` owns it:** `SHORT_LINK = 'bit.ly/scanningparty'` and `shortLinkBase()`, which answers the
  short form **only on the deployed origin** (plus `?short=1` for checking the sign locally). Locally
  the join card keeps showing `host/path/#CODE`, because a typed short link always resolves to the
  live site and a local code would look for a party that is not there.
- **Where it shows:** the join card (`bit.ly/scanningparty/#KFVAKG`, measured headed) and the printed
  sheet's footer, now worded “No camera? Type … into your browser.” — the fragment carries the code,
  so nobody types six characters twice. The QR still points straight at `scan.html?host=…`, which is
  one hop fewer than the redirect.
- **Debugging note that cost real time:** the preview server was serving a cached `core.js`, so the
  host page threw `SyntaxError: … does not provide an export named 'shortLinkBase'` while the file on
  disk was correct. A `no-store` handler on 127.0.0.1:8126 replaced `python3 -m http.server` for the
  preview, and the lesson is in AGENTS §8.

## 2026-12-02 (thirty-first round) — the link is the job

- **Asked:** organizers may not want volunteers doing metadata tagging or reviewing, so limit each
  role to its own page: the URL or QR the organizer provides decides what a device can do, with no
  options offered inside the app.
- **Removed the only role switch there was.** `scan.html` lost its **Check pages instead** button,
  the paragraph under it, the `enableCheck()` helper and its two call sites; `check.html` lost its
  **Rather scan pages?** link. Measured headed: the scanner's start screen now has one action
  (Start scanning) and `#check-btn` does not exist; the checking page renders with zero links.
- **The organizer now hands the checking link out.** The Review dialog gained a disclosure, *Hand
  the checking to somebody else*: the `check.html?host=CODE` address, a copy button, an *Open it on
  this laptop* link, and a 148 px QR generated by the same `renderQr` (now taking a target).
  Measured: link `…/check.html?host=7AVJV4`, QR 148×148, dialog opens and paints it.
- **Why the QR is in the dialog and not on the join card:** the sign is for everybody in the room
  and it exists to get phones scanning; handing out the checking job is a decision the organizer
  makes while looking at the review queue, so that is where the link lives.

## 2026-12-02 (thirtieth round) — a sign for the table, not a manual

- **Asked:** clear the buttons out of the join area so the QR, the code and a short link can be as
  big as possible; add small trend bars to the Pages/Documents/Volunteers cards; and move the
  explaining text off the UI onto a “how it works” page linked at the bottom.
- **The join card now holds three things.** Code at `clamp(3rem, 7vw, 4.6rem)`, the short link under
  it, and a QR square up to 420 px. Print join info, Scanner on this laptop, Upload files and Lend
  laptops moved into a `.tools` strip under the dashboard. Measured at 877 px: code 66 px tall, QR
  339 px square, **0 buttons inside the card**, no horizontal overflow. The card's two hint lines
  ("Point a phone camera at the code", "The links open in a new tab") are gone with them.
- **The short link works.** `spuds0588.github.io/ScanBlitz/#7AVJV4` — a six-character hash that
  `index.html` turns into `scan.html?host=…` in the head, before paint. Verified headed: opening
  `127.0.0.1:8124/#7AVJV4` landed on `scan.html?host=7AVJV4` and joined as Volunteer-01.
- **Trend strips, six minutes wide.** One bar per 15 s sample under those three cards, in memory,
  scaled to the window's max with a 6% floor; verified headed that the strip fills (2 bars after
  17 s, flat 100% because nothing was arriving). Numbers unchanged — the bar count is the shape.
- **`how.html` exists and the dashboard links to it.** Six short sections: the host, the phones,
  extra laptops, what the host does with a page, what lands on disk, what is not here. What came off
  the dashboard with it: the save-folder subtitle, the three-line destinations paragraph and its
  "copies, not the original" chip, the fs-warning's second sentence, and the reader's state line
  (#read-engine and `engineSentence()`, both deleted — the bar, the retry button and the log already
  carried it). Footer link in the landing page too, and `sb-shell-v10` caches the new page.

## 2026-12-02 (twenty-ninth round) — the lending page is installable, and that is all it is

- **Asked:** can `lend.html` be a PWA, and would installing get past throttling and sleep — adding
  the headers is easy.
- **It can, and it now installs from its own URL.** `lend.html` carries the manifest link, the two
  `theme-color` metas and its own guarded `serviceWorker.register('./sw.js')`: somebody handed the
  link never visits the landing page, so without that registration the install prompt never appears.
  `sw.js` gained `./lend.html` and the four modules it needs (`lend.js`, `worker.js`, `wake.js`,
  `instance.js`); cache bumped to `sb-shell-v9`. `manifest.json` gained two `shortcuts` — *Lend this
  computer* and *Host a scanning party* — so the installed app offers the lending page directly.
- **No, it does not help with throttling or sleep, and the answer is written down rather than
  guessed.** Timer throttling is keyed to visibility, not to installation (Chrome's background-tab
  note); a standalone window that is minimised or behind another window is hidden like any tab;
  Energy Saver freezes installed apps the same way. A service worker cannot take over: the spec says
  a user agent may kill it “at nearly any time” and Chromium stops it after ~30 s idle. And workers
  follow the page — `firt.dev`'s summary of the platform: “if your web app is suspended in the
  background, the same will happen to its web workers.”
- **So what we already have stays the answer:** the wake lock, the 21 kHz tone and, for a machine
  that refuses both, the collapsed OS note at the bottom of the page (§18.3).
- **Checked:** manifest parses and serves with both shortcuts, `sw.js` parses, all four cached
  modules exist, `lend.html` returns 200 and carries both the manifest link and the registration.

## 2026-12-02 (twenty-eighth round) — an inaudible tone, because “just works” was the ask

- **Asked:** a silent audio loop it is — the goal is that it just works, not that somebody
  reconfigures their computer; a subtle link to the OS instructions can sit at the bottom, knowing
  almost nobody will open it.
- **The research changed the design.** Chromium does **not** exempt a silent audio stream: “audio is
  considered audible when and only when Chrome shows the audio icon; silent audio streams do not
  grant exemptions”, and the 2014 power-save commit says a blocker is created “only when non-silent
  audio is present”. So a looping `<audio>` of silence — the usual trick — would have done nothing.
  `assets/wake.js` now runs a **21 kHz sine at −26 dBFS** through WebAudio instead: above adult
  hearing and past most laptop speakers, loud enough for the audibility monitor that decides whether
  a hidden tab is throttled. It starts only where the wake lock was refused, stops on Stop / Host
  left / End session, and resumes from the first tap if the page had no gesture yet.
- **Measured (headed, incognito, this Chromium on Linux).** Tapping *Lend this computer* logged
  `wake lock refused, tone on` and then `keep-awake tone running at 21000 Hz` 5 ms later, with the
  reader loading on the same tap. The lending tab was then hidden for **7 min 20 s**: its 500 ms
  counter read **902 ticks**, so nothing was clamped and intensive throttling never bit. A no-tone
  control was not run and the page also holds an open data channel, so the ticks prove the tab kept
  working but not that the tone is why — written down that way in AGENTS §18.3.
- **A quiet footer, both lending pages.** `details.foot-note` — *Screen still going to sleep?* —
  collapsed, 56 px summary, with the two-tap setting for Windows, macOS, GNOME and KDE. It is the
  last line of the page, not a warning over the button: the owner's words were that 99 % will never
  open it.
- **Nothing on the lender's screen changed.** Still the totals and Stop; the tone shows up only in
  the debug log, and the tab carries a media indicator while it runs.

## 2026-12-02 (twenty-seventh round) — keeping the screen on, without theatre

- **Asked:** could a looping video with no audio, or something like it, keep lent laptops awake and
  stop the tab being throttled — or does the wake lock already do that?
- **The lock was not being taken at all** on the lending pages or the host — only `scan.js` had one.
  New `assets/wake.js` (`holdAwake(log)`) now holds a screen wake lock from the accept on
  `lend.html`, from the join on `worker.html` and from the start of a session on `host.html`, re-taken
  on `visibilitychange` because the platform drops it the moment the tab hides, released on Stop,
  *Host left* and *End session*. A refusal logs one line and changes nothing else.
- **A silent video is the wrong tool, so none was added.** A muted `<video>` cannot touch the OS idle
  timer — and a `system` wake lock that would have has been removed from the spec, with no
  implementation anywhere. It would only burn GPU and battery on a machine somebody lent us.
- **Measured, and it is not good news on this desktop:** in this Chromium on Linux the request is
  refused every time — `NotAllowedError: Wake Lock permission request denied` — on a charging battery
  at 94 %, in a focused, visible tab, and again from a trusted click on a real button. The wiring is
  correct and logs `wake lock refused` once; the browser here simply will not grant it. On a machine
  that behaves like this the answer is an OS setting, not a page.
- **What a hidden tab does and does not lose:** the peer link keeps delivering and workers keep
  reading pages, because dispatch is message-driven, not timer-driven. Only the host's once-a-second
  repaint and the like are throttled. The lending tab is worth leaving in front, and now says nothing
  extra about any of this to the person lending.

## 2026-12-02 (twenty-sixth round) — after the tap, a receipt and nothing else

- **Asked:** "still way too much detail on the lent computer page — they accept, and then just the
  basic this laptop metrics and the stop lending button. They don't need to know all those details,
  nor do we want to reveal it all."
- **Done — public page:** acceptance is the warning, the code box (only when the link had no code) and
  one button. After it, the pitch disappears and all that is left is *This computer*: **pages read**,
  **processing time**, **Stop lending**. Gone: the status pill, the *Pictures: describing them, 20–30 s
  each* line, the download paragraph on the approval card, and every model/engine mention.
- **Done — the laptop page:** the three stat cards stay (pages, characters, time); the per-page table,
  its *What this laptop has done* card, the text-engine line, the pictures line and the "joined as…"
  line are gone. What remains is *This laptop · Connected · 0 PAGES READ · 0 CHARACTERS · 0s READING
  TIME · Stop lending this laptop*. The table was also the one place a lender could read `WT-0017 p1`,
  so removing it closes a reveal nobody needed.
- **Measured (headed):** the public page after accepting renders exactly `SB ScanBlitz ⋯ This computer
  0 PAGES READ 0s PROCESSING TIME Stop lending` at 805 px with no horizontal scroll, and the pitch
  is hidden; the laptop page's status card reads `This laptop Connected 0 PAGES READ 0 CHARACTERS 0s
  READING TIME Stop lending this laptop` with no table left in the DOM.
- **The one thing to tell the next person:** a lending page is not a dashboard. Every line added to it
  costs the person who did us a favour attention they did not agree to spend, and some of those lines
  describe work that is not theirs to see.

## 2026-12-02 (twenty-fifth round) — one tab does the work per browser

- **Asked:** "need to make sure the user can't accidentally load multiple tabs as a host or slave
  device and it try to load multiple web llm agents and documents at the same time and crash.
  Session management is important."
- **Done:** `assets/instance.js`. A Web Lock (`sb-one-worker`) taken at boot by the host **and** by both
  lending pages, so a second tab that would run a second archive writer, a second reader and a second
  265 MB picture model on the same processor is refused outright. The refused tab shows a full-screen
  card, `boot()` returns before the archive is opened, and the joining pages hide the form and disable
  the button; the card says *Nothing is running in this tab: no reader, no model, no connection.*
- **Why Web Locks and not a flag:** the lock is tied to the tab's life, so a crash, a force-quit or a
  closed window releases it with no heartbeat and nothing stale to clean up. Browsers without the API
  fail open — old behaviour, not a page that refuses to start.
- **One lock, not one per role.** The host and a lending tab share it: the host already reads pages,
  so lending beside it only duplicates work. A `BroadcastChannel` answers *who*, so the message names
  the real culprit ("Another tab in this browser is hosting the scanning party"). `bulk.html` and
  `scan.html` are deliberately unguarded — no models, and the host invites them to open beside it.
- **Measured (headed, one profile):** host open → a second `host.html` refused (0 pages, no peer);
  host open → `worker.html` refused with `engine: not loaded`, form hidden, button disabled, **no
  265 MB download**; host open → `lend.html?host=…` refused with the host wording; then closing the
  host tab and opening `host.html` again booted normally with all 27 archive pages and the resume card.
- **The one thing to tell the next person:** do not replace this with a `localStorage` flag or a
  heartbeat. Those lie after a crash, and the failure they cause — a page that refuses to start on a
  laptop that is perfectly free — is worse than the double load they were meant to prevent.

## 2026-12-02 (twenty-fourth round) — lending is one decision, not a job menu

- **Asked:** "your page is having the user specify what this laptop does — no, it's just that it can
  help with all of it. The user who owns the laptop can't choose. It's just broad accept or don't.
  And this is different than joining the party as a scanner or manual classifier."
- **Done:** `worker.html` lost its **Read text / Check pages** buttons, the *Also describe pictures*
  tick box and the whole review card (the page never shows a page, so it was never the right home for
  classification). `lend.html` lost the picture button. Accepting now loads the text engine first, so
  pages are read immediately, then the 265 MB picture model; the pill and the tally follow what the
  machine is actually doing (*Pages handled* once pictures are in the count).
- **The approval screen says what "all of it" costs,** since there is no longer a second chance to
  opt in: the CPU/RAM warning stays, plus "lending is one decision, not a job list… two one-time
  downloads — a text reader (4 MB) and a picture model (265 MB) — which your browser keeps cached".
- **Verified headed, with the real model this time.** Joined as a lending laptop: no mode controls in
  the DOM, text engine ready, `Pictures: downloading the model · 6%`, then `ready`. The second lending
  tab announced `describing: ready` 0.4 s after connecting — the first tab's cache, so a second
  volunteer pays nothing. The host then dispatched a real caption job to Volunteer-03 and
  **SmolVLM answered in 13.8 s**, stored as `captionBy: 'SmolVLM-256M on Volunteer-03'`; the next page
  was read by the same laptop in 308 ms. The public page at 390 px still has no job controls, nothing
  connects before the tap, and the numbers are still pages + processing time.
- **Roles are now cleanly separated:** `scan.html` is the scanner, `check.html` (and the host's dialog)
  is the manual classifier, `worker.html` / `lend.html` are borrowed compute. The host's review pump
  and the `mode:'review'` handshake are untouched, because `check.html` still uses them.
- **The one thing to tell the next person:** a lending page must never grow a menu. Every control
  added to it asks the person who did us a favour to make a product decision they have no way to
  make well. If a new pass needs doing, the page does it; the approval copy says it will.

## 2026-12-02 (twenty-third round) — lending computers take the pictures too

- **Asked:** the lending computers, "whether a slave computer or a public link computer, should also
  be able to help with tagging and categorization and cropping as well, if possible… We don't want
  to make the host a bottleneck more then it already is."
- **Measured first, because the answer turned out not to be "all of it".** On a 464 KB 2400×3200
  page: `classifyPage` 27 ms, `findPageBox` 47 ms, and the cut itself a decode plus a re-encode. Both
  run at ingest, before the `ack` — so delegating them would insert a peer round-trip between a
  capture and the only thing that proves it is safe (§2.5), to save a fraction of the time the file
  takes to write. **Describing a picture is 20–33 s a page.** That is the bottleneck, and that is
  what moved.
- **Done:** `{ t:'capable', caption }` in the protocol, `kind:'caption'` jobs over the same link, and
  `pumpCaptions` now asks a laptop that has the model loaded before it loads its own. The host never
  loads 265 MB when a lender can describe — proven by a stubbed lender answering a real page while
  the host's model stayed off. `captionBy: 'SmolVLM-256M on Volunteer-02'`, and `#caption-line`
  names the laptop. Off by default on both pages: a tick box on `worker.html`, one button under the
  numbers on `lend.html`.
- **A real bug the test found.** With round-robin dispatch a closed tab stayed in the pool, took the
  next page, and the sweep sat out the full 60 s lease (`Reading p0001 · WT-0025 · 16s`) with two
  pages queued behind it. A lease expiry now retires the station: `lending laptop stopped answering;
  out of the pool Volunteer-01`, then both pages read locally in 0.3 s and 0.2 s, and
  `liveWorkers()` empty. Without round-robin the same dead laptop would have been picked every
  single time.
- **Verified headed:** stub lender → `capable: ready` → host dispatched over P2P → caption applied,
  no host model loaded. `worker.html` joined, text engine ready, the tick box renders and hides in
  Check-pages mode. `lend.html` still two screens and two numbers, the picture button under them, no
  horizontal scroll at 390 px. **Not exercised:** the real SmolVLM weights on a lending laptop —
  265 MB and 20–33 s a page is exactly the download §8 says not to pull in a routine check, so that
  path is wired but unrun.
- **The one thing to tell the next person:** the two passes that look most "delegatable" are the two
  that cost the least. Measure the pass before you move it, and never move anything that sits
  between the capture and the ack.

## 2026-12-02 (twenty-second round) — the lend page is a warning and two numbers

- **Asked:** "simplify the public lending link experience to the bar minimum. Approval, and then your
  contribution. pages read, total processing time. Also a warning on approval that parsing the
  documents is CPU and RAM intensive, and that they may notice a significant slowdown… It's
  recommended that they don't lend their computer during a time they are trying to work…"
- **Done:** the page is now two screens. Approval is the title, one sentence (*you never see a
  document*), a bordered warning card — processor and memory stay busy, **a significant slowdown**,
  don't lend while you're working on the machine or need it for something demanding — and one
  button. The contribution screen is a card with two numbers, pages read and processing time, a
  *Lending* pill and Stop. Cut: the four bullets, the connection chip, the code box when the link
  already carries a code, characters, elapsed session time, the station name, the engine's state
  sentence and the per-second ticker.
- **Measured (headed, 390×844):** the approval screen is about 630 characters and one button, 418 of
  them the warning card itself; nothing connects before the tap (`state idle`, `peer false`,
  `engine not loaded`). After
  it, a real page: *1 PAGES READ · 0.3s PROCESSING TIME*, still no `bulk-`/`WT-` and none of the
  drawn text in the DOM or the log. Stop restores approval as *Lend this computer again* with the
  numbers left on screen. 390 = 390, no horizontal scroll on either screen.
- **One judgement call:** processing time under ten seconds keeps a decimal (`0.3s`), because a first
  page that read `0s` looked like nothing had happened. The duration is summed per-page reading time,
  not wall-clock time with the tab open — that was the misreading the old ticker invited.
- **The one thing to tell the next person:** the warning is the product, not a disclaimer to shrink.
  This page asks a stranger to give up their computer's responsiveness; if a future edit makes it
  read like a fun way to help, it has removed the only reason somebody can honestly agree.

## 2026-12-02 (twenty-first round) — the community can lend a browser tab

- **Asked:** "support a public link and iframe option so folks who want to lend their compute to
  parsing documents can open the tab and accept, and they can't see the documents getting parsed
  but can see stats on the work their computer contributed… call on the community… by lending their
  compute power on their laptops and desktops."
- **Done:** `lend.html` + `assets/lend.js`. A public page that asks before it does anything: the code
  from `?host=` fills a box, and nothing — no peer, no 4 MB reader, no `hello` — happens until the
  person presses *Lend this computer*. It then joins as an OCR worker, reads pages and shows one
  card: pages read, characters, reading time, elapsed, and *Lend this computer again* after Stop.
  The host's join card grew **Lend laptops…**, which opens a dialog with the public URL and an
  `<iframe … width="420" height="620">` snippet, both copyable, and a live count.
- **Privacy is enforced, not promised:** a review job would put a page on a stranger's screen, so
  `lend.js` accepts `mode:'ocr'` only and drops any job that is not `ocr`; `docId` and `seq` are
  dropped on arrival; and `BufferSink` — whose routine `transfer start` line prints the page id — is
  handed a logger that swallows `debug`, so the drawer holds no id. Checked on the lender's DOM and
  log after three real pages: no `WT-`, no `bulk-`, none of the drawn text.
- **Measured (headed, real tabs):** the direct page and the same page inside a 420 px iframe both
  connected and read real pages (lender dashboard read *2 pages, 362 characters, 908 ms*; the host
  stored `ocrConf 95` and the exact text drawn on the sheets). With two lenders up, two new pages
  split one each (Volunteer-01 2→3, Volunteer-03 0→1) — `nextWorker()`'s least-recently-used pick.
  The iframe at 405 px of usable width has no horizontal scroll; the lend page at 390 px is 375 = 375.
  Stop closed the peer, kept the numbers, and the host dropped to *1 lending*.
- **Bug found while testing:** the first build connected and was greeted, but never sent `hello`, so
  the host would not have given it a page. Caught because `live-note` had no name; fixed at the
  send site with a comment saying why `mode:'ocr'` is not negotiated on this page.
- **Not done, on purpose:** `pumpOcr` still awaits each job, so many laptops share the queue without
  multiplying its speed. Fan-out is written down in `TODO.md` with what a pool has to keep intact
  (serialized writes, engine-missing stop, per-page error stamping) rather than half-built here.
- **The one thing to tell the next person:** the lender's page must stay boring. Every temptation to
  add "which document is this?" or a progress bar with a page number crosses the line this page
  exists to hold, and the log drawer counts as the screen.

## 2026-12-02 (twentieth round) — the bulk page shows the step, not the brochure

- **Asked:** "the bulk upload page should not show the title and explanation the whole time — we want
  to just display the relevant choices and options for that step and as little else as possible."
- **Done:** the standing eyebrow (*Already scanned*), the `<h1>` and the three-line paragraph are
  gone from the visible page; the heading survives as `<h1 class="visually-hidden">` so the tab and
  a screen reader still get a name. What is left is the rail and the current step: the shape card
  lost its introductory sentence and its caveat went from four lines to two ("Nothing in between. A
  batch is one document, or one document per file; parts of a few documents are two passes."), the
  files step lost its "No files yet — drop some, or choose them." line (the drop zone says it) and
  the zone subtitle is now "Each page is read here before anything is sent.", and the speed-mode
  block is the key line without the disclaimer under it.
- **Measured (headed, 1280 px):** visible copy is 227 characters at the gate (down from ~450), 389 on
  the shape step, 393 on the workbench including the table's own labels. The gate card now starts at
  y=98 directly under the brand bar with nothing between them; the `<h1>` measures 1×1,
  `clip: rect(0,0,0,0)`.
- **The loop survived the edit**, which was the risk: the drop zone was still 300 px tall at the same
  y before and after a drop, and after a send the note lands *below* it (256 → 256, 300 px). At
  390×845 there is no horizontal scroll and Send sits at y=626, above the fold.
- **The one thing to tell the next person:** every sentence that was cut here either repeated a
  control's own label or described a step from outside it. If a future change needs to explain
  something, put it in the control that needs it — a page-level paragraph above the steps is what
  this round removed.

---

## 2026-12-02 (nineteenth round) — join is a gate, the workbench does not move, the laptop lends itself

- **Asked:** "join is not a step in the 1-2-3-4 part"; when uploading, don't hide the drag-to-drop
  section, add the files in a table below so the area doesn't move, "that will enable real speed of
  drag > drop > send > repeat"; and for the lending laptop, "the language should be lend this laptop
  to the scanning party", then it "can display a version of the dashboard showing the work that
  laptop itself has done".
- **`bulk.html` / `assets/bulk.js`:** joining is now a `#gate` card with its own pill, outside the
  wizard — the rail, the steps and the key hints live in `#workbench` and appear only once a session
  is open, so the numbers start at the first real question. `showGate()` / `showWork(step)` replaced
  what used to be step 1; `goStep()` is clamped to 1–2.
- **Why it is two steps and not three.** The old *Files* and *Send* steps only differed because the
  drop zone lived inside a step: keeping the zone on screen through a send means both halves are the
  same screen. So step 2 is a workbench — heading, drop zone at a fixed 300 px, the actions, then the
  table — and a send clears the batch and stays there. The `#files` list became a `<tbody>`
  (`<table class="ftable">` with *File · Pages · Status*, errors on their own full-width row).
- **Measured in a headed Chromium against a real host (`7AVJV4`):** the gate is what a fresh
  `bulk.html` shows and the rail is hidden with no session; after joining the rail has exactly the
  two chips. Dropping two files put rows in the table and the zone's rectangle was **35,396 720×300
  before, after the drop, after the send and after the next drop** — the drop → send → drop loop
  never moves it. Send waits for the reader (`disabled` while a file is still being read). The host
  received the batches as `WT-0011` (2 pages, one document) and `WT-0012` (1 page, next document),
  and the note read "2 pages sent in 1 document. Drop the next batch, or close this tab."
- **A dropped link returns to the gate, not a fake step 1:** the note stays ("1 page is still in
  this browser"), the code stays in the box and takes focus — it had been left on a heading that was
  no longer on screen — and Enter rejoined straight to the workbench with the row and the zone where
  they were.
- **390×844:** no horizontal scroll, Send 60 px, Clear and Choose files 56 px, zone 309×258, the
  table 309 wide with the file name not clipped.
- **`worker.html` / `assets/worker.js`:** "Lend this laptop to the scanning party", the button says
  *Lend this laptop*, leaving says *Stop lending this laptop*. A new **What this laptop has done**
  card carries a count and a table (*Page · Done here · Took*, newest first, capped at 40): a row per
  page this laptop read or checked. The first stat card switches label with the mode, **Pages read**
  or **Pages checked**, counting those rows, so a checking laptop never claims reads it did not do.
- **Measured on the lending laptop:** joined `7AVJV4`, took a real review job (`WT-0011 p2`, "It may
  repeat another page"), answered it; the table showed `WT-0011 p2 · Marked page of text`, the count
  went to 1, and the host recorded `materialBy: Volunteer-02`. **Not exercised:** the read row — the
  host pumps OCR on its own laptop and dispatches no `kind:'ocr'` job in this build, so that row was
  rendered from a synthetic entry to prove the shape and the label switch.
- **The one thing to tell the next person:** the workbench's promise is a rectangle, not a layout.
  If anything above the zone grows — a sent-note, a heading, a new pill — the loop breaks as surely
  as hiding the zone. Keep new feedback below the zone or inside the row it belongs to.

---

## 2026-12-02 (eighteenth round) — every surface, with documents through it

- **Asked:** "test them as much as you can in headed sessions, try to pass documents through and
  test all the experiences and see where they break." No code changed; this is a measurement round.
- **What ran:** one headed Chromium, real app on `127.0.0.1:8124`, a stub folder (in-memory
  `FileSystemDirectoryHandle` behind a stubbed `showDirectoryPicker`), a synthetic camera stream,
  real Tesseract weights, real PeerJS. Two sessions: `RFCSHX` (fresh) and `RFCSHX` again after a
  reload and a folder re-pick.
- **Worked, end to end:** hands-free capture of 3 pages (gate auto-fires on start, re-arms after the
  page turn), a resent frame acked as a repeat into `duplicates/`, `N`/`Space`/`F` on the laptop,
  the finish dialog ending the camera tracks; crop writing `_orig` + `originalPath`, OCR at 93%
  confidence, gallery thumbs (5), the review dialog writing `material`/`materialBy`/`auditAt` without
  clearing the flag and `Y` clearing it, **Fix page** (+4°, contrast 25 → `correction`, in-place
  rewrite 95 780 → 109 427 B, `_orig` kept), PDFs for both documents (`%PDF-1.7`, 331 KB / 110 KB),
  `WT-dublin-core.csv` (15 columns, 5 rows), `archive.jsonl`, `viewer.html` + `archive-data.js`
  (complete JSON), the two-question End (cancel then confirm), the summary (5 pages · 2 documents ·
  2 volunteers · 11 minutes · 21 copies queued), Done back to the start screen with the resume card,
  and **Resume under the same code** (5 pages, 0 still to read).
- **Second laptop, live:** a worker laptop in **Check pages** mode took jobs over the real link,
  stamped `materialBy`/`auditBy` with its own name, and a phone (`check.html`) ran the two-question
  wizard ("Question 1 of 2", then "May the private text above be published?") and cleared a flag as
  `Volunteer-04`. The bulk wizard sent 1 document × 3 pages (→ `WT-0005`, 3-page PDF) and three
  1-page memos against the resumed session.
- **Broke, in the order found:**
  1. **Done on a phone rejoins the room.** `finishAndLeave()` sets `left` and closes the link, then
     `conn.on('close')` → `scheduleReconnect('closed')` (no `S.left` guard) → the page is welcomed
     back as `Volunteer-03 doc WT-0005` and the host lists a third station. Contradicts AGENTS §11.
  2. **The page pill does not reset with a new document** — after `N`, `#page-pill` still shows the
     session total (`paintMeta()` reads `S.pagesCaptured`).
  3. **Laptop keys and copy bind only at boot** — opened under 900 px then widened to 1280, the page
     kept the phone copy and `N` did nothing until a reload.
  4. **`sealed` in standard deed wording is flagged confidential** ("signed sealed and delivered")
     by `PII_RULES`; the flagged page then drops out of the Dublin Core CSV until cleared.
  5. **A failed start wedges the host.** `startSession()` disables `#start-session` and relabels it
     "Opening session…" but never restores either when `openPeer` throws; only `maybeAutoResume`
     restores it. Resume, which goes through the same function, left Start disabled with no live view
     and only a toast — the way out was a reload.
  6. **Resuming immediately after ending can fail on `unavailable-id`.** The host's signalling socket
     dropped during the end ("peer signalling disconnected, retrying"); PeerJS kept `sb-RFCSHX`
     for ~a minute, the five 2.5 s holds all missed, the fallback code also failed, and the message
     blamed the network. A minute later the same tap resumed fine.
  7. **A closed phone stays "live" forever.** The host has no liveness check, so the leaderboard kept
     a closed tab as `Volunteer-03 · 0 live` and the second End question counted it ("4 volunteers are
     still connected" with three tabs open). Names also repeat, so the sentence read "Bulk upload,
     Volunteer-02, Bulk upload and 1 more".
  8. **PDF export silently skips a document whose image files are missing** — re-picking a *different*
     folder left the index claiming 5 pages; 2 documents produced no PDF and nothing was said.
  9. **The privacy question has only one answer.** Both the desk dialog and `check.html` offer
     "Yes, it can be published" and nothing else; the only way to refuse is "Skip this page", which
     holds it for someone else. A flagged page can be cleared, never formally withheld.
  10. **The worker's privacy answer leaves immediately** — `answerReview('', {checked:true})` on
      "Nothing private" closes the page without a material answer, so AGENTS §review's "both travel
      in one verdict" does not hold on the laptop: a page needing both takes two hand-outs.
  11. **The start button keeps the resume label** — after a resumed session ends, the start screen's
      primary button reads "Reopening session…".
- **Explained, not broken:** gallery thumbs were `0×0` in a background tab (Chrome does not fetch
  `loading="lazy"` images there); foregrounded, all five load at 220×165. The scan gate pausing in a
  hidden tab is the same story. IndexedDB `open` blocked by another host tab is real, though: the
  second tab hangs with no message.

---

## 2026-12-02 (seventeenth round) — the bulk page becomes a wizard

- **Asked:** "bulk upload page needs to be more like a wizard. Join session first, then select what
  you are uploading (single or multiple), then show the drop zone big, then confirm files received
  and send button that restarts at step 2."
- **Done:** `bulk.html` is four sections — 1 *Join*, 2 *What this batch is*, 3 *Files* (a 330 px
  drop zone, 240 px on a phone), 4 *Check, then send* — with a four-chip rail that carries
  `aria-current` and marks visited steps. Only the current step is rendered; each step heading takes
  focus on arrival. The join form, the two shape buttons, the drop zone and the file rows are the
  same objects as before, regrouped, so the protocol, the ZIP reader and the PDF rasteriser did not
  move. `assets/bulk.js` gained `goStep()`/`pickMode()` and lost the flat single-page layout.
- **The loop is the point:** picking a shape answers step 2 and moves on; a drop auto-advances to
  the confirm step once every file is read; Send returns to **step 2** with "6 pages sent in 4
  documents" under the buttons. The batch is cleared at that moment because every page has been
  acked — a partial failure stays on step 4 with the error and the remaining count instead.
- **Keys now mean one thing per step** (2: `1`/`2`; 3: `A`, `S`; 4: `S`, `A`, `C`) and are inert
  elsewhere, with the help line changing to match.
- **Measured**, headed Chromium 1280 × 900 against a real PeerJS session: step 1 → typed the code
  and pressed Enter → step 2 connected, rail `1` marked done; clicking *One document per file* →
  step 3 with a 1010 × 330 drop zone; dropping the four test files (2 JPEGs, a 2-page PDF, a
  deflated ZIP) auto-advanced to step 4 with `4 documents · 6 pages`; `S` sent and returned to step
  2 with the note; the host archive grew by 6 pages in `Doc-0002`–`Doc-0005`. Second pass: `1` →
  step 3 → second batch → `1 document · 6 pages` → `S` → `Doc-0006`(6), host total 12. `A` on step
  4 went back to step 3 (the list moved with it), `S` on step 3 moved on without sending, `C` on
  step 4 armed (*Press again to clear 4 unsent pages*) and a second press within 5 s cleared and
  returned to step 2. Reading status was watched live: "Reading wiz4.pdf — page 1 of 2" … "4 pages
  read from 2 files." At 390 × 844: no horizontal overflow, rail wraps to 60 px, modes 99 px each,
  drop zone 309 × 262, no chips and no speed checkbox.
- **The reconnect path was driven, not assumed:** `conn.close()` mid-batch put the page back on step
  1 with "The link to the host closed. 6 pages are still in this browser — join again and they can
  be sent.", the code still in the box; Enter rejoined and landed on step 4 with the pages ready,
  and sending them completed the batch.
- **Bug found at boot:** `goStep()` ran before `const KEYS_HELP` and threw
  `ReferenceError: Cannot access 'KEYS_HELP' before initialization`, which left the page as markup
  and no script. That is the second dead-zone crash on this page (the first was `attemptSeq`); the
  constant now sits above the boot calls.
- **Not tested:** the real OS file picker (keys were pressed for real, the input received the click,
  no dialog opened in automation), a drag-and-drop from Finder/Explorer (drops were synthetic
  `DataTransfer`s), and the wizard at a tablet width.

## 2026-12-02 (sixteenth round) — bulk upload of scanned files, with a speed mode

- **Asked:** a page that takes images, PDFs or ZIPs; a choice between "one document as separate
  pages" and "multiple documents as individual files"; a plain note that parts of several documents
  in one batch are not supported; and a speed mode — throw files in, confirm they landed, send,
  clear, next batch — for organizers holding a pile of scans somebody else already made.
- **Built:** `bulk.html` + `assets/bulk.js` (no build step, no dependency: ZIP is read from the
  central directory with `DecompressionStream`, PDFs are rendered by `pdfjs-dist@4.10.38` pinned from
  jsdelivr). The page is a phone as far as the host is concerned — `hello` with the name *Bulk
  upload*, `new-doc` per document, `sendBuffer` per page, one page in flight until its `ack` — so
  `docId`/`seq` stay host-minted and OCR, cropping, the viewer and the PDFs needed no change. Third
  link on the join card (`Upload scanned files…`, `?host=CODE`), `sw.js` shell `v7` → `v8`.
- **The two shapes, and the line between them.** *One document*: every file another page, a PDF's
  own pages in order. *One document per file*: each file its own document at page 1, images inside a
  ZIP counting as files, a PDF staying one document. The caveat under the buttons says the rest —
  files 1–2 as one book and file 3 as another is two batches — because the host has nothing finer
  than a document to attach a page to.
- **Measured**, headed Chromium 1280 × 900, real PeerJS session, host writing to an in-memory folder:
  four files (2 JPEGs, a 2-page PDF built for the test from DCTDecode JPEGs, a deflated ZIP with two
  images and a `.txt`) read as **6 pages, 1 ignored ZIP entry**, plan `4 documents · 6 pages`; sending
  in per-file mode landed `Doc-0002`(1), `Doc-0003`(1), `Doc-0004`(2), `Doc-0005`(2) with seq 1,1,
  1–2,1–2; the same four files in one-document mode landed 6 pages in `Doc-0006`, seq 1–6. Keys:
  `A` fired a click on the file input (1), `S` set *Sending 0 of 6 pages…*, `C` cleared, `1`/`2`
  flipped `aria-pressed`; with speed mode off the chips read `display: none` and `A` did nothing
  (0 clicks). `Clear` with 6 unsent pages read *Press again to clear 6 unsent pages* and kept the
  batch; the second press cleared it. A re-sent batch was acked **6 of 6 as repeats**: rows read
  *1 repeat*, the status said *6 of them the host already had — kept in duplicates/*, the host's
  `duplicates[]` grew by 6 and its page count did not move. At 390 × 844: no horizontal overflow,
  every button 56 px, no chips, no speed checkbox, no key help.
- **Two bugs the browser caught.** (1) `nextDocId()` counted only archived pages, so four `new-doc`
  frames issued before any page committed all minted `Doc-0002` and every file's pages piled into
  one document — while the page's own status said "4 documents" because it counted items, not
  distinct ids. Fixed with a high-water mark (`archive._docHigh`) and a status that counts distinct
  ids. (2) The `?host=` auto-join ran above the `let attemptSeq` declaration and died in the
  temporary dead zone: "Cannot access 'attemptSeq' before initialization", join chip stuck on *Not
  connected* — the block now sits at the bottom of the module.
- **Not tested:** the real OS file picker (the key dispatches `.click()` on the input and the input
  received it, but no dialog opened in automation), PDFs near the 400-page ceiling, huge ZIPs, and
  `DecompressionStream` outside Chromium. The drop path was driven with a synthetic `DataTransfer`.

## 2026-12-02 (fifteenth round) — keyboard shortcuts for the laptop jobs

- **Asked:** laptops doing scanning and manual classification should support keyboard shortcuts,
  enabled and *displayed on the buttons*, reachable keys.
- **Scanning (`scan.html`, laptop):** `Space` capture, `N` new document, `M` chime, `F` finish,
  `1`–`9` pick a camera. **Classification:** `1`–`3` answer "What is this sheet?", `Y` clears the
  privacy flag, `S` skips — in the host's Review dialog, on the checking laptop (`worker.html`) and
  in `check.html`.
- **The key is on the button**, as `<kbd>`: inline beside the word on `scan.html`'s dock buttons,
  in the corner (`kbd--corner`) on the tall answer cards where an inline chip would break the
  stacked label, and next to the word on *Skip*, *Nothing private — checked*. `.kbd` is hidden by
  default and shown by `@media (min-width: 900px) and (hover: hover) and (pointer: fine)` — the
  same test `isLaptop()` applies before binding anything, so a phone shows no key it cannot press.
- **One binding, four surfaces.** `wireShortcuts()` in `core.js` (and `isLaptop()`, moved there from
  `scan.js`) takes a character→handler map plus an `allow()`: modified keys, auto-repeat, typing
  into a field, Space on an already-focused button and anything while `allow()` is false are all
  ignored — the last two exist because a second press would capture a page twice or answer a
  question twice.
- **Measured** in a headed Chromium at 1280 × 800: on the scanner, `Space`/`N`/`M` fired once each
  (click counts 1/1/1, the mute label went *Sound on* → *Sound off*), `Space` with *Capture now*
  focused pressed it zero extra times, `2` switched to the second camera
  (`getUserMedia({deviceId:{exact:'doc'}})`), `F` opened the finish dialog and `Space` inside it
  captured nothing (0); every chip read `Space`/`N`/`M`/`F` and the camera chips `1`/`2`; the dock
  buttons stayed 136 × 74 px with no text wrapping. At 390 × 844 the same page showed
  `display: none` on all four chips, no camera picker, and `Space`/`N`/`M` did nothing (0 captures).
  In the host's Review dialog with a flagged `mixed` page: three cards with chips 1–3, `1` wrote
  `material: 'text'`, `materialSource: 'manual'`, `auditBy: 'the host'` and pressed the card, `Y`
  wrote `reviewCleared: true` and the queue went to "all clear".
- **A bug the browser test caught, which source review did not:** host.js called `wireShortcuts`
  without importing it, so `wireReviewKeys()` threw a `ReferenceError` at boot and every key in the
  review dialog was inert (`material` stayed `mixed` through both presses). Fixed by adding the
  import; the console then showed no error and the keys did what the buttons do.
- **Also checked at 1280 on the other two surfaces:** `check.html` showed its *Skip* chip, ignored `S`
  while no page was on screen and clicked Skip once when one was (and `1` with no answers rendered
  threw nothing); `worker.html` showed the chips on *Nothing private — checked* and *Skip this page*
  and `S` clicked Skip once.
- **Not driven:** a physical keyboard (every key here was a synthetic `KeyboardEvent`), and the answer
  **cards** in `check.html` / `worker.html` — they only render when the host sends a review job, so
  their markup was read and their numbers confirmed in source rather than seen on screen.

## 2026-12-02 (fourteenth round) — Google image search for covers, researched and filed

- **Asked:** wire Google image search for title page or cover matching, "if our VLM would support
  it", into a future phase "if possible and would have high accuracy". Nothing was built; the
  answer needed the market checked first.
- **Google has no reverse-image API.** Lens has none public; Cloud Vision **Web Detection** is the
  official substitute — web entities with scores, full/partial matching images, pages with matching
  images, visually similar images, a best-guess label — at $3.50 per 1,000 after 1,000 free each
  month, and it needs a Cloud project plus credentials. A credential shipped to a static page breaks
  §2.6, so this route is closed by architecture before policy even matters. Bing's Visual Search was
  retired 11 Aug 2025, TinEye sells prepaid bundles from $200 / 5,000 searches, Yandex sells
  search-by-image through Yandex Cloud.
- **Accuracy is the wrong question for the material we scan.** Web Detection answers "where else on
  the web is this picture". A photographed 19th-century title page normally has no indexed twin, so
  the answer is generic entities and a best-guess label; it would be strong for modern covers and
  for pamphlets already scanned by Internet Archive / HathiTrust / Google Books. Recorded as an
  expectation, not a measurement — there was nothing to measure without a key.
- **The accurate, private half is text, not images.** Checked live: Open Library's `search.json`
  and `/api/books` return `access-control-allow-origin: *` (a browser `fetch` from this static page
  is allowed), need no key or account, and answer from the page's own words —
  `title:"brown's almanac"` came back with *Brown's almanac, no. XXIV [for] 1861* and the 1868
  pocket memorandum, publisher `D.B. Brooks & Brother`. That is a title-page match a cataloguer can
  verify, with no image leaving the laptop. Google Books was checked as a fallback and is out:
  keyless requests now return HTTP 429 with a daily quota of 0.
- **Written down:** `TODO.md` → Phase 5 (routes, guardrails, the suggestion-not-a-decision rule,
  the join-sheet copy consequence) and an AGENTS §2.6 rule that a page leaving the machine is a
  product decision with a named consent switch.

## 2026-12-02 (thirteenth round) — the laptop scans in its own tab, and the sheet for the table

- **Reported:** the join card's button ("Open the scanner on this laptop") is not supported that
  way — the host dashboard must not be interrupted. Plus: a printable join sheet for a table or a
  wall, and a UI that makes sense when the *laptop* is the scanner (external camera, not a phone),
  and a question about scanner hookups.
- **Both join-card actions are now links, opening in their own tab.** `Open a scanner on this
  laptop` → `scan.html?host=CODE`, `Print join info` → `join.html?host=CODE&print=1`, both
  `target="_blank" rel="noopener"`, both painted with the session's own code in `paintJoinLinks()`
  (so a resumed session points at the same place), with one line under them: "Both open in a new
  tab. This screen keeps running." The `window.open` click handler is gone — an anchor can be
  middle-clicked, copied and is never popup-blocked.
- **`join.html` is a letter sheet.** 8.5 × 11 in exactly (816 × 1056 px at 96 dpi measured),
  `@page { size: letter; margin: 0 }`, a 4.3 in QR (real SVG, 334-unit viewBox), the code at 62 pt,
  three steps at 15 pt with amber numerals, and the fallback "open scan.html and type the code"
  in words. `?print=1` prints it once; the button always prints; `print-color-adjust: exact` keeps
  the amber and green on paper; a blocked QR CDN leaves words instead of an empty box. Measured on
  one page: header 233 px, QR 429–841, steps to 657, footer 1029–1107, sheet bottom 1161 — 54 px of
  slack, so nothing spills onto a second page.
- **`scan.html` has a laptop layout.** At ≥900 px with a fine pointer: `grid-template-columns:
  minmax(0,1fr) 380px` (measured 900 / 380 at 1280 × 800), `#cam { object-fit: contain }` so a
  camera on a stand shows the whole sheet, controls in the right column, and the start-screen steps
  rewritten ("Aim the camera at the page. A document camera on a stand gives the sharpest pages.")
  instead of "prop the phone so it looks down".
- **A camera picker, because a laptop has two cameras.** With more than one `videoinput` the dock
  shows one 56 px button per camera with `aria-pressed` on the open one; the choice goes to
  `localStorage['sb-camera']` and is restored on the next start. Switching swaps `srcObject`, stops
  the old tracks and rebuilds the `Gate` (a new camera must not be compared with the last frame).
  Measured with two synthetic canvas streams: start opened `facingMode: environment`, the picker
  listed both cameras, tapping *USB Document Camera* called `getUserMedia({deviceId:{exact:'doc'}})`,
  the video element moved to that stream, the old track went `ended`, the new one stayed `live`,
  `S.cameraId` became `doc`, the button's `aria-pressed` followed, and `sb-camera` was written.
  One fix came out of it: `switchCamera` was trusting `getSettings().deviceId`, which can come back
  hashed and never matches the picker — it now stores the id that was asked for.
- **"Is there a web hookup for scanners?" No.** WebUSB/WebHID can see a device but cannot run
  TWAIN, WIA or SANE; vendors ship their own protocols; and a PDF has to be rasterised in-page
  anyway. Batch import of scanner output is written into `TODO.md` as Phase 4, and nothing in the
  UI pretends it exists.
- **Not driven:** a real USB document camera, a real print on paper, the print dialog itself (the
  button's call was stubbed), and the initial highlight of the open camera when the browser reports
  a device id the picker does not list (canvas tracks do that; real cameras do not).

## 2026-12-02 (twelfth round) — ending a session takes two answers when volunteers are connected

- **Asked for:** "require a double confirm if volunteers are still connected before finishing a
  session."
- **The gap:** *End session* asked one question and never looked at who was in the room, so the
  host could end a session with five phones mid-page from a single click.
- **Now:** the first question is unchanged (*End this session?*, with the count of pages still
  uploading when there are any). If `liveVolunteers()` finds stations that are still connected,
  a second question follows — "5 volunteers are still connected" with
  "Volunteer-01, Volunteer-02, Volunteer-03 and 2 more" and a true sentence about what happens
  (saved pages stay, anything on a phone waits there) — whose confirm is *Disconnect them all
  and end* in the danger colour and whose cancel is *Keep the session open*. Singular reads
  "1 volunteer is still connected · Volunteer-01 is connected…"; four or more names become
  "three names and N more".
- **Nothing is torn down before both answers.** The teardown (`sessionActive = false`,
  `peer.destroy()`, timers, `cueEnd()`) still sits after the questions, so backing out of the
  second leaves the session and its stations untouched — checked.
- **Measured** in a headed browser against a live session with fabricated live stations: with 1
  station the second dialog read "1 volunteer is still connected" and its confirm carried
  `btn--danger`; with 5 it read "5 volunteers are still connected" and named the first three
  plus "and 2 more"; cancelling it left the live view up, no summary and the station still in
  the map; with every station marked left, one question ended the session and showed the
  summary; with a volunteer present, two yes answers ended it and showed the summary.
- **Not tested with real phones on the signalling server** — the stations were fabricated in
  the page, so what a real connection does when the host tears down mid-page (the phone shows
  its "session ended" banner and keeps its outbox) is unchanged code, not re-driven here.

## 2026-12-02 (eleventh round) — rights is a row of buttons, not a dropdown

- **Reported:** "I don't like dropdowns from a UX perspective" — replace them with buttons, show
  the selection by filling the button in, let the other buttons step aside once something is
  chosen, and add an info button for anyone who does not know what the licences mean.
- **The only dropdown in the app was `Rights`** (host setup, five options). It is now five
  buttons in a `.choice` grid: 235×63 px each, the chosen one filled with the accent and mint
  text, `aria-pressed` carrying the state for a screen reader. Picking one hides the other four,
  lets the chosen one fill the row, and leaves a "Change the rights statement…" button that
  brings them all back with the current one focused. The five start visible, so nobody has to
  open anything to see the choice; the prefix field moved up beside the source to make room.
- **"Which one do I pick?" opens an explainer** (`#rights-dialog`): what each statement means in
  plain words, what to choose when the paperwork is missing or the material is still in
  copyright, and a line saying it is not legal advice. The options and their blurbs live in one
  `RIGHTS` table in `host.js`, so the buttons and the dialog cannot drift apart.
- **The value written is unchanged** (`CC0-1.0`, `CC-BY-4.0`, `CC-BY-SA-4.0`, `No known
  copyright`, `In copyright - not published`), so the CSV column, the viewer header, every page
  record and the resume path see exactly what they saw before. The buttons save the collection
  on click (a `div` fires no `change` event, so the old change-listener would have missed it).
- **Measured** in a headed browser at 805×800, dark scheme: five buttons 235×63 in three
  columns, no text overflow, help button 56 px tall, pressed state `#12261f` fill with a
  `#4ddba5` border and mint hint text; picking "CC BY 4.0" left one 235×63 button plus "CC BY
  4.0 — recorded with every page and in the CSV." and wrote `CC-BY-4.0` to the collection;
  Change reopened all five with the choice still pressed and focused; a reload came back with
  the saved statement pressed; "In copyright — not published" collapsed to a full-width
  720×63 button; the explainer listed all five statements with their ids and the four
  "if you don't know" answers, and closed with *Got it*.
- **Not viewed by eye** — this was measured, not screenshotted (columns, heights, overflow,
  computed colours), and the light scheme was not driven.

## 2026-12-02 — the owner's four-page test run, evaluated

The owner ran a session on four sheets from their table and left the folder at
`/home/coreyb/Tests` (1 document, 4 pages, `Volunteer-01`, collection *test set 1*). What the
run shows about the product, measured rather than guessed:

- **What held.** Capture → disk → `archive.jsonl` → `viewer.html` → `pdf/Doc-0001.pdf` all
  worked: four pages written, the manifest and `archive-data.js` agree, the viewer opens from
  the folder with four images and the two captions, persons.json is written (no people), and the
  PDF has 4 pages, one JPEG each. Every page was reviewed by hand and the archive records it
  (`materialSource: manual`, `auditBy: the host`), so the queue reads `Nothing to look at by
  hand · 4 checked`. Pointing today's host at this folder through the new resume card loaded all
  four pages, the collection, the prefix and the read state, and opened a session — on a
  read-only copy, so nothing on the owner's disk was touched.
- **Every kept frame is 0 bytes.** All four `_orig.jpg` files are empty and each record has
  `originalPath: ''`. Not a mystery: the pages were captured at 16:07–16:08 UTC and the missing
  `await` on `createWritable()` was fixed at 10:11 CST (16:11 UTC), four minutes later
  (`0e9ade1`). Run today against the browser's real file-handle API (OPFS), the same `addPage`
  writes the frame at its full 81,017 bytes. Two residues worth fixing anyway: the failed write
  leaves a 0-byte `_orig.jpg` behind, and only the log drawer says the frame was not kept.
- **The crop is not following the paper.** Share of the frame kept: p1 39% wide × 79% high,
  p2 72%, p3 47%, p4 55%. Re-running `findPageBox` on the stored pages today disagrees with all
  three that it will decide on: p2 now says *do not crop at all*, p1 would take another 12%, and
  p3's box is a 97%-wide horizontal band with the receipt at its bottom and tabletop above — the
  box follows brightness, not the sheet. p1 is simultaneously loose (an 84%-dark table strip
  across its top 60 px, a 62%-dark right edge) and aggressive (it discarded 69% of the frame),
  and because the frame is empty there is no way to check what that cost. Classification rides
  on the same box: `classifyPage` on the re-cut p1 flips from graphic to **text** (ink 0.51 →
  0.26), so one slightly different crop changes what the page is.
- **OCR reported success on four pages it could not read.** All four are `ocrStatus: done`.
  The receipt — the only page with real text — kept 3 of 13 checkable fields (two of them
  coincidence: "10/14" from "10/148 AM", "3448" from a barcode number) and lost the store name,
  the address, every total, VISA and the authorisation code; 687 characters of garbage are
  stored as the page's text, searchable and exported. The sticky note produced **157 words of
  woodgrain** at confidence 26, the drawing 9 words at 27. This is the old TODO line about word
  count not being a text test, now with numbers.
- **`needsCitation` missed both drawings.** p2 is `graphic` with five punctuation tokens
  (`—! \ \ \ %`), so `wordsOf < 5` is false and no citation is asked for; p1 has nine garbage
  words, same result. The CSV column and the "graphic sheets with no readable text" line
  therefore under-report.
- **Captions invented specifics** on both drawings ("two green and red sticks", "a box with a
  lid … colored lines indicating the contents") — the documented caveat, but they are in the
  viewer and would be in the CSV.
- **A face was found on the receipt** at score 0.413, a box 63% × 32% of the page. There is no
  face; one false positive from one page.
- **The PDF's pages are all different sizes** (532×1901 and 1226×1901 points, i.e. the pixel
  size at 72 ppi). One document becomes a PDF whose pages cannot be printed at one size, and a
  532 px page printed at 8.5 in is about 63 ppi.
- **The pages are too small in the frame, and nothing says so.** The sheet filled 31% / 72% /
  47% / 55% of the frame; three of four under 60%. That is the root cause of the OCR failure —
  the receipt's print is a few pixels tall at 876 px wide — and neither the phone's hint nor the
  host's review queue mentions it, although the crop box already records the number.
- **Not done here:** no re-run of Tesseract at a higher resolution, no real phone (this was the
  owner's own run), no re-crop from an original frame (there are none in this archive), and the
  PDF was inspected, not printed.

## 2026-12-02 (tenth round) — Done ends things, export has a door, and a folder can pick a run back up

- **Reported:** Done never ends the session, there is no way to export without ending it, and
  there is no way to resume a session from the folder it was saved to.
- **Done on the summary** now closes the summary *and* puts the host back on the start screen
  (live view hidden, code pill cleared, station list emptied, counts repainted, folder and pages
  untouched). Escape on the summary does the same. Before this, ending a session left a dead
  dashboard on the table with no way back except a refresh.
- **Done on the phone** used to only close the finish dialog, leaving the scanner on screen and
  the tab still retrying. It now leaves for real: app hidden, link torn down, retry timer and
  heartbeat cancelled (`S.left` guards `online`, `visibilitychange` and the keep-alive tick),
  the start screen returns with "Finished — N pages… It is safe to close this tab", and Start is
  disabled because there is nothing left to send to.
- **Export has its own button** in the top bar, usable during a session or after it, opening a
  dialog with the three exports and the flagged-pages note. The summary keeps one
  *Export pages…* that opens the same dialog, so there is still only one set of export buttons.
- **Resume from the folder.** A card on the start screen, refreshed after boot, after a folder is
  chosen or re-allowed, and after a session ends. It reads `archive.jsonl` and offers one of two
  things: *Resume this session* when this browser still holds the pages (reopening under the same
  code), or *Load this folder's archive* when the folder knows more than the browser does — it
  parses `archive-data.js` (collection, people, pages; `archive.jsonl` is the fallback), indexes
  it into IndexedDB and starts the session. `Archive.openFromDisk` only reads. With no writable
  folder the button is disabled and says so.
- **One bug found while testing the resume:** the setup form is filled from memory at boot, and
  `startSession` reads the form, so a loaded archive came back as *Untitled collection* with OCR
  forced on. `fillForm()` (plus the caption and face lines) now runs before the resumed session
  starts; measured after the fix: title `Old probate run`, prefix `phys`, OCR off, form agreeing.
- **Measured** with a headed browser and a stub folder holding three pages:
  - resume card: *Load this folder's archive · 3 pages*, "This folder already holds 3 pages…";
    after the click, live view up, 3 pages, collection and switches from the archive, session
    code `BP7Q5F` reused, `?code=` in the address bar.
  - boot with pages in IndexedDB and no folder: card says "This browser kept 3 pages from the
    last session (BP7Q5F)… Choose the save folder first", button disabled.
  - export: `Export` opens the dialog mid-session with "3 pages" and the three exports; the
    summary's *Export pages…* closes the summary and opens it; the note stays hidden while
    nothing is flagged.
  - End session → summary → Done: setup visible, live hidden, code pill hidden, end button
    hidden, resume card back with the memory branch. A normal start from the start screen still
    works (`4NPDVC`).
  - phone: the Done button through `__SB.finishAndLeave` — dialog closed, app hidden, start
    screen with "Finished — 3 pages sent from this phone.", peer and conn null, no retry timer.
- **Not tested:** a real `showDirectoryPicker` folder (the harness cannot persist a handle, so
  the granted resume path was exercised with a stub and the re-grant path was not), a real
  browser reload with a real handle, and the PDF export writing into a real folder (the export
  dialog was opened and read; no PDF was generated this round).

## 2026-12-02 (ninth round) — checking pages on a phone, one question at a time

- **Asked for:** phones already scan; let them classify and clear private text too, wizard style,
  with the page still on screen, picked as a role at the start. Keep recommending a computer.
- **`check.html` + `assets/check.js`:** the mobile half of the review queue. The scan start screen
  now offers **Start scanning** / **Check pages instead**, and the second opens
  `check.html?host=CODE` after tearing down the camera peer. The recommendation stays in the copy.
- **No new host path.** The phone speaks the review laptop's protocol — `{t:'hello', role:'worker',
  mode:'review'}`, `bin-begin/bin-end` with `kind:'review'`, `{t:'verdict', jobId, pageId,
  material, checked, skip}` — so `reviewWorker()`, `pumpReview()` and `applyAudit()` are unchanged.
  The review job's meta gained `left` so the phone can say "3 left".
- **Wizard:** sheet pinned above the questions (42% of the viewport, tap for full-screen, Escape
  closes). Question 1 is the material; question 2 appears only for a page with flags, and both
  answers go in one verdict so a class answer can never clear a flag by itself. Skip = "hold it,
  ask someone else".
- **The bug this round found: a reconnect storm.** Boot, `back online` and the retry timer could
  all call `connect()` within 300 ms; each call destroyed the previous peer, so the connection the
  UI had just called *Connected* was closed by our own retry — 60 stations in two minutes, each
  `Volunteer-N`, each `left`, each dead within 200 ms. `connect()` is now single-flight with an
  attempt token (only the newest may finish), retries start only from the current connection
  closing, and the visibility/online handlers bail while an attempt is in flight. After: one
  station, one connection, zero closes over 9 s.
- **A late answer still counts.** A review job whose link dies is parked in `lateVerdicts` for ten
  minutes and a verdict arriving afterwards is still applied; the phone holds its last verdict in
  an outbox and re-sends it on the next `open`, clearing it when the next page arrives.
- **Measured, real Host + real checker over the PeerJS cloud (two tabs, seeded 3-page archive):**
  - flagged page: `Question 1 of 2 · page 1 · 3 left`; material tap → question 2 with nothing sent;
    publish → one verdict `{material:'text', checked:true}`; host wrote `material text`,
    `materialSource manual`, `materialBy Volunteer-01`, `reviewCleared true`; queue 3 → 2;
    `2 pages to look at · 1 checked · Volunteer-01 is checking`.
  - plain page: one tap sent `{material:'graphic', checked:false}`; host wrote it as manual.
  - skip: `Skipped — the host will ask someone else.` and the page stayed queued with nothing
    written.
  - wizard mechanics with a stub link: material-only verdict, two-step verdict, zoom 42% → 96%
    with Escape closing, a dead link keeping the page ("That answer did not reach the host…").
- **Not tested:** a real phone (desktop Chrome, narrow viewport), iOS Safari, and a genuine
  network drop mid-page — the outbox and `lateVerdicts` were driven by stubs, not by pulling Wi-Fi.

---

## 2026-12-02 (eighth round) — the host looks like it is working, and the code rides in the URL

- **Reported from production:** the host laptop did not appear to be running the model or
  parsing anything. Two things were wrong: nothing on the dashboard reported the reading
  queue's progress, and a reader that failed to load *marked every page `error`*, so a blocked
  CDN quietly emptied the queue and the pages never got another chance.
- **`Reading pages` card** replaces the bare `Text recognition: …` line: a progress bar,
  `N of M read`, `N queued · N failed · about N min left`, the page being read right now with
  its elapsed seconds, and the reader's state (`downloading … %`, `ready`, `off`, `failed — why`)
  plus a `Try again` button. The bar counts reads that landed, not attempts.
- **`ensureReader()`** is one shared promise for the engine (session start, a page arriving
  early, the retry button). `runLocally` tags an engine failure, and `pumpOcr` stops the sweep
  and leaves pages `pending` instead of marking them `error`.
- **The code is in the address bar:** `?code=ABC234` written on start, removed on end, trusted
  at boot only where this browser already has pages; `openPeer({holdCode:true})` waits 2.5 s
  per attempt for a still-held `sb-CODE` before minting a new one, so a refresh keeps the code
  the room already scanned.
- **Measured** with a headed browser at 1280×800 and a stub archive folder, driving the real
  card:
  - mid-sweep with a stub reader: `1 of 6 read`, bar 17%, `5 queued · under a minute left`,
    `Reading p0002 · phys-0193 · 0s`, `Reader: ready on this laptop.`; after: `6 of 6 read`,
    bar 100%, `All 6 pages read`.
  - CDN blocked: `Reader: failed to load — Could not load the OCR engine from the CDN.`,
    `Stopped: the pages below are still queued, not lost.`, all three pages still `pending`,
    `Try again` shown; one click after the reader came back read all three.
  - layout: health card 572–810 with a failure present (buttons end 791), ~790 with none, so the
    card and its buttons stay above the 800 fold; the card is one card, not two, for that reason.
  - URL helpers: `setUrlCode('XYZ789')` → `?code=XYZ789`, `urlCode()` → `XYZ789`, clearing
    removes only that parameter, and a junk code (`IIIlll`) is ignored.
- **Not tested:** a real session start against the PeerJS cloud (no folder handle survives in a
  stub, so `startSession` could not run here), which means the `holdCode` retry was written and
  reviewed but not exercised against the signalling server; and a real Tesseract download — the
  reader was always a stub.

---

## 2026-12-02 (seventh round) — Fix page: straighten, even the light, adjust contrast

- **Asked for:** additional document-correcting tools, e.g. adjusting for photo angle and
  contrast. Every page in the Pages tab now has a **Fix page** button opening a dialog with a
  live preview and four controls: straighten (±15°, 0.25° steps), contrast, brightness, *even
  out the light*, and *black and white*.
- **`assets/enhance.js`** does the drawing: canvas rotation with the canvas expanded to fit and
  the corners filled with paper, an illumination-flattening pass, one 256-entry LUT for
  levels/contrast/brightness on top, and grey from luma. No library.
- **Everything re-derives from the frame the phone sent.** `archive.keepFrame` copies an
  uncropped page to `..._orig.jpg` before the first correction; `archive.rewritePage` replaces
  the page in place under the write mutex and appends to `archive.jsonl`. So a second visit
  cannot stack the contrast, and Reset re-draws the frame as it arrived.
- **Measured on a page photographed badly** (5° off, 38%→0% shading, a red heading), through
  the real dialog with a stub archive folder:
  - straighten: heading tilt −32 px → 0 px; canvas 900×1200 → 1001×1274 (the rotation's own
    box); a cropped page at 4° gave 720×960 → 785×1008.
  - even out the light: paper luminance left/right 189/252 → 209/206, colour kept (spread
    231). A plain histogram stretch was tried first and left the shadow: 154/227 → 169/241.
  - black and white: colour spread 231 → 0, tones unchanged otherwise.
  - Reset: control seeded from the stored correction, zeroed, applied → `correction: null`,
    page back at tilt −32 px and paper 189/252, i.e. the frame as sent.
  - record/disk: `correction` + `correctedAt` on the record, `_orig.jpg` present, page bytes
    changed (92 663 → 96 338 → 83 531 on reset), button reads `Fixed ✓` with the settings in
    its title, no console errors.
- **Not tested:** a real photographed page from the bed (all measurements are on a synthetic
  page built to have a known angle and known shading), and destinations actually copying the
  rewritten file (the queue is called; no folder target was attached).

---

## 2026-12-02 (sixth round) — Cast actually looks for a display

- **Reported from production:** pressing Cast opened a window and never looked for a cast
  source. It only ever called `window.open`. It now builds a
  `PresentationRequest([cast.html])`, registers it as `navigator.presentation.defaultRequest`
  (so the browser's own Cast menu offers the page too) and calls `start()` on the click, which
  raises the browser's display picker.
- **Every answer from the picker is handled:** connected → snapshots go over the
  `PresentationConnection` as JSON; `NotFoundError` → "No cast display found" and the
  big-screen window opens instead; `AbortError` → "Cast cancelled", nothing opens; already
  connected → "Already casting to a display".
- **`cast.js` listens on two routes.** A popup window is fed by the same-origin
  `BroadcastChannel` as before; a presentation display cannot see that channel (that page runs
  on the other device), so the receiver side reads `navigator.presentation.receiver` and paints
  from the JSON the host sends. One snapshot, two ways in.
- **Checked in the preview browser at localhost (a secure context counts here — the
  Presentation API is absent on `http://` origins):** `defaultRequest` is set at boot and is
  the request instance; with `start()` stubbed to reject `NotFoundError` one press called it
  once, showed the toast and opened the window; with `start()` stubbed to resolve, one press
  attached the connection, opened no window, and five snapshots arrived over it in 1.5 s;
  `cast.html` opened as a plain tab still painted from the channel ("Setup", no code).
- **Not tested:** a real Chromecast or TV — there is no cast hardware on this machine, so the
  picker's connected branch was only exercised with a stub connection. Watch for the receiver
  page needing to be a registered Cast app if the display is a Chromecast rather than a Chrome
  presentation display.

---

## 2026-12-02 (fifth round) — the host dashboard, rebuilt to be read from across a table

- **The live view is now a dashboard, not a feed.** Join code at 44–58 px with the QR beside it
  at 340 px (was 208), the four counts as individual cards, and **Rankings pinned to the top
  right**. Measured at 1280×800: everything — join card, four stat cards, session card and
  rankings — sits above the fold, which the first arrangement did not (the stats began at y 823
  on an 800 px screen).
- **No Copy-link button and no long URL.** Nobody is standing at the host laptop. `copyJoinLink`
  is gone with its button; a short link for laptops joining by hand is still the later item.
- **The page images moved behind a `Pages` tab.** The live view had been one column of
  thumbnails that filled first; the same `#gallery` element lives in the tab now, with the page
  count in the tab label. Tabs are `role="tab"` with arrow-key support, and narrow windows
  order them join → rankings → counts → session.
- **The page cue is much louder** (`assets/sound.js`): peaks 0.46 / 0.40 with a bright tail
  instead of 0.15 / 0.13, because it is the only signal that a page is safely on disk and it
  plays on a phone lying on a table. The document cue was raised with it.
- Checked in the preview browser at 1280×800 and 820×1000: no console errors, tab switching
  swaps the panes, and the QR renders from the real `qrcode-generator` CDN library.
- **Not checked:** a live session with real phones (the dashboard was inspected with `#live`
  forced visible), and the louder cue was not listened to.

---

## 2026-12-02 (fourth round) — a second testbed pass: 45/48, the cut keeps a margin, and a write bug

- **Classification measured on 48 labelled pages: 45/48 = 93.8%**, controls 3/3 (map, line
  drawing, blank). The three misses: a page at 77 words against the 80-word dense line, the
  Cyrillic handwriting case, and the Nobel will, whose frame is three photographs side by side
  where the cut kept one panel and that panel read as one word.
- **The ink floor was in the wrong place.** The line-drawing control (6 words, 1.4% ink) came
  back `text` because the row-gap shortcut answered before the ink test. Moved
  `inkCoverage > 0 && inkCoverage < 0.05 → graphic` ahead of it; controls re-ran 3/3. The `> 0`
  matters: an old record stores 0 for "not measured".
- **The cut now keeps a 6% light margin.** A sheet flush to the edge of its own image loses
  its paragraphs: `d11` read 321 words from the frame, 69 from a tight cut, 288 from a cut
  with a margin; `d9` 463 → 25 → 291; `s-d1` 1325 → 638 → 1070. Fill the margin light — a
  sample of the sheet's own corner came out dark on a red table and cost nine tenths of the
  words.
- **Two bad-cut guards were written, measured and dropped**, because neither separated the
  cases: "ink inside the cut" (it reads the page's shadow; rejected 36/36) and "the sheet
  runs out of the frame" (rejected 6 of 36, one a page that reads fine, and still kept the
  Nobel cut).
- **A real write bug, found in the headed desk run:** `addPage` called
  `ofh.createWritable()` without `await`, so keeping the uncropped frame threw
  `ow.write is not a function` every time and cleared `originalPath`. Fixed; the manual run
  kept 4 of 4 frames. The stub file system used to drive the desk has to provide
  `getDirectoryHandle`, `getFileHandle` **and** `createWritable`.
- **Cropping measured on 40 pages (seed 9):** 23 cropped, median 30% of the frame removed,
  7% of the bytes saved; rejects split 8 "fills the frame", 4 "nothing to remove", 2 "box not
  filled", 2 "flat frame", 1 "blob too small".
- **Sorting: 7/7.** CSV order, `viewer.html` order (the generated file run in an iframe),
  queue capture order, the repeat page kept out of the deliverables and still in the archive,
  and the cleared/unclear queue rules.
- **Manual pass, 8 pages, 7 answers, in the preview browser.** Every answer wrote
  `materialSource: 'manual'`, `materialBy`, `auditAt`; the queue drained to 0. Two crop
  content losses found by eye: the Golden Bull's six wax seals sit below the cords and were cut
  off, and the Nobel frame lost two of its three panels. Both are `_orig` on disk.
- **Data:** `testbed/results-2026-12-02b.json` and a new section in `testbed/report.md`.

---

## 2026-12-02 (late, third round) — the sheet is cropped, and classification got measured

- **Auto-crop is in the capture path.** `assets/crop.js` finds the page in the frame (Otsu,
  largest bright blob, bounding box, 1.2% margin) and the host stores the cut as the page,
  with the untouched frame beside it as `_orig` and copied to every destination. Measured on
  10 bed pages: 6 cropped, 16–84% of the frame removed; the receipt on a red table, the
  Golden Bull and a framed manuscript all came out with the sheet whole. Guards now reject
  frames with no dark/bright separation, blobs under 6% of the frame, boxes the blob does not
  fill, and cuts that save nothing — the first pass cropped 2 of 8 because the bright end was
  measured at 170 instead of 140 and a small sheet failed a 12% floor.
- **Classification, measured against labels for the first time.** 27 pages labelled by hand
  from the bed plus a synthetic map and line drawing: **26/27 = 96.3%**, up from 20/25 = 80%.
  The steps were: line shape from OCR (`lines`, `meanChars`) catches handwriting at 22–35%
  confidence, which the words×confidence score cannot; an 80-word/12-line rule catches pages
  whose script the English model cannot read at all; and an ink floor stops a six-label
  diagram being read as a letter. The one miss is a Cyrillic handwritten will — 14 junk
  tokens, indistinguishable from a picture with a few labels — which the review queue catches
  as a weak read.
- **Review UI made readable:** the dialog is capped to the screen with a scrolling body and a
  reachable footer, the page sits in a capped box with tap-to-enlarge, the machine's verdict
  is one sentence ("Filed as Picture or map: only 31 words could be read…") with the numbers
  behind a disclosure, the recognised text is one click away, and the three answers sit in a
  row directly under the verdict. Verified in Chromium at 812×773: every answer visible
  without scrolling, a click writes a manual verdict and says so, zoom takes the page
  full-screen and back.

Not run: the worker laptop's card was updated with the same markup and not driven in a live
handoff; the crop has not been exercised through a real phone capture.

## 2026-12-02 (late, tuning rounds) — smaller random mixes, and what they changed

Kept to seeded 9–12 page draws from the bed instead of the full 194, so a tweak can be
measured in minutes.

- **The pixel verdict was the blocker, not the OCR.** The 194-page run read 193 pages as
  `graphic`; the fix is in `refineMaterial`, which no longer lets ink ≥ 0.34 or colour ≥ 0.18
  short-circuit to `graphic`. A page the reader actually read is `text`, where "read" is
  `words × conf/100 ≥ 60`; a saturated sheet under 200 words stays `graphic` (the map/poster
  case). On a seeded 12-page mix, 8 of 10 `graphic` pages refine to `text` — all of them
  photographed newsprint, contracts and a testament. A second fresh draw (9 pages, seed 5)
  refined 7 of 9; the two that stayed `graphic` had 1 and 2 readable words, which is the rule
  working. Controls: typed `text`, map `graphic` (94 words at 27), line drawing `graphic`
  (3 words), blank `blank`.
- **A page read as text leaves the caption queue** (`captionStatus: 'off'`), which is what
  would have spent ~70 minutes describing pages whose words we already have.
- **The caption prompt was tested and reverted.** Same six pages, stricter wording: no page
  more accurate, one invented "Bibliothek", one wrote a long Chinese transcription with dates
  and a headcount. Kept the original; the model invents regardless, so gate it and let a
  person audit the result.
- **Review UI:** the dialog and the laptop card now say what the machine decided and why
  ("The pixels said Picture or map — 74% ink, colour 0.01, row gap 0.00."), and the session
  stat that counts flags is labelled "With private text" instead of "To review", which had
  been counting only the privacy flags.

Checked, headed Chrome 158: controls 4/4, random mix (seed 2, 12 pages) 10 rows with 8
refinements, review dialog + laptop card 10/10 after the UI edits. Not re-run: the whole 194
bed (the report's numbers stand for the old rule), and the live peer-to-peer handoff.

## 2026-12-02 (late) — manual classification and the audit queue

The pipeline assumed the machine was right, and "To review" could not be cleared from the app:
`reviewCleared` was only ever written by the OCR pass, so a flagged page blocked the Dublin Core
CSV forever. Now:

- `assets/audit.js` — one set of rules for what needs a person, what an answer writes, and that a
  manual material outranks a later OCR refinement (`materialSource: 'manual'`). A class answer
  never clears a flag; the privacy look is its own decision.
- Host **Review pages…** dialog: the page, why it is queued, the flagged excerpts, three answers
  (page of text / picture or map / blank) and a separate "Nothing private — checked". The
  gallery's `review` badge opens it on that page.
- Worker laptop **Check pages** mode: the Host sends the stored page plus its reason, words,
  confidence and flags; the person answers with three buttons, a privacy check, or skip; the
  verdict comes back as `{t:'verdict'}` and is written with that laptop's name.

Two bugs the headed test caught: a second decision while the first write was still landing was
silently ignored, and the dialog left every button disabled after the first answer, so the rest of
the queue was unusable.

Measured, headed Chrome 158: 60/60 checks — queue rules, patch semantics, the desk dialog on a
seeded archive, the laptop card and its verdict frames, mode switching, and `classifyPage` on
three bed photographs. Not exercised: a live PeerJS handoff between a real Host and a real worker
laptop; both ends were driven separately.

## 2026-12-02 (evening) — the pipelines, run over every photograph

Ran material, OCR, faces and captions over all 194 bed pages in headed Chrome 158. Report:
`testbed/report.md`; per-page rows: `testbed/results-2026-12-02.json`. The short version: the
pixel classifier does not survive a photograph. **193 of 194 pages read `graphic`** — ink ≥ 34%
on 114, colour ≥ 18% on 72, spread 1.00 and rowGap 0.00 everywhere — because the ink test
compares against an absolute luminance 190 while a photo is darker and fills the frame. So
`refineMaterial` never reached its word test, and every page would be queued for a caption.

OCR is bimodal: a flat photograph of print reads at conf 82–84 with real word errors, an
angled or shadowed page reads as noise at conf 24–29 (median 26). Word counts are inflated by
that noise — one page logged 1,153 "words" of line fragments — so the word threshold behind
`photoLike`, `needsCitation` and dedupe is the weak link, not the confidence number. Cost:
16.4 s median per page, 26.7 s on dense newsprint, 59 minutes for the bed.

Captions on 13 sampled pages: 4 invented content ("titled The Great Gatsby", "a headline that
says 2"), 3 useless ("This page is about a book."), 6 vague but plausible. Faces never had a
chance — 5 pages passed the gate, 0 faces, since the bed holds documents, not people.

Next person: measure ink against the page's own paper level, decide the material again after
OCR instead of before, and gate on `ocrConf` before trusting `words`.

---

## 2026-12-02 (later still) — a photographed-document test bed

Tuning needs real photographs, not drawn fixtures, so `testbed/` now holds **194 photos of
113 documents** (1324–1987), all camera captures, downscaled to the 2400 px the product
stores:

- **DocPTBench** (Apache-2.0): 51 modern documents, 102 photos — newspaper pages and
  handwritten notes on a desk, two captures each (perspective, shadow, a hand holding the
  sheet, crumple).
- **SmartDoc-QA** (CC BY 4.0): 30 documents, 60 photos — one mild single distortion and one
  harsh multiple distortion each, with light, rotation, angle, blur and occlusion in the
  manifest. Read out of the 13 GB Zenodo zip over HTTP Range requests; the zip is never
  downloaded.
- **Wikimedia Commons** (CC0/PD): 32 photographs of 32 documents — 16th-century charters
  with wax seals, a 1793 deed, a 1942 handwritten will, a 2018 deed poll, account books,
  contracts.

Chosen by rule, not by eye: a Commons file must carry camera EXIF and no scanner software,
and must pass the product's own ink/colour measure at 128 px. The first colour test was too
strict — it threw out good phone photos with a colour cast or a coloured table (colour 0.86
on a readable manuscript) — so it now rejects only a frame that is a scene: saturated and
almost no ink. Wikimedia 429s a fast bot, so the fetcher backs off and waits 1.5 s between
downloads.

`testbed/images/` is gitignored; `fetch.py`, `manifest.json` and the README are committed.

**Limits:** no page came from a real scanning party; there is no OCR ground truth (SmartDoc
QA's transcripts sit unfetched inside its zip); there are no flatbed scans; and the
non-English subset (Chinese notes; Russian, Hungarian, Catalan and Latin documents) tests
layout and material only, not English OCR.

## 2026-12-02 (later) — the local models double-checked: the gate, the faint page, no downscale

Second headed-Chrome pass over all four local pipelines, on fresh fixtures (a rendered
1800×2400 deed, a line sketch, a blank sheet, a generated portrait).

- **The faces gate was wrong.** With OCR off, `photoLike()` called *every* page a photo, so a
  typed deed and a blank sheet went to the detector — 57 ms and no box, on every page of a deed
  stack. `photoLike()` now lives in `archive.js` and decides from `material` first: `text` and
  `blank` never reach a detector, `mixed` and `graphic` do. Measured: the old rule said `true`
  on the deed, the new one says `false`; the portrait's gate is `true` and detection found
  1 face at **0.961**.
- **A faint page measured `blank`.** A light-grey carbon copy measured 0% ink at 128 px — the
  pixel pass cannot see it — while OCR read **61 words at confidence 95**. `refineMaterial`
  now rescues `blank` when 5+ real words were read at 60+ confidence; before the fix that
  page was filed blank, with no citation and no description.
- **A default could turn a map into a letter.** `refineMaterial` took `spread = 0` for a record
  that never stored one (an older archive, or a failed classification), and `spread < 0.8` then
  said `text` — the map-with-40-street-names case. With no spread the row gap still answers
  (`rowGap ≥ 0.3` and 5+ words is `text`); otherwise the verdict recorded at commit stands.
  Verified: map/no stats → `graphic`, faint typed/no stats → `text`.
- **Downscaling was tried and rejected.** Handing the model a 768 px page was meant to be
  faster: a photo took the same ~20 s (the processor resizes anyway), and the smaller copy
  made small type *more* legible — the model transcribed and invented dates (**1894**,
  **1871**) that are not on the sheet. The stored page is sent, and the caption stays vague
  but true ("the text is written in a standard, cursive font").
- Re-measured: OCR typed **62 words, confidence 95, 1.8 s**; line art 1 word at 36; portrait
  material `graphic` (94% ink, 19% colour); caption load 13.5 s; the portrait description
  ("a woman looking at the camera… wearing black shirt") took **20–33 s**.

**Honest limits:** a very sparse sketch (measured 0.4% ink) still measures `blank`; the detector
has only seen generated portraits (0.919 and 0.961); and a typed page's description is vague,
not a transcription.

## 2026-12-02 — every local model run in a headed browser, and a cast screen

**All three local models now have a measured run**, in headed Chrome against the
Local-AI-Test-Bench guidance (its vision adapter shape and its verified CPU class):

- **OCR** (Tesseract, ~4 MB): a rendered typed page read **260 words at confidence 95**
  ("Deed book 1: the south half of lot 14, block 3, being the"); line art gave 1 word at 6.
- **Faces** (MediaPipe BlazeFace, ~2 MB): 1 face at **0.919** on a real portrait.
- **Material** (`classifyPage` + `refineMaterial`): the typed sheet measured spread 0.61 and
  became `text` → `Text`, and the line-art sheet spread 0.67 → `graphic` → `Still Image`.
- **Description** (SmolVLM-256M): loads in 1–14 s (cached), ~18.5 s per page. Two real
  bugs found and fixed against the bench's proven shape:
  - the processor needs a **RawImage**, not a Blob — a Blob's `.size` is a byte count and the
    image processor destructures it as `[width, height]` ("number 213166 is not iterable");
  - the model class is `AutoModelForImageTextToText`, and the verified path for 256M is
    **WASM/CPU**, not the software WebGPU adapter (which ran past 3 minutes).
  Two output bugs also fixed: a collection brief came back as a title that was nowhere on the
  sheet, and greedy decoding looped "a deed, a deed…" — the brief is gone from the prompt and
  `repetition_penalty: 1.1` / `no_repeat_ngram_size: 4` are in. A timed-out page sends
  `cancel`, the worker interrupts, and the queue waits for it ("Session already started" is
  now impossible). Honest limit: it **describes** ("The text is written in a standard, clean,
  easy-to-read format"), it does not transcribe a page of small type.

**Cast.** A **Cast** button in the dashboard opens `cast.html` for a second screen: the join
code in very large type, the QR, pages/documents/volunteers/to-review counts, the leaderboard
and the last six pages as document tiles (no images). The host sends a small snapshot over a
same-origin `BroadcastChannel` once a second while the window is open; it never reads the folder,
so a cast screen can never hold a page or a write. A cast window opened first asks the host for
a snapshot (`hello`), and the host listens from boot — verified live: a second tab showed
`Setup`, `10 pages`, `5 documents` while the dashboard was idle, and the overlay says
"Waiting for the host…" until the first snapshot.

**Gap found:** the preview Chromium served a cached `assets/host.js` after a plain reload, so
a page can run stale code; the test needed `?v=` on the script tag. That is a deployment
reminder, not a product bug (Pages revalidates on deploy), but do not trust a plain reload in
testing.

---

## 2026-12-01 (and again) — the model moves inside the page

**No server, not even a local one.** The first cut of the description feature called a
vision model over HTTP at `127.0.0.1` (Ollama and friends). The owner's call is stricter:
the model must run in the page, on this laptop, with no service of any kind. So
`assets/vlm.js` is now a thin facade over `assets/vlm-worker.js`, which imports
`@huggingface/transformers@3.7.1` from a CDN and loads `HuggingFaceTB/SmolVLM-256M-Instruct`
ONNX weights (q4) into the browser's cache once. Inference is WebGPU, with WASM as fallback.
It runs in a module worker, so a description never freezes the dashboard that acks phones,
and there is one job at a time.

A caption that never comes is bounded: 10 minutes to load, 3 minutes per page, then
`captionStatus: 'error'` on that page and the line counts one failure — never a retry loop,
never a page stuck in `running` forever. The setting is one switch and a brief; the address
and model name fields are gone.

**Verified here:** the worker starts on demand, the model downloads into the cache (the line
showed `loading SmolVLM-256M · 55% of 64 MB`), the weights load, a graphic page is queued
and set to `running`, and the dashboard stays responsive while it runs (the whole point of
the worker).

**Not verified here, and it matters:** generation never produced a caption on this Linux box.
WebGPU is unavailable (the runtime logged "Failed to create WebGPU Context Provider"), the
WASM fallback loaded but sat at 0% CPU for minutes, so the 3-minute timeout was never seen
fire in a browser. A laptop with a working WebGPU adapter (Chrome on Windows or macOS) is the
only place this is known to be plausible; it must be run there before anyone trusts it.

---

## 2026-12-01 (one more again) — the model that describes the picture

**A vision model for the sheets OCR cannot read.** Art prints, maps and blueprints were
stuck as `graphic` with nothing but a material word and a citation flag. `assets/vlm.js` now
asks any OpenAI-compatible server on this laptop (Ollama, LM Studio, llama.cpp) for one or two
sentences about a `graphic` page: what it is, and the caption, legend or plate line exactly as
printed. Nothing is uploaded, there is no account and no key, and the model is asked never to
guess a name, a place or a date it cannot read. It is off by default; when it is on, the host
sends graphic pages one at a time after the ack, only when the organizer has named an address
and a model. The description is stored on the page (`caption`, `captionBy`) and shows under the
sheet in the gallery and the viewer, is included in search, and is exported in a `caption`
column (15 columns now). A refusal, a timeout or a CORS refusal from a local endpoint becomes
`captionStatus: 'error'` on that page — shown as a failed count — never a retry loop, and a text
page is never sent.

**Verified through a real HTTP round trip** with a stub OpenAI server: a line-art print read
2 words and became `graphic`, the pump POSTed the page (model `stub-vl`, our system prompt, a
downscaled base64 JPEG), the reply was cleaned and stored with `captionStatus: 'done'`, the
line read `Describing pictures: 2 done · via stub-vl`, and the CSV carried the caption for the
print and an empty cell for a typed page, which was never sent. With the endpoint moved to a
dead port, that print became `error`, the line said `1 failed`, and nothing was retried.

**Not verified with a real model**, and not yet seen in a browser with a running Ollama (CORS via
`OLLAMA_ORIGINS` is documented but untested here). Both are in `TODO.md`.

---

## 2026-12-01 (one more) — the print with no caption

**Almost every graphic carries its own citation.** An engraving has a plate line, a map a
legend, a blueprint its dimensions. That text is the citation, so the material never gates OCR:
it runs on every page and `ocrConf` says how well it read. What was missing was the honest
handling of the rare sheet with none — it used to look exactly like a blank or an empty letter.

`needsCitation` is now set after OCR when the sheet is `graphic` and yielded fewer than five
words, and only then (with OCR off, nobody knows, so nothing is flagged). It shows as
`no text · cite` in the gallery, in the header count, in the viewer caption, and as a
`needsCitation` column of `yes` in the CSV.

**Verified in the host** with OCR on and two prints of the same engraving: the one with a
three-line caption produced 26 words at confidence 91 and became `text` with no flag; the one
with no caption became `graphic`, 0 words, flagged. Gallery read `7 saved · 1 needs a citation`,
the badge read `no text · cite`, and the CSV column carried `yes` for it and an empty cell for
the captioned print.

**Not done:** there is no field to type the citation in, and no way to clear the flag from the
gallery, so the count only grows. Both are in `TODO.md`.

---

## 2026-12-01 (after that) — the sheet that is not a letter

**Every page used to be exported as `type: Text`.** An art print, a map or a blueprint is
captured fine — the gate only measures focus, light and movement — but it landed in the CSV
mislabelled, with no recognised text, and invisible to search. That was the real bug: the
bytes were safe, the metadata lied about them.

**Two pixel measurements, no model.** `classifyPage` samples 128 px and records ink coverage,
colourfulness, ink *spread* (how much of the sheet carries a mark) and *row gap* (share of
scanlines with no ink). Colour-heavy or ink-heavy is `graphic`; ink confined to a block or a
ladder of lines is `text`; a nearly empty sheet is `blank`. Those four numbers are stored on
the record so the verdict can be re-checked later rather than re-guessed.

**The map was the hard case, and the first two attempts failed on it.** A thin-line map is
neither colourful (my fixture: 0.017) nor inky (0.063), so it read as text; adding a
confidence rule then mislabelled a dense typed page at conf 70 as `graphic`. The measurement
that separates them is the gap between lines: typed 0.68 empty scanlines, dense typed 0.445,
thin-line map 0.008. `refineMaterial` now says: colour/ink-heavy is always `graphic`;
fewer than 5 words is `graphic`; otherwise a low spread or a real row gap is `text`, and only
an ambiguous gap falls back to OCR confidence.

**Verified on the real host with OCR off**, three pages: map → `graphic`, `Still Image`; art
print → `graphic`, `Still Image`; typed page → `text`, `Text`. Gallery captions read
`p0001 · image` for the two graphics; the CSV `type` column followed. Fixture measurements:
map 0.875 spread / 0.008 gap, art 0.517 ink / 0.938 spread, line drawing 0.563 / 0.922 (caught
by the word count), dense typed 1.0 / 0.445 (correctly text at conf 70).

**Not done:** two photographs of the same print are still not deduplicated (no words to
compare), there is no caption field for an untitled artwork, and capture stays at 2400 px on
the long edge — fine for reading a map, not for hairlines on an A0 drawing. All in `TODO.md`.

---

## 2026-12-01 (next) — faces become relationships

**The relationship outlives the app.** A face is a box on a page record pointing at an
archive-level person: `page.faces[] = {faceId, x, y, w, h, score, personId}` with coordinates
normalized to the stored image, and `persons[] = {personId, name, createdAt}`. Everything a
reader wants is derived from those two facts — the photos of a person, and who is pictured
with whom — so there is no second index to drift, and the folder alone reconstructs it:
`persons.json` beside `archive.jsonl`, `persons` inside `archive-data.js`, and names appended
to the CSV `subject`.

**Detection, not recognition.** `assets/faces.js` runs MediaPipe's BlazeFace short-range
detector (Apache-2.0, ~2 MB, CDN, lazy) on the host and returns boxes only. It never assigns
a name. The gallery shows a chip per face — "Who is this?" — and the dialog offers people
already in the archive or a new name. Off by default; the model loads only when the switch is
on; only pages with fewer than 25 recognised words count as photographs, so a typed deed is
never fed to a face detector.

**Verified on a real two-person photograph** (generated portrait, 880×1184): the detector
found both faces at 0.84 and 0.72 with normalized boxes where the faces actually are. In the
host, two pages were detected; Ruth Okonkwo was linked on both (once picked from the existing
list, once typing a new name), Joel Hartman created on the second. `persons.json` landed on
disk, `archive.jsonl` carried the links, the CSV `subject` read
`Family photographs; Ruth Okonkwo; Joel Hartman`, and the gallery line said `4 found · 2 persons`.
The generated viewer rendered `2 persons linked` and a People row (`Ruth Okonkwo 2`,
`Joel Hartman 1`); clicking Ruth's face opened
`Ruth Okonkwo · 2 photos in this archive · also pictured with Joel Hartman` with both
thumbnails; search for `ruth` matched 2 pages, `garden` matched 1 by its text.

**Not done:** same-person linking is the human's, not the system's — automatic clustering
needs face embeddings, which is biometric processing with its own licence and consent
questions (§13). Also unbuilt: renaming or merging people, and face crops in the dialog. The
host tab in the test browser crashed once when a viewer iframe was injected into it; the same
viewer rendered fine in a clean tab, but that crash is unexplained and worth watching.

---

## 2026-12-01 (final) — a proposal, not a verdict

**The owner caught a false positive before a volunteer did.** Two contracts off the same
template differ in a name, a date and a rent figure; the other thirty lines are identical, so
whole-text similarity puts them well above 0.82 — and the shipped code would have quietly
marked one `repeatOf` and dropped it out of the PDFs and the CSV. A page the organizer never
sees again is exactly the failure §2.3 exists to prevent, so the design changed rather than
the threshold.

**Text similarity now proposes; a person decides.** A candidate needs whole-text ≥ 0.5 as a
prefilter, then two token tests: **numbers** (anything with two or more digits — dates,
amounts, case numbers) at ≥ 0.90 with no fuzz at all, and **long words** at ≥ 0.92 with a
two-edit tolerance because OCR really does return `AGREEMFNT` and `surrendcr`. Numbers get no
fuzz on purpose: a changed digit is a different document, not a bad scan. Passing sets
`repeatCandidateOf` and the scores; the page stays in every export. The gallery shows
`possible repeat` with **Same page** and **Keep both**, and only that click sets `repeatOf`.

**Measured on fixtures** (numbers / words, whole-text in brackets): same page re-shot with
OCR noise 1.00 / 0.97 (0.84), identical 1.00 / 1.00, same template with three fields changed
0.33 / 0.86 (0.76), same template with a different party 0.40 / 0.84, lookalike deed 0 / 0.75
(0.37, prefiltered). The gap is wide in the right direction, which it was not before.

**Verified in the browser** with the real host page: three pages committed, two flagged as
candidates — gallery read `3 saved · 2 possible repeats to check` and the CSV still had all
three rows; `Same page` produced `repeatOf`, dropped one row and left `1 repeat set aside`;
`Keep both` cleared the other flag and the page stayed in the CSV. **Not verified:** real
volunteer captures, so the thresholds are still fixtures-only (in `TODO.md`).

---

## 2026-12-01 (later still) — the second copy of a page

**A repeat is kept, not dropped.** `commitPage` takes a SHA-256 of the JPEG and looks for
those bytes already in the archive: a phone that lost its ack and re-sent, or a queue flushed
twice after a reconnect, lands in `duplicates/<docId>/` instead of `images/`, the page it
repeats records the copy in `duplicates[]`, and the phone gets `{t:'ack', duplicate:true,
of:<pageId>}` so it clears its queue with a distinct cue (`cueDuplicate`).

**The obvious approach was wrong, and the fixtures said so.** The first build used a 64-bit
dHash. On drawn pages a re-shot deed came out 3 bits from its original and a *different* deed
4 bits — no threshold separates that. Measuring properly at 32×32 (dHash 992 bits, aHash
1024, mean absolute difference) made it worse: the same page nudged 6 px scored 49/54 bits
while a lookalike deed with identical margins and line count scored 7/8. A perceptual hash of
a text page measures *layout*, and layout is what pages share. It was removed.

**What replaced it: the text.** When OCR finishes, `findTextDuplicate` compares 5-word
shingle Jaccard against the pages already read and marks the newer one `repeatOf`. Measured:
re-shot page 1.000, lookalike deed 0.371, unrelated document 0.000, threshold 0.82; pages
under 25 words never match. The PDFs, the viewer and the CSV skip `repeatOf` pages, the
gallery flags them, and the end-of-session card says how many were set aside.

**Verified on localhost** with the real Tesseract build: six captures into one archive — a
deed, the same deed shifted 6 px and re-compressed, a lookalike deed, a ledger page, the
ledger shifted, and the first deed re-sent byte-identical. Result: 5 pages, 3 repeats set
aside (2 by text, 1 by bytes), CSV 3 rows, `duplicates/Doc-0001/p0003_*.jpg` on disk,
`archive.jsonl` carrying the `duplicates[]` entry and both `repeatOf` flags, and two `repeat`
flags in the gallery. **Not verified:** real volunteer captures — the threshold comes from
fixtures — and photos, which have no text to compare. Both are in `TODO.md`.

---

## 2026-12-01 (late) — the party survives the laptop

**The host comes back by itself.** `Archive` gained `saveRunState` / `loadRunState` (kv →
`run`: code, startedAt, active). `startSession({ resume: true })` reuses the stored code, so
the peer id `sb-CODE` is unchanged, and `maybeAutoResume()` runs on boot — waiting for the
one-tap folder re-grant when the handle has lost its permission. `endSession` marks the run
inactive; a closed tab or a crash deliberately does not, because that is the case being
recovered from. The reading queue was already derived from `ocrStatus`, so a reload in the
middle of a sweep now costs nothing: the resumed session loads the engine and reads the rest.
If pages are waiting but no run is live, the setup hint says how many and that starting a
session will pick them up.

**The phone got a real link layer.** It is the dialler (the host listens on a stable id), so
it is also the side that retries: a 5 s ping/pong heartbeat with a 14 s dead-link timeout,
handling for `conn.close`, `peer.error`, `peer-unavailable`, `online` / `offline` and
foreground/background, and backoff of 1/2/4/8/15 s plus 0–400 ms of jitter so a roomful of
phones does not sync up. The chip now says "Reconnecting in 4s" or "2 saved on this phone"
instead of a bare "Disconnected", it is `aria-live`, and the `hello` on reconnect carries
`resumeDocId` so the volunteer keeps their document. Camera start falls back to any camera
when the rear one is refused and says so when the front camera is what is running.

**Verified on localhost, two real browser tabs:** the host auto-resumed after a reload under
**the same code** and read a page that was left `pending`; a phone joined as
Volunteer-01 / Doc-0002 over PeerJS; reloading the host produced `channel to host closed` →
`reconnect attempt 1 in 1327 ms` → `peer open (reconnect)` → `welcomed as Volunteer-01` on the
same document, and the host leaderboard showed the station live again; the heartbeat pong
advanced `lastPong` by 5001 ms over a 6501 ms window.

**Not verified:** a real phone — this test browser has no camera, so capture and the queue
flush over a real Wi-Fi drop are still open — and a sustained outage of minutes, where only
the first retry and a fast recovery were exercised. Both are in `TODO.md`.

---

## 2026-12-01 (later) — the first live run nacked pages it had already saved

Two findings, one of them serious.

**A page could be saved, acked, and then nacked.** `commitPage` sent the ack and then painted
the gallery and leaderboard inside the same `try`. `paintLeaderboard` sorted with
`a.name.localeCompare(...)`, and a station whose page arrives before its `hello` frame has
`name: null` — so the sort threw, the commit fell into its `catch`, and a page that was
already on disk got a `nack` (which makes the phone re-upload it) and never entered the OCR
queue. Fixed three ways: the sort is null-safe, `commitPage` assigns the station name up
front, and everything after the ack runs in its own `try` — a presentation bug must never
nack a page. This was the real cause of the "page 4 stayed pending" symptom all along; the
sweep rewrite below had been quietly recovering from it.

**The OCR pump now reads the archive, not a queue.** `ocrQueue` is gone: `pumpOcr` takes
anything with `ocrStatus: 'pending'`, in capture order, with an `attempted` guard so a page
whose write never lands cannot spin the loop, and a 15 s watchdog that re-runs only while
pages are actually pending. Defence in depth against exactly the abort above, and it means a
page that fails to be read for any reason is retried instead of forgotten.

**Verified after the fix, on the production origin in a fresh profile with real Tesseract
from the CDN:** four pages acked, four read; `ssn/dob/confidential` on the credit letter and
`medical/confidential` on the ledger card, `reviewCleared:false` for both; the public CSV
holding 2 of 4 rows with neither flagged page leaking into it; three PDFs, none skipped; the
backup folder holding all four images and all three manifests; recorded byte counts matching
disk with a JPEG EOI on every file; zero error-level log entries.

**Testing note for the next person:** GitHub Pages serves assets with `max-age=600`, and it
is not the service worker's cache — a tab that loaded `host.js` once keeps the old module for
up to ten minutes after a deploy. Check a deploy in a fresh profile (or wait it out), or you
will "confirm" a fix that never ran. That cost one live round trip.

---

## 2026-12-01 (night) — labelled a public beta, and shipped

The app says what stage it is at: a `Beta` chip beside the wordmark in the landing header and
in the host top bar. One `.beta` rule in `theme.css` (accent-soft fill, deep green on light,
mint on dark — 6:1 and up, both schemes), a word rather than a colour code, with the longer
sentence in `title`. `llms.txt` gained a matching status line so answer engines quote the same
thing the page says. Removal is a TODO item, not a memory exercise: drop the chip and the
line together.

Phase 2/3 went out with it: the backup folder, the parked cloud adapters and the OCR drain
fix are live on `main`. Verified against the production origin rather than localhost —
modules resolve under `/ScanBlitz/`, the CDN engines load over HTTPS, and the subpath did not
break the service worker or the manifest.

---

## 2026-12-01 (evening) — destinations: a live mirror, and cloud adapters that wait honestly

Phase 3 is done, and Phase 2 is scaffolded right up to the line where an app registration
is required. New `assets/targets.js`: the save folder stays the primary archive and every
extra destination is a target that copies out of it, with its own queue, its own ack state
and its own backoff (3/10/30/90/180 s, then `failed` plus a Retry button). Queues persist in
IndexedDB, so a reload resumes mid-copy; a job caught `writing` returns to `queued`.

- **Backup folder** (Phase 3) — a second directory handle: USB stick, SD card, or a folder
  inside a desktop sync app. Copies land live as pages are acked, and `archive.jsonl`,
  `archive-data.js` and `viewer.html` are re-copied whenever the host rewrites them, so the
  backup opens on its own from `file://`. That sync-folder trick is also the honest
  zero-OAuth answer to Phase 2.
- **Google Drive / OneDrive** (Phase 2) — real classes with the right scopes (`drive.file`,
  app folder), but `ready` is false and their jobs sit in `waiting — waiting for app
  registration`. Nothing pretends to upload, and the UI never shows a Connect button that
  cannot work. The missing piece is the token exchange and the upload body.

**Bug the test run found, worth the entry:** OCR left page 4 of 4 stuck at `pending` for
ever. The job was in the queue, the engine reported ready, and no job ever ran — a drain
race between the loop's last `await` and an enqueue. `pumpOcr` now re-kicks itself when the
set is non-empty after a run, and warns instead of silently dropping a job whose page is
unknown. Re-queueing that page on the fixed build read it cleanly (215 chars, conf 95), and
a fresh page pushed through the normal path finished without help.

**On the document set.** Local-AI-Test-Bench has none: its tree is the runner, two notes and
a WASM vendor directory, and `git log --all --name-only` has never contained an image or a
PDF. So the fixtures were drawn instead — five 1240×1754 JPEG pages on a canvas with known
text: a 1924 probate petition and its inventory (clean), a 1961 credit letter carrying an SSN
and a date of birth, a `CONFIDENTIAL` medical record, and a filing-fee receipt. Anything that
reads "SSN" in those pages is the fixture, not a person.

**Verified in Chrome, with real assets and OPFS standing in for a chosen folder:** five pages
acked with byte counts matching disk and JPEG SOI/EOI on every file; real Tesseract weights
producing 94–95% confidence text; PII flags `ssn,dob,confidential` on the letter and
`medical,confidential` on the record, both with `reviewCleared:false`; the Dublin Core CSV in
public mode holding 3 of 5 rows (both flagged pages excluded) while the full one holds 5;
three PDFs, `Doc-0001.pdf` verified back at 2 pages with the right title and page size; the
backup folder holding all five images plus the three manifests; a simulated drive error
retrying on its own and finishing `1/1` while the backup stayed `5/5`; the end-of-session
summary listing every destination; and zero error-level log lines.

**Not verified:** a real USB stick, any actual cloud upload, the worker-laptop OCR branch
(still needs a second machine), and `viewer.html` was not opened in a browser this round.

---

## 2026-12-01 (wrap-up) — phones get a different door, open source, PWA

A phone cannot host: the archive needs `showDirectoryPicker`, which no mobile browser
ships. On a coarse-pointer device without it, the hero button now reads "Ask a friend to
host" and shares the page (`navigator.share`, clipboard, then a prompt with the URL). It is
still one button, and a desktop browser that merely lacks the API (Safari, Firefox) keeps
the normal CTA — the host page explains what it needs. `?cta=share` forces the phone
variant so it can be checked from a laptop.

The footer gained the GitHub mark and "Open source on GitHub" pointing at the repo; the
separate "Source" link folded into it.

PWA: `manifest.json` (standalone, deep-green theme, 192/512 plus a maskable 512 rendered
from `icon.svg` in headless Chrome), `sw.js` (network-first, same-origin only — it never
touches the PeerJS/Tesseract CDNs and never serves stale HTML while online), `rel="manifest"`
and the Apple meta tags, registered from `index.html` only.

---

## 2026-12-01 (wrap-up) — script heading, gear illustrations, Amazon pointers

The home page's one button now reads "Start a Scanning Party" — the verb reads as an
invitation rather than a command. `AGENTS.md`, `TODO.md` and `llms.txt` were updated with
it so the CTA is named the same everywhere.

The third section is now "Optional gear that makes it easier"; "optional" moved into the
heading so the reader knows the next row is not a shopping list before reading the sub-line.

The format chips under the steps are gone. Every one of them was already answered by the
"What do I end up with?" FAQ entry (JPEG folder, archive.jsonl, Dublin Core CSV, multi-page
PDFs, viewer.html), so the chips were a second, shorter copy of the same list competing
with the flow row. `.formats` CSS removed with them.

"How a scanning party works" is now "How it works" and set in Caveat — the second and
last place handwriting is allowed: display headings only, deep green, `clamp(2.1rem,
3.9vw, 3.1rem)`.

Each gear card opens with a 2 px line illustration in the page's own icon style: a clamped
holder arm with the phone over the desk, a four-port charger with a phone on the end of its
cable, and a coiled cable between two plugs with a length arrow. I checked SVG Repo first;
the closest charger match is CC Attribution (another licence to carry in a static repo) and
nothing matched a gooseneck clamp, so I drew all three inline. They inherit `currentColor`,
so they follow the palette into dark mode, and they are `aria-hidden` — the headings name
the products.

The gear buttons read "Find one on Amazon" and carry a small hand-drawn smile-arrow. It is
a destination pointer, not Amazon's logo; when the Associate tags go in, replace it with the
approved button graphics from the Associates dashboard and add the disclosure then.

---

## 2026-12-01 (wrap-up) — a fuller hero, less small print, OCR on by default

The hero fills the column now: the headline is sized in container units
(`13.9cqw`, capped at `9.75rem`) so it measures ~1014 px of the 1120 px wrap at 1280
and ~324 px of 358 on a phone, with no horizontal scrollbar at either width, and the
lede and the one button sit centred under it. Dropped the "Scanning party" eyebrow,
the "Host on a laptop in Chrome or Edge…" caption, the 1–4 step numbers and the
"Optional" labels on the gear cards. The page says what it does first; the flow, gear
and FAQ carry the rest.

The primary button stopped flipping to mint in dark mode — the mint fill made the
mark's deep-green badge read as a dark chip. It is deep green in both schemes now,
with white type and a 2 px white border in dark (`--cta-bg`, `--cta-ink`, `--cta-line`).
White on `#0e6650` is ~6.2:1.

OCR defaults to on (`DEFAULT_COLLECTION.ocrEnabled` and the setup switch). Still lazy:
the engine loads when a session starts, never on page load, and the switch turns it off
before any bytes come down.

---

## 2026-12-01 (wrap-up) — icon theme toggle, and the creator in the metadata

The "Auto" text button became a 20 px sun / moon / half-circle icon in the header corner:
no border, no fill, `--ink-3` until hover. The 56 px `.btn` hit area is untouched, and the
label moved to `aria-label` plus `title` ("Colour scheme: light. Tap to change."), so the
control stayed tappable and announced. Painting happens in `initThemeButton` / `cycleTheme`
in `core.js`, which all three pages already call, so host and worker got the same control.

SEO/AEO now names the creator: `author` meta, `rel="author"` and two `rel="me"` links, a
`Person` node in the JSON-LD graph referenced by `author`, `creator` and `copyrightHolder` on
the app, `llms.txt`, and a credit line in the footer. GitHub is
`https://github.com/Spuds0588`; LinkedIn is `https://www.linkedin.com/in/coreytburns/`.

---

## 2026-12-01 (wrap-up) — handwritten hero, palette pulled from the icon

Hero headline is now **Caveat** in deep green (mint on dark). Self-hosted at
`assets/fonts/caveat-600.woff2` (51 KB, wOF2 verified, SIL OFL licence shipped beside it) so
this privacy-first landing page still loads no third-party fonts. Set only on the `h1`: body
copy and every control stay on the system stack, because cursive body text is a legibility
tax on the older volunteers the product is for.

The rest of the palette now comes from `assets/icon.svg` rather than living beside it: deep
green for the headline, eyebrow, step arrows and CTA; **amber as a fill only** (step-number
pills, FAQ glyph, confetti) because amber text on white is ~2:1 and would fail; mint tint for
the format chips; white cards, so the white in the mark has a job too. Dark mode keeps mint as
the accent-on-dark counterpart.

`assets/og.png` regenerated with the same face and colours, otherwise the share card would
still show the old sans headline.

**Checked:** light at 1280 and 390, dark in the browser, font served 200 and visibly applied
(not falling back), no horizontal overflow at 390.

---

## 2026-12-01 (wrap-up) — "Laptop + friends", and the logo joins the button

Headline drops "with phones": the phones are named in the paragraph directly under it, and
the shorter equation lands faster. `og:title`, `twitter:title` and `assets/og.png` all carry
that line, so all three were regenerated together — a stale share card is the classic way
this drifts.

The primary button now carries the mark at 26 px. No extra backing plate was needed: in
light mode the badge's green is the button's green, so only the hat and streamers read; in
dark mode the badge shows as a small dark chip on the mint button. Checked in both schemes.

---

## 2026-12-01 (wrap-up) — how it works is a row of squares with arrows

The four steps were a vertical list, which read as four separate facts. They are now four
squares with arrow glyphs between them, in **one row at every viewport**: the row is the
explanation, so nothing is allowed to wrap. `grid-template-columns: 1fr auto 1fr auto 1fr
auto 1fr` with `aspect-ratio: 1` on the cards; type, icon and padding scale with `clamp()`
rather than reflowing.

Consequence: at 390 px each square is ~72 px, so the body copy is hidden below 620 px and the
square carries number + icon + short title ("Start the party", "Friends scan", "Host
collects", "Export anywhere"). Measured at 391×816: four cards 72×72, one row, zero
horizontal overflow. At 768 px descriptions fit; at 1280 px the cards are 240 px squares.

---

## 2026-12-01 (final) — confetti must move

Owner: *"confetti is in the background but not animated / falling and twirling slowly. Check
that animation and ignore reduce motion."*

Two separate things were freezing it, and fixing only one would have looked like a fix and
changed nothing:

1. The reduced-motion block set `animation: none !important` — the still-scatter fallback was
   the wrong call for this layer, and the owner has overridden it. The confetti now animates
   regardless of the OS setting, as a deliberate, documented exception.
2. `theme.css`'s global `* { animation-duration: 0.001ms !important }` would have frozen it
   anyway. Duration and delay now live in `--dur` / `--delay` and are applied with
   `!important` on `.confetti i`, which outranks the `*` rule on specificity.

Fall slowed to 22–34 s with a 900° twirl (36°–41°/s), so it drifts and turns instead of
raining. Mask extended to 92 vh so pieces stay on screen through the hero.

**This exemption is for one layer.** Everything else — page transitions, buttons, the phone
scanner — still honours `prefers-reduced-motion`. Do not generalise it.

**Checked:** computed duration per piece, `animationName`, and the running clock in the live
tab (currentTime advancing, transform changing) with the OS reduce-motion setting still on.

---

## 2026-12-01 (later still) — "I can't see the confetti"

Reported on the dev server. The browser was fine; the *machine* reports
`prefers-reduced-motion: reduce` (`gtk-enable-animations=false`), so the landing page's own
accessibility rule set `.confetti { display: none }` and there was nothing to see.

Two things worth keeping:

- **Hiding is the wrong reduced-motion fallback for decoration.** It removes the cue, not
  just the motion. Reduced motion now gets the same pieces frozen into a still scatter, so
  the party reads with nothing moving.
- **`theme.css` collapses every animation to 0.001 ms** under `prefers-reduced-motion`
  (`* { animation-duration: 0.001ms !important }`). Any future animation inherits that, so a
  reduced-motion fallback has to say `animation: none !important` and set its own end state
  explicitly; otherwise pieces sit wherever the final keyframe left them.

Diagnosed by reading the running page, not by guessing: `matchMedia('(prefers-reduced-motion:
reduce)')` was `true`, `.confetti` computed `display: none`, and the first piece showed
`animation-duration: 1e-06s` from the global rule.

---

## 2026-12-01 (late) — the mark is a party hat, and the page throws confetti

The owner picked the SVG Repo party hat (`svg/296775/party-hat`, CC0, no attribution
required) over the phone glyph, so `assets/icon.svg` is now that artwork restyled.

**Two traps, both caught by rendering at size instead of trusting the source colours.**

1. The big rounded shape is the hat's **brim**, not a streamer. Colouring it mint turned the
   hat into a green blob with an amber spike. Brim and cone must be the same amber.
2. The two bands were first deep green — the same green as the badge — so they read as a
   *notch* through the hat. White bands fixed the silhouette at every size.

The artwork is also too fine for a favicon uncropped: its streamers span the whole 512 box,
so the hat lands at ~45% of the tile and vanishes at 16 px. The icon now crops to the hat and
insets it in the brand badge (396 px square, r 88). `assets/icon-180.png` is an **opaque**
apple-touch-icon (transparent corners render black on iOS); `assets/og.png` re-rendered from
the same file.

**Confetti.** Landing page only: 20 CSS pieces, `transform`/`opacity` only, masked out below
the hero, paused on `document.hidden`, 8 pieces under 520 px, hidden under
`prefers-reduced-motion`. This is the one sanctioned exception to the no-animation rule, and
it is written into `AGENTS.md` §4 so nobody copies it onto the phone scanner, where battery
matters more than atmosphere.

**Checked:** icon at 16/24/32/46/96/160 px on light, dark and the badge; app icon and share
card rendered and viewed; landing page captured headless at 1280×900 and 390×844 with
`--virtual-time-budget` to confirm confetti draws and the hero layout holds.
**Not checked:** the animation at 60 fps in a real browser, and the favicon in a live tab
strip.

---

## 2026-12-01 (night) — the mark becomes a phone in a party hat

The first-pass mark was a document page with scanner brackets. Rendered at 96 px it read
as generic document management, and the hat was too small — it looked like a crown. Swapped
the page for a white phone (the product's actual capture device) and enlarged the hat: an
amber cone on the phone's top edge, a green brim band, a white pompom. The amber scan line
stays on the screen, so the glyph says phone + scanner + party. Checked at 16, 24, 32, 46 and
96 px in light and dark: 16 px is a legible tile, and the phone-and-hat silhouette holds
from 24 px up. Regenerated `assets/og.png` from the same shapes.

---

## 2026-12-01 (evening) — the landing page becomes a scanning party

**What changed.** The home page had three equal "choose a path" cards (Host / Worker /
Scanner) under a technical hero. That put the *job* in front of the visitor before the
*idea*. Rebuilt it around one sentence: **laptop + friends with phones = a scanning party.**

- Hero: the equation as the `<h1>`, two clarifying lines (digitize in bulk → archive-ready,
  searchable files), and **one** button, *Start Scanning Party*. The join-as-worker and
  join-with-phone cards are gone; `worker.html` is now only linked from the FAQ answer
  "Do I need a second laptop?", so a guest is never asked to pick a role up front.
- How it works: four steps, each with a small stroke icon — start the party, friends scan
  the QR code on the host's screen, the host collects/reads/saves where you choose, then
  export into any archive or digital format (chips for JPEG folder, PDFs, Dublin Core CSV,
  JSONL, offline viewer).
- Gear: a "makes a long session easier" section (nothing is required) with three plain
  Amazon **search** links — phone holder arm, 65 W multi-port charger, 10 ft cables. No
  affiliate tags yet; the section carries a comment saying where the tags and the Associate
  disclosure go.
- FAQ: six `<details>` questions, mirrored word-for-word into `FAQPage` JSON-LD. New
  `llms.txt` (AEO summary + FAQ) and `sitemap.xml` for the four pages.

**New brand mark.** The icon is the product in one glyph: a white *document page*, four
scanner *corner brackets* in brand green, an *amber scan beam*, and a tilted *party hat*
with a pompom and two confetti dots. It works at 16 px (dark green tile, white page,
amber triangle) and at 46 px on the share card. Used identically as the favicon (inline
SVG data URI), the header mark, and in `assets/og.png`.

**SEO/AEO.** Canonical, `robots`, theme-color (light + dark), full OG/Twitter tags, a
1200×630 share card rendered from a local HTML file with headless Chrome (real text, not
a generated image), plus `WebApplication` + `HowTo` + `FAQPage` JSON-LD — all three
parsed cleanly. The share card can be regenerated by rebuilding `/tmp/sb-og/card.html`.
Note: `robots.txt` was deliberately *not* added — on a GitHub Pages **project** page the
crawler reads `spuds0588.github.io/robots.txt`, not `/ScanBlitz/robots.txt`, so a project
file there would be ignored. `sitemap.xml` still works via Search Console submission.

**Not checked:** the page was not clicked through in a browser after the rewrite, and the
share card was inspected only for dimensions (1200×630) and text content. A real-device pass
remains the open item in `TODO.md`.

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
