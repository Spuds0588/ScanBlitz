#!/usr/bin/env bash
# Runs on the *second machine* (a GitHub Codespace), never on the laptop.
#
# Nothing here needs root. The Codespace image has no browser, so Chrome for Testing is
# downloaded into ~/tools, and the shared libraries it asks for are downloaded as packages
# and unpacked beside it into ~/tools/libs. `apt-get download` and `dpkg -x` write only
# into the home directory; `apt-get update` is pointed at its own lists for the same reason.
#
# Idempotent: run it once per fresh box, then `chrome-run.sh` after every restart.
set -u

mkdir -p "$HOME/tools/libs" "$HOME/tools/libs/root"
cd "$HOME/tools"

J=$(curl -s https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions-with-downloads.json)
U=$(printf '%s' "$J" | python3 -c 'import json,sys; d=json.load(sys.stdin)["channels"]["Stable"]; print([x["url"] for x in d["downloads"]["chrome"] if x["platform"]=="linux64"][0])')
V=$(printf '%s' "$J" | python3 -c 'import json,sys; print(json.load(sys.stdin)["channels"]["Stable"]["version"])')
if [ ! -x "$HOME/tools/chrome-linux64/chrome" ]; then
  curl -sL -o chrome.zip "$U" && unzip -qo chrome.zip
fi
echo "chrome $V"

AOPT="-o Dir::State::lists=/tmp/aptl -o Dir::Cache=/tmp/aptc -o APT::Get::List-Cleanup=0"
mkdir -p /tmp/aptl/partial /tmp/aptc
apt-get $AOPT update -qq >/dev/null 2>&1 || true

cd "$HOME/tools/libs"
PKGS="libatk1.0-0t64 libatk-bridge2.0-0t64 libcups2t64 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libpango-1.0-0 libpangoft2-1.0-0 libcairo2 libasound2t64 libnss3 libnspr4 libx11-6 libx11-xcb1 libxcb1 libxcb-dri3-0 libxcb-present0 libxcb-sync1 libxcb-xfixes0 libxshmfence1 libxrender1 libxext6 libxau6 libxdmcp6 libbsd0 libmd0 libwayland-client0 libexpat1 libffi8 libglib2.0-0t64 libpcre2-8-0 libselinux1 libsystemd0 liblz4-1 liblzma5 libzstd1 libgraphite2-3 libharfbuzz0b libfreetype6 libfontconfig1 libpixman-1-0 libpng16-16 libbrotli1 libegl1 libglvnd0 libglx0 libxcb-shm0 libxcb-render0 libxcb-glx0 libdbus-1-3 libapparmor1 libcap2 libgcrypt20 libgpg-error0 liblzo2-2 libgcc-s1 libstdc++6 libxi6 libxtst6 libgl1 libopengl0 libxcb-randr0 libxcb-image0 libxcb-keysyms1 libxcb-util1 libxcb-icccm4 libxcb-shape0 libatspi2.0-0t64 libavahi-common3 libavahi-client3"
for p in $PKGS; do apt-get $AOPT download "$p" >/dev/null 2>&1 || true; done
for d in ./*.deb; do dpkg -x "$d" root >/dev/null 2>&1; done

# Whatever the binary still asks for is resolved from Ubuntu's Contents index rather than
# guessed: the library's own name can differ from its package's.
LDP="$HOME/tools/libs/root/usr/lib/x86_64-linux-gnu:$HOME/tools/libs/root/lib/x86_64-linux-gnu"
CH="$HOME/tools/chrome-linux64/chrome"
for i in $(seq 1 12); do
  out=$(LD_LIBRARY_PATH=$LDP "$CH" --version 2>&1 | head -1)
  echo "try $i: $out"
  miss=$(printf '%s' "$out" | sed -n 's/.*error while loading shared libraries: \([^:]*\):.*/\1/p')
  [ -z "$miss" ] && break
  [ -f /tmp/contents.txt ] || curl -sL http://archive.ubuntu.com/ubuntu/dists/noble/Contents-amd64.gz | gunzip > /tmp/contents.txt
  base=$(basename "$miss")
  pkgs=$(grep -F "usr/lib/x86_64-linux-gnu/$base" /tmp/contents.txt | awk '{print $2}' | sed 's|.*/||; s/_.*//' | sort -u | head -2)
  [ -z "$pkgs" ] && { echo "no package provides $base"; break; }
  for p in $pkgs; do apt-get $AOPT download "$p" >/dev/null 2>&1 || true; done
  for d in ./*.deb; do dpkg -x "$d" root >/dev/null 2>&1; done
done
