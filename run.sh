#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

export PATH="$DIR/backend/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
export LD_LIBRARY_PATH="$DIR/backend/bin:${LD_LIBRARY_PATH:-}"
export NO_AT_BRIDGE="${NO_AT_BRIDGE:-1}"

if [[ -x "$DIR/electron/electron" ]]; then
  ELECTRON_BIN="$DIR/electron/electron"
elif [[ -x "$DIR/node_modules/electron/dist/electron" ]]; then
  ELECTRON_BIN="$DIR/node_modules/electron/dist/electron"
else
  echo "Brave Music Chromium runtime is missing. Rebuild or reinstall the Debian package." >&2
  exit 1
fi

exec "$ELECTRON_BIN" "$DIR/main.js" "$@"
