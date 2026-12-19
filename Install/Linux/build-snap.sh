#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
VERSION="$(node -p "require('$ROOT_DIR/package.json').version")"
STAGE_DIR="$SCRIPT_DIR/dist/snap-stage"
OUTPUT_SNAP="$SCRIPT_DIR/brave-music_${VERSION}_amd64.snap"
APP_DIR="$STAGE_DIR/opt/brave-music"

if [[ ! -x "$ROOT_DIR/node_modules/electron/dist/electron" ]]; then
  echo "CastLabs Electron runtime is missing. Run npm install before packaging." >&2
  exit 1
fi

echo "=== Building Brave Music Electron Snap ${VERSION} ==="
rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR/meta/gui" "$STAGE_DIR/bin" "$STAGE_DIR/snap/command-chain" \
  "$STAGE_DIR/usr/share/applications" "$APP_DIR"

# The installed Linux app is Electron based. Package its runtime and app tree;
# the old Tauri/WebKitGTK package does not launch this version of Brave Music.
cp "$ROOT_DIR/main.js" "$ROOT_DIR/preload.js" "$ROOT_DIR/package.json" "$ROOT_DIR/LICENSE" "$APP_DIR/"
cp -a "$ROOT_DIR/src" "$ROOT_DIR/backend" "$ROOT_DIR/node_modules" "$APP_DIR/"
rm -rf "$APP_DIR/node_modules/electron"
cp -a "$ROOT_DIR/node_modules/electron/dist" "$APP_DIR/electron"
rm -f "$APP_DIR/electron/chrome-sandbox"

chmod 755 "$APP_DIR/electron/electron"
chmod 755 "$APP_DIR/backend/bin/yt-dlp" "$APP_DIR/backend/bin/node" \
  "$APP_DIR/backend/bin/qjs" "$APP_DIR/backend/bin/ffmpeg" "$APP_DIR/backend/bin/ffprobe"
chmod -R a+rX "$APP_DIR"

cp "$ROOT_DIR/snap/brave-music-snap" "$STAGE_DIR/bin/brave-music-snap"
chmod 755 "$STAGE_DIR/bin/brave-music-snap"

cp "$ROOT_DIR/snap/command-chain/gpu-2404-wrapper" \
  "$ROOT_DIR/snap/command-chain/desktop-launch" \
  "$ROOT_DIR/snap/command-chain/hooks-configure-fonts" \
  "$ROOT_DIR/snap/command-chain/run" \
  "$STAGE_DIR/snap/command-chain/"
chmod 755 "$STAGE_DIR/snap/command-chain/"*

cat > "$STAGE_DIR/meta/snap.yaml" <<SNAP
name: brave-music
version: '$VERSION'
summary: Spotify and YouTube Music with in-app downloads
description: |
  Brave Music is a desktop music player with embedded Spotify and YouTube Music,
  ad blocking, a movable download control, automatic best-match audio downloads,
  and an offline music library.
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
  gnome-46-2404:
    interface: content
    target: \$SNAP/gnome-platform
    default-provider: gnome-46-2404
apps:
  brave-music:
    command: bin/brave-music-snap
    common-id: org.codemolabs.BraveMusic
    desktop: usr/share/applications/brave-music.desktop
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
Comment=Spotify and YouTube Music with in-app downloads
Exec=brave-music %U
Icon=${SNAP}/meta/gui/icon.png
Terminal=false
Type=Application
Categories=AudioVideo;Audio;Player;
StartupWMClass=brave-music
StartupNotify=true
Keywords=Music;Spotify;YouTube Music;Download;Audio;Player;
DESKTOP
cp "$STAGE_DIR/meta/gui/brave-music.desktop" "$STAGE_DIR/usr/share/applications/brave-music.desktop"

echo "Validating Snap skeleton..."
snap pack --check-skeleton "$STAGE_DIR"

echo "Packing Snap..."
rm -f "$OUTPUT_SNAP"
snap pack --compression=lzo "$STAGE_DIR" "$SCRIPT_DIR" --filename="brave-music_${VERSION}_amd64.snap"
echo "=== Created $OUTPUT_SNAP ==="
ls -lh "$OUTPUT_SNAP"
