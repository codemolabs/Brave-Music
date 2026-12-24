# Bundled Linux Binaries & Provenance (`backend/bin/`)

All third-party binaries in this directory are verified against `CHECKSUMS.sha256` during tests (`npm test`) and Linux package builds (`Install/Linux/build-deb.sh` and `Install/Linux/build-snap.sh`).

| Artifact | Version / Source | Verification |
|---|---|---|
| `yt-dlp` | `2026.12.12` — [yt-dlp/yt-dlp releases](https://github.com/yt-dlp/yt-dlp/releases) | Verified via `CHECKSUMS.sha256` |
| `ffmpeg`, `ffprobe`, `libav*.so`, `libsw*.so` | `ffmpeg n7.1` — [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds/releases) | Verified via `CHECKSUMS.sha256` |
| `qjs` | `QuickJS 2025-04-26` — [bellard.org/quickjs](https://bellard.org/quickjs/) | Verified via `CHECKSUMS.sha256` |
| `node` | Project-owned wrapper resolving host Node.js binary (`>=22.12.0`) without `ELECTRON_RUN_AS_NODE` loops | Verified via `CHECKSUMS.sha256` |
| `brave-music-engine` | Compiled from [crates/brave-music-core](../../crates/brave-music-core) via `cargo build --release` | Built from checked-in Rust source on every package build |

To verify checked-in binaries locally:

```bash
(cd backend/bin && sha256sum -c CHECKSUMS.sha256)
```
