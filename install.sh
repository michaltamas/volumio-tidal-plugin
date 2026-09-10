#!/bin/sh
set -e
echo "Installing Tidal plugin"

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "ffmpeg not found, installing"
  sudo apt-get update
  sudo apt-get install -y --no-install-recommends ffmpeg
fi

# Volumio runs this as root via "sudo -S sh install.sh"; scripts/deploy.sh runs it as user volumio.
CACHE_DIR=/data/tidal-cache
mkdir -p "$CACHE_DIR"
chown volumio:volumio "$CACHE_DIR" 2>/dev/null || true

# required to end the plugin install
echo "plugininstallend"
