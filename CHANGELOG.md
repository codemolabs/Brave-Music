# Changelog

All notable changes to the **Brave Music** project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.0.40-r] - 2026-12-25

### Security & Ad Blocking
- **Native Brave Browser `adblock-rust` Engine (`crates/brave-shields-native`, `BraveShieldsRules.js`)**: Embedded Brave Software's official `adblock` v0.14.0 Rust engine via a compiled N-API native module (`brave_shields.node`) with Aggressive mode enabled by default, loading official Brave Default, Privacy, First-Party Aggressive, uBlock Origin, and EasyList/EasyPrivacy filter bundles plus official `resources.json` scriptlets and `$redirect`/`$removeparam` actions (`185,000+` rules cached into `.dat` for fast startup).
- **Fixed World-0 Webview Shields Crash & YouTube Music In-Flight Ad Bypass (`webview-shields.js`, `AdBlockService.js`, `main.js`)**: Eliminated a silent `ReferenceError: hostMatchesRoot is not defined` during World-0 `webFrame.executeJavaScript` injection that had disabled in-page protections on YouTube Music and Spotify, mounted Brave scriptlets & pure-CSS cosmetic selectors cleanly at `document_start`, scrubbed `adPlacements`/`playerAds`/`adSlots`/`adBreakHeartbeatParams` across `/youtubei/v1/player`, `/youtubei/v1/get_watch`, `/youtubei/v1/next`, `/youtubei/v1/browse`, `JSON.parse`, `Response.prototype.json/text`, and `XMLHttpRequest`, and registered a CSP-safe `brave-shield://` protocol for `$redirect=` ad replacements.
- **Fixed Spotify & YouTube Ad Network Filtering (`BraveShieldsRules.js`, `brave-music-shields.txt`)**: Removed the early Spotify infra short-circuit so `/ads/`, `/ad-logic/`, `/melody/v1/check_preroll`, `/audio-stream-ad/`, `scdn.co/mp3-ad/`, `adstudio-assets.scdn.co`, and `pixel.byspotify.com` are blocked or redirected cleanly while preserving legitimate Spotify Web Player streaming.

---

## [1.0.39-r] - 2026-12-25

### Security
- **Removed Bundled `musikcubed` Network Exposure (`MusikcubeService.js`, `backend/index.js`)**: Removed `backend/engine/musikcube/` and disabled all spawning/stopping of `musikcubed` so ports `7905` and `7906` are never opened on the local network and external user daemons are never terminated on exit. Local playback uses loopback `StreamServer.js` (`127.0.0.1`) exclusively.
- **Hardened Permissions & External Link Isolation (`PermissionPolicy.js`, `main.js`, `app.js`)**: Changed `camera`, `microphone`, `location`, and `notifications` defaults to `'ask'`, fixed `'ask'` evaluation so synchronous checks return `false` and runtime requests display a native confirmation dialog defaulting to Deny (never auto-allowing), restricted sensitive capabilities strictly to trusted provider origins, blocked unused capabilities (`display-capture`, `midi`, `idle-detection`, `window-management`), enforced `will-attach-webview` hardening, validated `open-external` URL schemes, and routed third-party links out of `persist:bravemusic` into the system browser.
- **Sandbox & CDP Port Hardening (`bin/brave-music.js`, `YTMDevtoolsAuthService.js`)**: Dropped `--no-sandbox`, `--no-zygote`, `--disable-gpu-sandbox`, and `ELECTRON_DISABLE_SECURITY_WARNINGS` from the npm launcher (`bin/brave-music.js`), and removed `--remote-allow-origins=*` while explicitly binding external browser CDP sign-in to `--remote-debugging-address=127.0.0.1`.
- **Strict Shields / Auth Host Matching (`BraveShieldsRules.js`, `AdBlockService.js`, `webview-shields.js`)**: Replaced loose substring matches (`/signin`, `/verify`, `/oauth`, `spotify.com`) with strict parsed hostname + host-scoped pathname verification so ad trackers cannot bypass shields or popup blocking.
- **Encrypted Cookie/Token Storage & Zero-Vulnerability Dependencies (`SecretVault.js`, `OAuthPKCEService.js`, `MprisService.js`, `DBusWire.js`, `package.json`)**: Replaced `/etc/machine-id` key derivation with `safeStorage` + random `0600` `.vault.key` AES-256-GCM encryption for `auth_vault.enc`, `ytmusic_session.json`, and `spotify_session.json` (with transparent migration), replaced vulnerable `mpris-service`/`dbus-next` transitive chains with a pure-Node D-Bus wire protocol controller, upgraded `ws` to `^8.23.4` (`0` npm audit vulnerabilities), verified bundled binaries via `backend/bin/CHECKSUMS.sha256` and Mozilla Firefox Snap downloads via APT `SHA256`, added `.github/workflows/ci.yml` PR checks + `npm test` gating in `npm-publish.yml`, and removed leftover `tauri-preview/` and `test-*.js` scratch scripts.

---

## [1.0.38-r] - 2026-12-23

### Fixed
- **Snap Non-Electron Standalone Auth Window (`Install/Linux/build-snap.sh`, `YTMDevtoolsAuthService.js`, `app.js`)**:
  - Staged genuine open-source Mozilla Firefox (`$APP_DIR/auth-browser`) inside `brave-music` strict Snap packages so YouTube Music / Google Sign-In and Spotify `"Continue with Google"` launch in a real non-Electron browser window just like the `.deb` package, resolving Google's `"This browser or app may not be secure"` (`rrk=46`) rejection inside Electron `BrowserWindow`.
  - Added Firefox profile bootstrap (`_prepareFirefoxAuthProfile`, bypassing first-run Terms of Use/welcome dialogs and seeding pre-OAuth cookies when transitioning from Spotify) and live SQLite WAL cookie extraction (`_readFirefoxProfileCookies` / `_startFirefoxAuthPopup`) syncing authenticated sessions cleanly back into `persist:bravemusic`.
  - Fixed `ReferenceError: caps is not defined` in `src/js/app.js` `refreshAuthStatusUIOnce()` so account status updates and saved session cards never bail silently.

---

## [1.0.37-r] - 2026-12-23

### Fixed
- **Snap Sign-In Main-Process `EACCES` Crash & Auth Parity (`YTMDevtoolsAuthService.js`, `main.js`, `MusikcubeService.js`)**:
  - Updated `YTMDevtoolsAuthService.detectBrowsers()` (`isExecutableBrowser`) to verify executable permissions (`X_OK`) and skip cross-snap `/snap/` & `/var/lib/snapd/snap/` binaries inside strict Snap confinement (`process.env.SNAP`) where `execve` is denied by AppArmor.
  - Added immediate `child.on('error')` handling around external browser `spawn()` in `startCdpLogin()` and `musikcubed` daemon `spawn()` in `MusikcubeService.start()` so denied spawns fall back seamlessly without unhandled main-process exceptions.
  - Fixed `openInteractiveAuthWindow` (`main.js`) so Google Sign-In and Spotify `"Continue with Google"` flows stay cleanly inside Brave Music's `persist:bravemusic` Sign-In window whenever no external CDP browser exists, eliminating redirect/reopen loops and ensuring saved Spotify session metadata syncs cleanly.

---

## [1.0.36-r] - 2026-12-22

### Fixed
- **Ubuntu Snap Install & Runtime Fixes (`Install/Linux/build-snap.sh`, `snap/brave-music-snap`, `MprisService.js`)**:
  - Bundled executable `meta/hooks/configure` (from `snap/hooks/configure`) inside `.snap` packages so `snap install brave-music` completes the `hooks-configure-fonts` chain cleanly without `No such file or directory`.
  - Cleared inherited `ELECTRON_RUN_AS_NODE` and passed `--no-zygote` alongside `--no-sandbox --disable-dev-shm-usage` inside `snap/brave-music-snap` so Chromium launches reliably under `core24` strict confinement.
  - Added `/usr/lib/x86_64-linux-gnu/libproxy` Snap layout + `LD_LIBRARY_PATH` mapping (`libpxbackend-1.0.so`) and scoped Snap MPRIS2 registration to `org.mpris.MediaPlayer2.brave-music`.

---

## [1.0.35-r] - 2026-12-22

### Added
- **CastLabs Chromium + Widevine DRM Production Runtime**: Unified both Debian (`.deb`) and Ubuntu Snap (`.snap`) packages onto CastLabs Electron `45.5.0+wvcus` + compiled Rust `brave-music-engine` (`crates/brave-music-core`), enabling native Spotify Web Player Widevine playback and YouTube Music video/audio streaming without external playback bridges.
- **External Chrome CDP Authentication (`YTMDevtoolsAuthService`)**: Launches an isolated Chromium/Chrome browser profile and monitors Chrome DevTools Protocol targets/cookies (`_waitForCdpBrowserWs`, `_evaluateCdpAuthState`, `_injectCdpCookies`) to bypass embedded-browser Google blocks, sync sessions back into `persist:bravemusic`, and clean session cookies on logout (`logoutService`).
- **Floating Download Control & Multi-Download Stack (`src/js/provider-download-float.js`)**: Rebuilt the movable circular Download trigger over Spotify and YouTube Music with expand-on-hover styling, live active transfer cards (`1..N` stacked progress cards mirrored in both the Float popup and the **Downloads** tab), activity count badge on the Downloads tab, quiet download cancellation (`cancelDownload`), deferred collection creation until Track 1 saves, and YouTube `RD` Mix seed preservation.
- **Standardized Responsive Window Management (`main.js`)**: Clamped window geometry (`1280x800` default, `760x560` minimum via `clampWindowBounds` / `getConstrainedWindowBounds`), perimeter resize grips, Ubuntu desktop window controls menu (`Window Size` presets via `showWindowMenu`), and top-right Browser Settings/Permissions popover.
- **Live Folder Auto-Sync & `Select`-Only Deletion**: `LibraryService` (`fs.watch`) automatically reconciles external disk additions/deletions, while Downloads & Library deletion uses explicit multi-select (`Select`) mode instead of exposed row delete buttons.
- **Packaging & Docs Refresh**: Synchronized `Install/Linux/build-deb.sh` and `Install/Linux/build-snap.sh` on CastLabs Electron + `brave-music-engine` (`1.0.35-r`) alongside updated documentation under `docs/` and `README.md`.

### Fixed
- **Info / About Dialog Restored (`#about-modal`)**: Restored `src/assets/cosl-logo.png` cleanly framed inside `.about-cosl-logo-wrap` and returned the simple white Information popup styling with clear `Email Us`, `Update`, and `Report` action buttons.
- **Download Card Clutter & Toast Overlap**: Removed extraneous engine/quality badge clutter inside active download cards (`createOrUpdateDownloadCard`) and eliminated stacked notification overlap when resizing down to `760x560` / `840x620`.

---

## [1.0.19-r] - 2026-11-13

### Added
- **Official Ubuntu Snap Store & Debian Packaging**: Added Snapcraft manifest (`snap/snapcraft.yaml`), automated builder (`Install/Linux/build-snap.sh`), and self-contained `backend/bin/` binaries (`yt-dlp`, `qjs`, `node`, `ffmpeg`, `ffprobe`, and shared audio libs).
- **Spotify Pathfinder & Sequential Playlist/Mix Engine**: Added paginated Pathfinder GraphQL (`fetchPlaylist`), `/intl-xx/` localized Spotify URL normalization, Artist top tracks, Personalized Mix support via `sp_dc` session cookies, YouTube `RD` Mix seed preservation, and 320kbps MP3 + ID3v2 metadata embedding.
- **Enhanced Collections & Library UI**: Added auto-detection for playlist/mix URLs on input, 2x2 collection collage covers, provider source pills (`Spotify` / `YouTube` / `Collection`), audio format badges (`MP3`, `FLAC`, `M4A`, `VIDEO`), and `1..N` ordered `Play All`.
- **Official Brand Mascot Icon & Linux Desktop Integration**: Multi-resolution `.ico`, 512x512 PNG, SVG, hicolor icons, `app.requestSingleInstanceLock()`, and `StartupWMClass=brave-music` grouping.

### Fixed
- **Spotify Mixes/Playlists Downloading 1 Track Bug**: Fixed regexes that missed `/intl-xx/` & `/artist/` paths and prevented broken single-track oEmbed fallbacks on collection URLs.
- **Webview Black Screen Layout & Smooth Scrolling**: Fixed `.stream-view-active`, debounced Shields scans to 350ms (`scheduleScan`), and eliminated fractional `scale()` font blur.

---

## [1.0.18] - 2026-10-24

### Added
- **npm GitHub Packages Scoping**: Published package under `@codemolabs/brave-music` with `npx @codemolabs/brave-music` support.
- **Zero-Telemetry Policy**: 100% on-device processing with no external telemetry or activity tracking.

---

## [1.0.17] - 2026-10-18

### Changed
- **Playback Context Scoping**: Strict boundary isolation ensuring Previous/Next controls operate strictly within the active service context.

---

## [1.0.16] - 2026-10-12

### Added
- **Linux MPRIS2 Integration**: Native `org.mpris.MediaPlayer2.bravemusic` D-Bus service integration with system tray, lock screen, hardware media keys, and panel controls.

---

For release archives and SHA-256 verification checksums, see [docs/RELEASE.md](docs/RELEASE.md).
