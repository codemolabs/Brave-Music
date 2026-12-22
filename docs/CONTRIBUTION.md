# Contributing to Brave Music

Welcome to the Brave Music developer community under **Codemo Open Source Labs (COSL)**.

---

## 1. Architecture Focus & Roadmap

Brave Music is shipped for Linux (`amd64`) using CastLabs Electron (`45.5.0+wvcus` + Widevine CDM) paired with a pure Rust domain crate (`crates/brave-music-core` -> `brave-music-engine`) and bundled media binaries under `backend/bin/`.

Contributors can focus on:
- **Rust Core Library (`crates/brave-music-core`)**: Platform-agnostic library parsing, reconciliation, atomic persistence, and Cargo unit tests.
- **Desktop Services & Auth (`main.js`, `backend/services/`)**: Chrome CDP authentication sync (`YTMDevtoolsAuthService`), `DownloadService` extractors/metadata tagging, and Linux MPRIS2 integration.
- **Frontend Polish (`src/`)**: Responsive CSS down to `760x560`, Floating Download UX (`provider-download-float.js`), and Shields DOM filters (`webview-shields.js`).
- **Cross-Platform Roadmap**: Planned Windows desktop packaging and planned Tauri + Android System WebView mobile target (`docs/PORTING_PLAN.md`).

---

## 2. Contribution Standards

1. **Governance (`docs/RULES.md`)**: Brave Music is owned and governed by Codemo Open Source Labs under GPL-3.0-or-later.
2. **Design System (`docs/DESIGN-GUIDE.md`)**: Keep UI updates consistent with `src/styles/main.css` tokens and responsive bounds.
3. **Security (`docs/SECURITY.md`)**: Preserve `contextIsolation`, `persist:bravemusic` boundary checks, atomic writes, and zero telemetry.

---

## 3. Contributor Workflow

1. Fork and clone:
   ```bash
   git clone git@github.com:codemolabs/Brave-Music.git
   cd Brave-Music
   ```
2. Install dependencies & verify baseline:
   ```bash
   npm install
   npm test
   ```
3. Create a feature branch (`feat/short-name` or `fix/short-name`), commit with Conventional Commits (`feat(...): ...` / `fix(...): ...`), verify `npm test` passes, and open a PR against `main`.
