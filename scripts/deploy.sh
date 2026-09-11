#!/bin/bash
# Deploy the plugin folder to the Volumio device and restart Volumio.
# Usage: scripts/deploy.sh            (TIDAL_HOST=volumio@volumio.local by default)
#        scripts/deploy.sh --smoke    (also run scripts/smoke.js on the device after restart)
set -euo pipefail
HOST="${TIDAL_HOST:-volumio@volumio.local}"
SRC="$(cd "$(dirname "$0")/.." && pwd)"
DEST=/data/plugins/music_service/tidal
SSH="ssh -o BatchMode=yes $HOST"

echo "==> rsync $SRC -> $HOST:$DEST"
$SSH "mkdir -p $DEST"
rsync -a --delete --exclude node_modules --exclude test --exclude scripts --exclude .gitignore "$SRC/" "$HOST:$DEST/"

echo "==> npm install on device"
$SSH "cd $DEST && npm install --omit=dev --no-audit --no-fund 2>&1 | tail -1"

echo "==> install.sh (ffmpeg check, cache dir)"
$SSH "sh $DEST/install.sh | tail -1"

echo "==> register plugin in /data/configuration/plugins.json"
$SSH "node -e '
const fs = require(\"fs\");
const f = \"/data/configuration/plugins.json\";
const p = JSON.parse(fs.readFileSync(f, \"utf8\"));
p.music_service = p.music_service || {};
if (!p.music_service.tidal) {
  p.music_service.tidal = { enabled: { type: \"boolean\", value: true }, status: { type: \"string\", value: \"STARTED\" } };
  fs.writeFileSync(f, JSON.stringify(p, null, \"\\t\"));
  console.log(\"registered tidal\");
} else {
  console.log(\"tidal already registered\");
}'"

echo "==> volumio vrestart"
$SSH "volumio vrestart" >/dev/null
sleep 12
$SSH "sudo journalctl -u volumio --since '30 sec ago' --no-pager | grep -i 'tidal' | tail -15 || true"

if [ "${1:-}" = "--smoke" ]; then
  echo "==> smoke test"
  scp -q "$SRC/scripts/smoke.js" "$HOST:/tmp/tidal-smoke.js"
  $SSH "node /tmp/tidal-smoke.js"
fi
