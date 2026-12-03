#!/usr/bin/env python3
"""ScanBlitz — typed-document test bed with ground truth.

Dev-only tool. Not shipped, not imported by the app, no part of the build.

The bed's four photographed sources (`fetch.py`) are real camera captures, and none
of them carries a transcript (SmartDoc-QA's lives inside its 13 GB zip). So the one
question the owner keeps asking — *how accurate is the reading, and is 95% met?* —
has no score, only an opinion. This renders the documents a volunteer actually
points a phone at (typed letters, deeds, ledgers, title pages, indexes, minutes)
from text written here, so every page has an exact transcript and exact expected
metadata, then photographs them the way a phone would.

What this is and is not:

  - It **is** a measurement of the reader: the glyphs are real font shapes, so
    character and word accuracy are real scores, and the expected metadata
    (material, PII flags, citation, repeat) is exact.
  - It **is not** evidence about capture. A rendered page cannot show a hand on the
    sheet, a curved binding or a real sensor's demosaic; the real photographs in
    `fetch.py` stay the authority for the pixel pass, colour and the gate.

Usage:  python3 testbed/targets.py           # render what is missing
        python3 testbed/targets.py --force   # re-render everything
Needs Pillow and DejaVu fonts. Images land in `testbed/targets/` (gitignored);
`targets.json` beside this file is the record.
"""

import argparse
import json
import math
import os
import random

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'targets')
MANIFEST = os.path.join(HERE, 'targets.json')

W, H = 1800, 2400
FONT_DIR = '/usr/share/fonts/truetype/dejavu'
SERIF = os.path.join(FONT_DIR, 'DejaVuSerif.ttf')
SERIF_BOLD = os.path.join(FONT_DIR, 'DejaVuSerif-Bold.ttf')
SERIF_ITALIC = os.path.join(FONT_DIR, 'DejaVuSerif-Italic.ttf')
MONO = os.path.join(FONT_DIR, 'DejaVuSansMono.ttf')
SANS = os.path.join(FONT_DIR, 'DejaVuSans.ttf')
SANS_BOLD = os.path.join(FONT_DIR, 'DejaVuSans-Bold.ttf')

INK = (38, 34, 30)
FADED = (92, 80, 66)


# ---------------------------------------------------------------- text

LETTER = """HARBOR POINT HISTORICAL SOCIETY
17 Quarry Lane, Rockport, Massachusetts 01966
Telephone (978) 555-0143

3 December 2026

Mr. Ellis Whitcombe
42 Beacon Street
Newburyport, Massachusetts 01950

Dear Mr. Whitcombe,

Thank you for your letter of 18 November concerning the donation
of the Wainwright family papers. The board met on Tuesday and
voted unanimously to accept the collection.

The papers will be catalogued as the Wainwright Family Collection,
1782-1934, and shelved in the north reading room. Two of the
ledgers require conservation before they may be consulted; the
remainder are available to researchers now.

We would be glad to acknowledge the gift in our annual report
unless you would prefer that the family remain unnamed.

Yours sincerely,

Margaret E. Doyle
Curator of Manuscripts"""

LETTER_BOILERPLATE = """HARBOR POINT HISTORICAL SOCIETY
17 Quarry Lane, Rockport, Massachusetts 01966
Telephone (978) 555-0143

9 January 2027

Mrs. Alice Pemberton
8 High Street
Gloucester, Massachusetts 01930

Dear Mrs. Pemberton,

Thank you for your letter of 21 December concerning the donation
of the Pemberton family papers. The board met on Tuesday and
voted unanimously to accept the collection.

The papers will be catalogued as the Pemberton Family Collection,
1801-1922, and shelved in the north reading room. Two of the
ledgers require conservation before they may be consulted; the
remainder are available to researchers now.

We would be glad to acknowledge the gift in our annual report
unless you would prefer that the family remain unnamed.

Yours sincerely,

Margaret E. Doyle
Curator of Manuscripts"""

DEED = """THIS INDENTURE made the third day of December in the year of our Lord two
thousand and twenty-six, between THE HARBOR POINT HISTORICAL SOCIETY, a
corporation duly organized under the laws of the Commonwealth of
Massachusetts, of the first part, and THE TOWN OF ROCKPORT, a municipal
corporation, of the second part.

WITNESSETH, that the said party of the first part, for and in consideration
of the sum of one dollar to it in hand paid by the said party of the second
part, the receipt whereof is hereby acknowledged, does hereby give, grant,
bargain, sell and convey unto the said party of the second part, its
successors and assigns forever, all that certain lot or parcel of land
situated in the town of Rockport, county of Essex, described as follows:

Beginning at a stone bound at the northeasterly corner of the premises
herein described, thence running south sixty-two degrees west forty-seven
feet to a point; thence running south twenty-eight degrees east one hundred
and twelve feet to a stake; thence running north sixty-two degrees east
forty-seven feet to a point; thence running north twenty-eight degrees west
one hundred and twelve feet to the place of beginning.

TO HAVE AND TO HOLD the same, with all the privileges and appurtenances
thereto belonging, to the said party of the second part, its successors and
assigns forever.

IN WITNESS WHEREOF the said party of the first part has caused these
presents to be signed by its president and its corporate seal to be
hereunto affixed, the day and year first above written."""

LEDGER_ROWS = [
    ('11/03', 'E. Whitcombe', 'Membership', '45.00'),
    ('11/05', 'Rockport Trust', 'Grant', '250.00'),
    ('11/09', 'H. P. Library', 'Interlibrary', '12.75'),
    ('11/12', 'J. Callahan', 'Book sale', '18.50'),
    ('11/18', 'Wainwright estate', 'Donation', '500.00'),
    ('11/21', 'Rockport Trust', 'Grant', '250.00'),
    ('11/26', 'M. E. Doyle', 'Reimbursement', '32.10'),
    ('11/30', 'H. P. Library', 'Interlibrary', '8.25'),
]

LEDGER_TEXT = "CASH RECEIPTS \u00b7 NOVEMBER 2026\n\nDATE  RECEIVED FROM  PURPOSE  AMOUNT\n" + \
    "\n".join('  '.join(r) for r in LEDGER_ROWS) + \
    "\n\nTOTAL  1116.60"

TITLE = """THE

WAINWRIGHT

PAPERS

A Catalogue of the Family Correspondence
1782-1934

HARBOR POINT HISTORICAL SOCIETY
Rockport, Massachusetts
2026"""

INDEX_LEFT = [
    ('Accounts', '12, 48, 91'), ('Apprenticeship deeds', '34'), ('Beacon Street', '42'),
    ('Bills of lading', '61, 88'), ('Bonds', '17, 23'), ('Cargo manifests', '55'),
    ('Charter parties', '71'), ('Correspondence', '3'), ('Deeds', '34, 42, 61'),
    ('Doyle, Margaret E.', '110'), ('Essex County', '34, 47'), ('Fishing licenses', '82'),
    ('Grants, town of Rockport', '34'), ('Harbor Point', '17'),
]
INDEX_RIGHT = [
    ('Insurance policies', '74'), ('Inventories', '9, 96'), ('Ledgers', '12, 48'),
    ('Letters', '3'), ('Mortgages', '34, 71'), ('Newburyport', '42'),
    ('Probate records', '88'), ('Receipts', '48, 91'), ('Rockport', '34, 82'),
    ('Ship registers', '66'), ('Tax assessments', '23'), ('Vessels', '61, 66, 82'),
    ('Wainwright family', '3, 96'), ('Wills', '71, 88'),
]

MINUTES = """HARBOR POINT HISTORICAL SOCIETY
MINUTES OF THE BOARD

Tuesday, 1 December 2026, at four o'clock in the afternoon

Present: Margaret E. Doyle, president; John Callahan, treasurer;
Ruth Pemberton, secretary; four trustees.

1. The minutes of the meeting of 3 November were read and
approved as written.

2. The treasurer reported a balance of four thousand two hundred
and eleven dollars and six cents, and moved that the audit of the
October accounts be accepted. Carried.

3. The president reported that the Wainwright family papers had
been offered to the society, and, after discussion, moved that the
gift be accepted and that a catalogue be prepared. Carried.

4. The secretary was asked to write to Mr. Whitcombe and to
report at the next meeting.

5. The meeting adjourned at five o'clock.

Ruth Pemberton
Secretary"""

PII_LETTER = """HARBOR POINT HISTORICAL SOCIETY
17 Quarry Lane, Rockport, Massachusetts 01966

3 December 2026

CONFIDENTIAL

Dear Mr. Whitcombe,

The following particulars were taken from the membership
application of 4 April 2026 and are held in this office.

Social Security No. 219-09-4521
Date of birth 04/12/1931
Telephone (978) 555-0188
Account No. 44-2189-77

Please check them and return this sheet to the office.

Yours sincerely,

Margaret E. Doyle"""

PII_DEED = """MEMORANDUM OF SALE

The undersigned agrees to sell the vessel Ann and Elizabeth, of
Rockport, together with her spars, rigging and apparel, for the sum
of nine thousand dollars, payable as follows: three thousand on the
day of sale, and the balance in four quarterly instalments.

Payment is to be made by standing order to the account of the seller.
Account No. 7702-1845-3
Routing number 011000015

The vessel is to be delivered at the wharf at Rockport on or before
the first day of May next, and until then she remains at the risk of
the seller.

Signed this third day of December 2026, at Rockport, Massachusetts."""

PII_LEDGER = """PAYMENTS \u00b7 DECEMBER 2026

DATE  PAYEE  METHOD  AMOUNT
12/02  C. Wainwright  Checking  120.00
12/05  Rockport Bank  Transfer  245.50
12/09  Essex Storage  Checking  90.00

BANK DETAILS FOR THE MONTHLY TRANSFER
Routing 011000015
Account 8801-4472

TOTAL  455.50"""

CAPTION = "PLATE IV\n\nThe schooner Ann and Elizabeth, 1837\nFrom a drawing in the society's collection"


# ------------------------------------------------------------ rendering

def font(path, size):
    return ImageFont.truetype(path, size)


def paper(w=W, h=H, tint=(247, 243, 233), seed=0):
    rnd = random.Random(seed)
    im = Image.new('RGB', (w, h), tint)
    g = ImageDraw.Draw(im)
    # ruled ledger paper
    return im, g


def ruled(g, top, bottom, rows, colour=(150, 170, 200)):
    for i in range(rows + 1):
        y = top + (bottom - top) * i // rows
        g.line([(110, y), (W - 110, y)], fill=colour, width=3)


def draw_text_block(g, x, y, text, fnt, colour=INK, leading=None, width=None, column=None):
    """Draws one line at a time; returns the y after the last line. The exact strings
    drawn are what the transcript records, so wrapping is explicit in the source text."""
    leading = leading or int(fnt.size * 1.55)
    for line in text.split('\n'):
        g.text((x, y), line, font=fnt, fill=colour)
        y += leading
    return y


def page_letter(seed, harsh=False, text=None):
    im, g = paper(seed=seed)
    f_small = font(SERIF, 44)
    f_body = font(SERIF, 46)
    y = 150
    head = (text or LETTER).split('\n')
    g.text((150, y), head[0], font=font(SERIF_BOLD, 56), fill=INK); y += 90
    g.text((150, y), head[1], font=f_small, fill=FADED); y += 62
    g.text((150, y), head[2], font=f_small, fill=FADED); y += 110
    g.line([(150, y), (W - 300, y)], fill=FADED, width=2); y += 70
    body = "\n".join(head[3:])
    y = draw_text_block(g, 170, y, body, f_body, leading=68)
    # a signature: a rising hand-drawn stroke, not text
    g.line([(175, y - 34), (205, y - 52), (232, y - 20), (262, y - 58), (300, y - 26), (330, y - 44)],
           fill=(40, 44, 90), width=6, joint='curve')
    return im


def page_deed(seed, harsh=False):
    im, g = paper(seed=seed)
    f = font(SERIF, 42)
    draw_text_block(g, 140, 140, DEED, f, leading=66)
    # notary stamp: an oval outline with a word inside, drawn not typed
    g.ellipse([(1250, 1980), (1640, 2210)], outline=(150, 60, 60), width=4)
    g.line([(1290, 2050), (1600, 2050)], fill=(150, 60, 60), width=2)
    g.line([(1290, 2140), (1600, 2140)], fill=(150, 60, 60), width=2)
    return im


def page_ledger(seed, harsh=False, pii=False):
    im, g = paper(seed=seed, tint=(244, 246, 241))
    text = PII_LEDGER if pii else LEDGER_TEXT
    lines = text.split('\n')
    y = 150
    g.text((140, y), lines[0], font=font(SANS_BOLD, 54), fill=INK); y += 110
    f = font(MONO, 44)
    # A ruled ledger has its writing between the rules, not struck through by them: the rule
    # sits a third of a line under the baseline, which is what a clerk typing on ruled paper
    # used. Drawing a rule through the middle of every glyph is a different, much harder page
    # and it is not the page an account book is.
    for line in lines[2:]:
        if line.strip():
            g.text((140, y), line, font=f, fill=INK)
            g.line([(110, y + 50), (W - 110, y + 50)], fill=(150, 170, 200), width=3)
        y += 62
    g.line([(110, y - 8), (W - 110, y - 8)], fill=(150, 170, 200), width=3)
    return im


def page_title(seed, harsh=False):
    im, g = paper(seed=seed)
    y = 300
    for i, line in enumerate(TITLE.split('\n')):
        if i < 3:
            f = font(SERIF_BOLD, 150)
        elif i < 4:
            f = font(SERIF_BOLD, 120)
        elif i < 5:
            f = font(SERIF_ITALIC, 62)
        elif i < 6:
            f = font(SERIF, 52)
        else:
            f = font(SANS, 46)
        w = g.textlength(line, font=f)
        g.text(((W - w) // 2, y), line, font=f, fill=INK)
        y += int(f.size * 1.7)
    g.line([(W // 2 - 260, y + 20), (W // 2 + 260, y + 20)], fill=FADED, width=3)
    return im


def page_index(seed, harsh=False):
    im, g = paper(seed=seed)
    g.text((150, 150), 'INDEX', font=font(SERIF_BOLD, 96), fill=INK)
    g.line([(150, 290), (W - 150, 290)], fill=FADED, width=3)
    f = font(SERIF, 40)
    y = 360
    for (a, b) in INDEX_LEFT:
        g.text((150, y), a, font=f, fill=INK)
        g.text((740 - g.textlength(b, font=f), y), b, font=f, fill=INK)
        y += 62
    y = 360
    for (a, b) in INDEX_RIGHT:
        g.text((1010, y), a, font=f, fill=INK)
        g.text((W - 150 - g.textlength(b, font=f), y), b, font=f, fill=INK)
        y += 62
    g.line([(950, 330), (950, 2200)], fill=(190, 190, 190), width=2)
    return im


def page_minutes(seed, harsh=False):
    im, g = paper(seed=seed)
    draw_text_block(g, 150, 150, MINUTES, font(SERIF, 42), leading=64)
    return im


def page_pii_letter(seed, harsh=False):
    im, g = paper(seed=seed)
    draw_text_block(g, 150, 150, PII_LETTER, font(SERIF, 44), leading=66)
    return im


def page_pii_deed(seed, harsh=False):
    im, g = paper(seed=seed)
    draw_text_block(g, 140, 150, PII_DEED, font(SERIF, 42), leading=64)
    return im


def page_graphic(seed, harsh=False, caption=False):
    im, g = paper(seed=seed, tint=(250, 248, 242))
    # a line drawing of a schooner: hull, two masts, rigging
    ink = (30, 40, 70)
    g.line([(380, 1500), (520, 1720), (1280, 1720), (1450, 1480)], fill=ink, width=6, joint='curve')
    g.line([(380, 1500), (1450, 1480)], fill=ink, width=6)
    for x in (720, 1140):
        g.line([(x, 1500), (x, 460)], fill=ink, width=7)
    g.line([(720, 460), (1140, 460)], fill=ink, width=5)
    for x in (720, 1140):
        g.line([(x, 460), (x, 300)], fill=ink, width=5)
        g.line([(x, 560), (x - 90, 1500)], fill=ink, width=3)
        g.line([(x, 560), (x + 90, 1500)], fill=ink, width=3)
        g.line([(x, 380), (x + 180, 1500)], fill=ink, width=3)
    for i in range(6):  # sea, a few horizontal strokes
        y = 1780 + i * 40
        g.line([(300, y), (1500, y)], fill=ink, width=3)
    if caption:
        f = font(SERIF, 44)
        g.text((380, 1980), 'PLATE IV', font=font(SERIF_BOLD, 48), fill=INK)
        g.text((380, 2060), 'The schooner Ann and Elizabeth, 1837', font=f, fill=INK)
        g.text((380, 2130), "From a drawing in the society's collection", font=font(SERIF_ITALIC, 40), fill=INK)
    return im


def page_blank(seed, harsh=False):
    im, _ = paper(seed=seed)
    return im


# ---------------------------------------------------------- photograph

def photograph(page, seed, harsh=False):
    rnd = random.Random(seed)
    # A phone photograph has the table in it: the sheet sits on a surface with room around
    # it, so a tilt never pushes words out of the frame. Cropping the page at the frame edge
    # would measure the capture, not the reader.
    PAD = 0.12
    cw, ch = int(W * (1 + 2 * PAD)), int(H * (1 + 2 * PAD))
    im = Image.new('RGB', (cw, ch), (118, 100, 82))
    grain = Image.effect_noise((cw, ch), 8).convert('RGB')
    im = Image.blend(im, grain, 0.12)
    im.paste(page.convert('RGB'), (int(W * PAD), int(H * PAD)))

    # the paper is not evenly lit: a soft gradient plus a vignette
    px = im.load()
    strong = 0.22 if harsh else 0.10
    cx, cy = cw * 0.5, ch * 0.45
    maxd = math.hypot(cw, ch) / 2
    for y in range(0, ch, 2):
        for x in range(0, cw, 2):
            r, g, b = px[x, y]
            d = math.hypot(x - cx, y - cy) / maxd
            light = 1.0 - strong * d * d
            light *= 0.94 + 0.06 * (x / W)
            px[x, y] = (int(r * light), int(g * light), int(b * (light * 0.995)))
    # a hand-held shot: slight rotation and perspective drift
    ang = rnd.uniform(0.5, 1.3) if harsh else rnd.uniform(0.05, 0.5)
    ang *= rnd.choice([-1, 1])
    shear = rnd.uniform(0.02, 0.045) if harsh else rnd.uniform(0.0, 0.015)
    im = im.transform((cw, ch), Image.AFFINE,
                      (1, shear, -shear * ch / 2, shear * 0.5, 1, -shear * cw / 4),
                      resample=Image.BICUBIC, fillcolor=(118, 100, 82))
    im = im.rotate(ang, resample=Image.BICUBIC, expand=False, fillcolor=(112, 95, 78))
    # a shadow across one corner, as from the photographer leaning over the sheet
    shade = Image.new('L', (cw, ch), 255)
    sg = ImageDraw.Draw(shade)
    sg.polygon([(0, 0), (cw * (0.55 if harsh else 0.3), 0), (0, ch * (0.6 if harsh else 0.4))],
               fill=255 - (55 if harsh else 26))
    shade = shade.filter(ImageFilter.GaussianBlur(90))
    im = Image.composite(Image.new('RGB', (cw, ch), (0, 0, 0)), im, shade.point(lambda v: 255 - v))
    # focus and sensor noise
    im = im.filter(ImageFilter.GaussianBlur(0.9 if harsh else 0.45))
    noise = Image.effect_noise((cw, ch), 3 if harsh else 2).convert('RGB')
    im = Image.blend(im, noise, 0.035)
    # the product's own stored size
    scale = 2400 / max(cw, ch)
    if scale < 1:
        im = im.resize((int(cw * scale), int(ch * scale)), Image.LANCZOS)
    return im


# -------------------------------------------------------------- manifest

def doc(id, kind, page_fn, text, material, **kw):
    return dict(id=id, kind=kind, render=page_fn, text=text, material=material, **kw)


INDEX_TEXT = 'INDEX\n' + '\n'.join(f'{a}  {b}' for a, b in INDEX_LEFT + INDEX_RIGHT)

DOCS = [
    doc('target-letter-01', 'letter', lambda s, h: page_letter(s, h, LETTER), LETTER, 'text'),
    doc('target-letter-02', 'letter', lambda s, h: page_letter(s, h, LETTER_BOILERPLATE),
        LETTER_BOILERPLATE, 'text', boilerplateOf='target-letter-01'),
    doc('target-deed-01', 'deed', page_deed, DEED, 'text'),
    doc('target-ledger-01', 'ledger', page_ledger, LEDGER_TEXT, 'text'),
    doc('target-title-01', 'title page', page_title, TITLE, 'text'),
    doc('target-index-01', 'index', page_index, INDEX_TEXT, 'text'),
    doc('target-minutes-01', 'minutes', page_minutes, MINUTES, 'text'),
    doc('target-pii-letter-01', 'letter', page_pii_letter, PII_LETTER, 'text',
        pii=['ssn', 'dob', 'confidential']),
    doc('target-pii-deed-01', 'memorandum', page_pii_deed, PII_DEED, 'text',
        pii=['acct', 'routing']),
    doc('target-pii-ledger-01', 'ledger', lambda s, h: page_ledger(s, h, pii=True),
        PII_LEDGER, 'text', pii=['routing', 'acct']),
    doc('target-graphic-01', 'drawing', page_graphic, '', 'graphic'),
    doc('target-graphic-02', 'drawing', lambda s, h: page_graphic(s, h, caption=True),
        CAPTION, 'graphic'),
    doc('target-blank-01', 'blank', page_blank, '', 'blank'),
]

CAPTURES = [
    ('a', False, 'mild: 0.05-0.5 deg, soft vignette, blur 0.45'),
    ('b', True, 'harsh: 0.5-1.3 deg, shadow, blur 0.9, noise'),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--force', action='store_true')
    args = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)

    pages = []
    for i, d in enumerate(DOCS):
        for suffix, harsh, note in CAPTURES:
            name = f"{d['id']}-{suffix}.jpg"
            path = os.path.join(OUT, name)
            rel = f'targets/{name}'
            if not (args.force or not os.path.exists(path)):
                continue
            seed = 1000 + i * 10 + (1 if harsh else 0)
            page = d['render'](seed, harsh)
            photo = photograph(page, seed + 5, harsh)
            photo.save(path, 'JPEG', quality=86 if not harsh else 80, optimize=True)
            print('rendered', rel)

    # the manifest records every page, rendered now or earlier
    for i, d in enumerate(DOCS):
        for suffix, harsh, note in CAPTURES:
            rel = f"targets/{d['id']}-{suffix}.jpg"
            path = os.path.join(HERE, rel)
            if not os.path.exists(path):
                continue
            pages.append({
                'pageId': f"{d['id']}-{suffix}",
                'docId': d['id'],
                'kind': d['kind'],
                'material': d['material'],
                'text': d['text'],
                'words': len(d['text'].split()),
                'pii': d.get('pii', []),
                'boilerplateOf': d.get('boilerplateOf'),
                'capture': note,
                'file': rel,
            })

    manifest = {
        'about': 'Rendered typed documents with exact transcripts, photographed the way a phone '
                 'would. Measures the reader and the metadata rules; the real camera bed in '
                 'manifest.json stays the authority for capture and colour.',
        'generator': 'testbed/targets.py',
        'size': [W, H],
        'pages': pages,
        'documents': len(DOCS),
        'captures': 2,
    }
    with open(MANIFEST, 'w') as fh:
        json.dump(manifest, fh, indent=1)
        fh.write('\n')
    print(f'{len(pages)} pages, {len(DOCS)} documents -> {MANIFEST}')
    for p in pages:
        print(f"  {p['pageId']:26s} {p['kind']:10s} {p['material']:8s} {p['words']:4d} words")


if __name__ == '__main__':
    main()
