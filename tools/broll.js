// B-roll for the demo video, filmed from the signed-in Chrome window that tools/browser.js
// drives (Chrome's own screencast over the debug port, so only that page is captured, never
// the desktop). Clips go to broll/ (gitignored: they show the signed-in demo site), each with a
// line in broll/LOG.md saying what it shows and when, so the edit can find the moment later.
//
//   (every command also takes --wait-for "<text>": start filming once the page shows that text)
//   node tools/broll.js record <name> <seconds> [--scroll <px per second>] [--url <url>] [--note "<text>"]
//       a live clip at the page's own pace; --scroll moves down the page while filming
//   node tools/broll.js timelapse <name> <minutes> <every seconds> [--refresh "<button text>"] [--url <url>] [--note "<text>"]
//       one frame every N seconds, played back at 10 frames a second; --refresh clicks a button
//       (for example the catalog's Refresh) before each frame so the page keeps up; --reload
//       reloads the page instead (for a page that does not poll by itself)
//
// Before filming, check the page shows no secret: the recorder never types and never reads .env.

import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync, appendFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The project's broll/ folder, wherever the command is run from.
const OUT = fileURLToPath(new URL('../broll', import.meta.url));
const [cmd, name, a, b, ...rest] = process.argv.slice(2);
const opt = (k) => { const i = rest.indexOf(`--${k}`); return i >= 0 ? rest[i + 1] : undefined; };
if (!['record', 'timelapse'].includes(cmd) || !name || !a) {
  console.log('usage: record <name> <seconds> [--scroll px/s] [--url u] [--note t] | timelapse <name> <minutes> <every s> [--refresh text] [--url u] [--note t]');
  process.exit(1);
}
// For "record", the optional flags start at b.
if (cmd === 'record' && b) rest.unshift(b);

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const base = `${stamp}_${name.replace(/[^a-z0-9-]+/gi, '-')}`;
const frames = join(OUT, `${base}-frames`);
mkdirSync(frames, { recursive: true });

// Filming happens in a window of its own (same signed-in profile), marked by window.name so
// tools/browser.js never drives it; it is reused by the next clip.
const MARK = 'twinform-broll';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
const ctx = browser.contexts()[0];
async function filmWindow() {
  for (const x of ctx.pages()) if ((await x.evaluate(() => window.name).catch(() => '')) === MARK) return x;
  const cdp = await browser.newBrowserCDPSession();
  const opened = ctx.waitForEvent('page', { timeout: 30000 });
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', newWindow: true });
  const page = await opened;
  const { windowId } = await cdp.send('Browser.getWindowForTarget', { targetId });
  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { left: 40, top: 20, width: 1600, height: 1000, windowState: 'normal' } });
  await page.evaluate((m) => { window.name = m; }, MARK);
  return page;
}
const p = await filmWindow();
const url = opt('url');
if (url) {
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.evaluate((m) => { window.name = m; }, MARK); // a cross-site navigation can clear it
  await p.waitForTimeout(3000);
}
// Start only once the page shows what the clip is about. A Forge app renders inside an iframe
// that loads after the page, so look in every frame, not only the top one.
const waitFor = opt('wait-for');
async function shows(text, timeout) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    for (const f of p.frames()) {
      if (await f.getByText(text, { exact: false }).first().isVisible().catch(() => false)) return true;
    }
    await p.waitForTimeout(1000);
  }
  throw new Error(`the page never showed "${text}" within ${timeout / 1000} s`);
}
if (waitFor) await shows(waitFor, 90000);
await p.waitForTimeout(1500);
await p.bringToFront();

function encode(list, fps) {
  // A concat list with each frame's real duration, so a screencast (frames arrive only when the
  // page changes) plays at the speed it happened; the output is constant 30 fps H.264.
  const lines = [];
  list.forEach((f, i) => {
    lines.push(`file '${f.file.replace(/\\/g, '/')}'`);
    lines.push(`duration ${(i < list.length - 1 ? list[i + 1].t - f.t : 1 / fps).toFixed(3)}`);
  });
  lines.push(`file '${list[list.length - 1].file.replace(/\\/g, '/')}'`);
  const listFile = join(frames, 'list.txt');
  writeFileSync(listFile, lines.join('\n'));
  const mp4 = join(OUT, `${base}.mp4`);
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile,
    '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2,fps=30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', mp4], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`);
  return mp4;
}

let list = [];
const started = new Date();
if (cmd === 'record') {
  const seconds = Number(a);
  const scroll = Number(opt('scroll') || 0);
  const cdp = await p.context().newCDPSession(p);
  let n = 0;
  cdp.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
    const file = join(frames, `f${String(n++).padStart(6, '0')}.jpg`);
    writeFileSync(file, Buffer.from(data, 'base64'));
    list.push({ file, t: metadata.timestamp });
    await cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  // The wheel scrolls whatever is under the pointer: put it over the page's main content.
  const [w, h] = await p.evaluate(() => [window.innerWidth, window.innerHeight]);
  await p.mouse.move(w * 0.62, h * 0.6);
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 });
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    if (scroll) await p.mouse.wheel(0, scroll / 10).catch(() => {});
    await p.waitForTimeout(100);
  }
  await cdp.send('Page.stopScreencast');
  await p.waitForTimeout(300);
  if (!list.length) throw new Error('no frames arrived (is the window minimised?)');
  // Hold the last frame to the end of the clip, so a page that stopped changing still lasts.
  list.push({ file: list[list.length - 1].file, t: list[0].t + seconds });
} else {
  const minutes = Number(a);
  const every = Number(b || 30);
  const refresh = opt('refresh');
  const shots = Math.max(1, Math.round((minutes * 60) / every));
  for (let i = 0; i < shots; i++) {
    if (rest.includes('--reload') && i > 0) {
      await p.reload({ waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
      if (waitFor) await shows(waitFor, 60000).catch(() => {});
      await p.waitForTimeout(1500);
    } else if (refresh) {
      const btn = p.getByRole('button', { name: new RegExp(refresh, 'i') }).first();
      if (await btn.count().catch(() => 0)) await btn.click().catch(() => {});
      await p.waitForTimeout(4000);
    }
    const file = join(frames, `f${String(i).padStart(6, '0')}.jpg`);
    // A frame that cannot be taken (the window was busy or covered) is skipped, not fatal:
    // an hour-long timelapse should not end on one missed frame.
    const shot = await p.screenshot({ path: file, type: 'jpeg', quality: 92, timeout: 20000 }).catch((e) => {
      console.log(`frame ${i} skipped: ${e.message.split('\n')[0]}`);
      return null;
    });
    if (shot) list.push({ file, t: list.length / 10 });
    if (i < shots - 1) await p.waitForTimeout(Math.max(0, every * 1000 - (refresh ? 4000 : 0)));
  }
}

const mp4 = encode(list, 30);
rmSync(frames, { recursive: true, force: true });
const line = `- ${started.toISOString()} \`${base}.mp4\` (${cmd}, ${a}${cmd === 'timelapse' ? ` min every ${b}s` : ' s'}) ${p.url()}${opt('note') ? `: ${opt('note')}` : ''}\n`;
if (!existsSync(join(OUT, 'LOG.md'))) writeFileSync(join(OUT, 'LOG.md'), '# B-roll log\n\nOne line per clip: when it was filmed, the file, what it shows.\n\n');
appendFileSync(join(OUT, 'LOG.md'), line);
console.log(`saved ${mp4}`);
process.exit(0);
