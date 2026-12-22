# Installing Brave Music (Linux)

This guide covers installing, running, verifying, and updating Brave Music on supported Linux (`amd64`) environments.

---

## Current and Planned Targets

The current packaged target is Linux `amd64` (Debian `.deb` and Ubuntu Snap `.snap`). Other Linux distributions may work after validation of GTK, NSS, ALSA/PipeWire, and AppArmor dependencies. Windows and Android remain planned future targets with no released installer or APK yet.

| Platform | Runtime Stack | Official Package | Status |
| :--- | :--- | :--- | :--- |
| **Linux x86_64 / amd64** | CastLabs Electron `45.5.0+wvcus` + Rust `brave-music-engine` | `.deb` / `.snap` / `@codemolabs/brave-music` | Current release (`v1.0.35-r`) |
| **Windows x64** | Planned CastLabs Electron desktop target | Planned installer | Planned; not yet released |
| **Android** | Planned Tauri v2 + Android System WebView target | Planned APK | Planned; not yet released |

Desktop dependency boundary: Linux and Windows desktop plans share CastLabs Electron (`45.5.0+wvcus`). Linux-only D-Bus/MPRIS and Linux ELF binaries (`backend/bin/`) stay out of Windows and Android targets.

---

## 1. Installing on Linux via Debian Package (`.deb` — Recommended)

The `.deb` package installs Brave Music with its CastLabs Chromium + Widevine runtime, compiled Rust `brave-music-engine`, bundled downloader tools (`backend/bin/`), desktop launcher entry, and Ubuntu AppArmor user namespace profile (`postinst`).

### Option A: Install Prebuilt `.deb` from GitHub Releases
```bash
wget https://github.com/codemolabs/Brave-Music/releases/download/v1.0.35-r/brave-music_1.0.35-r_amd64.deb
sudo apt install ./brave-music_1.0.35-r_amd64.deb
```

### Option B: Build `.deb` Locally from Source
```bash
npm install
npm test
npm run build:deb
sudo apt install ./Install/Linux/brave-music_1.0.35-r_amd64.deb
```

### Launch Brave Music
- **Application Menu**: Search for **Brave Music** in GNOME, KDE Plasma, XFCE, or Cinnamon.
- **Terminal**:
  ```bash
  brave-music
  ```

---

## 2. Installing on Linux via Ubuntu Snap (`.snap`)

Brave Music provides an automated Electron + Rust Snap builder (`Install/Linux/build-snap.sh` and `snap/snapcraft.yaml`) targeting `core24` with `browser-support`, `desktop`, `audio-playback`, `mpris`, `network`, and `home` interfaces.

### Install from Ubuntu Snap Store
```bash
sudo snap install brave-music
```

### Or Install Standalone `.snap` Package
Download from GitHub Releases or build locally (`npm run build:snap`):
```bash
wget https://github.com/codemolabs/Brave-Music/releases/download/v1.0.35-r/brave-music_1.0.35-r_amd64.snap
sudo snap install --dangerous ./brave-music_1.0.35-r_amd64.snap
```

### Launch Brave Music (Snap)
```bash
snap run brave-music
```

### Publishing to Ubuntu Snap Store (Maintainers)
```bash
# Authenticate with Ubuntu One developer account
snapcraft login

# Upload and release to the stable channel
snapcraft upload --release=stable Install/Linux/brave-music_1.0.35-r_amd64.snap
```
> [!NOTE]
> If `/home/$USER` has permissive permissions causing Python `platformdirs` to reject the default Snapcraft cache directory, set a private cache path before uploading: `mkdir -p -m 700 /tmp/sc-cache && XDG_CACHE_HOME=/tmp/sc-cache snapcraft upload --release=stable Install/Linux/brave-music_1.0.35-r_amd64.snap`.

---

## 3. Installing on Linux via npm (GitHub Packages)

Brave Music is published to GitHub Packages as [**`@codemolabs/brave-music`**](https://github.com/orgs/codemolabs/packages/npm/package/brave-music).

1. Route `@codemolabs` to GitHub Packages and configure a GitHub PAT with `read:packages`:
   ```bash
   npm config set @codemolabs:registry https://npm.pkg.github.com
   npm config set //npm.pkg.github.com/:_authToken YOUR_GITHUB_PAT
   ```
2. Run directly or install globally:
   ```bash
   npx @codemolabs/brave-music
   # or
   npm install -g @codemolabs/brave-music && brave-music
   ```

---

## 4. Running from Source (Developer Setup)

### System Prerequisites (Ubuntu / Debian)
```bash
sudo apt update
sudo apt install -y nodejs npm cargo rustc libgtk-3-dev libnss3 libasound2t64 libgbm1 python3 python3-pil
```
*(Node.js `>= 22.12.0` is specified in `package.json`.)*

### Clone, Test, Build Rust Core, and Launch
```bash
git clone git@github.com:codemolabs/Brave-Music.git
cd Brave-Music
npm install
npm test
npm run build:rust
npm start
```

---

## 5. Directory Layout and File System Placement

When installed via `.deb`, Brave Music places files at:

| Path | Purpose |
| :--- | :--- |
| `/opt/brave-music/` | Application entry (`main.js`, `preload.js`), CastLabs Chromium (`electron/brave-music`), `src/`, `backend/` |
| `/opt/brave-music/backend/bin/` | `brave-music-engine` (Rust core binary), `yt-dlp`, `qjs`, `node` wrapper, `ffmpeg`, `ffprobe`, and bundled `libav*`/`libsw*` libs |
| `/opt/brave-music/run.sh` | Startup script clearing `ELECTRON_RUN_AS_NODE`, setting `PATH`/`LD_LIBRARY_PATH`, and passing `--class=brave-music` |
| `/etc/apparmor.d/brave-music` | AppArmor `userns` profile configured during `.deb` `postinst` |
| `/usr/bin/brave-music` | System-wide launcher calling `/opt/brave-music/run.sh` |
| `/usr/share/applications/brave-music.desktop` | Desktop menu registration with `StartupWMClass=brave-music` |
| `/usr/share/icons/hicolor/<size>/apps/brave-music.png` | Multi-resolution app icons (`16x16` through `512x512`) and scalable `.svg` |
| `~/.config/brave-music/` | Browser session partition (`persist:bravemusic`), Widevine CDM component data, and saved settings |
| `~/.local/share/brave-music/` | Local `library.json`, `settings.json`, `thumbnails/`, and `downloads/` (override via `BRAVE_MUSIC_DATA_DIR`) |

---

## 6. Updating and Uninstalling

### Update
- **Debian (`.deb`)**: `sudo apt install ./brave-music_1.0.35-r_amd64.deb`
- **Ubuntu Snap**: `sudo snap refresh brave-music`
- **npm**: `npm update -g @codemolabs/brave-music`

### Uninstall (Keeping Local Downloads)
```bash
# Debian package
sudo apt remove brave-music

# Ubuntu Snap
sudo snap remove brave-music
```

### Complete Purge (Removes Config & Local Browser Partition)
```bash
sudo apt purge brave-music
rm -rf ~/.config/brave-music
```
> Your downloaded audio files under `~/.local/share/brave-music/downloads/` are preserved unless you remove `~/.local/share/brave-music` explicitly.

---

## 7. Troubleshooting

| Issue | Root Cause | Resolution |
| :--- | :--- | :--- |
| **Spotify shows "Playback of protected content is not enabled"** | Widevine CDM is still initializing on first launch, or browser DRM permissions were disabled | Open the top-right Browser Settings menu to verify DRM/audio permissions, wait a few seconds after launch (`node test-widevine-ready.js` verifies CDM locally), then reload the Spotify tab. |
| **Google / YouTube Music sign-in rejects embedded browser** | Google checks embedded sign-in environments | Click the top-right Person icon (`#btn-auth-sync`) to sign in via Brave Music's isolated Chrome CDP sign-in flow (`YTMDevtoolsAuthService`), which transfers authenticated cookies into `persist:bravemusic`. |
| **Personalized Spotify Mix fails to list tracks** | Personalized mixes (`Daily Mix`, `Daylist`) require Spotify `sp_dc` session auth | Sign in to Spotify via the Person icon modal so Pathfinder requests use your `sp_dc` cookie. |
| **Offline download fails or QuickJS/yt-dlp missing** | Temporary network/upstream rate limit or corrupted local download | Brave Music bundles self-contained `yt-dlp`, `qjs`, and `ffmpeg` under `backend/bin/`. Check disk space (`>= 35 MB`) and retry. |
| **No audio output** | Audio server muted or inactive | Check `wpctl status` (PipeWire) or `pactl info` (PulseAudio). |
