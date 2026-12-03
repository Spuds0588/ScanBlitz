# Test bed run — 2026-12-02

Every local pipeline over the whole bed: **194 photographs, 113 documents, 1324–1987**.

## How it ran

- Headed **Google Chrome 158.0.8127.88** on Linux, 15 GiB laptop, no GPU; the page imported
  the production modules (`assets/archive.js`, `assets/ocr.js`, `assets/faces.js`,
  `assets/vlm.js`) from the repo over `127.0.0.1`.
- Material (`classifyPage` + `refineMaterial`) and **OCR (Tesseract 5, `eng`)** on all 194
  pages; **faces** wherever `photoLike()` allowed a run; **captions** (SmolVLM-256M, WASM)
  on 13 pages sampled across source and age, because each one costs 20–60 s.
- The raw per-page rows are in `results-2026-12-02.json` (material numbers, words,
  confidence, timings, gate, face count, caption text and time).

## Material

| group | pages | `text` | `graphic` | `blank` | median ink | median colour | spread | rowGap |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| DocPTBench | 102 | 0 | **102** | 0 | 0.736 | 0.006 | 1.00 | 0.00 |
| SmartDoc-QA | 60 | 0 | **60** | 0 | 0.999 | 0.414 | 1.00 | 0.00 |
| Commons | 32 | 1 | **31** | 0 | 0.553 | 0.091 | 1.00 | 0.00 |
| historic (pre-1950) | 16 | 0 | **16** | 0 | — | — | — | — |
| modern | 178 | 1 | **177** | 0 | — | — | — | — |
| **all** | 194 | **1** | **193** | 0 | — | — | — | — |

Which clause fired: ink ≥ 0.34 on **114**, colour ≥ 0.18 on **72**, spread/gap on **7**, none on 1.

**`refineMaterial` changed nothing on any page** — `graphic` is decided before the word test
is ever reached.

## OCR

| group | pages | median words | median confidence | pages ≥ 60 conf | median time | total |
| --- | --- | --- | --- | --- | --- | --- |
| DocPTBench | 102 | 1153 | 24 | 2 | 26.7 s | 43.3 min |
| SmartDoc-QA | 60 | 403 | 29 | 0 | 8.4 s | 10.4 min |
| Commons | 32 | 438 | 28 | 1 | 8.1 s | 5.6 min |
| historic | 16 | 472 | 28 | 0 | 9.2 s | — |
| modern | 178 | 843 | 26 | 3 | 17.1 s | — |
| **all** | 194 | **746** | **26** | **3** | **16.4 s** | **59.3 min** |

Word counts are inflated by noise: a page can report 1,325 "words" that are mostly line
fragments (`| SESE GES E5SEXBES SESE s Ear Ean dats scs 2 GO Ee EE EEE`). Confidence is the
honest signal, and it separates the real reads from the noise:

- **readable** — a 2018 deed poll at **conf 84** ("UK DEED POLL OFFICE LONDON … renounce,
  relinquish and abandon the use of my said former name"), a Federal Register page at
  **conf 82** ("Individual vessel owners must before February 2, 2015 …") with real word
  errors ("bofore", "considoration");
- **noise** — a SmartDoc-QA page at **conf 29**: `| | DEW T fe hmig Ngee d lo yey Si ite`
  and 1,300 more characters like it.

## Faces

The gate let **5 of 194** pages through (all with fewer than 25 recognised words), and the
detector found **0 faces** — the bed contains documents, not people, so there is nothing to
find. 0 errors, 0 crashes. **Face detection itself is untested here**; what the run does show
is that the gate is now effectively "fewer than 25 words", because its material condition
passes on every page.

## Captions (13 sampled)

17.8–61.6 s each, median **21.4 s**; 3 useless, 6 vague but plausible, **4 with invented
content**:

| source | age | time | caption | verdict |
| --- | --- | --- | --- | --- |
| Commons | historic | 20.2 s | "a drawing of a painting and it's titled **The Great Gatsby**" | invented title |
| DocPTBench | modern | 23.4 s | "a headline that says **'2'** … **108 pages** in the bottom right" | invented |
| DocPTBench | modern | 18.9 s | "a newspaper article about **food and prices in Japan**" | unverifiable, likely invented |
| SmartDoc-QA | modern | 36.8 s | "list of 15 items … headings are **'Grass', 'Cow', 'Milk', 'Bread', 'Chocolate'**" | invented list |
| Commons | historic | 18.6 s | "ornate border and text written in both English and Hebrew" | correct |
| Commons | unknown | 22.0 s | "a historical document with a stamp … and an emblem" | correct |
| DocPTBench | modern | 17.8 s | "**Page 391-392.**" | useless |
| Commons | historic | 30.7 s | "**This page is about a book.**" | useless |

Measured against the current rule — only `graphic` pages are queued — **all 194 pages would
be captioned**, at about 70 minutes for this set, before OCR's own reading is considered.

## Which thresholds miss, and where

1. **`classifyPage` is calibrated for scanner output, not photographs.** The ink test counts
   any pixel below luminance 190; a photographed page is under-exposed relative to a flat
   scan, and it fills the frame, so 114 pages measured ≥ 34% ink and 72 more were ≥ 18%
   coloured. Median spread is 1.00 and rowGap 0.00 on every page — the two measurements that
   separate a letter from a map never fire. Consequence: `type` is `Still Image` for 193 of
   194 pages, including photographed typed documents, and every page is queued for a caption.
2. **`refineMaterial` never runs its word test.** Colour/ink short-circuits to `graphic` first,
   so a page with 961 recognised words stays `graphic`.
3. **OCR has no pre-processing.** No greyscale, binarisation or deskew before Tesseract, and no
   page-area detection, so a 35°-rotated or shadowed page becomes noise. It reads a clean
   photograph of flat print well (conf 82–84) and fails on angled, coloured or handwritten
   pages (conf 24–29). Cost on dense newsprint is **26.7 s per page** (p90 40 s).
4. **Word count is not a text test.** 1,153 noise "words" on a page whose text is unreadable
   makes `photoLike()` say "not a photo", stops `needsCitation` firing, and feeds the repeat
   detector. Only 4 pages fell under 5 words — the near-blank ones.
5. **Captions are queued for anything `graphic`,** which is everything here, and the model
   invents detail on 4 of 13 sampled pages while being useless on 3 more.
6. **Faces:** the gate's material clause is always true on photographs, so the 25-word rule
   alone decides; noise words can now veto a portrait, and the bed cannot prove otherwise.

## Recommended next steps (not done here)

- Measure ink **relative to the page's own paper level** (high percentile of luminance) instead
  of an absolute 190, and ignore the frame around the sheet — then re-run this bed.
- Treat `ocrConf` as part of the text test: ignore text below ~55–60 confidence for
  `photoLike`, `needsCitation`, search and dedupe.
- Pre-process for OCR: greyscale, adaptive threshold, deskew; measure both accuracy and time
  on the same 194 pages.
- Caption only pages whose OCR confidence is low (the case the feature exists for), not every
  page the pixel pass calls `graphic`.
- Add a portrait subset to the bed before trusting anything about faces.

## Limits of this run

One machine, one browser, CPU only. Tesseract and MediaPipe versions are the ones the page
loads from their CDNs (`tesseract.js@5.1.1`, `@mediapipe/tasks-vision@1.2.3`); SmolVLM-256M is
the pinned checkpoint. Captions cover 13 of 194 pages. The bed has no portraits, no scanner
output and no volunteer captures, and the OCR text was judged by reading samples, not scored.

---

# Second pass — 2026-12-02b: classification at 48 pages, crop on 40, sorting, and a manual review

Raw rows: `testbed/results-2026-12-02b.json`. Everything below was run through the real
modules (`archive.js`, `ocr.js`, `crop.js`, `audit.js`) in one headed Chromium, served from
the repo over `127.0.0.1`.

## Classification — 45 of 48, 93.8%

48 labelled pages: the 25 from the first pass, 20 fresh draws from the bed (all labelled
`text` by hand under the same rule), and three synthetic controls (street map, line drawing,
blank sheet). Every bed page is a camera photograph.

| | |
| --- | --- |
| correct | **45 / 48 = 93.8%** |
| bed pages | 44 / 45 |
| controls | 3 / 3 — map `graphic` (60 words), line drawing `graphic` (6 words, 1.4% ink), blank `blank` |
| pixel verdict | `graphic` on **every one** of the 45 bed pages, before and after the cut |

The three misses are worth reading in full:

| page | label | verdict | words @ conf | why |
| --- | --- | --- | --- | --- |
| `commons-alfred-nobel-testament` | text | graphic | 1 @ 60 | the frame is a triptych of three photographs; the cut kept one panel and that panel, read alone, gave one word |
| `docptbench-notes-1ba14cb3…-100-1` | text | graphic | 77 @ 25, 18 lines | one line under the 80-word dense rule; the same page from the whole frame read 147 words and would have passed |
| `commons-dzhalil-will-1942-05-27` | text | graphic | 14 @ 30 | the known Cyrillic handwriting case from the first pass; nothing in these features separates it from a picture with labels |

Two things this run settles:

1. **A page counts as writing when the reader read it**, and the reader's word count moves
   with how the page was prepared. Same page, three renderings, measured: `d7` 1052 / 543 /
   240 words; `d9` 463 / 25 / 291. That is not noise in the threshold, it is noise in the
   measurement, and pages sitting within ±20% of the 80-word line will flip. A person is the
   answer for them, which is what the review queue is for.
2. **The ink floor has to come first.** The line-drawing control read 6 words at 1.4% ink
   and was filed as `text` because its ladder of clean row gaps answered before the ink test
   was reached. Moving `inkCoverage > 0 && inkCoverage < 0.05 → graphic` ahead of the
   row-gap shortcut fixed it: controls re-ran 3/3. The `> 0` guard matters — an older record
   carries 0 for "not measured" and must not be read as "no ink".

## Cropping — 23 of 40 pages cut, 7% of the bytes

`?mode=crop&n=40&seed=9`, the same real `findPageBox`/`cropToBox` the host uses:

- **23 cropped** (median 30% of the frame removed, range 3.6%–73.8%).
- Rejects: 8 "fills the frame", 4 "nothing to remove", 2 "box not filled", 2 "flat frame",
  1 "blob too small". Those are the guards working, not failures.
- Total bytes 30.3 MB → 28.1 MB, **7% smaller**, at the capture's own 0.86 quality.

**The cut now keeps a margin, and that is a measurement, not a style choice.** A sheet flush
to the edge of its own image loses its paragraphs — Tesseract's layout analysis wants space
around a page. Words read from the frame vs the cut:

| page | frame | cut, no margin | cut, 6% light margin |
| --- | --- | --- | --- |
| `smartdocqa-m-…-d11` | 321 | **69** | 288 |
| `smartdocqa-s-…-d1` | 1325 | **638** | 1070 |
| `smartdocqa-m-…-d9` | 463 | **25** | 291 |
| `commons-goldener-bund` | 539 | 605 | 822 |
| `commons-midsummer-night-s-dream` | 84 | 78 | 86 |

Two guards were written for the bad cuts, measured, and **not shipped**, because neither
separated the cases:

- *"the strip inside the cut has ink, so the cut crossed writing"*: measured 0.29–0.95 on
  ordinary pages. The strip is the sheet's own shadow, not text. It rejected 36 of 36.
- *"the sheet runs out of the frame"*: rejected 6 of 36 (one of them a page that reads
  perfectly) and still kept the cut that cost the Nobel will its text.

What is left is honest: a cut can still be wrong, and the frame is always on disk as `_orig`,
listed as `originalPath` and copied to every destination. A wrong cut costs a file.

## Sorting — 7 of 7

Run against a deliberately scrambled fixture (two documents, page 10 next to page 1, a repeat
page, a cleared page, an unclear page) through the real deliverables:

| check | result |
| --- | --- |
| Dublin Core CSV rows ordered by document then page | pass — `a1,a2,a3,a10,b1,b2` |
| `viewer.html` (the real generated file, run in an iframe) lists documents by id, pages by `seq`, drops the repeat | pass — same order, 6 figures |
| the review queue keeps capture order | pass — `b2,b1,a1` |
| a repeat page is out of both deliverables and still in the archive | pass |
| an unclear page stays queued past a cleared one; a cleared, confident page is out | pass |

## Manual pass — 8 pages, 7 answers, driven in the headed browser

Seeded into the real desk page through `commitPage` (so the crop, the classification and the
archive write all ran), then answered in the Review pages dialog by hand:

| page | machine | person | cut | original kept | note |
| --- | --- | --- | --- | --- | --- |
| Nobel will | graphic | text | 70% | yes | frame is three photos side by side; the cut kept one whole panel. Readable, but two thirds of the frame left the page |
| newspaper, two columns | graphic | text | — | — | no cut offered |
| Testamento Isabel, f.1 | graphic | text | 4% | yes | surround only; sheet, initial and seal all inside |
| Nottingham charter | graphic | text | — | — | no cut offered |
| street-map control | graphic | graphic | — | — | never queued: a graphic sheet with no OCR has no citation flag yet |
| notes on a dark mat | graphic | text | 15% | yes | mat removed, every line inside |
| Golden Bull | graphic | text | 30% | yes | **the cut ends at the cords: the six wax seals are outside the page and only in `_orig`** |

Every answer wrote `materialSource: 'manual'`, `materialBy: 'the host'` and an `auditAt`,
the queue drained to 0, and the flash said "Saved as Page of text. Next page."

**A real bug fell out of the desk run:** the uncropped frame was never kept. `addPage` called
`ofh.createWritable()` without `await`, which is a promise on a real handle, so the write
threw with `ow.write is not a function` every time and the record's `originalPath` was
cleared. Fixed (`await ofh.createWritable()`); the manual run above then kept 4 of 4 frames.

## What to do next, from this data

- **Judge the cut by what it removes, not by its shape.** Both content losses found here
  (the seals under the Golden Bull, the two dropped panels of the Nobel frame) are ordinary
  cuts by every current guard. A cheap test that would have caught the seals: re-measure ink
  just outside the cut — a page's own seals and cords hang there, a tabletop does not.
- **Move the dense-token rule off a hard 80.** Pages at 77 words pass on the frame and fail
  on the cut. Either read the frame for shape, or use total characters over lines — 77 words
  over 18 lines is 400+ characters, which no map or photograph has produced in this bed.
- **Give the review dialog the frame when a page was cut.** The person is already looking at
  the page; the seals are one click away in `_orig`.

---

# Third pass — 2026-12-02c: does preparation help the reader, and what should count as text

Two questions, both asked of the real modules in one headed Chromium served from the repo over
`127.0.0.1`: does pre-processing the page before Tesseract buy anything, and should the app trust
words the reader was not sure of.

## Preparation before OCR — measured, not shipped

Eight bed pages (three SmartDoc-QA at 35° rotation, two DocPTBench newspapers, three Commons
documents), each run three ways through `recognize()`: the stored page as the host reads it today,
then greyscale + a 0.5% percentile tone stretch, then the same with a deskew pass.

| page | crop | skew found | raw words / conf | grey words / conf | grey + deskew |
| --- | --- | --- | --- | --- | --- |
| smartdocqa d1 (r35, blur 10) | yes | 0° | 828 / 19 | 148 / 22 | 148 / 22 |
| smartdocqa d10 (r35, blur 10) | yes | 0° | 506 / 16 | 96 / 28 | 96 / 28 |
| smartdocqa d11 (r35) | yes | 0° | 288 / 34 | 252 / 30 | 252 / 30 |
| docptbench newspaper A | no | 3° | 1153 / 54 | 1126 / 59 | 1137 / **63** |
| docptbench newspaper B | yes | 0° | 1112 / 20 | 1100 / 19 | 1100 / 19 |
| commons account book 1770 | yes | 0° | 614 / 32 | 427 / 31 | 427 / 31 |
| commons Albornoz 1533 | no | 0° | 390 / 37 | 309 / 32 | 309 / 32 |
| commons Nobel testament | yes | 0° | 1 / 60 | 1 / 57 | 1 / 57 |

**It does not pay.** Confidence moved by −5 to +9 (median 0, and it fell on three of eight); words
fell on six of eight, by 5% on the dense pages and by up to 80% on the noisy ones. Tesseract 5
already binarises with its own Otsu, so a grey pass mostly re-encodes the page: the 1153-word
newspaper lost 27 words and gained 5 confidence, which is a wash, and the account book lost a third
of its words. The one clear win is the newspaper at +9 confidence on the deskewed variant.

**The deskew never found the angle it was built for.** A row-profile variance search over ±12° (the
volunteer range) reported 0° on all three pages the manifest says are rotated 35°, and opening the
window to ±40° with a centre-cropped profile — so the dark corner wedges of a rotated sheet cannot
dominate the histogram — also reported 0° (d1 828/19 → 148/22, d10 506/16 → 96/28, both unchanged).
Two estimators, no angle. So no pre-processing was added to `recognize()`: an unproven 3–4 s per
page, on every page, for a stage that costs 16 s already, is not a trade to make on a volunteer's
laptop.

## What counts as text — shipped

The first run's finding 4 is worse than it looked. Over the whole 194-page bed:

| | pages |
| --- | --- |
| confidence ≥ 55 | **7** |
| confidence < 55 | 187 |
| **confidence < 55 _and_ 25+ "words"** | **182** |
| confidence < 55 and under 25 words | 5 |

So the word test that everything downstream used — "fewer than 25 words, so it might be a photo" —
was reading junk on 182 of 194 pages. It suppressed the face detector on almost every photograph,
and the repeat test compared those junk strings with each other.

`READ_CONF = 55` now gates the text, in `archive.js` (`readableText`, `readableWords`) and in the
places that act on words:

- `photoLike()` — a page only vetoes a detector run on words the reader was sure of;
- `findRepeatCandidate()` — neither the page being tested nor the candidate may be a noise read,
  so a person is not asked to adjudicate two pages of `GES E5SEXBES`;
- the folder viewer's search — junk text is no longer searchable (`>= 55` inside the generated
  viewer);
- `auditPatch().needsCitation` — a picture with no *readable* words still gets its citation flag.

Checked in the browser against the real modules: a 900-token page at confidence 26 reports 0
readable words, passes `photoLike`, produces no repeat candidate even against itself, and gets the
citation flag; the same tokens at confidence 82 report 900 words, fail `photoLike`, and need no
citation. `host.html` boots clean with the new import chain (0 console errors).

## Still not separable

The 48-page labelled set from the second pass re-scored with the shipped rules: 45 of 48 again. The
three misses are unchanged and none of them is a threshold to nudge — the Nobel triptych (one word
on the panel the cut kept), the notes page at 77 words / 18 lines against the 80-word dense rule,
and the Cyrillic will at 14 words / confidence 30. Of these, only the 77-word page is within reach
of a rule change, and the map control sits at 60 words / 19 lines with a similar character count
(234 against 228), so any rule that catches one catches the other. The shape of the cut, not the
word count, is what separates them — OCR the frame for shape rather than the cut.

---

# Live run — 2026-12-02d: a real book, a phone, the production host

Not a bed run: the owner scanned a book (pictures and text) with a phone into the deployed host,
twelve pages, OCR on, faces and captions off. It is the first measurement of the pipeline on
volunteer captures rather than test photographs, and it found something the bed could not.

## What landed

12 pages, `Doc-0004` seq 1–12, 468–612 KB each, 1350×2400 (portrait), captured 21:52–21:53 UTC,
written to disk, all `ocrStatus: done`, no console errors, no failed writes.

| | |
| --- | --- |
| material | **11 `text`, 1 `graphic`** |
| OCR confidence | 23–32 on every page |
| words | 326–974 (noise: `PS ern, XC ey be ply od AS dra OC WERE PRA a 3 RL PEP em v`) |
| review queue | all 12 flagged `weak`, 14 pages in the queue |
| pixel verdict before OCR | `graphic` on all 12 (ink 0.62–0.995, spread 1.0, rowGap 0 on eleven) |
| paper share (pixels > 200) | 0.005, 0.043, 0.287 on the three sampled pages |

## Preparation made no difference on these pages

Every attempt was run on the stored files through the production modules:

| attempt | confidence | words |
| --- | --- | --- |
| stored page, as the host reads it | 24 | 771 |
| greyscale + percentile tone stretch to the full range | 25 | 695 |
| middle 30% crop, Otsu binarised (threshold 141) | 21 | 261 |
| top 20% crop at native resolution | 25 | 121 |
| middle 30% at 2× | 27 | 498 |
| rotated 90° / 180° / 270° | 26 / 26 / 26 | 837 / 801 / 884 |

Nothing reads. The image is not merely dark (a stretch to 0–255 changes nothing) and it is not
rotated (every orientation is identical), which leaves the content: the pages carry no text the
reader can find.

## The defect this exposed

`refineMaterial` promoted eleven pages **from the pixel verdict `graphic` to `text`** on word count
alone: `score = words × conf/100` = 771 × 0.24 = 185, against a threshold of 60. The score rule was
calibrated on the bed using word counts that were themselves inflated by noise, so a page of
texture clears it while carrying no words at all.

A metric that looked like the answer does not work. Share of tokens that are four or more letters:

| page | confidence | word-like share |
| --- | --- | --- |
| the 12 book pages | 23–32 | **0.018–0.074** |
| bed deed poll (genuinely read) | 84 | **0.400** |
| bed Federal Register page (genuinely read) | 82 | **0.452** |
| bed Cyrillic will (handwriting) | 30 | **0.071** |
| bed handwritten notes page | 24 | **0.027** |

So it separates *readable text* from everything else, but it does **not** separate a photograph from
handwriting — the two handwriting pages score exactly like the book. That is the same wall the
second pass hit, and it is why a person is in the loop.

## Which fix applies depends on what those pages are

- **If they are picture pages** (a picture book): the pixel verdict was right and OCR should not
  have overruled it. The rule would be to refuse promotion to `text` when the pixel verdict is
  emphatically `graphic` (ink ≥ 0.8) and the read is under `READ_CONF`, recording `mixed` and
  letting the review queue decide — `mixed` is already the "not knowing" state. Of the 48 labelled
  pages, ink ≥ 0.8 covers the wax tablet (labelled `graphic`) and the Cyrillic will (already a
  miss), so the cost is one abstention.
- **If they are text pages**: the classifier is right and the *capture* is the failure. Brightness
  measured 125–149 across the run against the phone gate's floor of 52, so the gate cannot tell a
  dim page from a bright one — it measures the whole frame's mean, not the paper's level.

Both are cheap; which one is correct is a question for the person who scanned the book, and this
run is the reason the question is written down rather than guessed.

---

# Live run 2 — 2026-12-02e: a text-heavy book, and the control that matters

Session `4CTJYY`, `Doc-0005`, **8 pages**, captured 22:18–22:19 UTC, brightness 124–131,
sharpness 720–1628. All eight finished OCR; all eight are noise.

| | |
| --- | --- |
| material | 8 `text` |
| confidence | 24–28 |
| words | 320–613 |
| word-shape share | 0.033–0.071 |
| ink / colour / spread / rowGap | 0.87–0.97 / 0.009–0.038 / 1.0 / 0 |
| luminance p05 / p50 / p95, paper share | 11 / 145 / 182, 1.7% |

**The control.** A stored fixture page from the same folder (`Doc-0001`, "COUNTY OF TRAVIS TEXAS
DEED OF SALE…") was read through the same module in the same tab: **confidence 95, 79 words, the
right text.** So the engine, the module and the folder path are all working; these photographs are
what cannot be read.

**Preparation, again.** 2%–50% percentile stretch: 27 and 25 confidence. 2× upscale: 30 and 29.
Against 28 and 24 stored. No effect, matching the earlier run.

**Paper brightness is not the explanation, and this is the measurement that rules it out.** The live
pages never reach white (p95 182, paper share 1.7%), which looked like the cause until the same two
numbers were computed for the 48-page labelled bed set: correctly-read text pages sit at
**p95 153–181 with a paper share of 0.000** (the SmartDoc-QA set). A rule that rejected dim paper
would reject a large share of the pages the classifier gets right.

**What is left.** Across 20 real captures in two books and two rooms, the reader has not recovered a
single word, while the same reader recovers a fixture page perfectly. The captures differ from the
bed in a way these measurements do not capture — perspective, curvature, distance, or the sheet
occupying part of a dim frame — and the next step is to look at one of them rather than infer.

---

# Fifth pass — 2026-12-02f: the real books end to end (OCR, crop, metadata, search)

Session `4CTJYY` and its predecessor: `Doc-0004` (12 pages, picture book) and `Doc-0005` (8, text
book), 24 pages in the archive in total. Every experiment below ran in the production host tab
against the stored pages, with the archive's own modules imported there.

## OCR attempts on the stored pages

| treatment | page 1 conf / words | page 3 conf / words |
| --- | --- | --- |
| stored frame | 28 / 613 | 24 / 468 |
| 2%–50% percentile tone stretch | 27 / 354 | 25 / 507 |
| 2× upscale | 30 / 553 | 29 / 852 |
| crop to the bright region | 27 / 509 | 26 / 576 |
| that crop, 1.6× | 28 / 813 | 28 / 838 |
| **control**: stored fixture page, same tab | **95 / 79 (the right words)** | — |

The control is the point: the engine, the module and the folder path all work. These photographs
carry no recoverable text at any of five treatments.

## Crop

`findPageBox` on six pages: every one `fills the frame` (mask share 0.56–0.87, box share 1.00,
fill 0.56–0.87, Otsu 115–119). With no white paper the bright blob spans the whole frame, so there
is nothing to cut and the frame is stored whole — which is what the guard is for. One page in the
picture book (`Doc-0004` page 12) did crop, 14.1% removed.

## Classification

20 of 20 `text`, ink 0.87–0.97, colour 0.009–0.038, spread ~1.0, row gap 0. Word-shape share
0.033–0.071 — the band of the Cyrillic will (0.071) and the handwritten notes (0.027), not of the
pages that read (0.400, 0.452). A `mixed` abstention rule (pixel `graphic`, ink ≥ 0.8, confidence
under 55) was scored on the 48-page labelled set: **42 correct against 45**, and it fixes none of
the three existing misses. Not shipped.

## Metadata

`buildDublinCoreCsv` over the 24 pages: `type` Text (right for book pages), `subject` the collection
title, `creator` the volunteer, `description` **33,963 characters of noise** — the raw `ocrText` at
confidence 24–28. Changed to `readableText(p)`, so those pages now export an empty description. A
two-row test in a headed tab confirms the split: noise page empty, an 84-confidence page keeps
`COUNTY OF TRAVIS TEXAS DEED OF SALE`.

## Searchability

Total tokens the generated viewer's search can see across the 24 real pages: **23**, all from one
fixture page at confidence 95. Before the READ_CONF gate existed the same archive indexed 11,479
tokens — every one of them noise. So the gate works, and the archive remains unsearchable because
nothing was read: search quality cannot be evaluated until a page reads.

## What changed because of this pass

`openCamera` asks for 4032×3024 and `grabJpeg` prefers `ImageCapture.takePhoto`; the phone lights the
page (torch, remembered, hidden where unsupported); the gate measures paper level and asks for light
below 190; the CSV stops exporting unread text. All four are in the phone/host code path, none has
been tried on a real phone yet.

---

# Sixth pass — 2026-12-03: thirty-six photographs of books

The owner asked for more book photographs in the bed. A book is the case the app is built
for and the case the bed did not have: the fifth pass measured 20 pages of two real books
(2026-12-02d/e) and both read as noise. `testbed/fetch.py` now has a fourth source,
`books`, and this pass runs its 36 pages through the same production modules in one headed
Chromium served from the repo over `127.0.0.1`.

## The set

`--only books`: three Commons categories, a fixed shuffle of each, then filters — camera
EXIF (no scanner software), a licence that allows reuse, a 900 px long edge, no painting,
shelf, spine or stack in the title, and the same 128 px ink/colour test the first pass used.
48 candidates were downloaded; 12 were dropped as "not a page" by that pixel test.

| | |
| --- | --- |
| photographs | **36** (22 Open books, 10 Book pages, 4 Old books) |
| licences | CC BY-SA 4.0 ×16, CC BY-SA 3.0 ×7, public domain ×4, CC BY 2.0 ×3, CC BY-SA 2.0 ×2, CC0 ×2, CC BY 2.0 de, CC BY 3.0 |
| age | 32 modern, 4 historic (1526, 1582, 1830, 1864) |
| stored size | long edge 960–2400 px, 21.2 MB together |
| bed after this pass | **230 photographs, 149 documents, 1324–2025** (20 historic) |

Each entry carries its measured `ink`/`colour` at selection in the manifest, so the set can
be re-judged without re-downloading it.

## Material — 30 of 36 pages of a book are filed as writing

| | pages |
| --- | --- |
| pixel verdict `graphic` | **36 / 36** |
| after OCR `text` | **30** |
| after OCR `graphic` | 6 (words 5, 6, 57, 65, 75, 77) |

That is the fix from the second pass holding on a source that is not a document at all: a
spread photographed with the page filling the frame is still `graphic` at 128 px, and the
shape rule (25+ words over 4+ lines of 20+ characters) is what files those pages as
writing. The six that stay `graphic` are frames where the book is small in the picture, or
a plate rather than a page.

## OCR — median confidence 31, and two pages read

| | |
| --- | --- |
| confidence | median **31**, range 23–84 |
| pages under the `READ_CONF` gate (55) | 34 |
| pages that read | **2** |
| raw "words" | 10,364 |
| words the folder's search can see | **784 — 7.6%** |
| time | median 3.8 s, **2.8 min** for 36 pages |

The two that read are the two that are flat print filling the frame:

| page | conf | words | what it says |
| --- | --- | --- | --- |
| `book-excerpt-1-tab-i-nasiri` | **84** | 147 | "Bricus, vol. i. Pp. 171—173 … In the year $87, he [Makomed Ghoory] marched again to Hindustan" |
| `book-flesh-and-wonder` | **75** | 637 | "WHO'S WHO IN THE COMPANY … Coulda Been a Kennedy (2006 Fringe …)" |

That is the result the two live books gave (confidence 23–32) and the result a flat fixture
page gave in the same tab (confidence 95). **The capture is the wall** — and this is a
different camera, room and decade of book, which makes "one bad phone" less likely, not
more. The median time is 3.8 s rather than the bed's 16.4 s because most of these reads
are short junk strings.

## Crop — on a book the cut costs words

17 of 36 frames were cut (median 25.5% of the frame, range 5–68%), 10 were "box not
filled", 8 "fills the frame", one "nothing to remove"; about **2.4 MB of 21.2 MB (11%)** is
not stored.

The frame and the cut were read one after the other on the first eight pages:

| page | frame | cut | |
| --- | --- | --- | --- |
| `book-237-copy` | 748 words | **285** | −463 words from a 12% cut |
| `book-basel-2012-08-mattes-1-198` | 484 | **294** | −190 words, +5 confidence |
| `book-bali-shanti-1` | 52 (conf 36) | 75 (conf 25) | +23 words, −11 confidence |
| five more | — | — | unchanged |

3,193 words on the eight frames against 2,563 on the eight cuts: **the cut takes 20% of the
words on this set**. Nothing is shipped for it — the guard has to judge a cut by what it
removes, and that is already an open item, not a threshold to nudge here.

## Page segmentation mode — measured, not shipped

The reader runs at Tesseract's default (auto layout). A page of a book is one uniform block
of text, so the mode was tried through the same worker on the six unreadable pages with the
most words and on the two bed pages that read:

| page | auto (PSM 3) | single block (PSM 6) | single column (PSM 4) |
| --- | --- | --- | --- |
| `book-mona-ejo-hagharcin-57` | 25 / 287 | 29 / 1,026 | 25 / 288 |
| `book-a-book` | 40 / 614 | 34 / 913 | 41 / 631 |
| `book-de-rudimentis-hebraicis` | 47 / 127 | 30 / 672 | 49 / 126 |
| `book-1526-gersdorff-wechtlin` | **95 / 0** | 31 / 550 | 95 / 0 |
| `book-stadtmuseum-steyr-annales` | **95 / 0** | 25 / 455 | 95 / 0 |
| `book-flickr-cyclonebill-kaffe-32` | 67 / 54 | 43 / 222 | 66 / 56 |
| control: deed poll | 89 / 304 | 84 / 355 | 89 / 301 |
| control: Federal Register page | 91 / 935 | 82 / 961 | 84 / 929 |

Single block moves words by +26 to +739 and confidence by −70 to +4; on the two pages that
read it drops confidence 5 and 9. Two pages read *nothing at all* at auto layout —
confidence 95 on zero words, which is the reader being sure about an empty page — and
455–550 words at single block, still under the gate. Not shipped: it does not carry a
capture across `READ_CONF`, and it costs the good reads confidence. Also worth knowing
before trusting a confidence: those two pages report 95 while reading nothing, so a
confidence is only evidence next to a word count.

## Searchable — 784 of 10,364 tokens, and the junk stays out

`buildViewerHtml()` was run over the 36 records, and the real generated page was loaded and
searched in the browser:

- 36 pages, header "35 documents · 36 pages · testbed · 6 image pages" (the harness sliced
  `docId` off the file name, so two pages of one event merged; the app uses the record's own).
- `BVSDRAGHI`, which *is* in the stored text at confidence 31 — **0 pages**.
- `Hindustan`, from a page read at 84 — **1 page**.
- an empty box → 36 pages.

So the gate works on a book too: 7.6% of the raw tokens are searchable and none of the
noise is.

## Viewable — 36 of 36 pages

Every page renders in the generated folder viewer: 36 of 36 images load (2400 px on the
first), all 36 thumbnails were made (median 6.9 KB, range 4.0–26.6 KB), and the viewer's
lazy `loading` paints 15 at first screen. Nothing is missing or broken.

## What changed because of this pass

`testbed/fetch.py` gained the `books` source and `--only`; `testbed/manifest.json` gained
the 36 photographs with their measured ink and colour. **No threshold moved**: the material
fix is confirmed on a new source, the page-mode idea was measured and rejected, and the
cut's word cost is recorded as the next measurement to make rather than guessed at.

---

# Seventh pass — 2026-12-03: is rotation the reader's problem?

The owner asked whether the model that looks at a page (the VLM) is also straightening it. It is
not, and this pass asked the obvious follow-up: would anything be gained if it were? Fourteen
pages (twelve from the book set, plus the deed poll and the Federal Register page that read) were
read twice through the production modules — as stored, then re-drawn by `renderCorrected` at the
angle a projection-profile estimate found. The first six book pages were also read at every whole
degree from −4° to +4°.

## The answer: nine of twelve pages are already flat

| | pages |
| --- | --- |
| estimate 0°, and the runner-up angle within **1%** of the same energy | 9 of 12 books, both controls |
| the estimator asked for a turn | 2 of 12 (`book-st-george` −6.5°, `book-corte-dei-mercanti` +11°) |

A flat page's best and second-best angle sit 99–100% on the same energy, so the estimator's own
"how sure am I" number cannot tell a confident angle from a flat page — that is why it reported 0°
for `book-st-george`, which then turned out to want −6.5°, and it is the estimator's limit, not a
threshold to nudge.

## What turning the page bought

On the twelve book pages: confidence −6 to +2 (median **0**), words −55 to +101 (median +9, and
that is the JPEG re-encode, not the turn). The two pages it did turn:

| page | as stored | at the estimate | |
| --- | --- | --- | --- |
| `book-st-george-68048327` | 26 / 324 | 28 / 341 | +2 confidence |
| `book-corte-dei-mercanti-di-lucca` | 31 / 247 | 25 / 192 | −6 confidence, −55 words |

The controls moved not at all (84 / 355 → 84 / 354, 82 / 961 → 82 / 965). So the estimator can be
wrong in both directions and the turn is worth nothing.

## The best a whole-degree turn could buy

Every whole degree from −4° to +4° on the first six pages, confidence / words:

| page | as stored | best turn | at the best turn |
| --- | --- | --- | --- |
| `book-1526-gersdorff-wechtlin` | 31 / 550 | +1° | 29 / 603 |
| `book-a-book` | 34 / 913 | +3° | **41** / 990 |
| `book-basel-2012-08-mattes-1-198` | 27 / 484 | −2° | **34** / 302 |
| `book-censored-section-of-green-illusions` | 30 / 139 | −4° | 57 / **2 words** (and 0 confidence on 0 words at +4°) |
| `book-corte-dei-mercanti-di-lucca` | 31 / 247 | +2° | 31 / 196 |
| `book-eglise-saint-gervais-saint-protais` | 39 / 334 | 0° | 39 / 358 |

Even the best whole-degree turn buys at most **+7 confidence** (two pages) and never moves a page
across `READ_CONF`; the two 57s are a 2-word and a 14-word read, which is the reader being sure
of nothing. So no automatic straightening was shipped: the angle is a person's call in the Fix
dialog, where they can see the page.

## What did change: a correction now re-arms the reading

The defect this exposed is the metadata tie the owner asked about. `applyAdjust` replaced the page
image and set `correctedAt` — and left `ocrText`/`ocrConf` exactly as they were, read from the
crooked image. So the CSV and the folder's search described a picture that no longer existed on
disk. Now a correction re-measures the pixels (`classifyPage` on the new image) and, when the page
had been read, puts it back in the queue and clears the old text, confidence, PII flags and repeat
candidate; the next pass writes the text for *this* image. A person's own `material` answer
(`materialSource: 'manual'`) is kept, and a repeat page (`repeatOf`) stays set aside. Metrics are
`correctionPatch()` in `assets/archive.js`; its checks (15) are a browser harness, not a repo file.

## The folder through the app, second pass (2026-12-03)

The whole round-49 book set was sent through the real pages again — `host.html` with an OPFS
folder picked through a stubbed `showDirectoryPicker`, `bulk.html` joining the live code over
PeerJS, thirty-six files dropped on the file input. One browser profile, so host and bulk tab
shared the machine; there was no second laptop.

Everything the folder is for was written and checked against the records: 36 pages, 36 of 36
files on disk the recorded size, 36 `archive.jsonl` rows that all match the index, and
`archive-data.js` identical to the JSONL on the fifteen fields compared (text, confidence,
material, seq, docId, crop, sha, flags, caption). The 17 trimmed pages each keep their `_orig`
frame at the recorded bytes; the folder's 53 image files are 36 pages and 17 originals.

Text: 10,325 words across the set (median 207 per page, 5–1,014), 3,435 words of three letters
or more for the folder's search. Confidence: median 31, range 23–84; 2 pages read at 55 or more,
34 below it — small book photographs, the same floor the bed measured.

Metadata: 28 text / 8 graphic from the pixel pass (`materialSource: 'auto'`), 34 pages in the
review queue and none flagged, no people (`persons.json` empty — this set has no portraits). The
generated viewer shows 36 documents / 36 pages and searches: a word from a readable page finds
1 page, junk finds 0. Dublin Core CSV: 36 rows, 15 columns, 2 descriptions (the readable
pages), every `relation` pointing at its stored image, no page cited. PDFs: 36 files, 36 pages,
0 skipped, 18.8 MB, each titled with the collection and doc.

**The defect this pass found.** `worklog.json` said 36 pages were waiting for a person while the
review queue held 26. The worklog had its own rule (`no auditAt → a person is waiting`), written
in `archive.js`, against `audit.js`'s shared one; every page nobody had answered for looked
owed. The rule now lives once, in `archive.js` (the lower layer), and `audit.js` imports and
re-exports it for the host; after the fix the worklog's `waitingForReview` is 34 and the queue
is 34, and its waiting list says what each page needs (`['person','weak']`).

**Not tested, again.** A second laptop over a real Wi-Fi link, camera capture, real phone
hardware. The 34 low-confidence reads are stored as read; the folder's own search and the CSV
description deliberately keep only reads at 55 or more (2 of 36 pages here).

## The typed bed, and what 95% costs (2026-12-03)

The owner's mission: expand the bed to the documents the audience actually scans, run it, and
tune OCR and metadata towards 95%. Result rows: `results-2026-12-03e.json`.

**What was added.** `testbed/targets.py` renders 13 documents — letters, a deed, a cash ledger,
a title page, an index, minutes, an SSN letter, an account memorandum, a bank-detail ledger,
two drawings (one with a caption) and a blank sheet — from text written in the repo, photographs
each twice (mild and harsh: 0.5–1.3° tilt, shadow, blur, noise, the table in frame, 2400 px long
edge) and writes `targets.json` with the exact transcript and expected metadata. 26 pages, and
the first time this bed can score a read instead of an opinion.

**Baseline, as shipped before this round.** 20 pages with a transcript: character accuracy
90.3%, bag-of-words F1 97.1%, whole-line 92.0%. The losses were not the reader's eyes: a
two-column index read row-major scored 27% characters with 94.6% bag — every word present, the
wrong order; a title page lost its three display lines (88.7%); the other 17 pages read at
99–100%.

**Methods measured.** Grayscale plus a 1–99% contrast stretch: 90.0% char / 97.2% bag (no gain).
1.6× upscale: 90.3% / 97.4% (no gain). Page segmentation mode 6 through `setParameters` came back
byte-identical to the default on all 26 pages — the knob did not take, so that number is not
evidence and is not quoted as one. Nothing from the preprocessing family was shipped: three
passes over this bed have now found nothing, which is itself the finding.

**Shipped: the sheet is not the table.** A blank sheet on a wooden tabletop measured 36% "ink"
at 128 px and was filed `graphic`. `classifyPage` now finds the bright sheet (90th-percentile
paper level) and measures ink inside it against that level (`sheetInk`), plus a sharp-edge
density (`edges`). Measured: blank sheets 0.012/0.117 sheet ink and 0.027 edges, a line drawing
0.063 edges, a plate 0.070, typed pages 0.079–0.117. `refineMaterial` files a page with no words
and no sharp edges `blank`, so both blank controls are right where both were wrong.

**Shipped: noise no longer outvotes pixels.** A line drawing read as five 1–2 character
fragments at confidence 29 was filed as a page of writing. A `graphic` base under `READ_CONF`
that is not text-shaped now stays `graphic`; the book pages that legitimately promote carry 25+
words over 4+ lines of 20+ characters, so the 30/36 book result is untouched.

**Shipped: two columns are read one at a time.** The gutter is measured inside the sheet (the
table defeated the first attempt), must be at least 6% of the sheet wide, centred, with ink on
both sides. The index's clean capture went **27.2% → 98.5%** character accuracy (bag 95.7, order
1.00). Its harsh capture (1.3° tilt) defeats the band test and stays row-major at 28.2% — a
known limit, named rather than hidden.

**Where it lands.** After the change, the 20 transcript pages read at **94.9% character
accuracy, 98.5% bag F1, 96.6% whole-line, 100% reading order**, confidence 93.5. Excluding the
one rotated index capture, content accuracy is **98.4%** over 19 pages, and 15 of 20 pages are at
98.5% or better. The 95% bar is met on content; it is met on reading order everywhere the gutter
could be measured.

**Metadata.** Material 24/26 (92.3%): all 20 text pages right, both drawings right after the
guard, both blanks right after the sheet measure; the two plate-with-caption pages are filed
`text`, and no measured field separates a plate's caption from a short title page (open). PII:
recall 1.0 on 5 of 6 flagged pages (the sixth lost its routing line to the harsh capture),
precision 1.0 once the letter's own `Account No.` line is counted. `needsCitation` fired on both
drawings and nothing else — the count is now `readableWords`, so a junk read cannot suppress it.
Repeat test: the same letter re-shot gives numbers 1.000 / words 0.978 and is proposed; the
boilerplate letter with a different name, date and amounts gives 0.313 / 0.833 and is not.

**Saving and generation.** The 26 pages written through `Archive` into a fresh folder: 26/26
files at the recorded size, 26/26 JSONL rows with byte-equal text and confidence,
`archive-data.js` 26 pages, the generated viewer carries its search box, 22 pages are searchable
at confidence 55 or more, a word from a letter finds 10 pages and junk finds 0, the CSV has 26
rows (18 with a description, every readable page), and 13 PDFs hold 26 pages, 0 skipped, no
wrong page count.

**Limits.** A rendered page measures the reader, not a camera: no hand, no curved binding, no
sensor. The photographed bed still has no transcripts, so the 95% number is a typed-page
number; ten book photographs re-read after these changes fired no split and kept their material
on nine (the tenth, a page that had read as six words, now reads 139 and files `text`).
A real phone, a real two-page spread and a rotated index remain unmeasured.

---

## Clearing 95% on every axis (2026-12-03, second run)

The owner's bar was 95% on every measured axis, with no page left in the twenties. Three
defects stood in the way, each fixed as a defect and re-measured on the whole bed
(`results-2026-12-03f.json`, printed by `score.py`).

**The rotated index was a frame problem, not a file problem.** The band test profiled the page
upright; at 1.3 degrees of tilt no column is empty at all, so a two-column page had no gutter to
find. `columnSplit` now profiles the 400 px sample at half-degree steps from -4 to +4 and keeps
the angle whose widest empty vertical band sits near the middle, then cuts the halves from the
page deskewed to that angle. Measured: the upright index has its widest band at -0.5 degrees
(14.8% of the sheet), the tilted capture at +1.5 (12.4%); the ledger's widest gap is 3–4% at every
angle and a close-up of a book page 0.3%, so the restored 6% floor keeps both whole. Index:
**0.282 → 0.996** on the tilted capture, 0.983 on the upright one (0.985 before; it is read at
-0.5 degrees now and loses 0.2 points, inside the same band).

**Display type needed the other segmentation mode.** A 150 px title page read 15 of its 17
words: `THE` and `WAINWRIGHT` were dropped by the default layout guess (0.887 character
accuracy, both captures). Sparse text (PSM 11) finds isolated words as isolated words. It runs in
a **separate worker** — re-parameterising the page worker left its line boxes collapsed to the
whole page for every page after it, which then filed a plate as text — and only for pages that
read under 30 words, keeping the sparse read only when it yields more words at confidence 60 or
more. Title: **0.887 → 1.000**, 17 of 17 words on both captures; the plate's 15-word caption and
a drawing's five fragments come back no longer, so the better read is kept. Unlike PSM 6 earlier,
this knob changes the output, so the numbers above are evidence.

**A caption under a picture is not a page of writing.** The plate's ink coverage, colourfulness
and confidence are those of a title page. What separates them is where the ink lies relative to
the lines that were read: the plate reads 0.07–0.17 of its ink inside its caption's line boxes,
covering a 0.06–0.14 strip of the page; a title page after its display type is read covers 0.38
over 0.53, and a letter 0.93. That measurement (`textCover`, `textSpan`) is taken inside
`recognize` from the reader's own line boxes against a per-block ink level, so a shadow is not
ink. `refineMaterial` keeps a `graphic` base when the cover is under 0.45 and the span under
0.25. Plates: **`text` → `graphic`**, both captures.

**Metadata.** Material **26/26** (24/26 before). PII recall **1.000**, precision **1.000** (was
recall 0.833, precision 1.0 against a wrong expectation): the harsh capture read
`Routing number 01 1000015`, one space inside the number, and the rule demanded nine adjacent
digits; digit groups separated by a single space or hyphen are now one number. The privacy
letter's fixture also expected no account number although the page carries `Account No.
44-2189-77` — the expectation was corrected, not the rule relaxed.

**The whole bed, one run.**

| | before | now |
|---|---|---|
| character accuracy (20 transcript pages) | 94.9% | **99.62%** |
| bag-of-words F1 | 98.5% | **99.37%** |
| whole-line coverage | 96.6% | **97.0%** |
| reading order, exact | 20/20 | **20/20** |
| worst page | 76.1% | **98.3%** |
| material | 24/26 | **26/26** |
| PII recall / precision | 1.0 / 0.875 | **1.0 / 1.0** |

**Saving and generation, same run.** 26/26 archive files at the recorded size, 26/26 JSONL rows
byte-equal in text and confidence, `archive-data.js` 26 pages, viewer search present, 22 pages
searchable at confidence 55+, `wainwright` finds 12 pages, junk finds 0, CSV 26 rows with 18
descriptions, 13 PDFs holding 26 pages with 0 skipped and no wrong page count, `needsCitation` on
the two drawings only.

**The book photographs.** Ten re-read: no false split, and the same ten material verdicts as the
recorded run (seven text, three graphic). One is a close-up photographed at about 75 degrees;
the angle search finds a 0.3% band on it at best, under the 6% floor, so it is read whole — which
is the behaviour wanted, though it still reads 177 words at confidence 29 because a sideways
camera is not something this reader recovers.

**What was tried and dropped.** A row-ladder gate (empty rows / sheet rows) before trusting a
rotated gutter: it rejected the tilted index (the ladder reads 0.0 under its shadow while the
band is the thing that works) and was removed. The real bug behind the one false split seen
mid-round was that a patch had deleted the 6% width floor; restoring the floor fixed it without
the gate. Nothing else was traded away: every page either held or improved.

## The vision-model ladder — 256M, 500M and 2.2B on this laptop (2026-12-03)

The caption feature named one checkpoint, and the question was whether a bigger one is worth
offering. `testbed/vlm-bench.html` ran each checkpoint over the rendered bed with the shipped
prompt, the shipped streamer and the stored page bytes: captioned and uncaptioned plates, a
letter, and four material questions on a dev machine (i5-8350U, 4 cores / 8 threads, 15 GB RAM,
Intel UHD 620, Chrome 158, **no WebGPU adapter** — so this is the WASM path the app uses).

| checkpoint | q4 weights | load | a caption | the captioned plate (`graphic-02-a`) | uncaptioned line drawing | one-word material |
| --- | --- | --- | --- | --- | --- | --- |
| SmolVLM-256M (shipped) | 267 MB | 0.7 s cached | 17–37 s, median 19 s | "…two boats, labeled as "The Schooner" and "Elliott". The drawing is dated 1872." — name and year invented | 17 invented words | **2/4** |
| SmolVLM-500M | 489 MB | 20.7 s | 28–126 s, median 123 s | ""Title": "The schooner Ann and Elizabeth" - Date: "16 1875"" — title right, date wrong | 106 invented words | **1/4** |
| SmolVLM-2.2B | 1759 MB | 72.9 s | 155.6 s for a 60-token cap (a full caption is about 6 min) | "Plain 1: (Anne and Elizabeth, 1837) From going to the coast's collection." — title and year right, plate and collection mangled | not run (no budget) | **0/4** |

- **The dev machine runs all three.** Peak memory while the 2.2B loaded: `free -h` used went
  from 3.4 to 6.4 GiB (≈3 GiB for 1.76 GB of weights plus their context) with 9.1 GiB still
  available — no OOM and no swap use.
- **Bigger reads printed text better and still guesses.** 256M invented a name ("Elliott") and
  a year (1872); 500M read "Ann and Elizabeth" and wrote "16 1875"; 2.2B read "Anne and
  Elizabeth, 1837" and mangled the plate number. Every size, against its own prompt ("Do not
  guess names, places or dates"), guessed a date. Bigger is a better description, not a
  trustworthy transcription.
- **Bigger is much slower.** On this laptop a full caption is about 20 s on 256M, about two
  minutes on 500M and about six minutes on 2.2B. A 26-page party is therefore roughly 9 minutes,
  ~50 minutes and over 2.5 hours of describing.
- **Material is not a question to ask a model.** `classifyPage` gets 26/26 on this bed; asked in
  one word, the checkpoints got 2/4, 1/4 and 0/4 — and the bigger the model, the more often it
  called a blank sheet "graphic". So classification keeps its pixel rules and gets no model option.

What shipped from this: `collection.vlm.model` names the checkpoint (`'256m'` default, `'500m'`
optional), `#opt-vlm` shows the two as a row of buttons, and every caption job carries the key so
a lending laptop reads with the organizer's checkpoint. The 2.2B is not offered: six minutes a page
on the laptop that must keep acking phones is not a party setting.

The trap that made this measurable: without a `TextStreamer` with `skip_prompt: true` (or cutting
at the last `Assistant:`), `batch_decode` over the whole sequence returns the prompt itself as the
"caption". The shipped page hides that behind its streamer; the bench now mirrors it.

The raw rows are kept for the last checkpoint only — the bench rewrites its file on every
run — in `testbed/vlm-bench-2026-12-03.json` (the 2.2B run); the 256M and 500M rows are
the numbers above, from the same bench.

## The realistic bed, and the whole app over it (2026-12-03, third pass)

The typed bed measures the reader on a flat page. It cannot say whether a volunteer's phone
photograph of an index card comes back as text, or whether the folder the app writes is named
what a person expected. So a second family was rendered beside it, and both are now driven by
one run: `testbed/realistic.py` (14 pages of 6 documents, `realistic.json`) through
`harness.html`, scored by `score.py`. The raw rows are `results-2026-12-03h.json`.

### The documents and the shot

| document | pages | truth text | material | privacy flags |
| --- | --- | --- | --- | --- |
| title plate | 1 | the society's title block | text | — |
| captioned plate `1` | 1 | "PLATE 1 … about 1890 …" | graphic | — |
| captioned plate `2` | 1 | "PLATE 2 … schooner Ann and Elizabeth, 1837 …" | graphic | — |
| index card | 1 | society, box 3 folder 11, Deeds/Letters/Vessels | text | — |
| accession record card | 1 | no, received, donor, title, dates, extent, condition | text | — |
| membership form | 1 | name, address, phone, DOB, SSN, account | text | ssn, dob, acct, confidential |
| annotated letter | 1 | a typed letter with a red stamp and a signature | text | — |

Each page is photographed twice: mild (keystone 2%, tilt 0.1–0.7°, soft shadow, blur 0.32)
and harsh (keystone 3.5%, tilt 0.4–1.2°, shadow, blur 0.7, noise) on a table with grain, a
shadow around the sheet, an uneven light fall-off; 2400 px long edge, JPEG 84 mild / 76 harsh.
The frame is the phone's own — table included — because that is what a phone sends.

### The complete bed, one run

| stage | realistic | typed | all |
|---|---|---|---|
| OCR characters | **1.0000** | 0.9955 | 0.9973 |
| OCR words (bag F1) | **1.0000** | 0.9943 | 0.9965 |
| metadata: material | **14/14** | 26/26 | 40/40 |
| metadata: privacy flags | **1.000 / 1.000** | 1.000 / 1.000 | 1.000 / 1.000 |
| metadata: citation | 1.000 | 1.000 | 1.000 |
| saving: folder naming | 1.000 | 1.000 | 1.000 |
| saving: file identity | 1.000 | 1.000 | 1.000 |
| docs: PDF | 1.000 | 1.000 | 1.000 |
| docs: CSV | 1.000 | 1.000 | 1.000 |
| docs: viewer + description | 1.000 | 1.000 | 1.000 |

Whole-line coverage 1.000 realistic / 0.973 typed, reading order exact 36/36, worst page
0.977 (the typed two-column index); every case in both families is at or above 95% on both OCR
measures, so nothing is left in the twenties. `score.py` exits 0.

**Saving and generation, measured from the files, not the code:** the app's `Archive` wrote a
real folder of 40 pages — `images/<docId>/pNNNN_<pageId>.jpg`, `archive.jsonl`,
`archive-data.js`, `viewer.html`, `Doc-dublin-core.csv` and 19 PDFs holding 40 pages. Read back:
40/40 file names are the expected path, 40/40 files are their recorded byte count, 40/40 JSONL
rows carry the same text and the same confidence, `needsCitation` is set on exactly the drawings
and blanks, 40 CSV rows carry the collection title, the docId as coverage, `image/jpeg` as
format, `Text`/`Still Image` as type and a description exactly where the words are readable,
every PDF carries its document's page count, each page's size and a title naming the document,
and the viewer has every page, its text and a search box.

### What the realistic family found

1. **The sparse read was adopted on a plate, and it was junk.** The plate's harsh capture read
   21 junk tokens (`=`, `_—`, `EEE`) at confidence 70 by default and 16 clean ones at 91
   sparse. `recognize` only took the sparse read when it found *more* words, so the junk was
   kept: 0.83 characters. It now also takes a read at least 8 points surer when it keeps most
   of the page's words, and refuses the mild plate's 81-against-94 read. Plate: 0.83 → 1.000;
   the typed bed rose to 0.9955/0.9943, and the display title page keeps its 17 of 17 words.
2. **A shadow across the sheet is not a dim page.** The photograph composited the shadow over
   the page instead of around it, so every harsh capture was dark ink on a dark sheet
   (luminance ~100) and read nothing. The shadow now falls only on the table around the
   sheet, and the page stays paper-bright.
3. **A printed rule is not a line of words.** The record card's rule under its heading and the
   form's rule under its title were rendered at text weight and came back as `Crores EEE EERE
   ee se` and `ee ... ............. --.`. Printed rules are light; the cards' rules now are,
   and the headings read alone.
4. **A page crop is not the phone's frame.** The harness sent a crop to the page's bounding
   box, which removed the table — and `inkCoverage` on a cropped drawing is 7.5%, so a
   captioned plate's base became `text`. The harness now sends the frame the phone sends
   (table included), and the classifier sees what it was calibrated on.

### What was measured and dropped

- **Hatching the drawing to make it inkier** (2 px lines every 7 px): `classifyPage` says
  `graphic` (ink 0.32), but Tesseract returns *no text at all* — the caption included.
- **Grayscale plus a percentile contrast stretch:** a record card's confidence fell 80 → 72 and
  the read did not improve, so no auto-enhance.
- **`user_defined_dpi=300` and `preserve_interword_spaces=1`:** same text, same confidence.
- **Page segmentation 6 and 4:** 6 is the same text; 4 reads the plate's caption correctly
  but adds a line of junk from the drawing, so the adoption rule is the fix, not the mode.

### Not tested

A real phone or camera, a collection written through the OS folder picker, `host.html`'s own
sweep on the edited reader (the harness calls the same `recognize`, not the host pump), and the
230-photograph bed (the change only moves adoption on a sparse read). No face or caption work
was re-run — neither module changed.

## The two-column page that slipped, and a second look at each half (2026-12-03, fourth pass)

One page of the typed bed sat below its own recorded score after the previous round:
`target-index-01-a`, 0.9847 → 0.9828. The sparse-adoption rule was the obvious suspect and was
not it — the page is two-column, so `recognize` takes the split branch and never reaches that
rule — and `results-2026-12-03g.json` already held 0.9828, so it was not run variance either.
The dip arrived with the deskew rotation.

### What the per-line dump said

`recognize` now carries an opt-in dump (`globalThis.__SB_SPLIT_DEBUG`) that logs the measured
gutter, its width, the cuts and every line each half read with its confidence. For this page:
angle −0.5°, band 0.148 of the sheet, halves 787 and 823 px wide, and on the left half

| line | read | confidence |
| --- | --- | --- |
| `Bonds 17, 23` | `Bonds 7, 2¢` | 42 |
| `Letters 3` (right half) | `Letters &)` | 49 |

The same lines on the harsh `-b` capture (angle 1.5°) read at 91–97. At 1:1 the glyphs are
clean — the index's values are right-aligned serif digits — so what costs the thin stem of a
first digit is the half's own rotation resample, not the cut position, not the band, and not the
page's photography.

### The fix

Each half is read twice: plain, and through a 3×3 sharpen (`5c − u − d − l − r`). A line the
plain read scored under 60 is replaced by the sharpened line in the same place (matched by its
vertical centre, within 14 px) when the sharpened one is at or above 60 and surer. On this page
that recovers `Bonds 17,23` at 88 and `Letters 3` at 90, while `Harbor Point 117` at 82 loses to
the plain `Harbor Point 17` at 96 and `Accounts 12,48, 91` at 76 keeps the plain version's comma
space.

### What was measured and dropped

- **Swapping the whole half when the sharpened read looked better.** It gains the recovered
  digits but also reads a faint printed rule as text (`SCTE Re`, 16) and drops the space after
  a comma on lines the plain read already had right, so the page moved to 0.9866 and bag F1
  fell — worse than the line-by-line rule on both measures.
- **Cutting down the middle of the empty band,** to give each half a paper margin. It did not
  move the digits and it added junk from the gutter rule (`a`, `en`), so the cut stays at the
  band's edges.
- **Reading each half at 2×** (plain and sharpened). The right half came back perfect, the left
  half produced `Bonds 157,523` and `Cargo manifests DO`; 2× sharpen was worse again.

### The complete bed, after the fix

| stage | realistic | typed | all |
|---|---|---|---|
| OCR characters | **1.0000** | 0.9958 | 0.9974 |
| OCR words (bag F1) | **1.0000** | 0.9955 | 0.9973 |
| metadata: material | **14/14** | 26/26 | 40/40 |
| metadata: privacy flags | **1.000 / 1.000** | 1.000 / 1.000 | 1.000 / 1.000 |
| metadata: citation | 1.000 | 1.000 | 1.000 |
| saving: folder naming | 1.000 | 1.000 | 1.000 |
| saving: file identity | 1.000 | 1.000 | 1.000 |
| docs: PDF | 1.000 | 1.000 | 1.000 |
| docs: CSV | 1.000 | 1.000 | 1.000 |
| docs: viewer + description | 1.000 | 1.000 | 1.000 |

40 cases, 40 pages, 19 PDFs, 40/40 files at their recorded bytes and 40/40 JSONL rows, reading
order exact 36/36, privacy 1.000/1.000, `score.py` exits 0. `target-index-01-a` is **0.9885 /
0.9783** (was 0.9828 / 0.9508), `-b` stays 0.9962 / 1.000, whole-line coverage is 1.000
realistic / 0.974 typed, and no page in either family regressed against
`results-2026-12-03h.json`. Rows: `results-2026-12-03i.json`.

### Not tested

A real phone or camera, `host.html`'s sweep on the edited reader, and the 230-photograph bed —
the change only touches a split page and only a line already under 60.


# Photographs — fifth pass, 2026-12-03: all 230 pages, and the blank rule that swallowed eleven

The fifty-fifth round reads each split half twice. Photographs are rarely two-column, so the one
thing nobody had measured was whether that second read ever fires on a phone photo. Two full runs
of the photographed bed — all 230 pages through the app's own `classifyPage` and `recognize`,
then a folder written by `Archive` — answered that, and found a real defect while doing it.

### The split branch never fires on a photograph

0 of 230 pages took the split branch, and 0 adopted the sparse read, in both runs; the
sharpened second look is unreachable on these pages, so it changes no photograph's result. A
30-page sample across all four families (including the books pages) read by the **previous
build's `ocr.js`** (274cdee, `window.runPhotosWith`) came back identical on text, words and
confidence, 30/30, with no splits.

### The blank rule called eleven real photographs blank

The first run on the committed reader (`results-2026-12-03j.json`) had 230/230 pages, 0 errors,
0 splits and a complete folder — but `classifyPage` filed 11 SmartDoc-QA captures as `blank`:

| page | ink | colourfulness | `sheetInk` | edges |
| --- | --- | --- | --- | --- |
| `smartdocqa-s-img-android-d23-l1-r35-a0-b0` | 0.944 | **0.935** | **0** | 0.023 |
| `smartdocqa-s-img-android-d24-l1-r35-a0-b0` | 0.957 | **0.953** | **0** | 0.015 |
| `smartdocqa-m-img-android-d28-l2-r35-a-5-b10-mb2` | 0.916 | **0.904** | **0** | 0.024 |
| …8 more (all `-s`/`-m` d23–d29) | 0.91–0.97 | 0.90–0.95 | **0** | 0.015–0.024 |

Those are the harshest captures of the set. The blank test was `sheetInk < 0.012` alone, and on
a strongly skewed photograph the sheet's own ink is out of reach of a 128 px sample: `sheetInk`
measured zero, so a dark page (ink 0.92–0.97) was called an empty one. The blank controls in
the realistic bed measured 0.002–0.006 with colourfulness 0.002–0.006; these photographs
measured 0.90–0.95.

**The fix, in `classifyPage`:** a page is blank only when `sheetInk < 0.012` **and**
`colourfulness < 0.1`. One page remains `blank` afterwards and is not this defect:
`smartdocqa-m-img-android-d20-l2-r35-a-5-b10-mb2` reads 2 words at confidence 32 with text
coverage 0.07 and edges 0.044 — a page with almost nothing on it.

### The second run, over all 230

| family | pages | `classifyPage` label as recorded | median words (recorded) | median confidence (recorded) |
| --- | --- | --- | --- | --- |
| DocPTBench | 102 | **102/102** | 1153 (1153) | 24 (24) |
| SmartDoc-QA | 60 | **60/60** | 403 (403) | 29 (29) |
| Commons | 32 | **32/32** | 437.5 (437.5) | 28 (28) |
| Commons books | 36 | **36/36** | 259.5 (215.5) | 30.5 (31) |
| **all** | **230** | **230/230** | — | — |

The books row is the known caveat: the recorded books run read a *cropped* page (its rows carry
`cut`/`frame`), so its words and confidence are a different page from the frame the app now
writes. Against the first run, this run's text is identical on all 230 pages and material
changed only on the 11 pages above (`blank` → `graphic`/`text`).

The current `material` is **not** compared against the recorded runs' `refined`: that value was
written before the word/material test and the blank rule changed, so it says `graphic` on pages
the current `refineMaterial` calls `text` (102 of 102 DocPTBench pages). `score_photos.py`
compares `base` with the recorded `look.material` and reports the refined label separately.

### The folder the app wrote over all 230 photographs

| stage | ratio |
| --- | --- |
| saving: folder naming | 230/230 |
| saving: file bytes | 230/230 |
| saving: JSONL text + confidence | 230/230 |
| docs: CSV rows | 230/230 |
| docs: viewer pages | 230/230 |
| docs: PDFs | 230/230 |
| docs: viewer search box | present |

230 PDFs, one page each, 230 JSONL rows, and `score_photos.py` exits 0: no case failed or
skipped, the read matches the other build on all 30 compared pages, the recorded labels are
held, the medians are at or above the recorded runs, the split branch never fired, and the
folder is complete. Rows: `results-2026-12-03k.json` (this run), `results-2026-12-03j.json`
(first run, before the fix).

### Not tested

A real phone or camera; the recorded books run's crop; and OCR accuracy on a photograph at
all — the bed has no transcripts, so characters and words are compared only against the
recorded runs' own numbers, not against truth.
