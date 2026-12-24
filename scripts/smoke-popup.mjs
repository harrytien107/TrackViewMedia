// Visual and interactive smoke test of the built popup with simulated extension APIs.
// This is NOT live-site validation or a replacement for loading dist/ as an extension.
import { createServer } from 'node:http';
import { access, readFile } from 'node:fs/promises';
import { delimiter, resolve, extname, sep } from 'node:path';
import { chromium } from 'playwright-core';

async function findChromeExecutable() {
  const explicit = [
    process.env.CHROME_PATH,
    process.env.CHROMIUM_PATH,
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  ].filter(Boolean);

  const commandNames = process.platform === 'win32'
    ? ['chrome.exe', 'msedge.exe', 'thorium.exe']
    : ['chrome', 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];
  const pathCandidates = (process.env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean)
    .flatMap((directory) => commandNames.map((name) => resolve(directory, name)));

  const platformCandidates = process.platform === 'win32'
    ? [
        process.env.PROGRAMFILES && resolve(process.env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'),
        process.env['PROGRAMFILES(X86)'] && resolve(process.env['PROGRAMFILES(X86)'], 'Google/Chrome/Application/chrome.exe'),
        process.env.LOCALAPPDATA && resolve(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
      ]
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
      : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];

  for (const candidate of [...explicit, ...pathCandidates, ...platformCandidates].filter(Boolean)) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Keep looking for another installed Chromium-based browser.
    }
  }

  throw new Error('No Chromium-based browser found. Set CHROME_PATH to the browser executable.');
}

const root = resolve('dist');
const manifest = JSON.parse(await readFile(resolve(root, 'manifest.json'), 'utf8'));
const server = createServer(async (req, res) => {
  const path = resolve(root, decodeURIComponent((req.url ?? '/').split('?')[0].replace(/^\//, '')));
  if (!path.startsWith(`${root}${sep}`)) { res.writeHead(403).end(); return; }
  try {
    const bytes = await readFile(path);
    const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.json': 'application/json' };
    res.writeHead(200, { 'content-type': mime[extname(path)] ?? 'application/octet-stream' }).end(bytes);
  } catch { res.writeHead(404).end(); }
});

const sample = {
  platform: 'Instagram', username: 'ssam_kbbq', video_id: 'ABC_12',
  video_url: 'https://www.instagram.com/reel/ABC_12/', caption: 'Korean BBQ',
  published_at: '2026-11-18T12:00:00.000Z', views: '1.2K', views_exact: false,
  likes: 25, likes_exact: true, comments: null, comments_exact: null,
  collected_at: '2026-11-18T13:00:00.000Z',
};

let browser;
let context;
try {
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const executablePath = await findChromeExecutable();
  browser = await chromium.launch({
    headless: true,
    executablePath,
  });
  context = await browser.newContext({
    viewport: { width: 400, height: 580 },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();
  await page.addInitScript(({ record, extensionManifest }) => {
    const state = {
      [`selected:${record.platform}:${record.video_id}`]: record,
      'tvm_captured_profile_videos:v1': {
        'Instagram:ssam_kbbq': [
          {
            video_id: 'ABC_12',
            video_url: 'https://www.instagram.com/reel/ABC_12/',
            platform: 'Instagram',
            day: '2026-11-18',
            utc_day: '2026-11-18',
            date_label: '18 Nov 2026',
            views_number: '1200',
            views_display: '≈ 1.2K',
            views_exact: false,
            caption: 'Korean BBQ',
            updated_at: 1000,
          },
          {
            video_id: 'DEF_34',
            video_url: 'https://www.instagram.com/reel/DEF_34/',
            platform: 'Instagram',
            day: '2026-11-20',
            utc_day: '2026-11-20',
            date_label: '20 Nov 2026',
            views_number: '3400',
            views_display: '≈ 3.4K',
            views_exact: false,
            caption: 'BBQ 2',
            updated_at: 1001,
          },
        ],
      },
    };
    window.chrome = {
      runtime: { getManifest: () => extensionManifest },
      tabs: {
        query: async () => [{ url: 'https://www.instagram.com/ssam_kbbq/reels/', id: 1 }],
        sendMessage: async () => ({ platform: 'Instagram', username: 'ssam_kbbq', kind: 'profile' }),
      },
      storage: {
        local: {
          get: async (key) => key === null ? { ...state } : { [key]: state[key] },
          remove: async (keys) => {
            for (const key of Array.isArray(keys) ? keys : [keys]) delete state[key];
          },
        },
        onChanged: { addListener() {}, removeListener() {} },
      },
      downloads: {
        download: async (options) => {
          window.__downloaded = {
            filename: options.filename,
            text: await (await fetch(options.url)).text(),
          };
          return 1;
        },
      },
    };
  }, { record: sample, extensionManifest: manifest });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/popup.html`);
  await page.getByText('1', { exact: true }).first().waitFor();
  if (!(await page.locator('body').innerText()).includes('ssam_kbbq')) throw new Error('Current profile missing');
  if (!(await page.locator('body').innerText()).includes(`v${manifest.version}`)) throw new Error('Incorrect popup version');
  await page.getByRole('button', { name: 'Export JSON' }).click();
  await page.getByText('Exported 1 selected video.').waitFor();
  const download = await page.evaluate(() => window.__downloaded);
  const actual = JSON.parse(download.text);
  if (download.filename.endsWith('.json') !== true || actual.length !== 1 || actual[0].video_id !== sample.video_id) {
    throw new Error('Incorrect exported JSON');
  }
  await page.getByRole('button', { name: 'Copy selected views' }).click();
  await page.getByText('Copied 1 view count.').waitFor();
  const copiedSelected = await page.evaluate(() => navigator.clipboard.readText());
  if (copiedSelected !== '1200') {
    throw new Error(`Expected clipboard "1200", got "${copiedSelected}"`);
  }
  await page.getByRole('button', { name: 'Clear selection' }).click();
  await page.getByText('Selections cleared.').waitFor();
  if (!(await page.getByRole('button', { name: 'Copy selected views' }).isDisabled())) {
    throw new Error('Copy selected views should be disabled when selection is empty');
  }
  await page.getByText('2 videos across 1 profile').waitFor();
  await page.getByRole('button', { name: 'Clear cache' }).click();
  await page.getByText('Auto-fill cache cleared (saved links kept).').waitFor();
  if (!(await page.getByRole('button', { name: 'Clear cache' }).isDisabled())) {
    throw new Error('Clear cache should be disabled after clearing cache');
  }
  if (pageErrors.length) throw new Error(`Popup runtime errors: ${pageErrors.join('; ')}`);

  const videoPage = await context.newPage();
  await videoPage.addInitScript((extensionManifest) => {
    const records = {};
    const listeners = [];
    const publish = (entries) => {
      for (const listener of listeners) listener(
        Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, { newValue: value }])), 'local',
      );
    };
    window.chrome = {
      runtime: { getManifest: () => extensionManifest },
      tabs: {
        query: async () => [{ id: 2, url: 'https://www.tiktok.com/@chef/video/123' }],
        sendMessage: async (_tab, message) => message.type === 'get-context'
          ? { platform: 'TikTok', username: 'chef', kind: 'video' }
          : {
            record: {
              platform: 'TikTok', username: 'chef', video_id: '123',
              video_url: 'https://www.tiktok.com/@chef/video/123', caption: null,
              published_at: '2026-11-17T11:00:00.000Z', published_date: null,
              views: 250, views_exact: true, likes: null, likes_exact: null,
              comments: null, comments_exact: null, collected_at: '2026-11-18T12:00:00.000Z',
              date_precision: 'timestamp', date_source: 'video_page', views_source: 'video_page',
            },
            diagnostics: { scripts_checked: 2, date_source: 'video_page', views_source: 'video_page' },
          },
      },
      storage: {
        local: {
          get: async (key) => key === null ? { ...records } : { [key]: records[key] },
          set: async (entries) => { Object.assign(records, entries); publish(entries); },
          remove: async (keys) => {
            for (const key of Array.isArray(keys) ? keys : [keys]) delete records[key];
          },
        },
        onChanged: { addListener: (listener) => listeners.push(listener), removeListener() {} },
      },
      downloads: {
        download: async (options) => {
          window.__downloaded = { text: await (await fetch(options.url)).text() };
          return 1;
        },
      },
    };
  }, manifest);
  const videoErrors = [];
  videoPage.on('pageerror', (error) => videoErrors.push(error.message));
  await videoPage.goto(`http://127.0.0.1:${server.address().port}/popup.html`);
  await videoPage.getByRole('button', { name: 'Verify Video' }).click();
  await videoPage.getByText(/^Source: video_page/).waitFor();
  await videoPage.getByRole('button', { name: 'Copy views', exact: true }).click();
  await videoPage.getByText('Copied views: 250').waitFor();
  const copiedVideo = await videoPage.evaluate(() => navigator.clipboard.readText());
  if (copiedVideo !== '250') {
    throw new Error(`Expected clipboard "250", got "${copiedVideo}"`);
  }
  await videoPage.getByLabel('Date shown on the video').fill('Nov 18');
  await videoPage.getByRole('button', { name: 'Save date' }).click();
  await videoPage.getByText('Manual date saved for this video with its stated precision.').waitFor();
  await videoPage.getByText(/^Source: manual/).waitFor();
  await videoPage.getByRole('button', { name: 'Add to export' }).click();
  await videoPage.getByText('Video added to selected exports.').waitFor();
  await videoPage.getByRole('button', { name: 'Export JSON' }).click();
  await videoPage.getByText('Exported 1 selected video.').waitFor();
  const selectedVideo = JSON.parse((await videoPage.evaluate(() => window.__downloaded)).text)[0];
  if (selectedVideo.published_at !== null || selectedVideo.published_label !== 'Nov 18' ||
    selectedVideo.date_precision !== 'month_day' || selectedVideo.date_source !== 'manual') {
    throw new Error('Manual verification was not preserved in exported JSON');
  }
  if (videoErrors.length) throw new Error(`Video popup runtime errors: ${videoErrors.join('; ')}`);
  console.log('Popup smoke test passed: profile, selection, JSON export, copy views, clear, video verification and manual correction.');
} finally {
  await context?.close();
  await browser?.close();
  server.closeAllConnections?.();
  await new Promise((done) => server.close(done));
}
