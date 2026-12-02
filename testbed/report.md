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
