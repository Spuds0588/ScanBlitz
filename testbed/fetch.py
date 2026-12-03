#!/usr/bin/env python3
"""ScanBlitz — photographed-document test bed.

Dev-only tool. Not shipped, not imported by the app, no part of the build. It pulls
example documents from three openly licensed sources, downscales each to the size the
product actually stores (2400 px long edge, JPEG q0.86) and writes `manifest.json`.

Why these sources:

  docptbench  Real phone photographs of newspaper pages and handwritten notes on a
              desk — perspective, shadow, crumple. Apache-2.0.
  smartdocqa  30 documents captured with controlled single and multiple distortions —
              lighting, rotation, angle, blur, occlusion — with the capture parameters
              in each filename. CC BY 4.0 (Nayef et al., CBDAR 2015).
  commons     Public-domain photographs of old deeds, charters, wills, account books
              and contracts, uploaded by people who photographed them with a camera or
              a phone (camera EXIF, no scanner software).

Every image is a photograph, not scanner output: the Commons pass requires camera EXIF,
and the two research sets are phone captures by construction.

Usage:  python3 testbed/fetch.py            # fetch what is missing
        python3 testbed/fetch.py --plan     # list what it would fetch

Needs Pillow. Images land in `testbed/images/` (gitignored); the manifest and this file
are the record.
"""

import argparse
import hashlib
import io
import json
import os
import re
import struct
import urllib.parse
import urllib.request
import zlib

from PIL import Image

ROOT = os.path.dirname(os.path.abspath(__file__))
IMAGES = os.path.join(ROOT, 'images')
MANIFEST = os.path.join(ROOT, 'manifest.json')
UA = {'User-Agent': 'ScanBlitz testbed (https://github.com/Spuds0588/ScanBlitz)'}
LONG_EDGE = 2400
QUALITY = 86            # Pillow's JPEG quality, 0–100 (the product encodes q0.86)


# ---------------------------------------------------------------- helpers

def get(url, headers=None, timeout=180, tries=4):
    """Fetch with backoff. Wikimedia answers 429 when a bot asks too fast, and the
    honest response is to wait, not to hammer it."""
    import time
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={**UA, **(headers or {})})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503) or attempt == tries - 1:
                raise
            time.sleep(3 * (attempt + 1) ** 2)



def get_json(url):
    return json.loads(get(url, timeout=90))


def store(name, raw, entry):
    """Downscale one photograph to the size the product stores, write it, fill the entry."""
    im = Image.open(io.BytesIO(raw)).convert('RGB')
    ow, oh = im.size
    scale = min(1.0, LONG_EDGE / max(ow, oh))
    if scale < 1.0:
        im = im.resize((max(1, round(ow * scale)), max(1, round(oh * scale))), Image.LANCZOS)
    out = os.path.join(IMAGES, name + '.jpg')
    im.save(out, 'JPEG', quality=QUALITY, optimize=True)
    with open(out, 'rb') as fh:
        data = fh.read()
    entry.update({
        'file': 'images/' + name + '.jpg',
        'bytes': len(data),
        'sha256': hashlib.sha256(data).hexdigest(),
        'sourceWidth': ow,
        'sourceHeight': oh,
        'width': im.size[0],
        'height': im.size[1],
    })
    return entry


def look(raw):
    """The product's first question, in Python: how much of the sheet is inked, how much
    of it is coloured. Used to drop a photograph of a painting or a still life from the
    Commons pass, and to drop a blank sheet."""
    im = Image.open(io.BytesIO(raw)).convert('RGB').resize((128, 128))
    ink = colourful = 0
    for r, g, b in list(im.getdata()):
        if max(r, g, b) - min(r, g, b) > 46:
            colourful += 1
        if 0.299 * r + 0.587 * g + 0.114 * b < 190:
            ink += 1
    n = 128 * 128
    return ink / n, colourful / n


def slug(text, width=70):
    return re.sub(r'[^a-z0-9]+', '-', text.lower()).strip('-')[:width]


# ---------------------------------------------------------------- docptbench

DOCPTBENCH_API = 'https://huggingface.co/api/datasets/topdu/DocPTBench'
DOCPTBENCH_FILE = 'https://huggingface.co/datasets/topdu/DocPTBench/resolve/main/'


def docptbench_jobs():
    """One photograph per document, plus a second capture for every fourth document.

    `images_pic_synreal/` holds the raw camera photograph; the `dewarp` folder is the
    same page after rectification, which is not what a phone hands us."""
    meta = get_json(DOCPTBENCH_API)
    files = [s['rfilename'] for s in meta.get('siblings', [])
             if s['rfilename'].startswith('images/images_pic_synreal/')]
    docs = {}
    for f in sorted(files):
        docs.setdefault(f.rsplit('_', 2)[0], []).append(f)
    jobs = []
    for i, (stem, shots) in enumerate(sorted(docs.items())):
        # Two of the four captures of each page: enough to see how the same sheet reads
        # under different light and angle, without storing every variant.
        take = sorted(shots)[:2]
        for f in take:
            name = 'docptbench-' + slug(f.split('/')[-1].rsplit('.', 1)[0])
            jobs.append((name, DOCPTBENCH_FILE + f, {
                'id': name,
                'source': 'docptbench',
                'licence': 'Apache-2.0',
                'credit': 'DocPTBench (topdu), https://huggingface.co/datasets/topdu/DocPTBench',
                'sourceUrl': 'https://huggingface.co/datasets/topdu/DocPTBench/blob/main/' + f,
                'document': stem.split('/')[-1],
                'kind': stem.split('/')[-1].split('_')[0],
                'age': 'modern',
                'capture': 'phone photograph, perspective and shadow',
            }))
    return jobs


# ---------------------------------------------------------------- smartdoc-qa

SMARTDOC_URL = ('https://zenodo.org/records/5293201/files/'
                'Dataset%20SmartDoc-QA.zip?download=1')
SMARTDOC_PREFIX = 'Dataset SmartDoc-QA/Captured_Images/Samsung_phone/Images/'
PARAMS = re.compile(r'^(?P<mode>[MS])_Img_[A-Za-z]+_(?P<doc>D\d+)_L(?P<light>\d+)'
                    r'_r(?P<rot>-?\d+)_a(?P<angle>-?\d+)_b(?P<blur>-?\d+)'
                    r'(?:_O[bo](?P<occ>\d+)|_Mb(?P<mblur>\d+))?\.jpg$')


class RangeFile(io.RawIOBase):
    """Read-only seekable file over HTTP Range requests: a 13 GB zip can be read entry
    by entry without downloading it."""

    def __init__(self, url):
        req = urllib.request.Request(url, method='HEAD', headers=UA)
        with urllib.request.urlopen(req, timeout=90) as r:
            self.size = int(r.headers['Content-Length'])
            self.url = r.geturl()
        self.pos = 0

    def seekable(self):
        return True

    def readable(self):
        return True

    def seek(self, off, whence=0):
        self.pos = off if whence == 0 else (self.pos + off if whence == 1 else self.size + off)
        return self.pos

    def tell(self):
        return self.pos

    def read(self, n=-1):
        if n is None or n < 0:
            n = self.size - self.pos
        if n <= 0 or self.pos >= self.size:
            return b''
        end = min(self.size, self.pos + n) - 1
        req = urllib.request.Request(self.url, headers={**UA, 'Range': f'bytes={self.pos}-{end}'})
        with urllib.request.urlopen(req, timeout=180) as r:
            data = r.read()
        self.pos += len(data)
        return data

    def readinto(self, b):
        data = self.read(len(b))
        b[:len(data)] = data
        return len(data)


def zip_index(url):
    """Central directory of a (zip64) zip, read over Range requests."""
    f = RangeFile(url)
    f.seek(-min(65536, f.size), 2)
    tail = f.read()
    i = tail.rfind(b'PK\x05\x06')
    if i < 0:
        raise ValueError('not a zip')
    n, cd_size, cd_off = struct.unpack('<HII', tail[i + 10:i + 20])
    if cd_off == 0xFFFFFFFF or cd_size == 0xFFFFFFFF:
        j = tail.rfind(b'PK\x06\x07')
        z_off = struct.unpack('<Q', tail[j + 8:j + 16])[0]
        f.seek(z_off)
        z = f.read(56)
        n = struct.unpack('<Q', z[32:40])[0]
        cd_size, cd_off = struct.unpack('<QQ', z[40:56])
    f.seek(cd_off)
    cd = f.read(cd_size)
    entries, p = {}, 0
    while p + 46 <= len(cd) and cd[p:p + 4] == b'PK\x01\x02':
        method, = struct.unpack('<H', cd[p + 10:p + 12])
        csz, usz = struct.unpack('<II', cd[p + 20:p + 28])
        nlen, elen, clen = struct.unpack('<HHH', cd[p + 28:p + 34])
        off, = struct.unpack('<I', cd[p + 42:p + 46])
        name = cd[p + 46:p + 46 + nlen].decode('utf-8', 'replace')
        extra = cd[p + 46 + nlen:p + 46 + nlen + elen]
        q = 0
        while q + 4 <= len(extra):
            tag, size = struct.unpack('<HH', extra[q:q + 4])
            if tag == 1:                                  # zip64 extended information
                vals, k = extra[q + 4:q + 4 + size], 0
                if usz == 0xFFFFFFFF and k + 8 <= len(vals):
                    usz = struct.unpack('<Q', vals[k:k + 8])[0]
                    k += 8
                if csz == 0xFFFFFFFF and k + 8 <= len(vals):
                    csz = struct.unpack('<Q', vals[k:k + 8])[0]
                    k += 8
                if off == 0xFFFFFFFF and k + 8 <= len(vals):
                    off = struct.unpack('<Q', vals[k:k + 8])[0]
                    k += 8
            q += 4 + size
        entries[name] = {'method': method, 'csz': csz, 'usz': usz, 'off': off}
        p += 46 + nlen + elen + clen
    return f, entries


def zip_read(f, e):
    f.seek(e['off'])
    h = f.read(30)
    nlen, elen = struct.unpack('<HH', h[26:30])
    f.seek(e['off'] + 30 + nlen + elen)
    data = f.read(e['csz'])
    return data if e['method'] == 0 else zlib.decompress(data, -15)


def smartdoc_stats(d):
    """How bad the capture is: rotation, angle, blur and occlusion, both sources."""
    return (abs(int(d['rot'])) + abs(int(d['angle'])) + 2 * abs(int(d['blur']))
            + int(d['occ'] or 0) / 40 + int(d['mblur'] or 0) / 20)


def smartdoc_jobs():
    """Two captures per document — the mildest single distortion and the harshest
    multiple one — so each page appears readable and badly shot."""
    f, entries = zip_index(SMARTDOC_URL)
    shots = {}
    for name, e in entries.items():
        if not name.startswith(SMARTDOC_PREFIX):
            continue
        m = PARAMS.match(name.split('/')[-1])
        if m:
            d = m.groupdict()
            shots.setdefault(d['doc'], []).append((d['mode'], smartdoc_stats(d), name, d))
    jobs = []
    for doc in sorted(shots, key=lambda s: int(s[1:])):
        single = [s for s in shots[doc] if s[0] == 'S']
        multi = [s for s in shots[doc] if s[0] == 'M']
        picks = []
        if single:
            picks.append(min(single, key=lambda s: s[1]))
        if multi:
            picks.append(max(multi, key=lambda s: s[1]))
        for mode, _, name, d in picks:
            stem = name.split('/')[-1].rsplit('.', 1)[0]
            job = {
                'id': 'smartdocqa-' + slug(stem, 80),
                'source': 'smartdocqa',
                'licence': 'CC-BY-4.0',
                'credit': 'SmartDoc-QA — Nayef et al., CBDAR 2015, doi:10.5281/zenodo.5293201',
                'sourceUrl': 'https://zenodo.org/records/5293201',
                'document': doc,
                'kind': 'single distortion' if mode == 'S' else 'multiple distortions',
                'age': 'modern',
                'capture': {
                    'device': 'Samsung phone', 'light': int(d['light']),
                    'rotation': int(d['rot']), 'angle': int(d['angle']),
                    'blur': int(d['blur']), 'occlusion': d['occ'], 'motionBlur': d['mblur'],
                },
            }
            jobs.append((job['id'], ('zip', name), job))
    return f, entries, jobs


# ---------------------------------------------------------------- commons

COMMONS_API = 'https://commons.wikimedia.org/w/api.php?'
COMMONS_CATS = ['Deeds', 'Charters', 'Wills', 'Account books', 'Contracts',
                'Diplomas', 'Parish registers', 'Registers', 'Letters patent',
                'Indentures', 'Notarial documents', 'Papal bulls']
COMMONS_LIMIT = 32
COMMONS_PAUSE = 1.5        # seconds between downloads; Wikimedia rate-limits bots
SKIP = re.compile(r'(stillleben|still life|gemälde|painting|portrait of|'
                  r'museum interior|denkmal|gebäude)', re.I)


def commons_api(params):
    return get_json(COMMONS_API + urllib.parse.urlencode(params))


def commons_candidates():
    found = {}
    for cat in COMMONS_CATS:
        d = commons_api({'action': 'query', 'list': 'categorymembers',
                         'cmtitle': 'Category:' + cat, 'cmtype': 'file',
                         'cmlimit': '500', 'format': 'json'})
        titles = [m['title'] for m in d.get('query', {}).get('categorymembers', [])]
        for i in range(0, len(titles), 25):
            d = commons_api({'action': 'query', 'titles': '|'.join(titles[i:i + 25]),
                             'prop': 'imageinfo',
                             'iiprop': 'url|size|mime|extmetadata|metadata', 'format': 'json'})
            for page in d.get('query', {}).get('pages', {}).values():
                ii = (page.get('imageinfo') or [{}])[0]
                if not ii.get('url'):
                    continue
                meta = ii.get('extmetadata') or {}
                lic = (meta.get('LicenseShortName', {}).get('value') or '').strip()
                if not lic.lower().startswith(('cc0', 'public domain', 'pd')):
                    continue
                exif = {m.get('name'): m.get('value') for m in (ii.get('metadata') or [])
                        if isinstance(m, dict)}
                make = (exif.get('Make') or '').strip()
                software = (exif.get('Software') or '').lower()
                if not make or 'scan' in software or 'vuepoint' in software:
                    continue                                  # a scan, not a photograph
                title = page.get('title', '')
                if SKIP.search(title):
                    continue
                found[title] = {
                    'url': ii['url'], 'w': ii.get('width') or 0, 'h': ii.get('height') or 0,
                    'cat': cat, 'make': make, 'lic': lic,
                    'artist': re.sub('<[^>]+>', '', (meta.get('Artist', {}).get('value') or '')).strip(),
                    'date': re.sub('<[^>]+>', '', (meta.get('DateTimeOriginal', {}).get('value') or '')).strip(),
                }
    return found


def year_of(text):
    m = re.search(r'\b(1[5-9]\d\d|20[0-2]\d)\b', text or '')
    return int(m.group(1)) if m else None


def commons_jobs(plan):
    """Keep public-domain photographs whose pixels look like a document — paper with ink,
    not a painting — and that are large enough to be worth reading."""
    jobs = []
    for title, c in commons_candidates().items():
        if len(jobs) >= COMMONS_LIMIT:
            break
        if max(c['w'], c['h']) < 700:
            continue
        raw = None
        if not plan:
            try:
                raw = get(c['url'])
            except Exception as e:
                print('  ! fetch failed', title, e)
                continue
            import time
            time.sleep(COMMONS_PAUSE)
            ink, colour = look(raw)
            # A page is inked paper. A photograph of one may sit on a coloured table or
            # carry a colour cast — that is realistic and wanted — so only reject a frame
            # that is mostly colour with almost no ink: a painting, a scene, a plaque.
            if ink < 0.02 or (colour > 0.55 and ink < 0.10):
                print('  - not a document (ink %.3f colour %.3f): %s' % (ink, colour, title))
                continue
        year = year_of(title) or year_of(c['date'])
        name = 'commons-' + slug(title.replace('File:', '').rsplit('.', 1)[0])
        jobs.append((name, raw or c['url'], {
            'id': name,
            'source': 'commons',
            'licence': c['lic'],
            'credit': (c['artist'] or 'Wikimedia Commons contributor') + ' — ' + title,
            'sourceUrl': 'https://commons.wikimedia.org/wiki/' + urllib.parse.quote(title.replace(' ', '_')),
            'document': title,
            'kind': c['cat'],
            'age': ('historic' if year and year < 1950 else 'modern') if year else 'unknown',
            'year': year,
            'capture': 'photograph (' + c['make'] + ')',
        }))
    return jobs


# ---------------------------------------------------------------- books

BOOK_QUOTA = {'Open books': 22, 'Book pages': 10, 'Old books': 4}
BOOK_CATS = list(BOOK_QUOTA)
BOOK_PAUSE = 1.5        # seconds between downloads; Wikimedia rate-limits bots
BOOK_LICENCES = ('cc0', 'public domain', 'pd', 'no restrictions', 'cc by')
BOOK_SKIP = re.compile(
    r'(stillleben|still life|gemälde|painting|portrait of|statue|sculpture|flea market|'
    r'bookshop|bookstore|library|shelf|shelves|monument|grave|bust|caricature|'
    r'\bstacks?\b|\bspines?\b|\bcovers?\b)', re.I)


def book_jobs(plan):
    """Photographs of books, open at a page — the case the bed was missing.

    Three Commons categories hold volunteer photographs of books: an open book on a
    table, one page filling the frame, a hand holding the other half. That is what a
    person scanning a book actually shoots, and the live runs of 2026-12-02d/e showed
    the bed had none of it: 20 photographs of two books read as noise while a flat
    fixture page in the same folder read at confidence 95 (`report.md`).

    Kept only when the camera EXIF says a camera took it (no scanner software), the
    licence allows reuse, and the frame looks like paper carrying ink — not a painting
    or a shelf of spines."""
    import random
    import time
    jobs = []
    for cat in BOOK_CATS:
        quota = BOOK_QUOTA[cat]
        d = commons_api({'action': 'query', 'list': 'categorymembers',
                         'cmtitle': 'Category:' + cat, 'cmtype': 'file',
                         'cmlimit': '500', 'format': 'json'})
        titles = sorted(m['title'] for m in d.get('query', {}).get('categorymembers', []))
        # A fixed shuffle, so the bed is spread over the category instead of being the
        # alphabet's first 22 files, and the same run rebuilds the same folder.
        random.Random('books-' + cat).shuffle(titles)
        taken = 0
        for i in range(0, len(titles), 25):
            if taken >= quota:
                break
            d = commons_api({'action': 'query', 'titles': '|'.join(titles[i:i + 25]),
                             'prop': 'imageinfo',
                             'iiprop': 'url|size|mime|extmetadata|metadata',
                             'format': 'json'})
            pages = sorted(d.get('query', {}).get('pages', {}).values(),
                           key=lambda p: p.get('title', ''))
            for page in pages:
                if taken >= quota:
                    break
                title = page.get('title', '')
                ii = (page.get('imageinfo') or [{}])[0]
                if not ii.get('url') or 'image' not in (ii.get('mime') or ''):
                    continue
                if max(ii.get('width') or 0, ii.get('height') or 0) < 900:
                    continue
                if BOOK_SKIP.search(title):
                    continue
                meta = ii.get('extmetadata') or {}
                lic = (meta.get('LicenseShortName', {}).get('value') or '').strip()
                if not lic.lower().startswith(BOOK_LICENCES):
                    continue
                exif = {m.get('name'): m.get('value') for m in (ii.get('metadata') or [])
                        if isinstance(m, dict)}
                make = (exif.get('Make') or '').strip()
                software = (exif.get('Software') or '').lower()
                if not make or 'scan' in software or 'vuepoint' in software:
                    continue                              # a scan, not a photograph
                raw = None
                if not plan:
                    try:
                        raw = get(ii['url'])
                    except Exception as e:
                        print('  ! fetch failed', title, e)
                        continue
                    time.sleep(BOOK_PAUSE)
                    ink, colour = look(raw)
                    # A page of a book is paper with ink on it. A photograph of a person
                    # reading, or of a bookcase, is a colourful scene where the page is a
                    # small part of the frame, and it does not tune the reader.
                    if ink < 0.02 or colour > 0.40 or (colour > 0.20 and ink < 0.10):
                        print('  - not a page (ink %.3f colour %.3f): %s' % (ink, colour, title))
                        continue
                dated = re.sub('<[^>]+>', '', (meta.get('DateTimeOriginal', {}).get('value') or ''))
                year = year_of(title) or year_of(dated)
                name = 'book-' + slug(title.replace('File:', '').rsplit('.', 1)[0], 70)
                jobs.append((name, raw or ii['url'], {
                    'id': name,
                    'source': 'books',
                    'licence': lic,
                    'credit': (re.sub('<[^>]+>', '', (meta.get('Artist', {}).get('value') or ''))
                               .strip() or 'Wikimedia Commons contributor') + ' — ' + title,
                    'sourceUrl': 'https://commons.wikimedia.org/wiki/'
                                 + urllib.parse.quote(title.replace(' ', '_')),
                    'document': title,
                    'kind': cat,
                    'age': ('historic' if year < 1950 else 'modern') if year else 'unknown',
                    'year': year,
                    'capture': 'photograph (' + make + ')',
                    'look': {'ink': round(ink, 3), 'colour': round(colour, 3)} if not plan else None,
                }))
                taken += 1
    return jobs


# ---------------------------------------------------------------- main

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--plan', action='store_true')
    ap.add_argument('--only', action='append',
                    choices=['docptbench', 'smartdocqa', 'commons', 'books'],
                    help='fetch only this source; repeat it for more than one')
    args = ap.parse_args()
    want = set(args.only or ['docptbench', 'smartdocqa', 'commons', 'books'])
    os.makedirs(IMAGES, exist_ok=True)

    entries, by_id = [], {}
    if os.path.exists(MANIFEST):
        with open(MANIFEST) as fh:
            entries = json.load(fh).get('documents', [])
        by_id = {e['id']: e for e in entries}

    def add(name, entry, reader):
        if entry['id'] in by_id:
            return
        if args.plan:
            print('  would fetch', name)
            return
        try:
            stored = store(name, reader(), entry)
            entries.append(stored)
            by_id[stored['id']] = stored
            print('  +', name)
        except Exception as e:
            print('  ! failed', name, e)

    if 'docptbench' in want:
        print('docptbench…')
        for name, url, entry in docptbench_jobs():
            add(name, entry, lambda url=url: get(url))

    if 'smartdocqa' in want:
        print('smartdocqa…')
        f, index, jobs = smartdoc_jobs()
        if args.plan:
            for name, (kind, zipname), entry in jobs:
                add(name, entry, None)
        else:
            for name, (kind, zipname), entry in jobs:
                add(name, entry, lambda zipname=zipname: zip_read(f, index[zipname]))

    if 'commons' in want:
        print('commons…')
        for name, payload, entry in commons_jobs(args.plan):
            add(name, entry, lambda payload=payload: payload if isinstance(payload, bytes) else get(payload))
            if not args.plan:
                import time
                time.sleep(COMMONS_PAUSE)

    if 'books' in want:
        print('books…')
        for name, payload, entry in book_jobs(args.plan):
            add(name, entry, lambda payload=payload: payload if isinstance(payload, bytes) else get(payload))

    if args.plan:
        return

    entries.sort(key=lambda e: e['id'])
    counts, docs, years = {}, set(), []
    for e in entries:
        counts[e['source']] = counts.get(e['source'], 0) + 1
        docs.add(e.get('document'))
        if e.get('year'):
            years.append(e['year'])
    with open(MANIFEST, 'w') as fh:
        json.dump({
            'about': 'Photographed documents for tuning ScanBlitz: real camera captures, not '
                     'scanner output. Downscaled to a 2400 px long edge at JPEG q0.86 — the '
                     'size the product stores.',
            'licences': {
                'docptbench': 'Apache-2.0',
                'smartdocqa': 'CC-BY-4.0 — cite Nayef et al., CBDAR 2015',
                'books': 'per file, CC0, public domain or CC BY',
                'commons': 'per file, CC0 or public domain',
            },
            'summary': {
                'images': len(entries),
                'documents': len(docs),
                'bySource': counts,
                'historicDocuments': len([e for e in entries if e.get('age') == 'historic']),
                'yearRange': [min(years), max(years)] if years else None,
                'bytes': sum(e.get('bytes', 0) for e in entries),
            },
            'documents': entries,
        }, fh, indent=1)
    print('\n%d images, %d documents %s' % (len(entries), len(docs), counts))


if __name__ == '__main__':
    main()
