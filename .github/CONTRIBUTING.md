# Contributing to Brave Music

Welcome to the Brave Music developer community governed by **[Codemo Open Source Labs (COSL)](https://github.com/codemolabs)** within the **[Codemo Teams](https://codemoteams.org)** ecosystem.

Brave Music is an open-source, privacy-first desktop music client combining CastLabs Chromium (`Electron 45.5.0+wvcus`) and a compiled Rust library core (`crates/brave-music-core`).

---

## 1. Quick Links to Official Documentation

| Guide | Description | Direct Link |
| :--- | :--- | :--- |
| **Contributor Workflow** | Roadmap areas and PR workflow | [**docs/CONTRIBUTION.md**](../docs/CONTRIBUTION.md) |
| **Developer Guide** | Setup, Electron + Rust core architecture, tests, and packaging | [**docs/DEV-GUIDE.md**](../docs/DEV-GUIDE.md) |
| **Design Specifications** | Dark surface tokens, responsive `760x560` bounds, Download Float, modals | [**docs/DESIGN-GUIDE.md**](../docs/DESIGN-GUIDE.md) |
| **Project Rules & Legal** | Governance, ownership, and GPL-3.0 licensing terms | [**docs/RULES.md**](../docs/RULES.md) |
| **Installation & Setup** | Linux `.deb`, `.snap`, npm, and source installation | [**docs/INSTALL.md**](../docs/INSTALL.md) |
| **Changelog & Releases** | Version notes and SHA-256 verification checksums | [**docs/RELEASE.md**](../docs/RELEASE.md) |
| **Security Policy** | Vulnerability disclosure, sandboxing, and auth boundaries | [**docs/SECURITY.md**](../docs/SECURITY.md) |
| **Credits & Licenses** | Upstream technologies and acknowledgments | [**docs/CREDITS.md**](../docs/CREDITS.md) |

---

## 2. Pull Request Checklist

1. Follow `docs/RULES.md`, `docs/DESIGN-GUIDE.md`, and `docs/SECURITY.md`.
2. Run `npm test` (`cargo test` + JS syntax checks) before opening a PR against `main`.
3. Complete the [Pull Request Template](pull_request_template.md).

---

## 3. Community & Support

- **Discord Server**: [Join COSL Discord](https://discord.gg/wD9d5Er7a)
- **Support Guide**: [SUPPORT.md](SUPPORT.md)
- **Code of Conduct**: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- **Contact**: `cosl@codemoteams.org`
