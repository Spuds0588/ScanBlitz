#!/usr/bin/env python3
"""Score the photographed bed (testbed/manifest.json, 230 photographs).

The photographed bed has no transcripts, so accuracy cannot be scored here: what is scored is
(1) whether the current reader reproduces the previous build's read page for page — the
like-for-like regression test — (2) whether the bed still measures what its two recorded runs
measured (the classifyPage label each photograph got, confidence, word counts) and (3) whether
the folder the app writes is complete.

    python3 testbed/score_photos.py /tmp/sb-acc/photos.json [photos-ab.json]

`photos.json` is the current build's run (with the folder it wrote); the optional second file
is the same pages read by the previous build (`spotcheck` rows carry `id`, `words`, `conf`,
`text` where it was captured). Exits 1 when a case is missing or failed, any read differs
between the two builds, a recorded family's classifyPage label is not held, a median
confidence is below the recorded run's, the split branch fired on a photograph, or the folder
is incomplete.

Recorded labels: the `look.material` of `results-2026-12-02.json` and
`results-2026-12-03.json` is the recorded run's `classifyPage` output, so it is what the
current `base` is compared against. Their `refined` value is *not* comparable: it was written
before the word/material test and the blank-paper rule changed, which is why the report reads
the current `material` separately instead of gating on it. The recorded books run also read a
cropped page (its rows carry `cut`/`frame`), so books are reported, not gated.
"""
import json
import os
import re
import statistics
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
FAMILIES = ('docptbench', 'smartdocqa', 'commons', 'books')
GATED = ('docptbench', 'smartdocqa', 'commons')     # books: the recorded run read a crop


def load_recorded():
    """The two recorded photograph runs, keyed by manifest id."""
    base = {}
    first = json.load(open(os.path.join(HERE, 'results-2026-12-02.json')))
    for row in first['rows']:
        base[row['id']] = {
            'record': '2026-12-02',
            'base': (row.get('look') or {}).get('material'),
            'refined': row.get('refined'),
            'words': row.get('words'),
            'conf': row.get('conf'),
        }
    books = json.load(open(os.path.join(HERE, 'results-2026-12-03.json')))
    for row in books['rows']:
        base[row['id']] = {
            'record': '2026-12-03',
            'base': (row.get('look') or {}).get('material'),
            'refined': row.get('refined'),
            'words': row.get('words'),
            'conf': row.get('conf'),
        }
    return base


def median(values):
    return statistics.median(values) if values else 0


def main(cur_path, prev_path):
    cur = json.load(open(cur_path))
    rows = cur['rows']
    prev = {}
    if prev_path:
        for row in json.load(open(prev_path))['rows']:
            key = row.get('pageId') or row.get('id')
            if key:
                prev[key] = row
    recorded = load_recorded()
    manifest = json.load(open(os.path.join(HERE, 'manifest.json')))['documents']
    documented = {d['id'] for d in manifest}

    errors = [r for r in rows if r.get('error')]
    missing = sorted(documented - {r['pageId'] for r in rows})
    unrecorded = [r['pageId'] for r in rows if r['pageId'] not in recorded]

    print(f"bed: {len(rows)} cases scored, {len(errors)} errors, {len(missing)} missing, "
          f"{len(unrecorded)} without a recorded run")
    for r in errors[:10]:
        print(f"     ERROR {r['pageId']}: {r.get('error')}")
    for i in missing[:10]:
        print(f"     MISSING {i}")

    # (1) Like-for-like: the fields the other build's rows actually carry.
    fields = ('base', 'material', 'words', 'conf', 'text')

    def read(row, ref, field):
        if field not in ref:
            return True
        if field in ('base', 'material'):
            return row.get(field) == ref.get(field)
        return row.get(field) == ref.get(field)

    def same(row, ref):
        return all(read(row, ref, f) for f in fields)

    both = [r for r in rows if r['pageId'] in prev]
    compared_fields = [f for f in fields if any(f in prev[r['pageId']] for r in both)]

    # (2) The recorded runs' own measurements.
    per_family = {}
    for fam in FAMILIES:
        fam_rows = [r for r in rows
                    if r.get('family') == fam and r['pageId'] in recorded]
        compare = [r for r in both if r.get('family') == fam]
        per_family[fam] = {
            'n': len(fam_rows),
            'base': sum(1 for r in fam_rows
                        if r.get('base') == recorded[r['pageId']]['base']),
            'label': sum(1 for r in fam_rows
                         if r.get('material') == recorded[r['pageId']]['refined']),
            'same': (sum(1 for r in compare if same(r, prev[r['pageId']])), len(compare)),
            'conf': median([(r.get('conf') or 0) for r in fam_rows]),
            'recorded_conf': median([(recorded[r['pageId']]['conf'] or 0) for r in fam_rows]),
            'words': median([(r.get('words') or 0) for r in fam_rows]),
            'recorded_words': median([(recorded[r['pageId']]['words'] or 0) for r in fam_rows]),
        }

    same_label = ', '.join(compared_fields) or 'nothing shared'
    head = (f"{'family':12s}{'cases':>7s}{'base as recorded':>18s}"
            f"{'label as recorded':>20s}{'= other build':>17s}"
            f"{'median conf now':>18s}{'recorded':>10s}{'median words':>15s}{'recorded':>10s}")
    print()
    print(f"like-for-like compares: {same_label}")
    print(head)
    print('-' * len(head))
    for fam in FAMILIES:
        s = per_family[fam]
        hit, n = s['same']
        print(f"{fam:12s}{s['n']:7d}"
              f"{s['base']:11d}/{s['n']:<6d}"
              f"{s['label']:13d}/{s['n']:<6d}"
              f"{hit:10d}/{n:<6d}"
              f"{s['conf']:18.1f}{s['recorded_conf']:10.1f}"
              f"{s['words']:15.1f}{s['recorded_words']:10.1f}")
    total_n = sum(s['n'] for s in per_family.values())
    total_base = sum(s['base'] for s in per_family.values())
    total_same = sum(s['same'][0] for s in per_family.values())
    total_both = sum(s['same'][1] for s in per_family.values())
    print(f"{'all':12s}{total_n:7d}{total_base:11d}/{total_n:<6d}"
          f"{'':20s}{total_same:10d}/{total_both:<6d}")

    # (3) The folder the app wrote, scored from its own files.
    folder = cur.get('folder') or {}
    pages = folder.get('pages') or 0
    stages = [
        ('saving: folder naming', folder.get('namingOk', 0), pages),
        ('saving: file bytes', folder.get('bytesOk', 0), pages),
        ('saving: JSONL text+conf', folder.get('textOk', 0), pages),
        ('docs: CSV rows', folder.get('csvRows', 0), pages),
        ('docs: viewer pages', folder.get('dataPages', 0), pages),
        ('docs: PDFs', folder.get('pdfFiles', 0), pages),
    ]
    print()
    folder_ok = bool(pages) and pages == len(rows)
    for name, got, want in stages:
        ratio = (got / want) if want else 0.0
        folder_ok = folder_ok and ratio >= 0.95
        print(f"{name:34s}{ratio:10.4f}   ({got}/{want})")
    print(f"{'docs: viewer search box':34s}{(1.0 if folder.get('viewerSearch') else 0.0):10.4f}")
    print(f"{'docs: PDF pages':34s}{folder.get('pdfPages', 0):10d}   (one per photograph)")

    splits = cur.get('bed', {}).get('splits') or []
    sparse = cur.get('bed', {}).get('sparse') or []
    print()
    print(f"split branch fired on {len(splits)} of {len(rows)} photographs"
          + (': ' + ', '.join(splits[:6]) if splits else ' (the sharpened second look never ran)'))
    print(f"sparse pass adopted on {len(sparse)} of {len(rows)} photographs")

    differing = [r for r in both if not same(r, prev[r['pageId']])]
    if differing:
        print()
        print('photographs whose read differs between the two builds:')
        for r in differing[:20]:
            p = prev[r['pageId']]
            changed = ', '.join(
                f"{f} {p.get(f)!r}->{r.get(f)!r}"
                for f in compared_fields if f in p and r.get(f) != p.get(f))
            print(f"  {r['pageId'][:52]:52s} {changed}")

    base_ok = all(per_family[f]['base'] == per_family[f]['n'] for f in GATED)
    conf_ok = all(per_family[f]['conf'] >= per_family[f]['recorded_conf'] for f in GATED)
    same_ok = bool(total_both) and total_same == total_both
    ok = (not errors and not missing and not unrecorded and (not prev_path or same_ok)
          and base_ok and conf_ok and folder_ok and not splits)
    print()
    for label, good in (
        ('no case skipped or failed', not errors and not missing),
        ('every read matches the other build' if prev_path
         else 'a second build’s read was supplied for the comparison', same_ok),
        ("the recorded classifyPage labels are held (books read a crop; reported above)",
         base_ok),
        ('median confidence at or above the recorded run', conf_ok),
        ('the split branch never fired on a photograph', not splits),
        ('the folder is complete', folder_ok),
    ):
        print(f"  [{'x' if good else ' '}] {label}")
    print()
    print('photograph bed holds its baseline.' if ok
          else 'PHOTOGRAPH BED IS NOT OK — see above.')
    return 0 if ok else 1


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('-')]
    sys.exit(main(args[0] if args else '/tmp/sb-acc/photos.json',
                  args[1] if len(args) > 1 else None))
