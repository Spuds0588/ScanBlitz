# Test bed — photographed documents

Tuning material for ScanBlitz: **230 photographs of 149 different documents**, 1324–2025
(20 of them older than 1950), stored at the size the product keeps (2400 px long edge,
JPEG q0.86). Every image is a
**photograph** of a sheet, not a scanner output — that is the point. The pages the
volunteers shoot sit on tables under bad light, at an angle, sometimes held in a hand.

`harness.html` drives **both** rendered sets — the typed bed and the realistic captures —
through the real modules in a browser, writes a real folder with the app's own `Archive` and
checks every file it emits: serve the repo root, open `/testbed/harness.html`, "Run the
complete bed", "Build a folder and check saving", "Save results", then `python3
testbed/score.py` on the saved file (it exits 1 below 95%). It is dev-only and imports
nothing from a build. Its module imports carry `?v=N`; bump them whenever an app module
changes, because Chrome keeps a module for the tab's lifetime and will otherwise run the old
file.

`vlm-bench.html` runs the same rendered pages through `vlm-bench-worker.js` to compare
vision checkpoints with the shipped caption prompt: a ladder (SmolVLM-256M, 500M, 2.2B),
load time, bytes, seconds a page, and what each checkpoint actually said. It rewrites
`vlm-bench.json` on every run; the checked-in copy is the 2.2B run
(`vlm-bench-2026-12-03.json`), because the ladder ran three checkpoints in a row. The
numbers for all three and the verdict are in `report.md`. It changes nothing in the app —
the app's own option was chosen from it.

A second, rendered set — **26 pages of 13 typed documents with exact transcripts**
(`targets.py`, `targets.json`, `targets/` gitignored) — exists because none of the four
photographed sources has ground truth, so OCR accuracy had no score. These are the kinds of
document the audience actually scans: letters, deeds, ledgers, title pages, indexes,
minutes, and the privacy cases (an SSN letter, an account/routing memorandum, a ledger with
bank details), plus a drawing, a plate with a caption and a blank sheet as controls. Each is
shot twice — a mild capture and a harsh one (1.3° tilt, shadow, blur, noise). Read `report.md`
for what they measured; `score.py` prints a run's table.

A third rendered set — **14 pages of 6 realistic captures** (`realistic.py`,
`realistic.json`, `realistic/` gitignored) — is the documents this audience actually hands
over, shot the way a phone shoots them: a title plate, two captioned plates, an index card, an
accession record card, a membership form with an SSN and an account number, and a typed letter
carrying a stamp and a signature, each mild and harsh on a table with a shadow, uneven light,
blur and noise, in the phone's own frame. Its truth is the typed text, the material and
privacy flags, and the docId + seq the folder and file names are scored against.

`crossnet/` is the one set that is **two networks**: a dependency-free CDP harness that runs
the real `scan.html` and `lend.html` on a GitHub Codespace against the real `host.html` on this
laptop, with a real Chrome for Testing provisioned there without root. It measured STUN-only
working between two networks, a page crossing with an ack, and a lender reading pages across
it (2026-12-06). Its README has the numbers, the traps and what it cannot tell you — no real
phone, no cellular, and a fake camera with no text, so its OCR numbers are not accuracy.

`images/` is gitignored; this file, `fetch.py` and `manifest.json` are the record.
The runs over the bed, with per-page numbers and what missed, are in `report.md`; the raw
rows behind them are `results-2026-12-02.json`, `results-2026-12-02b.json`,
`results-2026-12-03.json` (books), `results-2026-12-03b.json` (page segmentation mode)
`results-2026-12-03c.json` (rotation, measured and rejected), `results-2026-12-03g.json`
(the caption-model round; scores unchanged), `results-2026-12-03h.json` (the complete bed,
both families, with the saving and end-document stages), `results-2026-12-03i.json` (the same
bed after each split half was given a second, sharpened read), `results-2026-12-03j.json` (the
230 photographs on that reader, before the blank-paper fix) and `results-2026-12-03k.json` (the
same 230 after it, with the folder the app wrote; scored by `score_photos.py`). Run the fetcher
to rebuild the folder:

```bash
python3 testbed/fetch.py            # needs Pillow; fetches what is missing
python3 testbed/fetch.py --plan     # lists what it would fetch
python3 testbed/fetch.py --only books   # one source only; repeat for more
```

## What is in it

| source | documents | photographs | licence | what it adds |
| --- | --- | --- | --- | --- |
| **DocPTBench** (`topdu/DocPTBench`) | 51 | 102 | Apache-2.0 | Phone photos of newspaper pages and handwritten notes on a desk: perspective, shadow, a hand holding the sheet, crumple. Two captures of each page. |
| **SmartDoc-QA** (Zenodo 5293201) | 30 | 60 | CC BY 4.0 | Each page shot twice: the mildest single distortion and the harshest multiple one. Lighting, rotation, angle, blur and occlusion are in the filename and in the manifest. |
| **Wikimedia Commons** | 32 | 32 | CC0 / public domain | Deeds, charters, wills, account books, contracts and diplomas, from a 1324 royal testament to a 1987 will, photographed by people with phones and cameras: colour casts, coloured tables, faded ink, wax seals. |
| **Commons books** | 36 | 36 | CC0, public domain or CC BY | Open books, book pages and old books photographed by volunteers — the subject the app is built for. 30 of the 36 read as `text` after OCR and 2 read at all (`testbed/report.md`, sixth pass). |

Roles: DocPTBench and SmartDoc-QA are the *photo-quality* axis (controlled and
uncontrolled capture artefacts on modern print); Commons documents are the *age* axis
(parchment, handwriting, faded type, seals); Commons books are the *subject* axis —
the thing a volunteer actually points a phone at. Twenty photographs are of documents
older than 1950.

## How it was chosen

- **Photographs only.** Commons files are kept only when they carry camera EXIF and no
  scanner software, so a flatbed scan cannot get in. The two research sets are phone
  captures by construction.
- **A page, not a scene.** A Commons candidate is measured the way `classifyPage` measures
  a page: at 128 px, is there ink, is the frame mostly colour. A frame with almost no ink
  or a saturated scene is dropped (paintings, plaques, interiors). A colour cast or a
  coloured table is *kept* — that is what a real photo looks like.
- **Two captures where it matters.** Every page has at least two photographs in the two
  research sets, so the same sheet can be compared readable vs badly shot.
- **A book is kept only if it looks like a page.** The books pass downloads each
  candidate and keeps it only when the 128 px frame carries paper with ink on it and
  little colour (12 of 48 were dropped); a person reading in a park, a bookcase or a
  stack of spines is a scene, not a page.

## Licences and credit

- DocPTBench — Apache-2.0, https://huggingface.co/datasets/topdu/DocPTBench
- SmartDoc-QA — CC BY 4.0, Nayef et al., *SmartDoc-QA: A Dataset for Quality Assessment of
  Smartphone Captured Document Images*, CBDAR 2015, doi:10.5281/zenodo.5293201
- Wikimedia Commons — each file is CC0 or public domain, and the books pass also keeps
  CC BY and CC BY-SA files; the licence, author and file page are in the manifest next
  to it.

`manifest.json` carries, per image: source, licence, credit, source URL, document id, age,
year, capture details (device, light, rotation, angle, blur, occlusion), original size,
stored size, bytes and SHA-256 (and, for the books pass, the measured ink and colour it
was selected on).

## What it is not

- **Not volunteer captures.** No page here came from a scanning party; the thresholds in
  `archive.js` are still only as good as these sources plus the drawn fixtures.
- **No OCR ground truth**, except SmartDoc-QA's transcripts, which live inside its 13 GB
  zip and are not fetched. Judge OCR by reading, not by a score, unless the transcripts
  are pulled too.
- **Not a scan set.** Deliberately no flatbed pages, so it cannot tell you how the
  classifier behaves on scanner output.
- **Mixed languages.** DocPTBench includes Chinese handwritten notes; Commons includes
  Russian, Hungarian, Catalan, Polish and Latin documents, and books in as many languages.
  English OCR quality can only be judged on the English subset.
- **No book has ground truth.** Nothing in the books pass has a transcript, so "did the
  reader read it" is judged by reading the output, as everywhere else here.
- **Access grade.** The photographs are downscaled to the 2400 px the product stores; the
  originals are 4–6 MP.

## Using it

Point a harness at `manifest.json`, read the files through the same code the host uses
(`classifyPage`, `refineMaterial`, `recognize`, `detectFaces`, `captionBlob`) and compare
counts per source and per age. The manifest's `capture` block is what makes SmartDoc-QA
useful: an OCR result can be plotted against rotation, angle and blur instead of guessed.
