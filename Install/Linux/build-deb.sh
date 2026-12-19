#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
VERSION="$(node -p "require('$ROOT_DIR/package.json').version")"
BUILD_DIR="$SCRIPT_DIR/dist/brave-music_${VERSION}_amd64"
OUTPUT_DEB="$SCRIPT_DIR/brave-music_${VERSION}_amd64.deb"
APP_DIR="$BUILD_DIR/opt/brave-music"

if [[ ! -x "$ROOT_DIR/node_modules/electron/dist/electron" ]]; then
  echo "CastLabs Electron runtime is missing. Run npm install before packaging." >&2
  exit 1
fi

echo "=== Building Brave Music Debian package ${VERSION} (Chromium + Widevine components) ==="
rm -rf "$SCRIPT_DIR/dist"
mkdir -p "$APP_DIR" "$BUILD_DIR/DEBIAN" "$BUILD_DIR/usr/bin" \
  "$BUILD_DIR/usr/share/applications" "$BUILD_DIR/usr/share/icons/hicolor/scalable/apps" \
  "$BUILD_DIR/usr/share/pixmaps"

cat > "$BUILD_DIR/DEBIAN/control" <<CONTROL
Package: brave-music
Version: ${VERSION}
Section: sound
Priority: optional
Architecture: amd64
Maintainer: Brave Music Team <support@bravemusic.org>
Depends: libgtk-3-0, libnss3, libgbm1, libxss1, libx11-xcb1, libxtst6, libatspi2.0-0, libdrm2, libasound2 | libasound2t64, libdbus-1-3, ca-certificates
Description: Brave Music desktop player
 Embedded Chromium browser for Spotify and YouTube Music, with protected playback,
 an in-app download control, and an offline audio library.
CONTROL

cp "$ROOT_DIR/main.js" "$ROOT_DIR/preload.js" "$ROOT_DIR/package.json" "$ROOT_DIR/LICENSE" "$APP_DIR/"
cp -a "$ROOT_DIR/src" "$APP_DIR/"
cp -a "$ROOT_DIR/backend" "$APP_DIR/"
cp -a "$ROOT_DIR/node_modules" "$APP_DIR/"
rm -rf "$APP_DIR/node_modules/electron"
cp -a "$ROOT_DIR/node_modules/electron/dist" "$APP_DIR/electron"
cp "$ROOT_DIR/run.sh" "$APP_DIR/run.sh"
chmod 755 "$APP_DIR/run.sh" "$APP_DIR/electron/electron"
chmod -R a+rX "$APP_DIR"
chmod -R u+w "$APP_DIR"

# Chromium requires its Linux setuid sandbox helper to be root-owned and 4755.
# --root-owner-group below assigns root ownership in the .deb archive.
SANDBOX_HELPER="$APP_DIR/electron/chrome-sandbox"
if [[ ! -f "$SANDBOX_HELPER" ]]; then
  echo "CastLabs Electron runtime is missing chrome-sandbox." >&2
  exit 1
fi
chmod 4755 "$SANDBOX_HELPER"

cat > "$BUILD_DIR/usr/bin/brave-music" <<'LAUNCHER'
#!/usr/bin/env bash
exec /opt/brave-music/run.sh "$@"
LAUNCHER
chmod 755 "$BUILD_DIR/usr/bin/brave-music"

cat > "$BUILD_DIR/usr/share/applications/brave-music.desktop" <<'DESKTOP'
[Desktop Entry]
Name=Brave Music
Comment=Spotify and YouTube Music with in-app downloads
Exec=/usr/bin/brave-music %U
Icon=brave-music
Terminal=false
Type=Application
Categories=AudioVideo;Audio;Player;
StartupWMClass=brave-music
StartupNotify=true
Keywords=Music;Spotify;YouTube Music;Download;
DESKTOP
chmod 644 "$BUILD_DIR/usr/share/applications/brave-music.desktop"
cp "$ROOT_DIR/src/assets/app-icon.png" "$BUILD_DIR/usr/share/pixmaps/brave-music.png"
cp "$ROOT_DIR/src/assets/app-icon.svg" "$BUILD_DIR/usr/share/icons/hicolor/scalable/apps/brave-music.svg"
chmod 644 "$BUILD_DIR/usr/share/pixmaps/brave-music.png" "$BUILD_DIR/usr/share/icons/hicolor/scalable/apps/brave-music.svg"

echo "Packaging Chromium runtime and app files..."
dpkg-deb -Zgzip -z1 --root-owner-group --build "$BUILD_DIR" "$OUTPUT_DEB"
echo "=== Created $OUTPUT_DEB ==="
ls -lh "$OUTPUT_DEB"
