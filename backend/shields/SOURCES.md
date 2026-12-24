# Brave Shields Filter Lists & Scriptlet Resources Provenance

Files in this directory power Brave Music's native `adblock-rust` (`adblock` v0.14.0) Shields engine (`crates/brave-shields-native`) with Aggressive tracker, ad, and scriptlet blocking enabled by default.

## Included Files & Upstream Sources

1. **`brave-filters-standard.txt.gz`**
   - Upstream catalog: [`brave/adblock-resources` `list_catalog.json`](https://raw.githubusercontent.com/brave/adblock-resources/master/filter_lists/list_catalog.json) (Default Adblock & Privacy filter sets, mirrored via [`brave/adblock-lists-mirror`](https://github.com/brave/adblock-lists-mirror)).
   - Includes EasyList, EasyPrivacy, uBlock Origin Filters (`filters.txt`, `2020..2026`, `general`, `badware`, `privacy`, `resource-abuse`, `unbreak`, `quick-fixes`), and Brave Specific/Unbreak/Pageview lists.
   - Licenses: MPL-2.0 (`brave/adblock-lists`) and GPL-3.0 (`uAssets` / EasyList).

2. **`brave-filters-aggressive.txt.gz`**
   - Upstream sources: `brave-lists/brave-firstparty.txt` and `brave-lists/brave-firstparty-regional.txt` from [`brave/adblock-lists`](https://github.com/brave/adblock-lists).
   - License: MPL-2.0.

3. **`brave-resources.json.gz`**
   - Upstream sources: Brave custom scriptlets (`https://raw.githubusercontent.com/brave/adblock-resources/master/dist/resources.json`, MPL-2.0) merged with uBlock Origin scriptlets and `web_accessible_resources` (`https://github.com/gorhill/uBlock`, GPL-3.0-or-later) following `brave/brave-core-crx-packager`.

4. **`brave-music-shields.txt`**
   - Plaintext Brave Music first-party supplement extending Brave's YouTube & Spotify scriptlet/network rules specifically onto `music.youtube.com` and `open.spotify.com` (GPL-3.0-or-later).

## Refresh & Verify

To re-fetch the latest official upstream Brave lists and regenerate `CHECKSUMS.sha256`:

```bash
node scripts/update-shields-lists.js
cd backend/shields && sha256sum -c CHECKSUMS.sha256
```
