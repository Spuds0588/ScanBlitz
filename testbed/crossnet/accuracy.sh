#!/usr/bin/env bash
# The accuracy lane, end to end, in one command.
#
#   bash testbed/crossnet/accuracy.sh                     # every capture profile
#   bash testbed/crossnet/accuracy.sh <clip.y4m> <schedule.json>   # one clip
#
# The host is the real host.html on this laptop. The phone and the lender are the real
# scan.html and lend.html on a second machine (a Codespace) on another network, whose fake
# camera replays the clip — built from real testbed pages by build-y4m.py. The phone captures
# one page per page window, the host saves and reads it, exports the end documents, and
# accuracy-host.mjs scores every stage against the schedule. The Codespace is stopped again at
# the end.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CS="sb-crossnet-gvpg959j9j7cpgr4"
# The documented command, no arguments: every capture profile of the same 14
# ground-truth pages, one after the other, each its own clip and its own table.
if [ $# -eq 0 ]; then
  cd "$ROOT" || exit 1
  ok=0
  for MANIFEST in testbed/realistic.json testbed/realistic-desk.json; do
    base=$(basename "$MANIFEST" .json)
    printf '\n######## profile %s ########\n' "$base"
    python3 testbed/crossnet/build-y4m.py --manifest "$MANIFEST" --out "/tmp/sb-$base.y4m" \
      --schedule "/tmp/sb-$base.json" --hold 5 --fps 1 --lead 4 || ok=1
    bash "$0" "/tmp/sb-$base.y4m" "/tmp/sb-$base.json" || ok=1
  done
  exit $ok
fi
Y4M="${1:?usage: accuracy.sh [<clip.y4m> <schedule.json>]}"
SCHED="${2:?usage: accuracy.sh [<clip.y4m> <schedule.json>]}"
LPORT=8156
LCDP=9224
PROFILE=/tmp/sb-crossnet-host-$$
OUT="$(dirname "$SCHED")"
HOSTCODE=""
# The status this script returns must be the verdict it prints. Every stage below that can
# fail records it here; nothing else about the run depends on this variable.
fail=0

banner() { printf '\n=== %s ===\n' "$*"; }

cleanup() {
  banner "cleanup"
  [ -n "${HOST_CHROME:-}" ] && kill "$HOST_CHROME" 2>/dev/null
  [ -n "${SERVER:-}" ] && kill "$SERVER" 2>/dev/null
  if [ -z "${SB_KEEP:-}" ]; then
    gh api -X POST "/user/codespaces/$CS/stop" >/dev/null 2>&1 && echo "codespace stopped"
  else
    echo "codespace left running (SB_KEEP)"
  fi
}
trap cleanup EXIT

banner "second machine"
state=$(gh api "/user/codespaces/$CS" --jq .state 2>/dev/null)
echo "state: $state"
if [ "$state" = "ShuttingDown" ]; then
  for _ in $(seq 1 20); do
    state=$(gh api "/user/codespaces/$CS" --jq .state 2>/dev/null)
    [ "$state" = "Shutdown" ] && break
    sleep 5
  done
fi
if [ "$state" != "Available" ]; then
  # `gh codespace start` is not a command in this gh, and the box has to be woken through
  # the API; a stopped box answers nothing, so this is not optional.
  gh api -X POST "/user/codespaces/$CS/start" >/dev/null 2>&1
  for _ in $(seq 1 60); do
    state=$(gh api "/user/codespaces/$CS" --jq .state 2>/dev/null)
    [ "$state" = "Available" ] && break
    sleep 10
  done
  echo "state: $state"
fi
[ "$state" = "Available" ] || { echo "the second machine did not come up"; exit 1; }

banner "clip"
ls -l "$Y4M" "$SCHED"
# `gh codespace cp` mangles the destination through scp quoting, so the clip goes over
# ssh's stdin instead: one stream, no quoting, and the bytes are checked below.
gh codespace ssh -c "$CS" -- 'cat > /tmp/sb-pages.y4m' < "$Y4M"
gh codespace ssh -c "$CS" -- 'cat > /tmp/sb-pages.json' < "$SCHED"
gh codespace ssh -c "$CS" -- 'ls -l /tmp/sb-pages.y4m /tmp/sb-pages.json' < /dev/null

banner "the laptop"
cd "$ROOT" || exit 1
# A host from an earlier run still holds its peer id and its folder, and a second Chrome
# with the same profile never opens its devtools port — the run then silently talks to the
# old host. Both are stopped by pid, and the profile is this run's own.
for p in $(pgrep -f "debugging-port=$LCDP" 2>/dev/null); do
  [ "$p" != "$$" ] && kill "$p" 2>/dev/null
done
for p in $(pgrep -f "harness/nosto""re.py" 2>/dev/null); do kill "$p" 2>/dev/null; done
sleep 1
rm -rf "$PROFILE"
python3 testbed/crossnet/nostore.py "$ROOT" "$LPORT" >/tmp/sb-nostore.log 2>&1 &
SERVER=$!
google-chrome --user-data-dir="$PROFILE" --remote-debugging-port="$LCDP" \
  --no-first-run --no-default-browser-check --disable-background-networking \
  --use-fake-device-for-media-stream --use-fake-ui-for-media-stream \
  --autoplay-policy=no-user-gesture-required about:blank >/tmp/sb-host-chrome.log 2>&1 &
HOST_CHROME=$!
for _ in $(seq 1 30); do
  curl -s -o /dev/null "http://127.0.0.1:$LCDP/json/version" && break
  sleep 1
done
for _ in $(seq 1 30); do
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$LPORT/host.html")
  [ "$code" = "200" ] && break
  sleep 1
done
echo "app:$code"

SB_FOLDER="sb-acc-$(date +%s)" SB_TITLE="Accuracy lane" \
  node --experimental-websocket testbed/crossnet/host.mjs "$LCDP" \
  "http://127.0.0.1:$LPORT/host.html" | tee "$OUT/host.json" >/dev/null
HOSTCODE=$(python3 -c "import json;print(json.load(open('$OUT/host.json')).get('code',''))" 2>/dev/null)
echo "join code: $HOSTCODE"
[ -n "$HOSTCODE" ] || { echo "the host did not start"; exit 1; }

banner "the second machine's pages"
# The harness runs from the laptop's copies, not from the clone: the clone is the app, and
# these scripts are edited here between runs. A Codespace that was just started has no
# `/tmp/harness` (its /tmp is not the same disk the last run used), and `cat >` into a
# missing directory uploads nothing — the phone then cannot find its own module.
gh codespace ssh -c "$CS" -- 'mkdir -p /tmp/harness' < /dev/null
for f in cdp.mjs accuracy-phone.mjs phone.mjs lendtest.mjs; do
  gh codespace ssh -c "$CS" -- "cat > /tmp/harness/$f" < "testbed/crossnet/$f"
done
gh codespace ssh -c "$CS" -- 'cat > /tmp/harness/nostore.py' < testbed/crossnet/nostore.py

# Everything is stopped by recorded pid, never by a pattern: `pkill -f` matches this very
# command line, and it killed its own shell (exit 255) the first time this was run.
gh codespace ssh -c "$CS" -- 'set -e
  cd ~/sb && git fetch -q origin main && git reset -q --hard origin/main
  mkdir -p /tmp/harness
  [ -f /tmp/sb-ns.pid ] && kill "$(cat /tmp/sb-ns.pid)" 2>/dev/null || true
  [ -f /tmp/sb-cp.pid ] && kill "$(cat /tmp/sb-cp.pid)" 2>/dev/null || true
  sleep 1
  nohup python3 /tmp/harness/nostore.py "$PWD" 8158 >/tmp/ns.log 2>&1 &
  echo $! > /tmp/sb-ns.pid
  for i in $(seq 1 20); do curl -sf -o /dev/null http://127.0.0.1:8158/scan.html && break; sleep 0.5; done
  curl -s -o /dev/null -w "app:%{http_code}\n" http://127.0.0.1:8158/scan.html
  rm -rf /tmp/sb-cp-acc
  nohup env LD_LIBRARY_PATH=$HOME/tools/libs/root/usr/lib/x86_64-linux-gnu:$HOME/tools/libs/root/lib/x86_64-linux-gnu \
    $HOME/tools/chrome-linux64/chrome --headless=new --user-data-dir=/tmp/sb-cp-acc \
    --remote-debugging-port=9222 --disable-dev-shm-usage --no-first-run \
    --use-fake-device-for-media-stream --use-fake-ui-for-media-stream \
    --use-file-for-fake-video-capture=/tmp/sb-pages.y4m \
    --autoplay-policy=no-user-gesture-required about:blank >/tmp/cp-chrome.log 2>&1 &
  echo $! > /tmp/sb-cp.pid
  for i in $(seq 1 30); do curl -sf -o /dev/null http://127.0.0.1:9222/json/version && break; sleep 1; done
  curl -s -o /dev/null -w "cdp:%{http_code}\n" http://127.0.0.1:9222/json/version' < /dev/null

gh codespace ssh -c "$CS" -- "cd ~/sb && node /tmp/harness/accuracy-phone.mjs '$HOSTCODE' /tmp/sb-pages.json http://localhost:8158" \
  < /dev/null > "$OUT/phone.json" 2>"$OUT/phone.err"
phone_status=$?
echo "phone exit: $phone_status ; $(wc -c <"$OUT/phone.json") bytes"
if [ "$phone_status" -ne 0 ]; then fail=1; tail -20 "$OUT/phone.err"; fi

banner "scoring on the laptop"
SB_PHONE="$OUT/phone.json" node --experimental-websocket testbed/crossnet/accuracy-host.mjs "$LCDP" "$SCHED" \
  > "$OUT/host-accuracy.json" 2>"$OUT/host-accuracy.err"
score_status=$?
echo "score exit: $score_status"
[ "$score_status" -eq 0 ] || fail=1

banner "result"
python3 - "$OUT" <<'PY'
import json, sys, os
out = sys.argv[1]
try:
    acc = json.load(open(os.path.join(out, 'host-accuracy.json')))
except Exception as e:
    print('no scores:', e)
    print(open(os.path.join(out, 'host-accuracy.err')).read()[-2000:])
    raise SystemExit(1)
ov = acc['overall']
# The same facts this block prints are the verdict. Nothing here is a new threshold: every
# reason below is a line that would otherwise be printed red.
bad = []
for k in ('savingPages', 'savingOrig', 'jsonl', 'viewerData', 'pii', 'material',
          'documents', 'csvOverall', 'csvByDoc'):
    v = str(ov.get(k, '0/0'))
    a, _, b = v.partition('/')
    if a != b:
        bad.append(f'{k} {v}')
if ov.get('below95'):
    bad.append('below 95%: ' + ', '.join(ov['below95']))
if ov.get('unsavedCaptures'):
    bad.append(f"unsaved captures {len(ov['unsavedCaptures'])}")
for r in acc['rows']:
    if r.get('missing'):
        bad.append(f"{r['pageId']} missing")
    elif not (r['pageOk'] and r['origOk'] and r['jsonlOk']):
        bad.append(f"{r['pageId']} file/sha/jsonl")
verdict = 0 if not bad else 1
print(f"pages {ov['pages']}")
print(f"OCR characters {ov['ocrChars']*100:.2f}%   bag F1 {ov['ocrBag']*100:.2f}%   round-trip {ov['roundTripChars']*100:.2f}%")
print(f"metadata material {ov['material']}   PII {ov['pii']}   documents {ov['documents']}")
print(f"saving page {ov['savingPages']}   frame kept {ov['savingOrig']}   JSONL {ov['jsonl']}")
if ov['below95']:
    print('below 95%:', ', '.join(ov['below95']))
print(f"end documents: {acc['endDoc']['csv']} rows={acc['endDoc']['csvRows']} jsonl={acc['endDoc']['jsonlLines']} viewer={acc['endDoc']['viewerBytes']}B pdfs={len(acc['endDoc']['pdfs'])}")
print('\npage      conf  chars    bag     material  file sha jsonl  text')
for r in acc['rows']:
    if r.get('missing'):
        print(f"{r['pageId']:<28} MISSING")
        continue
    print(f"{r['pageId']:<28} {str(r['conf']):>4}  {r['chars']*100:6.2f}  {r['bag']*100:6.2f}  "
          f"{str(r['material']):<8} {'ok' if r['pageOk'] else 'no':<4} {'ok' if r['origOk'] else 'no':<3} "
          f"{'ok' if r['jsonlOk'] else 'no':<5} {r['text'][:40]!r}")
print()
print('verdict: ' + ('all checks passed' if not bad else 'FAILED -- ' + '; '.join(bad)))
raise SystemExit(verdict)
PY
verdict_status=$?
[ "$verdict_status" -eq 0 ] || fail=1

banner "done"
if [ "$fail" -eq 0 ]; then
  echo "exit status: 0, as the verdict says"
else
  echo "exit status: non-zero, as the verdict says"
fi
exit "$fail"
