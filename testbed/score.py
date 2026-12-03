#!/usr/bin/env python3
"""ScanBlitz — score a run over the rendered typed bed (`testbed/targets.py`).

Dev-only tool. Reads the JSON a measurement run wrote (`{variant: [rows]}`) and prints the
comparison the report quotes: character accuracy, bag-of-words F1, whole-line coverage and
reading order, per method and per page. No dependencies.

Usage:  python3 testbed/score.py /tmp/sb-acc/acc.json
        python3 testbed/score.py /tmp/sb-acc/acc.json --variant auto
"""

import argparse
import json
import statistics as st


def mean(rows, key):
    vals = [r[key] for r in rows if key in r]
    return st.mean(vals) if vals else 0.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('file')
    ap.add_argument('--variant', default=None)
    args = ap.parse_args()
    data = json.load(open(args.file))

    for variant, rows in data.items():
        if args.variant and variant != args.variant:
            continue
        rows = [r for r in rows if 'error' not in r]
        text = [r for r in rows if r['truthMaterial'] == 'text']
        print(f"== {variant}: {len(rows)} pages, {len(text)} with a transcript")
        if text:
            print(f"   char {mean(text, 'charAcc'):.4f}  loose {mean(text, 'charAccLoose'):.4f}"
                  f"  bagF1 {mean(text, 'bagF1'):.4f}  lines {mean(text, 'lineHit'):.3f}"
                  f"  order {mean(text, 'order'):.3f}  conf {mean(text, 'conf'):.1f}")
        mats = sum(1 for r in rows if r['material'] == r['truthMaterial'])
        print(f"   material {mats}/{len(rows)}  splits {sum(1 for r in rows if r.get('split'))}")
        for r in rows:
            print(f"   {r['pageId']:26s} char {r['charAcc']:.3f} bag {r['bagF1']:.3f}"
                  f" line {r['lineHit']:.2f} order {r['order']:.2f} conf {r['conf']:3.0f}"
                  f" words {r['words']:4d}/{r['truthWords']:4d} mat {r['material']}/{r['truthMaterial']}")
        print()


if __name__ == '__main__':
    main()
