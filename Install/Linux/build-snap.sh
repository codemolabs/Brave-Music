#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
VERSION="$(node -p "require('$ROOT_DIR/package.json').version")"
STAGE_DIR="$SCRIPT_DIR/dist/snap-stage"
FF_EXTRACT_TMP="$SCRIPT_DIR/dist/ff-extract-tmp"
OUTPUT_SNAP="$SCRIPT_DIR/brave-music_${VERSION}_amd64.snap"
APP_DIR="$STAGE_DIR/opt/brave-music"
CACHE_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/brave-music"
FF_DEB=""

cleanup() {
  rm -rf "$STAGE_DIR" "$FF_EXTRACT_TMP" "${FF_DEB:+$FF_DEB.tmp}"
  rmdir "$SCRIPT_DIR/dist" 2>/dev/null || true
}
trap cleanup EXIT

if [[ ! -x "$ROOT_DIR/node_modules/electron/dist/electron" ]]; then
  echo "CastLabs Chromium runtime is missing. Run npm install before packaging." >&2
  exit 1
fi

echo "=== Building Brave Music Electron + Rust Shields Snap v${VERSION} ==="
(cd "$ROOT_DIR/backend/bin" && sha256sum -c CHECKSUMS.sha256)
(cd "$ROOT_DIR/backend/shields" && sha256sum -c CHECKSUMS.sha256)
cargo test --manifest-path "$ROOT_DIR/crates/brave-music-core/Cargo.toml"
cargo test --manifest-path "$ROOT_DIR/crates/brave-shields-native/Cargo.toml"
cargo build --release --manifest-path "$ROOT_DIR/crates/brave-music-core/Cargo.toml" --bin brave-music-engine
cargo build --release --manifest-path "$ROOT_DIR/crates/brave-shields-native/Cargo.toml"
cp "$ROOT_DIR/crates/brave-music-core/target/release/brave-music-engine" "$ROOT_DIR/backend/bin/brave-music-engine"
chmod 755 "$ROOT_DIR/backend/bin/brave-music-engine"

rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR/meta/gui" "$STAGE_DIR/meta/hooks" "$STAGE_DIR/bin" "$STAGE_DIR/snap/command-chain" "$APP_DIR"

cp "$ROOT_DIR/main.js" "$ROOT_DIR/preload.js" "$ROOT_DIR/package.json" "$ROOT_DIR/LICENSE" "$APP_DIR/"
cp -a "$ROOT_DIR/src" "$ROOT_DIR/backend" "$ROOT_DIR/node_modules" "$APP_DIR/"
cp "$ROOT_DIR/crates/brave-shields-native/target/release/libbrave_shields_native.so" "$APP_DIR/backend/bin/brave_shields.node"
rm -rf "$APP_DIR/node_modules/electron"
cp -a "$ROOT_DIR/node_modules/electron/dist" "$APP_DIR/electron"
rm -f "$APP_DIR/electron/chrome-sandbox"

chmod 755 "$APP_DIR/electron/electron"
chmod 755 "$APP_DIR/backend/bin/brave-music-engine" "$APP_DIR/backend/bin/brave_shields.node" "$APP_DIR/backend/bin/yt-dlp" "$APP_DIR/backend/bin/node" \
  "$APP_DIR/backend/bin/qjs" "$APP_DIR/backend/bin/ffmpeg" "$APP_DIR/backend/bin/ffprobe"
chmod -R a+rX "$APP_DIR"

# Stage genuine Mozilla Firefox auth browser so strict Snap confinement uses a real
# non-Electron sign-in window for Google/YouTube/Spotify instead of Electron BrowserWindow.
mkdir -p "$CACHE_DIR"
echo "Resolving and verifying Mozilla Firefox Linux package for Snap auth browser..."
IFS=$'\t' read -r LATEST_FF_PATH LATEST_FF_SHA256 < <(
  curl -fsSL --retry 3 "https://packages.mozilla.org/apt/dists/mozilla/main/binary-amd64/Packages" \
    | awk '/^Package: firefox$/{f=1} f && /^Filename:/{fn=$2} f && /^SHA256:/{sha=$2} f && /^$/{f=0} END{if (fn && sha) printf "%s\t%s\n", fn, sha}'
)
if [[ -z "${LATEST_FF_PATH:-}" || ! "${LATEST_FF_SHA256:-}" =~ ^[0-9a-f]{64}$ ]]; then
  echo "Failed to resolve verified Mozilla Firefox package metadata from packages.mozilla.org" >&2
  exit 1
fi
FF_DEB="$CACHE_DIR/firefox-auth-${LATEST_FF_SHA256:0:16}.deb"
if [[ ! -s "$FF_DEB" ]] || ! printf '%s  %s\n' "$LATEST_FF_SHA256" "$FF_DEB" | sha256sum -c - >/dev/null 2>&1; then
  rm -f "$CACHE_DIR"/firefox-auth*.deb "$CACHE_DIR"/firefox-auth*.tmp
  curl -fsSL --retry 3 -o "$FF_DEB.tmp" "https://packages.mozilla.org/apt/${LATEST_FF_PATH}"
  printf '%s  %s\n' "$LATEST_FF_SHA256" "$FF_DEB.tmp" | sha256sum -c -
  mv "$FF_DEB.tmp" "$FF_DEB"
fi
printf '%s  %s\n' "$LATEST_FF_SHA256" "$FF_DEB" | sha256sum -c -

rm -rf "$FF_EXTRACT_TMP" "$APP_DIR/auth-browser"
mkdir -p "$FF_EXTRACT_TMP"
dpkg-deb -x "$FF_DEB" "$FF_EXTRACT_TMP"
cp -a "$FF_EXTRACT_TMP/usr/lib/firefox" "$APP_DIR/auth-browser"
rm -rf "$FF_EXTRACT_TMP"
rm -f "$APP_DIR/auth-browser/crashreporter" \
      "$APP_DIR/auth-browser/crashhelper" \
      "$APP_DIR/auth-browser/minidump-analyzer" \
      "$APP_DIR/auth-browser/pingsender" \
      "$APP_DIR/auth-browser/updater"
chmod 755 "$APP_DIR/auth-browser/firefox" "$APP_DIR/auth-browser/firefox-bin"
chmod -R a+rX "$APP_DIR/auth-browser"

chmod -R u+w "$STAGE_DIR"

cp "$ROOT_DIR/snap/brave-music-snap" "$STAGE_DIR/bin/brave-music-snap"
chmod 755 "$STAGE_DIR/bin/brave-music-snap"

cp "$ROOT_DIR/snap/command-chain/gpu-2404-wrapper" \
  "$ROOT_DIR/snap/command-chain/desktop-launch" \
  "$ROOT_DIR/snap/command-chain/hooks-configure-fonts" \
  "$ROOT_DIR/snap/command-chain/run" \
  "$STAGE_DIR/snap/command-chain/"
chmod 755 "$STAGE_DIR/snap/command-chain/"*

cp "$ROOT_DIR/snap/hooks/configure" "$STAGE_DIR/meta/hooks/configure"
chmod 755 "$STAGE_DIR/meta/hooks/configure"

cat > "$STAGE_DIR/meta/snap.yaml" <<SNAP
name: brave-music
version: '$VERSION'
summary: Spotify Original Web Player, YouTube Music & Offline Downloads
description: |
  Brave Music is an open-source Linux desktop player built on CastLabs Chromium
  with Widevine CDM and a compiled Rust core engine (crates/brave-music-core).
  It embeds the Spotify Web Player and YouTube Music with Brave Shields ad
  blocking, a floating download control, multi-download queue progress, and
  an offline music library with MPRIS2 media controls.
license: GPL-3.0+
base: core24
grade: stable
confinement: strict
assumes:
  - snapd2.43
architectures:
  - amd64
environment:
  SNAP_DESKTOP_RUNTIME: \$SNAP/gnome-platform
  GIO_USE_PROXY_RESOLVER: dummy
  GIO_USE_NETWORK_MONITOR: netlink
  NO_AT_BRIDGE: '1'
layout:
  /usr/share/libdrm:
    bind: \$SNAP/gpu-2404/libdrm
  /usr/share/drirc.d:
    symlink: \$SNAP/gpu-2404/drirc.d
  /usr/share/X11/XErrorDB:
    symlink: \$SNAP/gpu-2404/XErrorDB
  /usr/lib/x86_64-linux-gnu/libproxy:
    bind: \$SNAP/gnome-platform/usr/lib/x86_64-linux-gnu/libproxy
slots:
  mpris:
    interface: mpris
plugs:
  gpu-2404:
    interface: content
    target: \$SNAP/gpu-2404
    default-provider: mesa-2404
  desktop:
    mount-host-font-cache: false
  gtk-3-themes:
    interface: content
    target: \$SNAP/data-dir/themes
    default-provider: gtk-common-themes
  icon-themes:
    interface: content
    target: \$SNAP/data-dir/icons
    default-provider: gtk-common-themes
  sound-themes:
    interface: content
    target: \$SNAP/data-dir/sounds
    default-provider: gtk-common-themes
  gnome-46-2404:
    interface: content
    target: \$SNAP/gnome-platform
    default-provider: gnome-46-2404
apps:
  brave-music:
    command: bin/brave-music-snap
    common-id: org.codemolabs.BraveMusic
    command-chain:
      - snap/command-chain/gpu-2404-wrapper
      - snap/command-chain/desktop-launch
    slots:
      - mpris
    plugs:
      - browser-support
      - desktop
      - desktop-legacy
      - gsettings
      - opengl
      - wayland
      - x11
      - audio-playback
      - network
      - network-bind
      - home
      - screen-inhibit-control
hooks:
  configure:
    command-chain:
      - snap/command-chain/hooks-configure-fonts
    plugs:
      - desktop
SNAP

cp "$ROOT_DIR/src/assets/app-icon.png" "$STAGE_DIR/meta/gui/icon.png"
cat > "$STAGE_DIR/meta/gui/brave-music.desktop" <<'DESKTOP'
[Desktop Entry]
Name=Brave Music
Comment=Spotify Original Web Player, YouTube Music & Offline Downloads
Exec=brave-music %U
Icon=${SNAP}/meta/gui/icon.png
Terminal=false
Type=Application
Categories=AudioVideo;Audio;Music;Player;
StartupWMClass=brave-music
StartupNotify=true
Keywords=Music;Spotify;YouTube Music;Download;Audio;Player;
DESKTOP

echo "Validating Snap skeleton..."
snap pack --check-skeleton "$STAGE_DIR"

echo "Packing Snap..."
rm -f "$OUTPUT_SNAP"
snap pack --compression=lzo "$STAGE_DIR" "$SCRIPT_DIR" --filename="brave-music_${VERSION}_amd64.snap"
find "$SCRIPT_DIR" -maxdepth 1 -type f -name 'brave-music_*_amd64.snap' ! -name "brave-music_${VERSION}_amd64.snap" -delete
cleanup
echo "=== Created $OUTPUT_SNAP ==="
ls -lh "$OUTPUT_SNAP"
