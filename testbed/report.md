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
