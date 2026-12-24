#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

# Launching from Electron-based terminals sets ELECTRON_RUN_AS_NODE=1 and CHROME_DESKTOP
unset ELECTRON_RUN_AS_NODE
unset CHROME_DESKTOP
unset GIO_LAUNCHED_DESKTOP_FILE
unset GIO_LAUNCHED_DESKTOP_FILE_PID

export PATH="$DIR/backend/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
export LD_LIBRARY_PATH="$DIR/backend/bin:${LD_LIBRARY_PATH:-}"
export NO_AT_BRIDGE="${NO_AT_BRIDGE:-1}"

if [[ -x "$DIR/electron/brave-music" ]]; then
  ELECTRON_BIN="$DIR/electron/brave-music"
elif [[ -x "$DIR/electron/electron" ]]; then
  ELECTRON_BIN="$DIR/electron/electron"
elif [[ -x "$DIR/node_modules/electron/dist/electron" ]]; then
  ELECTRON_BIN="$DIR/node_modules/electron/dist/electron"
else
  echo "Brave Music Chromium runtime is missing. Rebuild or reinstall the package." >&2
  exit 1
fi

exec "$ELECTRON_BIN" "$DIR/main.js" --class=brave-music "$@"
