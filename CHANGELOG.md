# Changelog

All notable changes to TrackViewMedia are documented here.

## [v0.3.3](https://github.com/harrytien107/TrackViewMedia/releases/tag/v0.3.3)

### Added
- **Client Auto-fill on GSMR HQ `/stats`:** Passively caches discovered video dates and view counts in `chrome.storage.local` while you browse Instagram, TikTok, Facebook, and YouTube profiles (capped at 60 profiles × 80 videos).
- **Flexible Auto-fill triggers:** Added a global **Auto-fill all views** toolbar at the top of `Ready to log`, per-client **Auto-fill (N)** buttons on client headers, and per-post **Auto-fill post** buttons on individual post cards.
- **Ambiguous match & video switcher picker:** Matches posts by posted date (exact day first, then ±1 day for timezone offsets). Displays a clickable green `✓` indicator on the left side of auto-filled Views boxes (click to inspect or switch videos) and an amber **Pick (N)** dropdown when multiple videos match the same date.
- **Per-row Paste button:** Added a compact Paste button on the right edge inside every Views input box on both `Ready to log` and `Monthly input` that parses clipboard values (`1200`, `1.2K`, `≈ 5.6K views`, `12,345`) into plain numbers and updates React state directly.
- **Foodie collab links & Auto-fill:** Detects Foodie collab posts (`Foodie: ...` / `.ptag-foodie`) and gives each foodie creator their own independent platform links (`+ Foodie links` / `Edit foodie`), quick-open buttons, and Auto-fill support (including `Other` platform rows).
- **Clear cache controls:** Added **Clear cache** buttons on both the `/stats` Auto-fill toolbar and inside the extension popup (showing cached video and profile counts; clears cached profile videos while keeping saved client/foodie links and export selections).

## [v0.3.2](https://github.com/harrytien107/TrackViewMedia/releases/tag/v0.3.2)

### Added
- **GSMR HQ `/stats` quick-open platform buttons:** Injects `IG ↗`, `TT ↗`, `FB ↗`, `YT ↗`, and `Open all` buttons next to every client name on `Ready to log` and on the active client header in `Monthly input`.
- **Inline client URL manager:** Added `+ Set links` / `Edit` modal on `/stats` accepting full URLs or `@handle` shorthand (persisted in `chrome.storage.local` and synced across tabs).
- **Multi-tab opening via background worker:** `Open all` opens all configured client platforms in adjacent tabs via `chrome.tabs.create` without triggering browser popup blockers.
- **Expanded YouTube channel URL support:** Recognizes YouTube Shorts on root channel URLs (e.g. `https://www.youtube.com/@VietnamBible`), `/featured`, and `/channel|/c|/user` URLs in addition to `/@handle/shorts`.

### Fixed
- Replaced `innerHTML` overlay rendering with Trusted-Types-safe DOM/SVG creation so overlays render reliably under strict YouTube `TrustedHTML` enforcement.
- Preferred thumbnail links over title links inside YouTube Shorts lockups when placing overlays.
- Fixed YouTube accessibility-text view parsing so worded counts (`"2 thousand views"`) and titles containing digits (`"Pt. 2, 1.5K views"`) are not misread as single-digit exact views.

## [v0.3.1](https://github.com/harrytien107/TrackViewMedia/releases/tag/v0.3.1)

### Added
- **One-click copy view count on video tiles:** Added a copy button next to the views badge on Instagram, TikTok, Facebook, and YouTube Shorts overlays (`28×30px` hit target, isolated from card navigation/selection, with `✓` confirmation).
- **Spreadsheet-ready number formatting:** Automatically expands abbreviated view counts (`1.2K` → `1200`, `11.3K` → `11300`, `2.5M` → `2500000`) while keeping exact counts verbatim.
- **Popup copy buttons:** Added **Copy views** in the `Verify Video` card and **Copy selected views** in the bulk export section (newline-separated rows aligned with CSV/JSON exports).

## [v0.3.0](https://github.com/harrytien107/TrackViewMedia/releases/tag/v0.3.0)

### Added
- Native Thorium MV2 signed CRX auto-update release channel (`thorium-updates.xml`) with pinned extension ID `emnohnennfenceofedpnifgfjnbagdig` and automated CRX verification.

## [v0.2.8](https://github.com/harrytien107/TrackViewMedia/releases/tag/v0.2.8) and earlier

- Added YouTube Shorts support (tile view extraction, `ytInitialData` hydration parsing, continuous date lookups, and thumbnail overlay targeting).
- Improved Facebook Reel metadata resolution, Relay script parsing, and persistent date caching.
- Added individual video verification (`Verify Video`) and manual date entry with precision tracking.
- Added CSV/JSON export with formula-injection protection and Firefox MV2 / Chrome MV3 / Thorium MV2 multi-browser builds.
