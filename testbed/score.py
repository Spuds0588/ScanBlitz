#!/usr/bin/env python3
"""ScanBlitz — score one run over the whole bed.

Reads the JSON the harness wrote (`{variant: rows}` plus a `bed` coverage block) and prints,
per stage and per family, the numbers this project is measured by:

  OCR            characters and words (bag-of-words F1) on every case with a transcript
  metadata       material, privacy flags (recall and precision), citation
  saving         folder naming, file identity (bytes and the JSONL row)
  end documents  PDF (pages, size, title), CSV (Dublin Core fields, type), viewer and the
                 description the CSV carries

95% is the bar. A stage below it is a defect in the app — preprocessing, OCR
configuration, metadata parsing, naming or document rendering — not a number to average
away, and not "expected". Exit code 1 when any family or the whole bed is under the bar.

Usage:  python3 testbed/score.py /tmp/sb-acc/acc.json
        python3 testbed/score.py /tmp/sb-acc/acc.json --variant auto --min 0.95
Old runs (before the saving checks) still print the reading summary, with the saving and
end-document stages marked "not measured".
"""

import argparse
import json
import statistics as st

STAGES = [
    ('ocr characters', 'ocr.char'),
    ('ocr words', 'ocr.word'),
    ('metadata material', 'meta.material'),
    ('metadata privacy', 'meta.privacy'),
    ('metadata citation', 'meta.citation'),
    ('saving naming', 'save.naming'),
    ('saving identity', 'save.identity'),
    ('docs PDF', 'docs.pdf'),
    ('docs CSV', 'docs.csv'),
    ('docs viewer', 'docs.viewer'),
]


def mean(rows, key):
    vals = [r[key] for r in rows if isinstance(r.get(key), (int, float))]
    return st.mean(vals) if vals else 0.0


def frac(rows, pred):
    return sum(1 for r in rows if pred(r)) / len(rows) if rows else 0.0


def words(text):
    return [w for w in (text or '').replace('\u00ad', '').lower()
            .replace('-', ' ').split() if w]


def dcmi(material):
    return 'Still Image' if material in ('graphic', 'blank') else 'Text'


def save_of(row):
    return row.get('save') or {}


def pii_ids(items):
    """Flag ids, whether the record holds ids or the reader's own flag objects."""
    return {it.get('id') if isinstance(it, dict) else it for it in (items or [])}


def stage_scores(rows):
    txt = [r for r in rows if (r.get('truthWords') or 0) > 0]
    tp = fp = fn = 0
    for r in rows:
        got = pii_ids(save_of(r).get('pii') or r.get('flags'))
        want = pii_ids(r.get('truthPii'))
        tp += len(got & want)
        fp += len(got - want)
        fn += len(want - got)
    recall = tp / (tp + fn) if tp + fn else 1.0
    precision = tp / (tp + fp) if tp + fp else 1.0

    def citation_ok(r):
        want = r.get('truthMaterial') == 'graphic' and (r.get('truthWords') or 0) < 5
        got = save_of(r).get('needsCitation')
        return got is not None and bool(got) == bool(want)

    def identity_ok(r):
        s = save_of(r)
        return bool(s.get('bytes') and s.get('jsonlText') and s.get('jsonlConf'))

    def pdf_ok(r):
        p = save_of(r).get('pdf') or {}
        return bool(p.get('pages') and p.get('titleOk') and p.get('sizeOk')
                    and p.get('pages') == (r.get('expected') or {}).get('pdfPages'))

    def csv_ok(r):
        c = save_of(r).get('csv') or {}
        e = r.get('expected') or {}
        return bool(c.get('found') and c.get('relation') == e.get('path')
                    and c.get('coverage') == r.get('docId')
                    and c.get('title') == e.get('title')
                    and c.get('format') == 'image/jpeg'
                    and c.get('type') == dcmi(r.get('truthMaterial')))

    def description_ok(r):
        c = save_of(r).get('csv') or {}
        want = (r.get('conf') or 0) >= 55 and (r.get('words') or 0) > 0
        return bool(c.get('description')) == bool(want)

    def viewer_ok(r):
        v = save_of(r).get('viewer') or {}
        return bool(v.get('hasPage') and v.get('hasText') and v.get('search'))

    measured = any('save' in r for r in rows)
    out = {
        'ocr.char': mean(txt, 'charAcc'),
        'ocr.word': mean(txt, 'bagF1'),
        'meta.material': frac(rows, lambda r: r.get('material') == r.get('truthMaterial')),
        'meta.privacy': min(recall, precision),
        'meta.citation': frac(rows, citation_ok) if measured else None,
        'save.naming': frac(rows, lambda r: bool(save_of(r).get('naming'))) if measured else None,
        'save.identity': frac(rows, identity_ok) if measured else None,
        'docs.pdf': frac(rows, pdf_ok) if measured else None,
        'docs.csv': frac(rows, csv_ok) if measured else None,
        'docs.viewer': frac(rows, lambda r: viewer_ok(r) and description_ok(r)) if measured else None,
    }
    detail = {
        'pii': f"recall {recall:.3f} precision {precision:.3f} (found {tp}, wrong {fp}, missed {fn})",
        'lines': f"whole-line {mean(txt, 'lineHit'):.3f}, order exact "
                 f"{sum(1 for r in txt if (r.get('order') or 0) >= 0.999)}/{len(txt)}, "
                 f"worst char {min((r.get('charAcc') or 0) for r in txt) if txt else 0:.3f}",
    }
    return out, detail


def case_failures(row, min_score):
    """Which stages this one case misses, with what was got and what was wanted."""
    fails = []
    if row.get('error'):
        return [('error', row['error'])]
    if (row.get('truthWords') or 0) > 0:
        if (row.get('charAcc') or 0) < min_score:
            fails.append(('ocr characters', f"{row['charAcc']:.3f}"))
        if (row.get('bagF1') or 0) < min_score:
            fails.append(('ocr words', f"{row['bagF1']:.3f}"))
    if row.get('material') != row.get('truthMaterial'):
        fails.append(('metadata material', f"got {row.get('material')} want {row.get('truthMaterial')}"))
    got = pii_ids(save_of(row).get('pii') or row.get('flags'))
    want = pii_ids(row.get('truthPii'))
    if got != want:
        fails.append(('metadata privacy', f"got {sorted(got)} want {sorted(want)}"))
    s = save_of(row)
    if s.get('naming') is False:
        fails.append(('saving naming', f"got {s.get('got', {}).get('path')} want {(row.get('expected') or {}).get('path')}"))
    if s and not (s.get('bytes') and s.get('jsonlText') and s.get('jsonlConf')):
        fails.append(('saving identity',
                      f"bytes {s.get('bytes')} jsonlText {s.get('jsonlText')} jsonlConf {s.get('jsonlConf')}"))
    p = s.get('pdf') or {}
    if s and not (p.get('pages') and p.get('titleOk') and p.get('sizeOk')
                  and p.get('pages') == (row.get('expected') or {}).get('pdfPages')):
        fails.append(('docs PDF',
                      f"pages {p.get('pages')} want {(row.get('expected') or {}).get('pdfPages')} "
                      f"size {p.get('sizeOk')} title {p.get('titleOk')}"))
    c = s.get('csv') or {}
    e = row.get('expected') or {}
    if s and not (c.get('found') and c.get('relation') == e.get('path')
                  and c.get('coverage') == row.get('docId') and c.get('title') == e.get('title')
                  and c.get('format') == 'image/jpeg' and c.get('type') == dcmi(row.get('truthMaterial'))):
        fails.append(('docs CSV',
                      f"type {c.get('type')!r} want {dcmi(row.get('truthMaterial'))!r} "
                      f"title {c.get('title')!r} coverage {c.get('coverage')!r} "
                      f"relation {c.get('relation')!r}"))
    v = s.get('viewer') or {}
    want_desc = (row.get('conf') or 0) >= 55 and (row.get('words') or 0) > 0
    if s and not (v.get('hasPage') and v.get('hasText') and v.get('search')
                  and bool(c.get('description')) == bool(want_desc)):
        fails.append(('docs viewer',
                      f"page {v.get('hasPage')} text {v.get('hasText')} search {v.get('search')} "
                      f"description {c.get('description')} words, want{' ' if want_desc else ' no '}description"))
    return fails


def old_summary(name, rows):
    """The reading summary of a run from before the saving checks existed."""
    text = [r for r in rows if r.get('truthMaterial') == 'text']
    print(f"== {name}: {len(rows)} pages, {len(text)} with a transcript")
    print(f"   char {mean(text, 'charAcc'):.4f}  loose {mean(text, 'charAccLoose'):.4f}"
          f"  bagF1 {mean(text, 'bagF1'):.4f}  lines {mean(text, 'lineHit'):.3f}"
          f"  order {mean(text, 'order'):.3f}  conf {mean(text, 'conf'):.1f}")
    mats = sum(1 for r in rows if r.get('material') == r.get('truthMaterial'))
    print(f"   material {mats}/{len(rows)}  splits {sum(1 for r in rows if r.get('split'))}")
    tp = fp = fn = 0
    for r in rows:
        got = pii_ids(r.get('flags'))
        want = pii_ids(r.get('truthPii'))
        tp += len(got & want)
        fp += len(got - want)
        fn += len(want - got)
    recall = tp / (tp + fn) if tp + fn else 1.0
    precision = tp / (tp + fp) if tp + fp else 1.0
    print(f"   pii recall {recall:.3f}  precision {precision:.3f}"
          f"  (found {tp}, wrong {fp}, missed {fn})")
    print()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('file')
    ap.add_argument('--variant', default='auto')
    ap.add_argument('--min', type=float, default=0.95)
    args = ap.parse_args()
    data = json.load(open(args.file))
    bed = data.get('bed') or {}
    rows = data.get(args.variant)
    if rows is None:
        rows = next((v for k, v in data.items() if isinstance(v, list)), [])

    if not any('save' in r for r in rows):
        old_summary(args.variant, rows)
        print('saving and end-document stages were not measured in this run.')
        return 0

    ids = [r.get('pageId') for r in rows if not r.get('error')]
    errors = [r for r in rows if r.get('error')]
    families = sorted({r.get('family') or 'typed' for r in rows})
    groups = [(f, [r for r in rows if (r.get('family') or 'typed') == f]) for f in families]
    groups.append(('all', rows))

    print(f"bed: {len(ids)} cases scored, {len(errors)} errors")
    if bed.get('pages'):
        missing = [p for p in bed['pages'] if p not in ids]
        print(f"     manifest had {len(bed['pages'])} cases"
              f" ({', '.join(f'{k} {v}' for k, v in (bed.get('families') or {}).items())});"
              f" missing {len(missing)}"
              + (f": {', '.join(missing)}" if missing else ""))
    for r in errors:
        print(f"     ERROR {r.get('pageId')}: {r['error']}")

    scored = []
    for fam, group in groups:
        out, detail = stage_scores(group)
        scored.append((fam, len(group), out, detail))

    head = f"{'stage':21s}" + ''.join(f"{fam:>11s}" for fam, _, _, _ in scored)
    print()
    print(head)
    print('-' * len(head))
    failing = []
    for label, key in STAGES:
        line = f"{label:21s}"
        for fam, _, out, _ in scored:
            v = out.get(key)
            line += f"{'—':>11s}" if v is None else f"{v:11.4f}"
        print(line)
    print()
    for fam, _, out, detail in scored:
        print(f"{fam}: {detail['lines']}")
        print(f"{' ' * len(fam)}  privacy {detail['pii']}")
    print()

    for label, key in STAGES:
        for fam, _, out, _ in scored:
            v = out.get(key)
            if v is not None and v < args.min:
                failing.append((fam, label, v))

    if failing:
        print(f"BELOW {args.min:.0%}:")
        for fam, label, v in failing:
            print(f"  {fam}: {label} {v:.4f}")
        print()
        print("cases missing a stage, with what was measured:")
        for r in rows:
            fails = case_failures(r, args.min)
            if fails:
                print(f"  {r.get('pageId')} ({r.get('family') or 'typed'}, {r.get('kind') or '?'})")
                for label, detail in fails:
                    print(f"    {label:20s} {detail}")
    else:
        print(f"every stage and every family is at or above {args.min:.0%}.")
    print()
    return 1 if failing or errors else 0


if __name__ == '__main__':
    raise SystemExit(main())
