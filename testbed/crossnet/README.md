# The second machine — a volunteer on another network

Everything else in `testbed/` runs one browser. Every PeerJS test before 2026-12-06 was two
tabs on the same laptop, which cannot say whether a party works between two networks — the only
case a scanning party is ever in. This folder is that second network: a GitHub Codespace, with a
real Chrome, running the app's own pages against the host on the laptop.

The box is `sb-crossnet-gvpg959j9j7cpgr4` (`gh codespace start -c …` to wake it; it is stopped
between runs so it does not bill). It is 2 vCPU / 8 GB, Ubuntu 24.04, on Azure, and it reaches the
signalling server, GitHub Pages and the CDNs — all measured below.

## What it measured (2026-12-06)

The host was the real `host.html` on this laptop, one session started through its own buttons,
folder shimmed onto OPFS by the harness (Chrome's own folder dialog cannot be driven). The phone
and the lender were the real `scan.html` and `lend.html` on the second machine's own clone, at
390×844, driven over CDP.

| What | Result |
| --- | --- |
| Phone → host, signalling | `peer open` → `channel to host open` in **1.20 s** |
| ICE | `checking` → `connected` in **48 ms**, candidates `host`, `srflx`, no candidate errors |
| Phone welcomed | `You are Volunteer-02. The host is ready.` |
| A page across networks | captured **22,638 bytes**, acked **1.17 s** after capture (`savedAt` − `capturedAt`) |
| What landed on the laptop | `images/Doc-0002/p0001_71aaaedcde9c.jpg`, `archive.jsonl` line, `viewer.html`, `persons.json`, `archive-data.js` |
| The same frame twice | `host already had that page … repeats 71aaaedcde9c` — the SHA-256 match works across networks |
| Lending | lender from the other network connected, downloaded the reader from the CDN, **read 4 pages in 2.87 s** (0.72 s a page) |
| The lender's text on the host | `ocrStatus: done`, `ocrConf` 40 and 62, host log `ocr job dispatched 985cd1f41d94-859a62c9 -> Volunteer-01` |
| Console errors, host and phone | none |

**The conclusion that matters: STUN-only is enough between these two networks.** No TURN, no
relay, the privacy invariant of §2.1 held on a real second network, and a page travelled
laptop ← other-network browser with an ack.

## What it found

- **Mapping ports are not a diagnosis.** Probing STUN from both networks returned a different
  mapped port per server *and* per repeat against the same server (`stun.l.google.com` gave
  :59037 then :55107 from the laptop), the signature people read as a symmetric NAT — yet the
  direct connection still worked. Do not conclude "we need TURN" from a changing mapped port;
  it is a guess, not a measurement. This pair met anyway.
- **The host is one per browser.** A second tab logs `second tab refused; this browser is
  already working` and never boots. Any harness must close other pages first, or it silently
  tests nothing (this cost one run here).
- **A lender only gets work if the host is behind.** With host reading on and pages arriving
  before the lender's reader was ready, the host read everything itself and the lender read 0
  pages — three runs in a row. What made it dispatch was: start the session, connect the
  lender, **wait for its `text reader ready`**, and only then send pages. That ordering is the
  case a lend exists for.
- **`ocrEnabled` is fixed at session start.** A session started with reading off marks every
  page `ocrStatus: 'off'`; those pages never enter a queue at all, so a lender has nothing to
  read and no screen says why. Ticking the box before `Start session` is the only way to change
  it, and resuming a collection brings the old value back.
- **`unhandled message pong`** is logged at debug for every heartbeat from every link — one per
  station every 5 s, forever. Noise in the debug drawer, and it hides the lines that matter.
- **The fake camera cannot judge accuracy.** Its frames are a moving, textureless pattern
  (ink 0.99, colour 0.99, edges 0.003), so `refineMaterial` calls them `blank` — correctly by
  its own rule ("nothing sharp and nothing read"). The plumbing is real; the OCR numbers from
  this box are junk (`J -\n. po`, confidence 35–62) and no threshold may be tuned on them.

## How to run it again

On the second machine, once per box:

```bash
bash testbed/crossnet/provision.sh      # Chrome for Testing + its libraries, no root
git clone https://github.com/Spuds0588/ScanBlitz.git ~/sb
```

On the laptop, each run:

```bash
python3 testbed/crossnet/nostore.py "$PWD" 8156 &
google-chrome --user-data-dir=/tmp/sb-chrome --remote-debugging-port=9224 \
  --no-first-run --use-fake-device-for-media-stream --use-fake-ui-for-media-stream \
  --autoplay-policy=no-user-gesture-required about:blank &
cd testbed/crossnet && node --experimental-websocket host.mjs 9224 http://127.0.0.1:8156/host.html
```

On the second machine, each run (after `gh codespace ssh -c sb-crossnet-gvpg959j9j7cpgr4`):

```bash
cd ~/sb && python3 /tmp/nostore.py "$PWD" 8158 &
LD_LIBRARY_PATH=$HOME/tools/libs/root/usr/lib/x86_64-linux-gnu:$HOME/tools/libs/root/lib/x86_64-linux-gnu \
  ~/tools/chrome-linux64/chrome --headless=new --user-data-dir=/tmp/sb-cp \
  --remote-debugging-port=9222 --disable-dev-shm-usage --no-first-run \
  --use-fake-device-for-media-stream --use-fake-ui-for-media-stream \
  --autoplay-policy=no-user-gesture-required about:blank &
```

Then copy `phone.mjs` / `lendtest.mjs` over and run them against the code `host.mjs` printed:

```bash
node phone.mjs <CODE> connect      # connection + ICE, prints one JSON line
node phone.mjs <CODE> capture      # a page, and the host's ack
SCAN_MS=120000 node lendtest.mjs <CODE> http://localhost:8158   # a lender reading pages
```

`cdp.mjs` is a dependency-free CDP client (Node 20 needs `--experimental-websocket`; Node 22+
does not). `host.mjs` drives the host's own buttons and prints the join code; `hoststate.mjs` in
the same folder reads the host's pages, folder and `archive.jsonl` back out; `workers.mjs` and
`pages.mjs` read the host's station pool and reading state. `nostore.py` is the no-store server
the app needs (§8).

## What it cannot tell you

- **Not a phone.** It is a desktop Chrome with a fake camera. Real iOS Safari, a real Android
  Chrome, a real camera and its autofocus are still untested — the one item in `TODO.md` that has
  never been checked.
- **Not cellular.** This pair is a home network and a cloud VM. A phone on cellular sits behind
  CGNAT, which this box does not prove anything about.
- **Not accuracy.** The fake camera has no text. To measure OCR across networks, the fake
  camera needs a real page: Chrome takes `--use-file-for-fake-video-capture=<file>.y4m`, and one
  can be built from `testbed/images` — that is the next step, not something this round did.
