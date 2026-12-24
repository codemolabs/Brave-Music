# Developer Guide: Brave Music Architecture and Setup

This guide describes the local development environment, verified runtime architecture, Rust core library, and Linux package build pipeline for Brave Music (`1.0.40-r`).

---

## 1. System Requirements

- **Operating System**: Linux (`amd64` packaged; Ubuntu 24.04+ / Debian 12+ tested)
- **Node.js**: `>= 22.12.0` (as required in `package.json`) with `npm`
- **Rust Toolchain**: `rustc` / `cargo` (Rust 2024 edition in `crates/brave-music-core/Cargo.toml`)
- **System Desktop Runtime Libraries**: `libgtk-3-0`, `libnss3`, `libgbm1`, `libxss1`, `libx11-xcb1`, `libxtst6`, `libatspi2.0-0`, `libdrm2`, `libasound2 | libasound2t64`, `libdbus-1-3`, `ca-certificates`
- **Bundled Media & Engine Binaries (`backend/bin/`)**:
  - `brave-music-engine` (compiled from `crates/brave-music-core`)
  - `yt-dlp`, `qjs` (QuickJS fallback), `ffmpeg`, `ffprobe`, `libav*.so`/`libsw*.so`, and `node` JS wrapper
- **Packaging Tools**: `dpkg-deb`, `snap` / `snapcraft` (`core24` runtime plugs), and `python3` (with `PIL` for icon mipmap scaling)

Install core prerequisites on Ubuntu / Debian:
```bash
sudo apt update
sudo apt install -y nodejs npm cargo rustc libgtk-3-0 libnss3 libgbm1 libasound2t64 dpkg python3 python3-pil
```

---

## 2. Verified Runtime Architecture

Brave Music combines a CastLabs Electron (`45.5.0+wvcus` Chromium + Widevine CDM) desktop shell with Node.js backend controllers/services and a compiled Rust core library (`crates/brave-music-core`).

```mermaid
graph TD
    subgraph UI ["Frontend Renderer (src/index.html, src/styles/main.css, src/js/app.js)"]
        A[Header, Navigation Pills & Browser Settings]
        A1[YouTube Music & Spotify Webviews - persist:bravemusic]
        A2[Floating Download Control - provider-download-float.js]
        A3[Downloads Multi-Queue & Offline Library]
        A4[Shields Filter Injection - webview-shields.js]
    end

    subgraph Shell ["CastLabs Electron Main & Preload (main.js, preload.js)"]
        B[BrowserWindow - 1280x800 Default / 760x560 Min]
        B1[Preload Bridge - window.braveApi]
        B2[Widevine CDM Runtime & App-Owned Sign-In Window]
    end

    subgraph Backend ["Backend Controllers, Services & Rust Engine"]
        C1[YTMDevtoolsAuthService - External Chrome CDP & Bundled Snap Firefox Auth]
        C2[DownloadService - yt-dlp + qjs + ffmpeg + Pathfinder/ytsearch]
        C3[LibraryService & brave-music-engine - Atomic Library Reconciliation]
        C4[StreamServer - Local HTTP Range Audio]
        C5[MprisService - Linux MPRIS2 D-Bus]
    end

    A -->|window.braveApi IPC| B1
    B1 --> B
    A2 -->|provider IPC| B
    B --> C1
    B --> C2
    B --> C3
    B --> C4
    B --> C5
    A4 -->|scheduleScan 350ms| A1
```

### Key Architectural Modules

1. **Main Process (`main.js`)**
   - Boots CastLabs Electron (`45.5.0+wvcus`) with single-instance lock (`app.requestSingleInstanceLock`), Widevine component initialization, standardized window geometry clamping (`clampWindowBounds` / `getConstrainedWindowBounds` enforcing `1280x800` default and `760x560` minimum), Ubuntu/Linux desktop window menu (`show-window-menu`), browser permission controls (`get-browser-settings` / `update-browser-settings`), and `persist:bravemusic` session isolation.
2. **Preload Bridge (`preload.js`)**
   - Exposes typed IPC channels under `window.braveApi` (`contextBridge.exposeInMainWorld('braveApi', ...)`) with `contextIsolation: true`.
3. **Controllers & Services (`backend/controllers/`, `backend/services/`)**
   - **Auth**: `AuthController.js`, `AuthSyncService.js`, `YTMDevtoolsAuthService.js` (external Chromium/Chrome DevTools Protocol sign-in on `.deb`/desktop via `_waitForCdpBrowserWs` / `_evaluateCdpAuthState` / `_injectCdpCookies`, plus bundled Mozilla Firefox non-Electron sign-in with live `cookies.sqlite` sync inside strict `.snap` confinement via `_startFirefoxAuthPopup`, and clean cookie removal via `logoutService`), plus `OAuthPKCEService.js`.
   - **Downloads & Library**: `DownloadController.js`, `DownloadService.js` (Spotify URL parsing, Pathfinder GraphQL, `sp_dc` session resolution, candidate-scored `ytsearch` matching, YouTube `RD` mix/playlist queues, ID3v2 tagging via `ffmpeg`, quiet cancellation via `cancelDownload`, and `getSmartRecommendations`), and `LibraryService.js` (`fs.watch` folder monitoring syncing external additions/deletions).
   - **Shields & Playback**: `ShieldsController.js`, `AdBlockService.js`, `BraveShieldsRules.js` (native `adblock-rust` v0.14.0 N-API engine compiled from `crates/brave-shields-native/` using `backend/shields/` filter bundles), `PermissionPolicy.js`, `SecretVault.js`, `StreamServer.js` (HTTP `206 Partial Content` loopback streaming), `MediaController.js`, `MediaService.js`, `MprisService.js` + `DBusWire.js` (`org.mpris.MediaPlayer2.bravemusic`), and disabled compatibility stub `MusikcubeService.js`.
4. **Rust Crates (`crates/brave-music-core/`, `crates/brave-shields-native/`)**
   - `crates/brave-music-core`: Pure Rust domain library (`src/lib.rs`, `src/library.rs`) compiled to `brave-music-engine` (`src/bin/brave-music-engine.rs`), providing disk reconciliation and atomic JSON saves (`save_atomic` via `tempfile`).
   - `crates/brave-shields-native`: Native Rust N-API binding to Brave Software's `adblock` v0.14.0 crate (`brave_shields.node`), compiling and caching official Brave/uAssets/EasyList filter bundles (`backend/shields/`) cleanly for Aggressive network blocking, `$redirect` substitutions, and World-0 scriptlets.

---

## 3. Local Installation, Tests, and Development

```bash
git clone git@github.com:codemolabs/Brave-Music.git
cd Brave-Music
npm install
npm test
npm start
```

- `npm start` executes `scripts/start.js` (or `bash ./run.sh`), prepending `backend/bin/` to `PATH`/`LD_LIBRARY_PATH` and launching CastLabs Electron with `main.js`.
- `npm test` runs:
  1. `cargo test --manifest-path crates/brave-music-core/Cargo.toml`
  2. Binary integrity checks: `(cd backend/bin && sha256sum -c CHECKSUMS.sha256)`
  3. Syntax validation via `node --check` on `main.js`, `preload.js`, `bin/brave-music.js`, `src/js/app.js`, `src/js/provider-download-float.js`, and `src/js/webview-shields.js`.
  4. Security & backend unit tests via `node --test test/*.test.js`.

---

## 4. Building Distribution Packages (Linux)

### Rust Core Engine Binary
```bash
npm run build:rust
```

### Debian Package (`.deb`)
```bash
npm run build:deb
```
Verifies `backend/bin/CHECKSUMS.sha256` and `backend/shields/CHECKSUMS.sha256`, builds and tests `crates/brave-music-core` + `crates/brave-shields-native` (`brave_shields.node`), bundles CastLabs Electron (`electron/brave-music`), `src/`, `backend/`, AppArmor profile setup in `DEBIAN/postinst`, desktop entry, and hicolor icons into `Install/Linux/brave-music_1.0.40-r_amd64.deb`.

### Ubuntu Snap Package (`.snap`)
```bash
npm run build:snap
```
Verifies `backend/bin/CHECKSUMS.sha256` and `backend/shields/CHECKSUMS.sha256`, tests and builds `crates/brave-music-core` + `crates/brave-shields-native`, stages CastLabs Electron + SHA-256-verified standalone Firefox `auth-browser` + `snap/brave-music-snap` + `snap/command-chain/` + `snap/hooks/configure` -> `meta/hooks/configure`, validates with `snap pack --check-skeleton`, and packs `Install/Linux/brave-music_1.0.40-r_amd64.snap`.

### Build Both Linux Packages
```bash
npm run build:all
```
