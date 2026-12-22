# Design System and UI/UX Guidelines: Brave Music

This guide defines the visual tokens, typography, window geometry, and component behavior implemented in `src/styles/main.css` and `src/index.html`.

---

## 1. Visual Philosophy

- **Ultra-Dark Surface Hierarchy**: Low-emission slate-black backgrounds maximize contrast for album artwork, lyrics, and embedded Spotify / YouTube Music themes.
- **Material Clarity over Noise**: Clean borders, direct status feedback, and restrained animations without decorative clutter badges.
- **Light Information Modals**: Secondary informational dialogs (`#about-modal` and `#auth-sync-modal`) use clean high-contrast white sheets cleanly separated from the dark media workspace.

---

## 2. Color Tokens (`src/styles/main.css`)

| Token Name | Value | Usage |
| :--- | :--- | :--- |
| `--bg-base` | `#07080c` | Root window background |
| `--bg-surface` | `#0e1017` | Header bar (`58px`), panels, and bottom player bar (`66px`) |
| `--bg-surface-elevated` | `#151822` | Modals, drawers, and elevated controls |
| `--bg-surface-hover` | `#1b1f2d` | Interactive hover states |
| `--bg-card` | `#12141c` | Library, download, and collection cards |
| `--border-subtle` | `rgba(255, 255, 255, 0.07)` | Container borders and hairlines |
| `--text-main` | `#f0f2f7` | Primary titles and track labels |
| `--text-secondary` | `#8e97ab` | Artist subtitles and metadata |
| `--text-muted` | `#575f73` | Secondary captions and timestamps |
| `--accent-brave` | `#fb542b` | Primary action accents, shields badge, and Brave orange highlights |
| `--accent-spotify` | `#1ed760` | Spotify tab and status accents |
| `--accent-yt` | `#ff0033` | YouTube Music tab and status accents |

---

## 3. Window Sizing & Responsiveness

- **Standard Bounds (`main.js`)**: Default window size `1280x800`, minimum constrained size `760x560` clamped to display work area (`clampWindowBounds`).
- **Desktop Resize & Window Controls**: Edge/corner perimeter resize grips (`.window-resize-handle`) paired with an Ubuntu/Linux desktop window controls menu (`Window Size` presets via `showWindowMenu`) and titlebar double-click maximize toggle.
- **Compact Breakpoints**: Header pills, download cards, library table columns, and bottom player controls adapt cleanly down to `760x560` without overflowing or obscuring main controls with notifications.

---

## 4. Key UI Surfaces

1. **Top Navigation Bar (`.app-header`)**:
   - Left: Back/forward history buttons and pill tabs (`YouTube Music`, `Spotify`, `Downloads` with track count and active download counter `.dl-activity-badge`).
   - Center: `Brave Music` brand wordmark (`AnandaBlack`).
   - Right: Shields blocked counter, Account Sign-In button (`#btn-auth-sync`), Refresh, Info button (`#btn-about`), Browser Settings/Permissions dropdown, and Window Controls (`Minimize`, `Maximize`, `Close`).
2. **Floating Download Control (`src/js/provider-download-float.js`)**:
   - Circular icon button when idle that expands to reveal a clean Download label on pointer hover.
   - Opens a dark popup anchored near the float for track/playlist format selection and stacked multi-download progress rows mirrored inside the **Downloads** tab.
3. **Downloads & Offline Library**:
   - Displays concurrent active downloads (`createOrUpdateDownloadCard`) with quiet single-action cancel (`cancelDownload`), auto-synced folder contents (`LibraryService` `fs.watch`), Collections cards with 2x2 collage covers, and `Select`-only multi-track batch deletion (no inline row trash buttons).
4. **Simple White Information Modal (`#about-modal`)**:
   - Clean white modal presenting the official `src/assets/cosl-logo.png` lockup, developer card (`Uzair Shahid`), concise community funding note (`cosl@codemoteams.org`), and three crisp action buttons: **Email Us**, **Update** (linked to GitHub Releases), and **Report**.
