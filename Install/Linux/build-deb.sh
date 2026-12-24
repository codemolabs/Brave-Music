#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
VERSION="$(node -p "require('$ROOT_DIR/package.json').version")"
BUILD_DIR="$SCRIPT_DIR/dist/brave-music_${VERSION}_amd64"
OUTPUT_DEB="$SCRIPT_DIR/brave-music_${VERSION}_amd64.deb"
APP_DIR="$BUILD_DIR/opt/brave-music"

cleanup() {
  rm -rf "$BUILD_DIR"
  rmdir "$SCRIPT_DIR/dist" 2>/dev/null || true
}
trap cleanup EXIT

if [[ ! -x "$ROOT_DIR/node_modules/electron/dist/electron" ]]; then
  echo "CastLabs Chromium runtime is missing. Run npm install before packaging." >&2
  exit 1
fi

echo "=== Building Brave Music Rust Core & Shields Engine + Debian Package v${VERSION} ==="
(cd "$ROOT_DIR/backend/bin" && sha256sum -c CHECKSUMS.sha256)
(cd "$ROOT_DIR/backend/shields" && sha256sum -c CHECKSUMS.sha256)
cargo test --manifest-path "$ROOT_DIR/crates/brave-music-core/Cargo.toml"
cargo test --manifest-path "$ROOT_DIR/crates/brave-shields-native/Cargo.toml"
cargo build --release --manifest-path "$ROOT_DIR/crates/brave-music-core/Cargo.toml" --bin brave-music-engine
cargo build --release --manifest-path "$ROOT_DIR/crates/brave-shields-native/Cargo.toml"
cp "$ROOT_DIR/crates/brave-music-core/target/release/brave-music-engine" "$ROOT_DIR/backend/bin/brave-music-engine"
chmod 755 "$ROOT_DIR/backend/bin/brave-music-engine"

rm -rf "$BUILD_DIR"
mkdir -p "$APP_DIR" "$BUILD_DIR/DEBIAN" "$BUILD_DIR/usr/bin" \
  "$BUILD_DIR/usr/share/applications" "$BUILD_DIR/usr/share/icons/hicolor/scalable/apps" \
  "$BUILD_DIR/usr/share/pixmaps"

PKG_INSTALLED_SIZE="$(du -sk "$ROOT_DIR/backend" "$ROOT_DIR/src" "$ROOT_DIR/node_modules/electron/dist" 2>/dev/null | awk '{sum+=$1} END {print sum+32000}')"

cat > "$BUILD_DIR/DEBIAN/control" <<CONTROL
Package: brave-music
Version: ${VERSION}
Section: sound
Priority: optional
Architecture: amd64
Installed-Size: ${PKG_INSTALLED_SIZE}
Homepage: https://github.com/codemolabs/Brave-Music
Maintainer: Codemo Open Source Labs <cosl@codemoteams.org>
Depends: libgtk-3-0, libnss3, libgbm1, libxss1, libx11-xcb1, libxtst6, libatspi2.0-0, libdrm2, libasound2 | libasound2t64, libdbus-1-3, ca-certificates
Description: Brave Music desktop player
 Native Chromium + Widevine runtime paired with compiled Rust library engine
 for Spotify Original Web Player, YouTube Music video & audio, Download Float,
 and offline library management.
CONTROL

cat > "$BUILD_DIR/DEBIAN/postinst" <<'POSTINST'
#!/usr/bin/env bash
set -e
rm -f /opt/brave-music/brave-music-linux-preview
rm -f /usr/share/applications/brave-music-preview.desktop
rm -f /usr/share/applications/*Preview*.desktop
if command -v apparmor_parser >/dev/null 2>&1 && [[ -d /etc/apparmor.d ]]; then
  AA_ABI="4.0"
  if [[ -f /etc/apparmor.d/abi/5.0 ]]; then
    AA_ABI="5.0"
  fi
  cat > /etc/apparmor.d/brave-music <<AA_EOF
abi <abi/${AA_ABI}>,
include <tunables/global>

profile brave-music /opt/brave-music/electron/{brave-music,electron} flags=(unconfined) {
  userns,
  @{exec_path} mr,
}
AA_EOF
  chmod 644 /etc/apparmor.d/brave-music
  apparmor_parser -r /etc/apparmor.d/brave-music || true
fi
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
fi
POSTINST
chmod 755 "$BUILD_DIR/DEBIAN/postinst"

cp "$ROOT_DIR/main.js" "$ROOT_DIR/preload.js" "$ROOT_DIR/package.json" "$ROOT_DIR/LICENSE" "$APP_DIR/"
cp -a "$ROOT_DIR/src" "$APP_DIR/"
cp -a "$ROOT_DIR/backend" "$APP_DIR/"
cp "$ROOT_DIR/crates/brave-shields-native/target/release/libbrave_shields_native.so" "$APP_DIR/backend/bin/brave_shields.node"
chmod 755 "$APP_DIR/backend/bin/brave_shields.node"
cp -a "$ROOT_DIR/node_modules" "$APP_DIR/"
rm -rf "$APP_DIR/node_modules/electron"
cp -a "$ROOT_DIR/node_modules/electron/dist" "$APP_DIR/electron"
mv "$APP_DIR/electron/electron" "$APP_DIR/electron/brave-music"
cp "$ROOT_DIR/run.sh" "$APP_DIR/run.sh"
chmod 755 "$APP_DIR/run.sh" "$APP_DIR/electron/brave-music"
chmod 755 "$APP_DIR/backend/bin/brave-music-engine" "$APP_DIR/backend/bin/yt-dlp" \
  "$APP_DIR/backend/bin/node" "$APP_DIR/backend/bin/qjs" \
  "$APP_DIR/backend/bin/ffmpeg" "$APP_DIR/backend/bin/ffprobe" 2>/dev/null || true
chmod -R a+rX "$APP_DIR"
chmod -R u+w "$APP_DIR"

# Chromium requires its Linux setuid sandbox helper to be root-owned and 4755.
# --root-owner-group below assigns root ownership in the .deb archive.
SANDBOX_HELPER="$APP_DIR/electron/chrome-sandbox"
if [[ ! -f "$SANDBOX_HELPER" ]]; then
  echo "CastLabs Chromium runtime is missing chrome-sandbox." >&2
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
Version=1.0
Name=Brave Music
GenericName=Music Player
Comment=Spotify Original Web Player, YouTube Music & Offline Downloads
TryExec=/usr/bin/brave-music
Exec=/usr/bin/brave-music %U
Icon=brave-music
Terminal=false
Type=Application
Categories=AudioVideo;Audio;Music;Player;
StartupWMClass=brave-music
StartupNotify=true
X-GNOME-UsesNotifications=true
Keywords=Music;Spotify;YouTube Music;Download;Player;
DESKTOP
chmod 644 "$BUILD_DIR/usr/share/applications/brave-music.desktop"
cp "$ROOT_DIR/src/assets/app-icon.png" "$BUILD_DIR/usr/share/pixmaps/brave-music.png"
cp "$ROOT_DIR/src/assets/app-icon.svg" "$BUILD_DIR/usr/share/icons/hicolor/scalable/apps/brave-music.svg"
chmod 644 "$BUILD_DIR/usr/share/pixmaps/brave-music.png" "$BUILD_DIR/usr/share/icons/hicolor/scalable/apps/brave-music.svg"

for SIZE in 16 24 32 48 64 128 256 512; do
  mkdir -p "$BUILD_DIR/usr/share/icons/hicolor/${SIZE}x${SIZE}/apps"
  python3 -c "from PIL import Image; Image.open('$ROOT_DIR/src/assets/app-icon.png').resize(($SIZE, $SIZE), Image.Resampling.LANCZOS).save('$BUILD_DIR/usr/share/icons/hicolor/${SIZE}x${SIZE}/apps/brave-music.png')" 2>/dev/null || \
    cp "$ROOT_DIR/src/assets/app-icon.png" "$BUILD_DIR/usr/share/icons/hicolor/${SIZE}x${SIZE}/apps/brave-music.png"
  chmod 644 "$BUILD_DIR/usr/share/icons/hicolor/${SIZE}x${SIZE}/apps/brave-music.png"
done

echo "Packaging original Brave Music Chromium + Widevine + Rust .deb..."
dpkg-deb -Zgzip -z1 --root-owner-group --build "$BUILD_DIR" "$OUTPUT_DEB"
find "$SCRIPT_DIR" -maxdepth 1 -type f -name 'brave-music_*_amd64.deb' ! -name "brave-music_${VERSION}_amd64.deb" -delete
cleanup
echo "=== Created $OUTPUT_DEB ==="
ls -lh "$OUTPUT_DEB"
