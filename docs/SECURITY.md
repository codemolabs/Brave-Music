# Security Policy

Codemo Open Source Labs (Codemo OSL) takes the security and privacy of Brave Music seriously. This document outlines vulnerability reporting and verified runtime boundaries.

---

## 1. Supported Versions

| Version | Supported | Status |
| :--- | :--- | :--- |
| `1.0.x` | Yes | Active Security Release (`1.0.40-r`) |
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
- Streaming providers run inside an isolated Electron session partition (`persist:bravemusic`) with native `adblock-rust` (`0.14.0` Aggressive mode) + `resources.json` scriptlets (`crates/brave-shields-native`, `AdBlockService`, `BraveShieldsRules`), CSP-safe `brave-shield://` ad redirects, World-0 document-start filtering (`src/js/webview-shields.js`), and strict `will-attach-webview` security property enforcement.
- Both `.deb` installs (via `/etc/apparmor.d/brave-music` + setuid `chrome-sandbox`) and the `npm` CLI launcher (`bin/brave-music.js`) run with Chromium's sandbox enabled (`--no-sandbox` is not passed). Ubuntu Snap packages rely on `core24` strict AppArmor/seccomp confinement with `browser-support` (`allow-sandbox: false`).
- Permissions (`PermissionPolicy`): `camera`, `microphone`, `location`, and `notifications` default to `'ask'` (never silently allowed), untrusted origins are always denied, dangerous capabilities (`display-capture`, `midi`, `idle-detection`, `window-management`) are blocked, and non-auth external links open in the user's system browser rather than inside the signed-in session.

### Authentication & Encrypted Session Storage (`SecretVault`, `OAuthPKCEService`, `YTMDevtoolsAuthService`)
- External Google sign-in spawns an isolated non-Electron browser profile (host Chrome/Chromium over `127.0.0.1` loopback CDP without `--remote-allow-origins=*`, or the SHA-256-verified bundled Mozilla Firefox `auth-browser` inside strict Snap confinement monitored via read-only `cookies.sqlite` snapshots), syncs authenticated provider cookies into `persist:bravemusic`, and cleans temporary profile locks cleanly.
- Persisted session snapshots (`ytmusic_session.json`, `spotify_session.json`) and OAuth PKCE token vaults (`auth_vault.enc`) are encrypted via `SecretVault` (`electron.safeStorage` primary, with a cryptographically random 256-bit `0600` `.vault.key` AES-256-GCM fallback—never derived from `/etc/machine-id` or hostname).
- Logging out via `logoutService()` removes persisted auth metadata (`user_accounts.json`) and clears domain session cookies from both the active Electron partition and cached sign-in profiles (including `-ff` Firefox auth profiles).

### Local Playback, Rust Library & Binary Supply Chain (`StreamServer`, `crates/brave-music-core`, `backend/bin/`)
- Local offline playback runs exclusively over loopback (`StreamServer` bound to `127.0.0.1` with path-traversal guards); no unauthenticated network daemon (`musikcubed`) is shipped or launched.
- Desktop media controls use a zero-dependency pure-Node D-Bus wire protocol MPRIS2 controller (`DBusWire`, `MprisService`), eliminating transitive npm supply-chain dependencies.
- Library persistence in `crates/brave-music-core` uses atomic temp-file replacement (`save_atomic` via `tempfile`) so partial writes cannot corrupt `library.json`.
- Third-party binaries (`yt-dlp`, `qjs`, `node`, `ffmpeg`, `ffprobe`, `libav*`, `libsw*`) are verified against `backend/bin/CHECKSUMS.sha256` during tests and package builds, while `Install/Linux/build-snap.sh` verifies downloaded Mozilla Firefox packages against Mozilla APT `SHA256` metadata.
