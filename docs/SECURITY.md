# Security Policy

Codemo Open Source Labs (Codemo OSL) takes the security and privacy of Brave Music seriously. This document outlines vulnerability reporting and verified runtime boundaries.

---

## 1. Supported Versions

| Version | Supported | Status |
| :--- | :--- | :--- |
| `1.0.x` | Yes | Active Release (`1.0.38-r`) |
| `< 1.0` | No | Unsupported Development Builds |

---

## 2. Reporting a Vulnerability

If you discover a security vulnerability in Brave Music, please report it privately:

- **Email**: Send detailed reports to `security@codemoteams.org` (or `cosl@codemoteams.org`).
- **Subject Line**: `[SECURITY VULNERABILITY] Brave Music - Component Name`
- **Include**:
  - Clear description and affected component (`main.js`, `preload.js`, `backend/`, `crates/brave-music-core`, or UI).
  - Step-by-step reproduction notes.
  - Impact assessment and suggested remediation, if known.

Do not open public GitHub issues for undisclosed vulnerabilities.

---

## 3. Core Security Architecture

### Chromium Process & Preload Isolation (`main.js`, `preload.js`)
- Brave Music runs on pinned CastLabs Electron (`45.5.0+wvcus`) with `contextIsolation: true` and `nodeIntegration: false` for renderer surfaces.
- Only explicitly typed IPC wrappers exposed via `contextBridge.exposeInMainWorld('braveApi', ...)` in `preload.js` cross from renderer code to the main/backend processes.
- Streaming providers run inside an isolated Electron session partition (`persist:bravemusic`) with declarative network ad/tracker blocking (`AdBlockService`, `BraveShieldsRules`) and debounced DOM filters (`src/js/webview-shields.js`).
- Debian (`.deb`) post-install hooks register a dedicated AppArmor profile (`/etc/apparmor.d/brave-music`) so Chromium user namespaces (`chrome-sandbox` / `userns`) function without requiring `--no-sandbox` on host `.deb` installs.

### Authentication & Cookie Handling (`YTMDevtoolsAuthService`)
- External Google sign-in spawns an isolated non-Electron browser profile (host Chrome/Chromium over loopback CDP on `.deb`/desktop builds, or the bundled Mozilla Firefox `auth-browser` inside strict Snap confinement monitored via read-only `cookies.sqlite` snapshots), syncs authenticated provider cookies into `persist:bravemusic`, and cleans temporary profile locks cleanly.
- Logging out via `logoutService()` removes persisted auth metadata (`user_accounts.json`) and clears domain session cookies from both the active Electron partition and cached sign-in profiles (including `-ff` Firefox auth profiles).

### Rust Library & Local Execution (`crates/brave-music-core`, `backend/bin/`)
- Library persistence in `crates/brave-music-core` uses atomic temp-file replacement (`save_atomic` via `tempfile`) so partial writes cannot corrupt `library.json`.
- Media downloads and metadata tagging execute local bundled binaries (`backend/bin/brave-music-engine`, `yt-dlp`, `qjs`, `ffmpeg`, `ffprobe`) after validating supported provider URLs (`http:` / `https:`), with zero external telemetry.
