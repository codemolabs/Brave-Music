# Credits and Acknowledgments

Brave Music is built on foundational open-source projects and community contributions:

---

## 1. Governance and Maintenance

- **Codemo Open Source Labs (Codemo OSL)**: Product ownership, architecture, engineering, and release maintenance ([codemoteams.org](https://codemoteams.org)).

---

## 2. Core Upstream Technologies

- **CastLabs Electron (`electron-releases`)**: Custom Electron builds (`45.5.0+wvcus`) bundled with Widevine CDM component support for Chromium-based protected playback on desktop.
- **Rust & Serde Ecosystem**: Memory-safe core library engine (`crates/brave-music-core`) compiled into `brave-music-engine` for atomic library storage and disk reconciliation.
- **yt-dlp & QuickJS (`qjs`)**: Media extraction engine and lightweight JavaScript runtime used locally inside `backend/bin/` for offline track and playlist downloading.
- **FFmpeg (`ffmpeg` / `ffprobe`)**: Audio transcoding (MP3/FLAC/M4A), container remuxing, and ID3v2 metadata embedding.
- **Chromium & Brave Shields Architecture**: Underlying web rendering engine and filter concepts powering in-app ad and tracker suppression.
- **Musikcube**: Upstream audio engine components bundled under `backend/engine/musikcube/` for legacy audio engine compatibility checks.

---

## 3. Contributors

Thank you to all contributors, testers, and community members reporting bugs and submitting pull requests via [GitHub](https://github.com/codemolabs/Brave-Music) and our [Discord server](https://discord.gg/wD9d5Er7a).
