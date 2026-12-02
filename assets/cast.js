/* ScanBlitz — cast.js
   The host dashboard on a big screen: the join code, the QR, what has been saved,
   the leaderboard and the last few pages.

   It is not a second connection to the phones. The Host window sends a small
   snapshot (`castSnapshot()` in host.js) over a same-origin BroadcastChannel once a
   second while this window is open; nothing here reads the folder, so a cast screen
   can never hold a page or a write back. No images are carried — a page is its
   document id and sequence, which is what reads across a room.

   Off until someone presses **Cast**: without a host this screen only says what to do.
*/

const $ = (sel) => document.querySelector(sel);

const CHANNEL = 'scanblitz-cast';
const SILENT_MS = 6000;

let channel = null;
try {
  if (typeof BroadcastChannel === 'function') channel = new BroadcastChannel(CHANNEL);
} catch { channel = null; }

let lastAt = 0;
let url = '';
let timer = null;

function say(text) {
  const el = $('#cast-status');
  if (el && el.textContent !== text) el.textContent = text;
  $('#cast-gone').hidden = !!lastAt;
}

function text(sel, value) {
  const el = $(sel);
  if (!el) return;
  const v = String(value);
  if (el.textContent !== v) el.textContent = v;
}

function paintQr(href) {
  const box = $('#cast-qr');
  if (!box) return;
  text('#cast-link', href);
  if (!href || href === url) return;
  url = href;
  box.textContent = '';
  const lib = window.qrcode;
  if (typeof lib !== 'function') return;
  try {
    const qr = lib(0, 'M');
    qr.addData(href);
    qr.make();
    box.innerHTML = qr.createSvgTag({ cellSize: 8, margin: 1 });
  } catch {
    /* the link underneath is the fallback, not a blank screen */
    box.textContent = href;
  }
}

function paint(snap) {
  lastAt = Date.now();
  say(snap.active ? 'Scanning' : 'Setup');

  text('#cast-code', snap.code || '———');
  paintQr(snap.url || '');

  text('#cast-pages', snap.saved || 0);
  text('#cast-docs', snap.docs || 0);
  text('#cast-vols', (snap.volunteers || []).length);
  text('#cast-to-review', (snap.repeats || 0) + (snap.candidates || 0) + (snap.citations || 0));

  const board = $('#cast-board');
  const people = snap.volunteers || [];
  if (board) {
    const frag = document.createDocumentFragment();
    for (const p of people) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = p.name || 'Volunteer';
      const n = document.createElement('span');
      n.className = 'n num';
      n.textContent = String(p.pages || 0);
      li.append(name, n);
      frag.append(li);
    }
    board.replaceChildren(frag);
  }
  const emptyBoard = $('#cast-board-empty');
  if (emptyBoard) emptyBoard.hidden = people.length > 0;

  const tiles = $('#cast-tiles');
  const recent = snap.recent || [];
  if (tiles) {
    const frag = document.createDocumentFragment();
    for (const p of recent) {
      const tile = document.createElement('div');
      tile.className = 'cast-tile';
      const doc = document.createElement('b');
      doc.textContent = p.docId || '';
      const seq = document.createElement('span');
      seq.textContent = `page ${String(p.seq || 0).padStart(4, '0')}`;
      tile.append(doc, seq);
      frag.append(tile);
    }
    tiles.replaceChildren(frag);
  }
  const emptyTiles = $('#cast-tiles-empty');
  if (emptyTiles) emptyTiles.hidden = recent.length > 0;
}

function hello() {
  if (!channel) return;
  try { channel.postMessage({ t: 'hello' }); } catch { /* host will come */ }
}

/* One snapshot, from either route: an object over BroadcastChannel, or a JSON string over a
   Presentation connection. */
function takeMessage(data) {
  if (!data) return;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { return; }
  }
  if (data.t === 'snapshot') paint(data);
}

if (channel) channel.addEventListener('message', (e) => takeMessage(e.data));

/* A presentation display runs this page on the *other* device — a TV, a second machine — where
   BroadcastChannel cannot reach the host. The host sends the same snapshot as JSON down the
   Presentation connection, so a cast screen is fed by this and a popup window by the channel. */
let connection = null;
function hookConnection(conn) {
  if (!conn || connection === conn) return;
  connection = conn;
  conn.addEventListener('message', (e) => takeMessage(e.data));
  conn.addEventListener('close', () => { if (connection === conn) connection = null; });
}

const receiver = navigator.presentation && navigator.presentation.receiver;
if (receiver) {
  receiver.connectionList.then((list) => {
    for (const c of list.connections) hookConnection(c);
    list.onconnectionavailable = (e) => hookConnection(e.connection);
  }).catch(() => { /* not a receiver after all; the channel is the way in */ });
}
hello();
/* Ask again until the host answers: a cast window can be opened before the session. The
   `hello` is for the popup window; a presentation display is pushed to every second anyway. */
timer = setInterval(() => {
  if (Date.now() - lastAt > SILENT_MS) {
    say('Waiting for the host…');
    hello();
  }
}, 2000);

$('#cast-full')?.addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen().catch(() => {});
});

say('Waiting for the host…');
