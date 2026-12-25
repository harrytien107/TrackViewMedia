# TrackViewMedia

TrackViewMedia shows **publication dates**, **view counts**, **one-click copy tools**, and **selection/export tools** on public:

- Instagram Reels
- TikTok videos
- Facebook Reels
- YouTube Shorts (both `/@handle/shorts` and root `/@handle` channel pages)

It also integrates with **GSMR HQ** (`https://gsmr-hq.vercel.app/stats`) to quick-open client and foodie collab accounts, auto-fill 7-day view counts from visited profiles, and paste view counts directly into each row.

See [CHANGELOG.md](CHANGELOG.md) for full release notes.

## Install

### Thorium (recommended)

1. Download the latest `TrackViewMedia-Thorium-vX.Y.Z.crx` from [GitHub Releases](https://github.com/harrytien107/TrackViewMedia/releases).
2. Open `thorium://extensions`.
3. Enable **Developer mode** if needed.
4. Install the `.crx` file.

After the signed CRX is installed once, Thorium checks `thorium-updates.xml` in the background and installs newer stable signed releases automatically.

> `Load unpacked` is for development and does not auto-update.

### Chrome / Edge

1. Download and extract `TrackViewMedia-Chrome-vX.Y.Z.zip`.
2. Open `chrome://extensions` or `edge://extensions`.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the extracted folder (or `dist/` when building from source).

### Firefox

Install `TrackViewMedia-Firefox-vX.Y.Z-unsigned.xpi` (or a Mozilla-signed `.xpi` build for automatic updates).

## How to use

### Social profiles (Instagram, TikTok, Facebook, YouTube)

1. Open a supported profile's Reels, videos, or Shorts page (including YouTube root channel URLs like `https://www.youtube.com/@VietnamBible`).
2. TrackViewMedia overlays the publication date, view count, a **Copy views** button, and a `+` selection button on each detected video.
3. Click the **Copy views** button on any tile to copy a spreadsheet-ready integer (`1.2K` → `1200`, `11.3K` → `11300`, exact counts stay exact).
4. Click `+` to select videos, then open the extension popup to **Export CSV**, **Export JSON**, or **Copy selected views** (one per line for pasting into Google Sheets / Excel).
5. On an individual video page, use **Verify Video** in the popup to inspect or record a manual date and copy that video's views.

Selections stay saved across navigation and extension reloads.

### GSMR HQ `/stats` workflow

1. Open `https://gsmr-hq.vercel.app/stats`.
2. **Client & Foodie quick-open links:** Click `+ Set links` / `Edit` next to any client name — or `+ Foodie links` / `Edit foodie` on any Foodie collab post — to save Instagram, TikTok, Facebook, and YouTube URLs (or `@handle` shorthand). Once saved, use `IG ↗`, `TT ↗`, `FB ↗`, `YT ↗`, or `Open all` to launch their pages in adjacent tabs.
3. **Client Auto-fill:** As you browse a client's or foodie's social pages, TrackViewMedia passively caches discovered dates and view counts in your browser's local storage. Back on `/stats`, use **Auto-fill all views**, per-client **Auto-fill (N)**, or per-post **Auto-fill post** to populate empty `Views (7-day)` boxes by matching the posted date (±1 day for timezone offsets).
   - Auto-filled boxes show a clickable green `✓` badge on the left (click to inspect or switch the matched video).
   - When multiple videos match the same date, an amber **Pick (N)** button lets you choose the right video instead of guessing.
   - TrackViewMedia never clicks `Save stats` for you — review and save when ready.
4. **Quick Paste per row:** Every Views box on `Ready to log` and `Monthly input` has a **Paste** button on its right edge that reads your clipboard, converts abbreviated counts (`≈ 5.6K views` → `5600`), and fills the input in one click.
5. **Clear cache:** Use **Clear cache** in the `/stats` Auto-fill toolbar or in the extension popup to clear cached profile videos without removing your saved client/foodie links or export selections.

## Date behavior

TrackViewMedia only shows dates it can reliably obtain:

- Exact timestamp → exact local date/time
- Calendar date → calendar date
- Relative date → approximate date
- No reliable metadata → `Date unavailable`

It does not invent missing dates.

## Build from source

Requires Node.js 20+.

```bash
npm install
npm test
npm run build
npm run test:popup
```

| Browser | Build folder |
| --- | --- |
| Chrome / Edge MV3 | `dist/` |
| Firefox MV2 | `dist-firefox/` |
| Thorium MV2 | `dist-thorium/` |

## Releases

GitHub Actions packages Chrome, Firefox, and Thorium builds when a `v*` tag is pushed. Fully automatic tag releases require the `THORIUM_EXTENSION_KEY_B64` repository secret so every Thorium CRX keeps the same extension identity (`emnohnennfenceofedpnifgfjnbagdig`).

The release pipeline publishes and verifies the signed CRX first, and only then advances `thorium-updates.xml`. The local private signing key lives at `keys/thorium-extension.pem` and is excluded from Git.

## Privacy

- No TrackViewMedia backend server — nothing is uploaded anywhere.
- Selections, saved GSMR HQ links, and the Auto-fill profile video cache (capped at 60 profiles × 80 videos) are stored strictly locally in `chrome.storage.local`.
- Metadata requests are limited to the supported social platforms.

**Current version: v0.3.3**
