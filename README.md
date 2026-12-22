<div align="center">

<img src="src/assets/app-icon.svg" alt="Brave Music Icon" width="100" height="100" />

# Brave Music

**Your Music. Your Privacy. Your Control.**
An open-source Linux desktop music streaming and offline audio player combining YouTube Music, the Spotify Web Player, and a local offline library in one unified desktop shell.

<p align="center">
  <a href="docs/INSTALL.md"><img src="src/assets/buttons/install-app.svg" alt="Install" height="40"/></a>
</p>

<table align="center">
  <tr>
    <td align="center" width="130">
      <img src="https://api.iconify.design/logos/linux-tux.svg" width="36" height="36" alt="Linux" /><br/>
      <b>Linux (current)</b>
    </td>
    <td align="center" width="130">
      <img src="https://api.iconify.design/simple-icons/windows11.svg?color=%230078D4" width="36" height="36" alt="Windows" /><br/>
      <b>Windows (planned)</b>
    </td>
    <td align="center" width="130">
      <img src="https://api.iconify.design/simple-icons/android.svg?color=%233DDC84" width="36" height="36" alt="Android" /><br/>
      <b>Android (planned)</b>
    </td>
  </tr>
</table>

</div>

## Overview

Brave Music embeds the official Spotify Web Player and YouTube Music inside a CastLabs Chromium (`Electron 45.5.0+wvcus` + Widevine CDM) desktop window paired with a compiled Rust library engine (`crates/brave-music-core`), Brave Shields ad blocking, a movable Floating Download control, and an offline music library. Linux (`amd64`) is the current packaged target; Windows and Android remain planned roadmap targets.

- **Unified Streaming**: Runs YouTube Music (audio & video playback) and the Spotify Web Player with Widevine CDM support inside isolated `persist:bravemusic` webviews, plus browser permission controls and Zoom/Audio/Video preferences.
- **Reliable Chrome CDP & In-App Sign-In**: Google / YouTube Music sign-in uses an external Chromium/Chrome DevTools Protocol (`YTMDevtoolsAuthService`) session flow that syncs authenticated cookies back into `persist:bravemusic` cleanly, alongside an app-owned Spotify sign-in window sharing the same partition.
- **Floating Download Control & Multi-Download Queue**: A draggable circular Download button follows active Spotify or YouTube Music playback, tracks multi-download queues with live progress both inside its compact popup and inside the **Downloads** tab (`1`, `2`, `3` activity badge), supports track/playlist/mix/album downloads in MP3, FLAC, M4A, or MP4, and supports quiet cancellation.
- **Offline Library & Selection Safety**: Atomic Rust library reconciliation (`brave-music-engine`) and folder watching (`LibraryService`) auto-sync disk changes, while deletion requires explicit multi-select (`Select`) rather than accidental single-click trash icons.
- **Standardized Window Controls**: Opens cleanly at `1280x800` (clamped down to a responsive `760x560` minimum) with perimeter resize handles and an Ubuntu/Linux desktop window menu (`Window Size` presets, maximize, fullscreen).
- **Zero Telemetry**: 100% local execution and storage; no telemetry, analytics, or external tracking.

## Application Showcase

<div align="center">

<img src="testimonials/yt-music.png" alt="YouTube Music Streaming Interface" width="90%"/>
<p><sub>Integrated music and video streaming via YouTube Music</sub></p>

<img src="testimonials/spotify.png" alt="Spotify Web Player Interface" width="90%"/>
<p><sub>Spotify Original Web Player with Widevine DRM playback</sub></p>

<img src="testimonials/downloads.png" alt="Offline Music Downloads and Local Library" width="90%"/>
<p><sub>Compiled Rust core library engine and multi-download offline manager</sub></p>

<img src="testimonials/Ads-Blocker.gif" alt="Brave Shields Ad Protection" width="280"/>
<p><sub>Brave Shields network filtering and DOM ad suppression</sub></p>

</div>

## Quick Installation

For complete installation instructions, source build commands, and SHA-256 verification checksums, see **[docs/INSTALL.md](docs/INSTALL.md)**.

### Linux (Debian / Ubuntu `.deb` — Recommended)

Download from GitHub Releases or build from source:

```bash
npm install
npm test
npm run build:deb
sudo apt install ./Install/Linux/brave-music_1.0.36-r_amd64.deb
```

### Linux (Ubuntu Snap Store & `.snap`)

```bash
# Install directly from the Ubuntu Snap Store
sudo snap install brave-music

# Or build/install the standalone Snap package from GitHub Releases
wget https://github.com/codemolabs/Brave-Music/releases/latest/download/brave-music_1.0.36-r_amd64.snap
sudo snap install --dangerous ./brave-music_1.0.36-r_amd64.snap
brave-music
```

### Linux (npm / npx via GitHub Packages)

```bash
# 1. Route @codemolabs scope to GitHub Packages
npm config set @codemolabs:registry https://npm.pkg.github.com

# 2. Authenticate with GitHub Packages token (read:packages scope)
npm config set //npm.pkg.github.com/:_authToken YOUR_GITHUB_PAT

# 3. Launch directly with npx or install globally
npx @codemolabs/brave-music
# or: npm install -g @codemolabs/brave-music
```

### Local Development

```bash
npm install
npm test
npm start
```

### Windows and Android Roadmap

Windows desktop is planned to share the pinned CastLabs Electron runtime with Windows downloader binaries and media controls added before release. Android is planned as a separate Tauri target using Android System WebView and Android-native media/storage adapters. Neither target has a released installer or APK yet.

## Technical Architecture

| Layer | Component | Implementation |
| :--- | :--- | :--- |
| **Desktop Shell** | CastLabs Electron (`45.5.0+wvcus`) | Chromium + Widevine CDM webviews, `window.braveApi` IPC bridge (`preload.js`), standardized window clamping (`1280x800` default / `760x560` min) |
| **Rust Core Engine** | `crates/brave-music-core` (`brave-music-engine`) | Pure Rust library index, disk reconciliation, atomic JSON persistence (`save_atomic`), and 18 Cargo tests |
| **Media & Downloads** | `backend/services/DownloadService.js` + `backend/bin/` | Bundled `yt-dlp`, `qjs` (QuickJS), `node` EJS wrapper, `ffmpeg`/`ffprobe` (`320kbps` MP3/FLAC/M4A/MP4 + ID3v2 tags), Spotify Pathfinder + YouTube sequential playlists/mixes |
| **Auth & Privacy** | `YTMDevtoolsAuthService.js` + `BraveShieldsRules.js` | External Chrome CDP sign-in sync (`persist:bravemusic`), declarative network filtering, and throttled `scheduleScan()` cosmetic suppression |
| **Streaming & OS** | `StreamServer.js` + `MprisService.js` | Local HTTP `Range` audio streaming server (`206 Partial Content`) and Linux `org.mpris.MediaPlayer2.bravemusic` MPRIS2 D-Bus controls |

## Documentation

| Document | Purpose |
| :--- | :--- |
| [**docs/INSTALL.md**](docs/INSTALL.md) | Complete installation instructions across `.deb`, `.snap`, npm, and source builds |
| [**docs/DEV-GUIDE.md**](docs/DEV-GUIDE.md) | Local setup, Electron + Rust architecture, IPC map, and package build pipeline |
| [**docs/DESIGN-GUIDE.md**](docs/DESIGN-GUIDE.md) | UI design tokens, responsive layout bounds, Download Float, and modal specs |
| [**docs/CONTRIBUTION.md**](docs/CONTRIBUTION.md) | Pull request workflow, branch conventions, and testing standards |
| [**docs/RELEASE.md**](docs/RELEASE.md) | Release changelogs, binary SHA-256 checksums, and platform roadmap |
| [**docs/SECURITY.md**](docs/SECURITY.md) | Security policy, sandboxing, session isolation, and vulnerability disclosure |
| [**docs/RULES.md**](docs/RULES.md) | Project governance and intellectual property terms |
| [**docs/CREDITS.md**](docs/CREDITS.md) | Upstream technologies and open-source licenses |

## Community & Governance

<div align="center">

<img src="src/assets/cosl-logo.png" alt="Codemo Open Source Labs Logo" width="200"/>

<p>
  <a href="https://discord.gg/wD9d5Er7a"><img src="https://raw.githubusercontent.com/codemolabs/.github/main/media/icons/discord.svg?v=cosl-purple" width="22" height="22" align="absmiddle" alt="Discord" /></a>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://github.com/codemolabs"><img src="https://raw.githubusercontent.com/codemolabs/.github/main/media/icons/github.svg?v=cosl-purple" width="22" height="22" align="absmiddle" alt="GitHub" /></a>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://cosl.codemoteams.org"><img src="https://raw.githubusercontent.com/codemolabs/.github/main/media/icons/website.svg?v=cosl-purple" width="22" height="22" align="absmiddle" alt="COSL Website" /></a>
  &nbsp;&nbsp;&nbsp;&nbsp;
  <a href="mailto:cosl@codemoteams.org"><img src="https://raw.githubusercontent.com/codemolabs/.github/main/media/icons/mail.svg?v=cosl-purple" width="22" height="22" align="absmiddle" alt="Email" /></a>
</p>

</div>

<br>

Brave Music is an official open-source product repository governed by **[Codemo Open Source Labs (COSL)](https://github.com/codemolabs)** within the **[Codemo Teams](https://codemoteams.org)** ecosystem.

- **Organization**: [Codemo Open Source Labs (@codemolabs)](https://github.com/codemolabs)
- **Discord Community**: [Join Discord](https://discord.gg/wD9d5Er7a)
- **Contact / Inquiries**: `cosl@codemoteams.org`
- **License**: [GNU General Public License v3.0 (GPL-3.0)](LICENSE)
