# Installing Brave Music (Linux)

This guide provides official instructions for installing, configuring, verifying, and updating Brave Music on supported Linux environments.

---

## Current and planned targets

The current installed and packaged target is Linux `amd64`. Other Linux distributions may work with the Debian package, but each needs validation before being called supported. Windows and Android are future targets; no Windows installer or Android APK is released yet.

| Platform | Minimum Version | Official Installation Package | Status |
| :--- | :--- | :--- | :--- |
| **Linux x86_64 / amd64** | Distribution support depends on required GTK, NSS, and audio libraries | Debian package (`.deb`) | Current target |
| **Windows x64** | To be selected before first Windows release | Planned installer | Planned; not yet verified |
| **Android** | Minimum API level to be selected before first APK | Planned Tauri APK | Planned; not yet verified |

Desktop dependency boundary: Linux and Windows share the pinned CastLabs Electron runtime. Linux-only D-Bus/MPRIS and bundled Linux executables stay out of Windows packages. Android uses Tauri, Android System WebView, and Android-native storage/media dependencies; it does not use Electron or Linux binaries.

---

## 1. Installing on Linux via npm (GitHub Packages)

Brave Music is published to GitHub Packages as [**`@codemolabs/brave-music`**](https://github.com/orgs/codemolabs/packages/npm/package/brave-music).

> [!NOTE]
> The npm desktop package targets Linux and Windows only. Android is built separately through the Tauri/Android toolchain. Windows packaging and Android support are still planned.

### Step 1: Configure npm Registry
Configure npm to route the `@codemolabs` scope to GitHub Packages:
```bash
npm config set @codemolabs:registry https://npm.pkg.github.com
```

### Step 2: Authenticate with GitHub Packages
GitHub Packages requires an authenticated token for package requests. You will need a GitHub Personal Access Token (classic) with `read:packages` scope:

**Method A: npm config set (Recommended)**
```bash
npm config set //npm.pkg.github.com/:_authToken YOUR_GITHUB_PAT
```

**Method B: Interactive npm login**
```bash
npm login --registry=https://npm.pkg.github.com --scope=@codemolabs
# Username: <your-github-username>
# Password: <your-personal-access-token-with-read:packages>
```

**Method C: User .npmrc file**
Append the following line to `~/.npmrc`:
```bash
echo "//npm.pkg.github.com/:_authToken=YOUR_GITHUB_PAT" >> ~/.npmrc
```

### Step 3: Install Globally or Run via npx
Install globally:
```bash
npm install -g @codemolabs/brave-music
brave-music
```

Or run directly with npx without installing globally:
```bash
npx @codemolabs/brave-music
```

---

## 2. Installing on Linux via Debian Package (`.deb`)

The standalone Debian package installs Brave Music with its embedded Chromium player, system menu entry, desktop shortcut, native audio libraries, and launcher.

### Step 1: Build the Package
Build the current source tree locally:
```bash
npm install
npm run build:deb
```

### Step 2: Install Package via APT
Use `apt install` so that any missing distribution dependencies are automatically resolved:
```bash
sudo apt install ./Install/Linux/brave-music_1.0.23-r_amd64.deb
```

### Step 3: Launch Brave Music
- **From Application Menu**: Search for **Brave Music** in your desktop launcher (GNOME, KDE Plasma, XFCE, Cinnamon).
- **From Terminal**:
  ```bash
  brave-music
  ```

---

## 2B. Installing on Linux via Ubuntu Snap (`.snap`)

Brave Music provides an official Snapcraft configuration (`snap/snapcraft.yaml`) and standalone `.snap` package for Ubuntu and all `snapd`-enabled Linux distributions.

### Step 1: Download or Build the Snap Package
Download the latest `.snap` package from GitHub Releases:
```bash
wget https://github.com/codemolabs/Brave-Music/releases/latest/download/brave-music_1.0.19-r_amd64.snap
```
Or build it locally from source:
```bash
npm run build:snap
```

### Step 2: Install the Snap Package
Install the standalone `.snap` archive:
```bash
sudo snap install --dangerous ./brave-music_1.0.19-r_amd64.snap
```
Once published on the Ubuntu Snap Store, install directly via:
```bash
sudo snap install brave-music
```

### Step 3: Launch Brave Music (Snap)
```bash
snap run brave-music
# or simply:
brave-music
```

### Publishing to Ubuntu Snap Store (Maintainers)
Following the [Official Snapcraft Publishing Guide](https://ubuntu.com/docs/snapcraft/latest/how-to/publishing/authenticate-and-upload-a-snap/):
```bash
# 1. Authenticate with your Ubuntu One developer account
snapcraft login

# 2. Register the snap name (one-time)
snapcraft register brave-music

# 3.Upload and release to the stable channel
snapcraft upload --release=stable Install/Linux/brave-music_1.0.19-r_amd64.snap
```

---

## 3. Directory Layout and File System Placement

When installed via package, Brave Music adheres to Linux Filesystem Hierarchy Standards (FHS):

| Target Path | Function |
| :--- | :--- |
| `/opt/brave-music/` | Application root, main process, backend services, and bundled binaries (`backend/bin/`) |
| `/opt/brave-music/backend/bin/` | Self-contained `yt-dlp` (`yt_dlp_ejs`), `node` JS runtime wrapper, `ffmpeg`, `ffprobe`, and shared audio libraries |
| `/opt/brave-music/run.sh` | Hardened startup script configuring library paths and runtime flags |
| `/usr/bin/brave-music` | System-wide execution symlink callable from any terminal (or `/snap/bin/brave-music` for Snap) |
| `/usr/share/applications/brave-music.desktop` | Desktop entry file registering audio categories and `StartupWMClass=brave-music` grouping |
| `/usr/share/pixmaps/brave-music.png` | System pixmap application icon |
| `/usr/share/icons/hicolor/<size>/apps/brave-music.png` | Multi-resolution bitmap icons (16x16 up to 512x512) |
| `/usr/share/icons/hicolor/scalable/apps/brave-music.svg` | Scalable vector application icon |
| `~/.config/brave-music/` | User application profile, `persist:bravemusic` browser memory, Widevine CDM, and session data |
| `~/.local/share/brave-music/` | Offline `library.json`, settings, and downloaded media collections (default `$HOME/Music` or Downloads dir) |

---

## 4. Running from Source (Developer Installation)

If you are developing or testing without system installation:

### Step 1: Install Rust & WebKitGTK Build Dependencies (Tauri preview)
Ensure `cargo`, `rustc`, and system WebKitGTK 4.1 development headers are installed:
```bash
sudo apt update
sudo apt install -y cargo rustc libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev python3
```

### Step 2: Clone Repository
```bash
git clone git@github.com:codemolabs/Brave-Music.git
cd Brave-Music
```

### Step 3: Build & Start Native Desktop Client
```bash
./run.sh
```
Or build directly with Cargo:
```bash
cargo build --release --manifest-path tauri-preview/src-tauri/Cargo.toml
```

---

## 5. Runtime Environment Options

The optional Tauri preview uses Rust, Tauri v2, and Linux WebKitGTK 4.1 (`brave-music-linux-preview`). The installed Linux `.deb` uses the CastLabs Chromium desktop runtime so Spotify can use its protected web player inside Brave Music.

| Environment Variable | Purpose | Usage Example |
| :--- | :--- | :--- |
| `WEBKIT_FORCE_COMPOSITING_MODE=1` | Enables hardware-accelerated WebKitGTK compositing | `WEBKIT_FORCE_COMPOSITING_MODE=1 brave-music` |
| `WEBKIT_DISABLE_DMABUF_RENDERER=1` | Fallback software compositing on older GPUs | `WEBKIT_DISABLE_DMABUF_RENDERER=1 brave-music` |

---

## 6. Updating Brave Music

If installed via the official Ubuntu Snap Store:
```bash
sudo snap refresh brave-music
```

If installed via Debian package (`.deb`):
```bash
sudo apt update
sudo apt install --only-upgrade ./brave-music_<new_version>_amd64.deb
```
Or if installed via npm:
```bash
npm update -g @codemolabs/brave-music
```

---

## 7. Uninstallation and System Cleanup

### Standard Removal
To remove the application via Snap:
```bash
sudo snap remove brave-music
```
To remove via APT while retaining your local offline music downloads and playlists:
```bash
sudo apt remove brave-music
```
Or if installed via npm:
```bash
npm uninstall -g @codemolabs/brave-music
```

### Complete Purge
To completely purge application files, configuration, and cache:
```bash
sudo apt purge brave-music
rm -rf ~/.config/brave-music
rm -rf ~/.config/musikcube
```

---

## 8. Troubleshooting Matrix

| **Issue** | **Root Cause** | **Resolution** |
| :--- | :--- | :--- |
| **Spotify playback or sign-in fails** | The app may still be using an older WebKit-based package, or the Widevine component has not finished installing | Update to the Chromium-based `.deb`, open Spotify sign-in from the account icon, then retry playback after component setup finishes. |
| **YouTube Music sign-in issues** | Google login may reject an embedded browser or the host browser profile may be isolated | Use the in-app secure sign-in window from the account icon. The signed-in browser session is shared with the YouTube Music player. |
| **Personalized Spotify Mix fails to extract tracks** | Private/personalized Mix (`Daily Mix`, `Blend`, `Daylist`) requires Spotify session auth | Sign in to Spotify via the Person icon modal or import `cookies.json` so `sp_dc` authenticates Spotify Pathfinder resolution. |
| **Offline download fails or stops cleanly** | Temporary CDN/YouTube client block or low disk space | Brave Music bundles self-contained `yt-dlp` and `ffmpeg` under `backend/bin/` (no Electron/system `yt-dlp` needed). Retry or update Brave Music (`sudo snap refresh brave-music`). |
| **No audio output from offline player** | Sound daemon sink muted or inactive | Verify sound server: `wpctl status` (PipeWire) or `pactl info` (PulseAudio). Ensure volume is above 0 in `alsamixer`. |
