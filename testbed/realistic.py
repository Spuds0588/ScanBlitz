#!/usr/bin/env python3
"""ScanBlitz — realistic-capture bed: the documents a volunteer actually photographs.

Dev-only. Not shipped, not imported by the app, no part of the build.

The typed bed (`targets.py`) measures the reader on a sheet put on a table and shot
gently. This bed is the other half: the documents this audience actually hands over —
a title plate, a captioned plate, an index card, an accession record card, an intake
form and a typed letter carrying a stamp and a signature — shot the way a phone shoots
them: keystone, tilt, uneven light, a shadow, blur, phone resolution, page edges and
the table around them.

Every case carries machine-readable truth: the exact typed text, the expected
material and privacy flags, and — through `docId` and `seq` — the folder and file
name the app must write for it. No case is judged by eye.

Usage:  python3 testbed/realistic.py                       # the mild bed, what is missing
        python3 testbed/realistic.py --force               # re-render everything
        python3 testbed/realistic.py --profile desk        # the reading-room bed
Images land in `testbed/realistic/` (gitignored); `realistic.json` beside this file is
the record. Needs Pillow and DejaVu fonts, like `targets.py`.
"""

import argparse
import json
import math
import os
import random

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'realistic')
MANIFEST = os.path.join(HERE, 'realistic.json')

import targets as T

# ---------------------------------------------------------------- truth

TITLE_PLATE = """THE
PEMBERTON
PAPERS

A Calendar of the Family Correspondence
1801-1922

HARBOR POINT HISTORICAL SOCIETY
Rockport, Massachusetts
2026"""

INDEX_CARD = """HARBOR POINT HISTORICAL SOCIETY
INDEX CARD

WAINWRIGHT FAMILY PAPERS
BOX 3   FOLDER 11

Deeds   34, 42
Letters   3, 96
Vessels   61, 66, 82"""

RECORD_CARD = """ACCESSION RECORD
No. 2026.14
Received   3 December 2026
Donor   Ellis Whitcombe
Title   Wainwright family papers
Date range   1782-1934
Extent   4 boxes
Condition   good"""

INTAKE_FORM = """HARBOR POINT HISTORICAL SOCIETY
MEMBERSHIP APPLICATION

Name   Alice Pemberton
Address   8 High Street, Gloucester
Telephone   (978) 555-0188
Date of birth   04/12/1931
Social Security No.   219-09-4521
Account No.   44-2189-77

Signature"""

ANNOTATED_LETTER = """HARBOR POINT HISTORICAL SOCIETY
17 Quarry Lane, Rockport, Massachusetts 01966

14 December 2026

Dear Mr. Whitcombe,

The board has asked me to thank you for the two boxes
of family papers that arrived on Monday. They will
be catalogued with the rest of the collection and
shelved in the north reading room.

Yours sincerely,

Margaret E. Doyle

Curator of Manuscripts"""

CAPTION_I = """PLATE 1

The harbor at Rockport, about 1890
From a photograph in the society's collection"""

CAPTION_II = """PLATE 2

The schooner Ann and Elizabeth, 1837
From a drawing in the society's collection"""


# ------------------------------------------------------------ rendering

def tracked(g, x, y, text, fnt, colour, tracking=0.0):
    """Draw with a little extra letter spacing: a form set by a clerk, not a word-processor."""
    for ch in text:
        g.text((x, y), ch, font=fnt, fill=colour)
        x += g.textlength(ch, font=fnt) + tracking


def page_titleplate(seed, harsh=False):
    im, g = T.paper(seed=seed)
    y = 340
    for line, kind, size in (
        ('THE', 'bold', 150), ('PEMBERTON', 'bold', 150), ('PAPERS', 'bold', 150),
    ):
        f = T.font(T.SERIF_BOLD, size)
        w = g.textlength(line, font=f)
        g.text(((T.W - w) // 2, y), line, font=f, fill=T.INK)
        y += int(size * 1.55)
    y += 60
    for line, kind, size in (
        ('A Calendar of the Family Correspondence', 'italic', 58),
        ('1801-1922', 'serif', 54),
    ):
        f = T.font(T.SERIF_ITALIC if kind == 'italic' else T.SERIF, size)
        w = g.textlength(line, font=f)
        g.text(((T.W - w) // 2, y), line, font=f, fill=T.INK)
        y += int(size * 1.55)
    y += 180
    for line, kind, size in (
        ('HARBOR POINT HISTORICAL SOCIETY', 'sansb', 44),
        ('Rockport, Massachusetts', 'sans', 40),
        ('2026', 'sans', 40),
    ):
        f = T.font({'sansb': T.SANS_BOLD, 'sans': T.SANS}[kind], size)
        w = g.textlength(line, font=f)
        g.text(((T.W - w) // 2, y), line, font=f, fill=T.INK)
        y += int(size * 1.6)
    g.line([(T.W // 2 - 250, 300), (T.W // 2 + 250, 300)], fill=T.FADED, width=3)
    return im


def page_index_card(seed, harsh=False):
    im, g = T.paper(2400, 1500, tint=(246, 241, 228), seed=seed)
    # ruled writing area below the printed heading: the clerk writes between the rules
    for i in range(14):
        y = 460 + i * 78
        g.line([(60, y), (2340, y)], fill=(196, 206, 220), width=2)
    g.text((110, 110), 'HARBOR POINT HISTORICAL SOCIETY', font=T.font(T.SANS_BOLD, 64), fill=T.INK)
    g.text((110, 205), 'INDEX CARD', font=T.font(T.SANS, 52), fill=T.FADED)
    g.text((110, 305), 'WAINWRIGHT FAMILY PAPERS', font=T.font(T.SERIF_BOLD, 56), fill=T.INK)
    g.text((110, 385), 'BOX 3   FOLDER 11', font=T.font(T.MONO, 46), fill=T.INK)
    y = 468
    for line in ('Deeds   34, 42', 'Letters   3, 96', 'Vessels   61, 66, 82'):
        g.text((110, y), line, font=T.font(T.MONO, 66), fill=T.INK)
        y += 78
    return im


def page_record_card(seed, harsh=False):
    im, g = T.paper(2400, 1500, tint=(245, 245, 240), seed=seed)
    g.text((110, 110), 'ACCESSION RECORD', font=T.font(T.SANS_BOLD, 64), fill=T.INK)
    g.line([(110, 200), (2290, 200)], fill=(196, 206, 220), width=2)
    g.text((110, 235), 'No. 2026.14', font=T.font(T.MONO, 48), fill=T.INK)
    y = 340
    for label, value in (
        ('Received', '3 December 2026'), ('Donor', 'Ellis Whitcombe'),
        ('Title', 'Wainwright family papers'), ('Date range', '1782-1934'),
        ('Extent', '4 boxes'), ('Condition', 'good'),
    ):
        g.text((110, y), label, font=T.font(T.SANS_BOLD, 42), fill=T.FADED)
        g.text((470, y), value, font=T.font(T.MONO, 46), fill=T.INK)
        g.line([(110, y + 62), (2290, y + 62)], fill=(196, 206, 220), width=2)
        y += 100
    return im


def page_intake_form(seed, harsh=False):
    im, g = T.paper(seed=seed)
    tracked(g, 150, 150, 'HARBOR POINT HISTORICAL SOCIETY', T.font(T.SANS_BOLD, 46), T.INK, 1.6)
    tracked(g, 150, 230, 'MEMBERSHIP APPLICATION', T.font(T.SANS, 42), T.FADED, 2.4)
    g.line([(150, 310), (T.W - 200, 310)], fill=(196, 206, 220), width=2)
    y = 400
    for line in INTAKE_FORM.split('\n')[3:9]:
        tracked(g, 150, y, line, T.font(T.SERIF, 44), T.INK, 0.8)
        g.line([(150, y + 62), (T.W - 220, y + 62)], fill=(196, 206, 220), width=2)
        y += 96
    tracked(g, 150, y + 40, 'Signature', T.font(T.SERIF, 44), T.FADED, 0.8)
    # the applicant signs it: a hand stroke, not type
    g.line([(170, y + 190), (300, y + 150), (390, y + 205), (470, y + 140), (560, y + 190)],
           fill=(40, 44, 90), width=5, joint='curve')
    return im


def page_annotated(seed, harsh=False):
    im, g = T.paper(seed=seed)
    T.draw_text_block(g, 150, 150, ANNOTATED_LETTER, T.font(T.SERIF, 44), leading=64)
    # a rubber stamp: printed rings and a star, and no machine-readable words
    ink = (158, 62, 52)
    cx, cy = 1430, 330
    g.ellipse([(cx - 230, cy - 150), (cx + 230, cy + 150)], outline=ink, width=7)
    g.ellipse([(cx - 205, cy - 128), (cx + 205, cy + 128)], outline=ink, width=3)
    pts = []
    for i in range(10):
        r = 46 if i % 2 == 0 else 20
        a = math.pi * 2 * i / 10 - math.pi / 2
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    g.polygon(pts, fill=ink)
    # a signature under the name: loops, not letters
    g.line([(200, 1720), (250, 1670), (282, 1730), (330, 1662), (372, 1726), (430, 1668),
            (455, 1700)], fill=(46, 48, 96), width=5, joint='curve')
    return im


def page_plate(seed, harsh=False, caption=CAPTION_I):
    im, g = T.paper(seed=seed, tint=(250, 248, 242))
    ink = (30, 40, 70)
    # a harbor scene: horizon, a schooner, water lines, a wharf
    g.line([(200, 1500), (1600, 1500)], fill=ink, width=4)
    for i in range(4):
        y = 1540 + i * 34
        x = 240
        while x < 1560:
            g.line([(x, y), (x + 46, y - 3)], fill=ink, width=2)
            x += 56
    hull = [(420, 1460), (500, 1560), (1200, 1560), (1290, 1450)]
    g.line(hull, fill=ink, width=6, joint='curve')
    for x in (650, 1000):
        g.line([(x, 1460), (x, 560)], fill=ink, width=7)
        g.line([(x, 560), (x + 200, 1450)], fill=ink, width=3)
    g.line([(650, 562), (925, 570), (1200, 560)], fill=ink, width=5, joint='curve')
    g.line([(1200, 560), (1196, 440), (1200, 320)], fill=ink, width=5, joint='curve')
    g.line([(1310, 1460), (1310, 340)], fill=ink, width=4)
    g.line([(1290, 1380), (1560, 1470)], fill=ink, width=4)
    # the caption below the drawing
    y = 1840
    for i, line in enumerate(caption.split('\n')):
        if not line.strip():
            y += 30
            continue
        f = T.font(T.SANS_BOLD, 68) if i == 0 else T.font(T.SERIF, 46)
        w = g.textlength(line, font=f)
        g.text(((T.W - w) // 2, y), line, font=f, fill=T.INK)
        y += int(f.size * 1.7)
    return im


# --------------------------------------------------------- camera capture

# The named capture profiles. Each one is the same 14 ground-truth pages, the same
# text, material, PII, docId and seq; only the camera between the page and the app
# changes. `mild` is what this bed always rendered; `desk` is the reading room.

PROFILES = {
    # The app's own stored page: 1800x2400 (or 2400x1500) at q0.86. No camera.
    'clean': dict(pad=0.0, k=0.0, tilt=(0.0, 0.0), fall=0.0, blur=0.0, noise=0, blend=0.0,
                  jpeg=86, offset=0.0, curl=0.0, motion=0, glare=0.0),
    # A table in daylight, the phone held above one corner (the original bed).
    'mild': dict(pad=0.095, k=0.020, tilt=(0.1, 0.7), fall=0.10, blur=0.32, noise=2,
                 blend=0.025, jpeg=84, offset=0.0, curl=0.0, motion=0, glare=0.0),
    # The reading room: one dim window behind the photographer, a page curled over
    # the table edge, the phone off-centre and a little shaken, JPEG from a phone.
    'desk': dict(pad=0.075, k=0.050, tilt=(1.4, 2.6), fall=0.34, blur=1.0, noise=8,
                 blend=0.080, jpeg=58, offset=0.05, curl=0.26, motion=3, glare=0.18),
}


def _solve(m):
    """Solve an 8x8 linear system by elimination (no numpy on a bare dev box)."""
    n = 8
    for col in range(n):
        pivot = col
        for r in range(col + 1, n):
            if abs(m[r][col]) > abs(m[pivot][col]):
                pivot = r
        m[col], m[pivot] = m[pivot], m[col]
        pv = m[col][col]
        if abs(pv) < 1e-12:
            return None
        for r in range(n):
            if r == col:
                continue
            f = m[r][col] / pv
            if not f:
                continue
            for c in range(col, n + 1):
                m[r][c] -= f * m[col][c]
    return [m[i][n] / m[i][i] for i in range(n)]


def _perspective(dest, src):
    """PIL's inverse map: (x, y) in the frame -> (u, v) on the page."""
    m = []
    for (x, y), (u, v) in zip(dest, src):
        m.append([x, y, 1, 0, 0, 0, -u * x, -u * y, u])
        m.append([0, 0, 0, x, y, 1, -v * x, -v * y, v])
    return _solve(m)


def photograph(page, seed, profile='mild'):
    """A phone photograph: keystone, tilt, table, shadow, uneven light, blur, 2400 px."""
    prof = PROFILES[profile]
    rnd = random.Random(seed)
    pw, ph = page.size
    pad = prof['pad']
    cw, ch = int(pw * (1 + 2 * pad)), int(ph * (1 + 2 * pad))
    left, right = int(cw * pad), int(cw * (1 - pad))
    top, bottom = int(ch * pad), int(ch * (1 - pad))

    # The phone is held above one corner, not square to the table: corners move by a
    # few per cent of the page, so the sheet is a trapezoid, not a rectangle.
    k = prof['k']
    x0 = rnd.uniform(0.35, 1.0) * k * cw
    x1 = rnd.uniform(0.0, 0.55) * k * cw
    y0 = rnd.uniform(0.3, 0.9) * k * ch
    y1 = rnd.uniform(0.0, 0.35) * k * ch
    quad = [(left + x0, top + y0), (right - x1, top + y0 * 0.5),
            (right - x1 * 0.4, bottom - y1), (left + x0 * 0.6, bottom - y1 * 0.5)]

    # ...and it is tilted a little, hand-held
    ang = rnd.uniform(*prof['tilt']) * rnd.choice((-1, 1))
    cx, cy = (left + right) / 2, (top + bottom) / 2
    a = math.radians(ang)
    ca, sa = math.cos(a), math.sin(a)
    quad = [((x - cx) * ca - (y - cy) * sa + cx, (x - cx) * sa + (y - cy) * ca + cy)
            for x, y in quad]

    # Off-centre framing: the sheet sits in a corner of the frame, the way a phone
    # held without looking at the screen lands.
    if prof['offset']:
        dx = rnd.choice((-1, 1)) * prof['offset'] * cw
        dy = rnd.choice((-1, 1)) * prof['offset'] * ch
        quad = [(x + dx, y + dy) for x, y in quad]

    coeffs = _perspective(quad, [(0, 0), (pw, 0), (pw, ph), (0, ph)])
    if coeffs is None:
        coeffs = (1, 0, 0, 0, 1, 0, 0, 0)
    frame = page.convert('RGB').transform((cw, ch), Image.Transform.PERSPECTIVE, coeffs,
                                          resample=Image.BICUBIC, fillcolor=(0, 0, 0))
    mask = Image.new('L', page.size, 255).transform((cw, ch), Image.Transform.PERSPECTIVE,
                                                   coeffs, resample=Image.BILINEAR, fillcolor=0)

    # the table, with its own grain, and the sheet lying on it
    scene = Image.new('RGB', (cw, ch), (96, 82, 68) if profile == 'desk' else (104, 88, 72))
    grain = Image.effect_noise((cw, ch), 9).convert('RGB')
    scene = Image.blend(scene, grain, 0.16)
    scene.paste(frame, (0, 0), mask)

    # the sheet casts a shadow on the table around it, never across itself
    shade = Image.new('L', (cw, ch), 0)
    shade.paste(mask, (int(cw * 0.012), int(ch * 0.008)))
    shade = shade.filter(ImageFilter.GaussianBlur(16 if profile != 'mild' else 11))
    shade = ImageChops.multiply(shade, ImageOps.invert(mask))
    dark = Image.new('RGB', (cw, ch), (30, 25, 20))
    scene = Image.composite(dark, scene, shade.point(lambda v: int(v * (0.72 if profile == 'desk' else 0.5))))

    # The sheet is not flat: it curls over the near (bottom) edge, which darkens and
    # narrows the writing there, and the lamp catches a glare near the top corner.
    px = scene.load()
    diag = math.hypot(cw, ch)
    for y in range(0, ch, 2):
        for x in range(0, cw, 2):
            r, gg, b = px[x, y]
            d = math.hypot(x - cw * 0.25, y - ch * 0.2) / diag
            light = 1.0 - prof['fall'] * d
            light *= 0.95 + 0.05 * (x / cw)
            if prof['curl']:
                light *= 1.0 - prof['curl'] * math.exp(-(ch - y) / (ch * 0.18))
            if prof['glare']:
                light *= 1.0 + prof['glare'] * math.exp(
                    -math.hypot(x - cw * 0.72, y - ch * 0.10) / (diag * 0.25))
            # the lamp in the reading room is warm, the daylight bed is neutral
            if profile == 'desk':
                px[x, y] = (int(r * light * 1.05), int(gg * light), int(b * light * 0.90))
            else:
                px[x, y] = (int(r * light), int(gg * light), int(b * (light * 0.995)))

    # A hand that is not still: a few shifted copies of the frame.
    if prof['motion']:
        still = scene.copy()
        for step in (1, 2, 3):
            scene = Image.blend(scene, ImageChops.offset(still, step * prof['motion'],
                                                         step * 1), 0.22)
    if prof['blur']:
        scene = scene.filter(ImageFilter.GaussianBlur(prof['blur']))
    if prof['noise']:
        noise = Image.effect_noise((cw, ch), prof['noise']).convert('RGB')
        scene = Image.blend(scene, noise, prof['blend'])

    # the phone sends the frame, as it came off the camera: the sheet, the table around
    # it and its shadow. The app finds the sheet in that frame itself.
    scale = 2400 / max(scene.size)
    if scale < 1:
        scene = scene.resize((int(scene.width * scale), int(scene.height * scale)), Image.LANCZOS)
    return scene


# -------------------------------------------------------------- manifest

def sheet(kind, render, text, material, pii=()):
    return dict(kind=kind, render=render, text=text, material=material, pii=list(pii))


DOCS = [
    dict(id='real-titleplate', kind='title plate', material='text', sheets=[
        sheet('title plate', page_titleplate, TITLE_PLATE, 'text'),
    ]),
    dict(id='real-plate', kind='captioned plate', material='graphic', sheets=[
        sheet('captioned plate', lambda s, h: page_plate(s, h, CAPTION_I), CAPTION_I, 'graphic'),
        sheet('captioned plate', lambda s, h: page_plate(s, h, CAPTION_II), CAPTION_II, 'graphic'),
    ]),
    dict(id='real-index-card', kind='index card', material='text', sheets=[
        sheet('index card', page_index_card, INDEX_CARD, 'text'),
    ]),
    dict(id='real-record-card', kind='record card', material='text', sheets=[
        sheet('record card', page_record_card, RECORD_CARD, 'text'),
    ]),
    dict(id='real-intake-form', kind='intake form', material='text', sheets=[
        sheet('intake form', page_intake_form, INTAKE_FORM, 'text',
              pii=['ssn', 'dob', 'acct', 'confidential']),
    ]),
    dict(id='real-annotated', kind='annotated letter', material='text', sheets=[
        sheet('annotated letter', page_annotated, ANNOTATED_LETTER, 'text'),
    ]),
]

CAPTURES = [
    ('a', 'mild', 'realistic mild: keystone 2%, tilt 0.1-0.7 deg, soft shadow, blur 0.45, table edge'),
    ('b', 'mild', 'realistic harsh: keystone 3.5%, tilt 0.4-1.2 deg, shadow, blur 0.9, noise, table edge'),
]

DESK_CAPTURES = [
    ('a', 'desk', 'desk dim: falloff 34%, keystone 5%, tilt 1.4-2.6 deg, curl 26%, motion 3 px, '
                  'noise 8, JPEG 58, off-centre framing, warm lamp, table edge'),
    ('b', 'desk', 'desk dim: falloff 34%, keystone 5%, tilt 1.4-2.6 deg, curl 26%, motion 3 px, '
                  'noise 8, JPEG 58, off-centre framing, warm lamp, table edge'),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--force', action='store_true')
    ap.add_argument('--profile', default='mild')
    ap.add_argument('--captures-note', default='')
    args = ap.parse_args()
    profile = args.profile
    if profile not in PROFILES:
        raise SystemExit(f'unknown profile {profile!r}; one of {sorted(PROFILES)}')
    keep = profile == 'mild'
    out_dir = OUT if keep else os.path.join(HERE, f'realistic-{profile}')
    manifest_path = MANIFEST if keep else os.path.join(HERE, f'realistic-{profile}.json')
    captures = CAPTURES if keep else DESK_CAPTURES
    os.makedirs(out_dir, exist_ok=True)

    pages = []
    for i, d in enumerate(DOCS):
        seq = 0
        for s_index, sh in enumerate(d['sheets']):
            for c_index, (suffix, prof, note) in enumerate(captures):
                seq += 1
                name = (f"{d['id']}-{s_index + 1}{suffix}.jpg" if len(d['sheets']) > 1
                        else f"{d['id']}-{suffix}.jpg")
                path = os.path.join(out_dir, name)
                rel = f'{os.path.basename(out_dir)}/{name}'
                if args.force or not os.path.exists(path):
                    seed = 2000 + i * 20 + s_index * 2 + c_index
                    page = sh['render'](seed, prof == 'desk')
                    photo = photograph(page, seed + 7, prof)
                    photo.save(path, 'JPEG', quality=PROFILES[prof]['jpeg'], optimize=True)
                    print('rendered', rel)
                with Image.open(path) as im:
                    size = list(im.size)
                pages.append({
                    'pageId': name[:-4],
                    'docId': d['id'],
                    'family': 'realistic' if keep else f'realistic-{profile}',
                    'kind': sh['kind'],
                    'material': sh['material'],
                    'text': sh['text'],
                    'words': len(sh['text'].split()),
                    'pii': sh['pii'],
                    'capture': note,
                    'file': rel,
                    'seq': seq,
                    'pageSize': size,
                })

    manifest = {
        'about': ('Rendered realistic captures of the documents this audience hands over, '
                  'photographed the way a phone shoots them. Each case carries its exact text, '
                  'material, privacy flags and the page order the app must name it by.'),
        'generator': 'testbed/realistic.py',
        'profile': profile,
        'capture': captures[0][2],
        'pages': pages,
        'documents': len(DOCS),
        'captures': len(captures),
    }
    with open(manifest_path, 'w') as fh:
        json.dump(manifest, fh, indent=1)
        fh.write('\n')
    print(f"{len(pages)} pages, {len(DOCS)} documents -> {manifest_path}")
    for p in pages:
        print(f"  {p['pageId']:24s} seq {p['seq']} {p['material']:8s} {p['words']:3d} words "
              f"{p['pageSize'][0]}x{p['pageSize'][1]}")


if __name__ == '__main__':
    main()
