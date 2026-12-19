<div align="center">

<img src="src/assets/app-icon.svg" alt="Brave Music Icon" width="100" height="100" />

# Brave Music

**Your Music. Your Privacy. Your Control.**
An open-source desktop music streaming and offline audio engine combining YouTube Music, Spotify Web, and local playback into a unified, privacy-focused experience.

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

Brave Music embeds the original Spotify and YouTube Music web players in an app-owned Chromium window, with a floating download control and an offline library. Linux is the current packaged target. Windows and Android are planned and are not supported release targets yet.

- **Unified Streaming**: YouTube Music and Spotify Web run inside the app. Protected playback depends on provider support for the specific operating system and embedded runtime.
- **In-App Authentication**: Spotify sign-in opens in a separate Brave Music window and shares its private browser session with the Spotify player.
- **Floating Download Control**: A movable button appears while Spotify or YouTube Music is playing. It can download the current track or its playlist, mix, or album with available source qualities and MP3, M4A, or FLAC output.
- **Offline Music Library**: Manage downloaded tracks and playlists, play local audio, and use Linux MPRIS media controls.
- **Zero Telemetry**: Completely self-contained and on-device. No telemetry, no activity tracking, and no forced accounts.

## Application Showcase

<div align="center">

<img src="testimonials/yt-music.png" alt="YouTube Music Streaming Interface" width="90%"/>
<p><sub>Integrated music discovery and streaming via YouTube Music</sub></p>

<img src="testimonials/spotify.png" alt="Spotify Web Player Interface" width="90%"/>
<p><sub>Spotify Web Player inside the app</sub></p>

<img src="testimonials/downloads.png" alt="Offline Music Downloads and Local Library" width="90%"/>
<p><sub>Native C++ offline music management and download engine</sub></p>

<img src="testimonials/Ads-Blocker.gif" alt="Brave Shields Ad Protection" width="280"/>
<p><sub>Automated Brave Shields blocking tracking scripts and web advertisements</sub></p>

</div>

## Quick Installation

For full installation guides, source builds, and verification checksums, see **[docs/INSTALL.md](docs/INSTALL.md)**.

### Linux (npm / npx)

```bash
# 1. Route @codemolabs scope to GitHub Packages
npm config set @codemolabs:registry https://npm.pkg.github.com

# 2. Authenticate with GitHub Packages token (read:packages scope)
npm config set //npm.pkg.github.com/:_authToken YOUR_GITHUB_PAT

# 3. Launch directly with npx or install globally
npx @codemolabs/brave-music
# or: npm install -g @codemolabs/brave-music
```

### Linux (Debian / Ubuntu `.deb` — Recommended)

Build and install the standalone app with its own Chromium player:

```bash
npm install
npm run build:deb
sudo apt install ./Install/Linux/brave-music_1.0.23-r_amd64.deb
```

### Linux (Ubuntu Snap — Existing Package)

```bash
# Install directly from the Ubuntu Snap Store
sudo snap install brave-music

# Or install the standalone Snap package from GitHub Releases
wget https://github.com/codemolabs/Brave-Music/releases/latest/download/brave-music_1.0.19-r_amd64.snap
sudo snap install --dangerous ./brave-music_1.0.19-r_amd64.snap
brave-music
```

### Local Development

```bash
npm install
npm start
```

### Windows and Android roadmap

Windows desktop is planned to use the same pinned CastLabs Electron runtime as Linux, with Windows downloader binaries and system media controls added before release. Android is planned as a separate Tauri application using Android System WebView and Android-native media and storage dependencies. Android will not install Electron or reuse Linux binaries. Neither target has a released installer or APK yet.

## Technical Architecture

| Layer | Component | Implementation |
| :--- | :--- | :--- |
| **Desktop Shell** | CastLabs Chromium Electron | Embedded Spotify and YouTube Music players; protected playback is runtime/provider dependent |
| **Audio & Streaming** | Built-in HTTP Range Server & Musikcube | Multi-threaded local streaming engine with instant 206 Partial Content seeking |
| **Downloader & Tagging** | Self-Contained `backend/bin/` Engine | Bundled `yt-dlp`, `node` EJS solver, `ffmpeg`/`ffprobe`, Spotify Pathfinder + YouTube sequential playlist extraction, 320kbps MP3 ID3v2 tagging |
| **Privacy & Shields** | Throttled Brave Shields Engine | Declarative network filtering and debounced DOM ad suppression |
| **System Integration** | Linux MPRIS2 | Linux media controls; Windows SMTC and Android MediaSession remain planned |

## Documentation

| Document | Purpose |
| :--- | :--- |
| [**docs/INSTALL.md**](docs/INSTALL.md) | Complete installation instructions across Linux distributions and npm |
| [**docs/DEV-GUIDE.md**](docs/DEV-GUIDE.md) | Local development setup, component architecture, and build pipeline |
| [**docs/DESIGN-GUIDE.md**](docs/DESIGN-GUIDE.md) | UI design tokens, dark themes, and layout guidelines |
| [**docs/CONTRIBUTION.md**](docs/CONTRIBUTION.md) | Pull request guidelines, branch conventions, and testing standards |
| [**docs/RELEASE.md**](docs/RELEASE.md) | Version changelogs, binary SHA-256 hashes, and roadmap |
| [**docs/SECURITY.md**](docs/SECURITY.md) | Security policy and coordinated vulnerability reporting |
| [**docs/RULES.md**](docs/RULES.md) | Project governance and intellectual property terms |
| [**docs/CREDITS.md**](docs/CREDITS.md) | Upstream acknowledgments and open-source licenses |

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
