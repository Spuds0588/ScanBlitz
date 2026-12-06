#!/usr/bin/env python3
"""Build the fake-camera clip the second machine replays, and the schedule that names it.

Chrome's `--use-file-for-fake-video-capture` takes one Y4M file, so the pages have to be a
film. Each page is held for `--hold` seconds, a dark lead-in runs first so the phone has time
to open the camera before page one appears, and `--fps` frames are written per second.

The frame is the size the app stores a page at, so nothing is downscaled: portrait pages are
1800x2400 (the 2400 px long edge) and a landscape page is letterboxed in the same frame,
which is what a phone held upright sees when the sheet is a card.

Usage:
  build-y4m.py --manifest testbed/realistic.json --out /tmp/sb-pages.y4m \
               --schedule /tmp/sb-pages.json --hold 3 --fps 1 --lead 5
"""
import argparse
import json
import os

from PIL import Image

W, H = 1800, 2400
TABLE = (38, 36, 34)


def frame_for(path):
    img = Image.open(path).convert('RGB')
    scale = min(W / img.width, H / img.height)
    page = img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)
    canvas = Image.new('RGB', (W, H), TABLE)
    canvas.paste(page, ((W - page.width) // 2, (H - page.height) // 2))
    return canvas


def yuv420(img):
    y, cb, cr = img.convert('YCbCr').split()
    return (y.tobytes(), cb.resize((W // 2, H // 2), Image.BOX).tobytes(),
            cr.resize((W // 2, H // 2), Image.BOX).tobytes())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--manifest', default='testbed/realistic.json')
    ap.add_argument('--out', required=True)
    ap.add_argument('--schedule', required=True)
    ap.add_argument('--hold', type=float, default=3.0)
    ap.add_argument('--fps', type=int, default=1)
    ap.add_argument('--lead', type=float, default=5.0)
    ap.add_argument('--only', default='')
    args = ap.parse_args()

    manifest = json.load(open(args.manifest))
    pages = manifest['pages']
    if args.only:
        wanted = set(args.only.split(','))
        pages = [p for p in pages if p['pageId'] in wanted]

    root = os.path.dirname(os.path.abspath(args.manifest))  # testbed/ — 'file' is relative to it
    schedule = []
    t = args.lead
    with open(args.out, 'wb') as out:
        out.write(f'YUV4MPEG2 W{W} H{H} F{args.fps}:1 Ip A1:1 C420jpeg\n'.encode())

        dark = Image.new('RGB', (W, H), TABLE)
        for _ in range(max(1, round(args.lead * args.fps))):
            out.write(b'FRAME\n')
            for plane in yuv420(dark):
                out.write(plane)
        lead_frames = max(1, round(args.lead * args.fps))

        for p in pages:
            img = frame_for(os.path.join(root, p['file']))
            planes = yuv420(img)
            frames = max(1, round(args.hold * args.fps))
            for _ in range(frames):
                out.write(b'FRAME\n')
                for plane in planes:
                    out.write(plane)
            schedule.append({
                'pageId': p['pageId'], 'docId': p['docId'], 'seq': p['seq'],
                'material': p['material'], 'text': p['text'], 'pii': p.get('pii', []),
                'kind': p.get('kind', ''), 'file': p['file'],
                'leadFrames': lead_frames, 'frames': frames, 'fps': args.fps,
                'startSec': t, 'endSec': t + frames / args.fps,
            })
            t += frames / args.fps

    json.dump({'video': os.path.basename(args.out), 'w': W, 'h': H, 'fps': args.fps,
               'leadSec': lead_frames / args.fps, 'pages': schedule},
              open(args.schedule, 'w'), indent=1)
    print(f'{args.out}: {len(schedule)} pages, {t:.0f}s, {os.path.getsize(args.out)/1e6:.0f} MB')


if __name__ == '__main__':
    main()
