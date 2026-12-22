// B-roll for the demo video, filmed from the signed-in Chrome window that tools/browser.js
// drives (Chrome's own screencast over the debug port, so only that page is captured, never
// the desktop). Clips go to broll/ (gitignored: they show the signed-in demo site), each with a
// line in broll/LOG.md saying what it shows and when, so the edit can find the moment later.
//
//   (every command also takes --wait-for "<text>": start filming once the page shows that text)
//   node tools/broll.js record <name> <seconds> [--scroll <px per second>] [--url <url>] [--note "<text>"]
//       a live clip at the page's own pace; --scroll moves down the page while filming
//       [--steps "click Developer Laptop; wait 3; scrollto What the agent decided; wait 2"]
//       acts on the page while filming: click <visible text>, css <selector> (clicks it),
//       scrollto <visible text>, scroll <px>, wait <seconds>, gone <text>, type <plain text> (into the focused
//       box; never a secret), pick <JSM question label> = <option>. A drawn pointer glides to each
//       target first (the screencast does not show the real cursor). The clip lasts until the
//       steps end plus a short hold, or <seconds>, whichever is longer.
//       [--prep rovo-twinform] before filming: Rovo chat open on a new conversation with the
//       Twinform agent chosen (typing in the agent search is not filmed).
//   Account avatars are hidden in every clip, so the signed-in person's photo is not filmed.
//   [--snow "/sp?id=sc_cat_item&sys_id=<id>"] films a page of the ServiceNow instance in .env
//       instead, in a headless browser of its own signed in through tools/env.js (the login is
//       never printed or typed on camera; the log names the path, never the instance).
//   node tools/broll.js timelapse <name> <minutes> <every seconds> [--refresh "<button text>"] [--url <url>] [--note "<text>"]
//       one frame every N seconds, played back at 10 frames a second; --refresh clicks a button
//       (for example the catalog's Refresh) before each frame so the page keeps up; --reload
//       reloads the page instead (for a page that does not poll by itself)
//
// Before filming, check the page shows no secret: the recorder never types on camera, and reads
// .env only for --snow, to sign in before filming starts.

import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync, appendFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { snowConn } from './env.js';
import { BRANDS } from './brands.js';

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
// ServiceNow is filmed in a headless browser of its own, signed in before filming starts.
const snowPath = opt('snow');
async function snowWindow() {
  const conn = snowConn();
  const own = await chromium.launch();
  const page = await own.newPage({ viewport: { width: 1600, height: 1000 } });
  await page.goto(`https://${conn.instance}/login.do`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.fill('#user_name', conn.user);
  await page.fill('#user_password', conn.password);
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }).catch(() => {}), page.click('#sysverb_login')]);
  await page.goto(`https://${conn.instance}${snowPath}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  return page;
}
const p = snowPath ? await snowWindow() : await filmWindow();
const url = snowPath ? undefined : opt('url');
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
      // Any visible match: the first one in the page can be a hidden copy (a title, a live region).
      const all = f.getByText(text, { exact: false });
      const n = await all.count().catch(() => 0);
      for (let i = 0; i < n; i++) if (await all.nth(i).isVisible().catch(() => false)) return true;
    }
    await p.waitForTimeout(1000);
  }
  throw new Error(`the page never showed "${text}" within ${timeout / 1000} s`);
}
if (waitFor) await shows(waitFor, 90000);
// The signed-in person's avatar sits in the site header: every avatar picture is hidden. The
// admin page names the ServiceNow instance it read: any instance address is blurred, by a
// MutationObserver, whose callback runs before the page paints, so no frame shows it in clear.
const privacy = async () => {
  for (const f of p.frames()) {
    await f.evaluate(async (BRANDS) => {
      if (window.tfPrivacy) return;
      window.tfPrivacy = true;
      // Grammarly draws its button inside input boxes; it is a browser extension, not the product.
      // On a ServiceNow portal the header carries ServiceNow's logo, a banner naming its product and
      // the admin's photo: the video shows no third party's mark, so the header is hidden whole.
      const SNOW = /\.service-now\.com$/.test(location.hostname) ? ' .announcement-wrapper, sp-announcement { display: none !important; } .navbar-brand, .navbar-brand-logo, header img, .navbar img, [class*="avatar"] { visibility: hidden !important; }' : '';
      const CSS = 'img[src*="avatar"], [data-testid*="avatar"] img { visibility: hidden !important; } .tf-blur { filter: blur(7px); } [class*="grammarly"], grammarly-extension, grammarly-desktop-integration, grammarly-popups { display: none !important; }' + SNOW;
      // On an Atlassian site, the signed-in person's name (and each part of it) is blurred too.
      let names = [];
      if (/\.atlassian\.net$/.test(location.hostname)) {
        const me = await fetch('/rest/api/3/myself', { headers: { Accept: 'application/json' } }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        if (me?.displayName) names = [me.displayName, ...me.displayName.split(/\s+/).filter((w) => w.length >= 3), me.emailAddress].filter(Boolean);
        // Every other person on the site too, by full name: an assignee, a portal customer (the demo
        // site's customers are film characters and a whiskey brand). Single words would blur Jira's
        // own text ("Grant", "Banner"). App accounts, bots and "Former user" stay readable.
        const people = await fetch('/rest/api/3/users/search?maxResults=200', { headers: { Accept: 'application/json' } }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
        for (const u of people) if (u.accountType !== 'app' && /\s/.test(u.displayName || '') && !/former user|bot\b|bitbucket|twinform/i.test(u.displayName)) names.push(u.displayName);
      }
      const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // Other companies' product names (BRANDS, from tools/brands.js, passed in) are blurred like a
      // name; the pattern is brands.js's brandPattern, written out here because this runs in the
      // page. Names go longest first, so "Jonathan Lee" is blurred whole rather than stopping at
      // the shorter "Jonathan".
      // Any email address, first: the portal's "on behalf of" shows "Name (address)", and the address
      // must blur from its first character, not only where a name part appears inside it.
      const RE = new RegExp([String.raw`[\w.+-]+@[\w-]+(?:\.[\w-]+)+`, String.raw`[a-z0-9-]+\.service-now\.com`, String.raw`\bdev\d{5,}\b`, ...names.sort((x, y) => y.length - x.length).map((n) => `\\b${esc(n)}\\b`), ...BRANDS.map((n) => `(?<![a-z0-9])${esc(n)}(?:e?s)?(?![a-z0-9])`)].join('|'), 'i');
      // The page and every open shadow root in it (Rovo's chat draws inside one) get the style,
      // a first scan and an observer of their own: a document's style and observer stop at a
      // shadow boundary.
      const observer = new MutationObserver((ms) => { for (const m of ms) scan(m.target.nodeType === 3 ? m.target.parentNode : m.target); });
      const attach = (root) => {
        if (root.tfAttached) return;
        root.tfAttached = true;
        const st = document.createElement('style');
        st.textContent = CSS;
        (root === document ? document.head : root).appendChild(st);
        observer.observe(root === document ? document.body : root, { childList: true, subtree: true, characterData: true });
        scan(root === document ? document.body : root);
      };
      function scan(root) {
        if (!root) return;
        const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
        const hits = [];
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (n.nodeType === 1) { if (n.shadowRoot) attach(n.shadowRoot); continue; }
          // Never inside a style or script: "zoom" is a brand and a CSS property.
          if (RE.test(n.textContent) && !n.parentElement?.closest('.tf-blur, style, script, noscript, textarea')) hits.push(n);
        }
        // Every match in the node, not only the first: "Amazon Linux v1 ... Amazon Linux v1 KeyName"
        // left the second one readable on 8 Dec.
        for (let n of hits) {
          for (let m = n.textContent.match(RE); m; m = n.textContent.match(RE)) {
            const mid = n.splitText(m.index);
            n = mid.splitText(m[0].length);
            const s = document.createElement('span');
            s.className = 'tf-blur';
            mid.replaceWith(s);
            s.appendChild(mid);
          }
        }
      }
      attach(document);
    }, BRANDS).catch(() => {});
  }
};
await privacy();
await p.waitForTimeout(1500);
await p.bringToFront();

// A drawn pointer for the steps: an arrow that glides to a point, and a ring when it clicks.
async function pointTo(x, y, clickIt) {
  await p.evaluate(([px, py]) => {
    let d = document.getElementById('tf-pointer');
    if (!d) {
      d = document.createElement('div');
      d.id = 'tf-pointer';
      d.innerHTML = '<svg width="28" height="28" viewBox="0 0 28 28"><path d="M4 2 L4 22 L9.5 17 L13 25 L16.5 23.5 L13 15.8 L20.5 15.8 Z" fill="#16181D" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
      Object.assign(d.style, { position: 'fixed', left: `${window.innerWidth * 0.6}px`, top: `${window.innerHeight * 0.55}px`, zIndex: 2147483647, pointerEvents: 'none', transition: 'left 650ms ease-in-out, top 650ms ease-in-out' });
      document.body.appendChild(d);
    }
    d.style.opacity = '1';
    requestAnimationFrame(() => { d.style.left = `${px - 4}px`; d.style.top = `${py - 2}px`; });
  }, [x, y]);
  await p.waitForTimeout(800);
  if (!clickIt) return;
  await p.evaluate(([px, py]) => {
    const r = document.createElement('div');
    Object.assign(r.style, { position: 'fixed', left: `${px - 14}px`, top: `${py - 14}px`, width: '28px', height: '28px', borderRadius: '50%', border: '3px solid #0F8A5F', zIndex: 2147483646, pointerEvents: 'none', transition: 'transform 450ms ease-out, opacity 450ms ease-out' });
    document.body.appendChild(r);
    requestAnimationFrame(() => { r.style.transform = 'scale(1.9)'; r.style.opacity = '0'; });
    setTimeout(() => r.remove(), 600);
  }, [x, y]);
  await p.mouse.click(x, y);
  // Once clicked, the pointer fades, so it does not sit on what the click opened.
  await p.evaluate(() => {
    const d = document.getElementById('tf-pointer');
    if (d) setTimeout(() => { d.style.transition += ', opacity 400ms ease'; d.style.opacity = '0'; }, 700);
  }).catch(() => {});
}
// The first visible element for a step's target, in any frame: a button or link by its exact
// name, then any element by its exact text, then by CSS.
async function target(how, what) {
  for (const f of p.frames()) {
    const tries = how === 'css' ? [f.locator(what)]
      : how === 'option' ? [f.getByRole('option', { name: what, exact: true })]
      : [f.getByRole('button', { name: what, exact: true }), f.getByRole('link', { name: what, exact: true }), f.getByText(what, { exact: true }),
        // A header button's name can carry a badge ("Twinform cutover DEV"): then by containing.
        f.getByRole('button', { name: what }), f.getByRole('link', { name: what })];
    for (const l of tries) {
      const n = await l.count().catch(() => 0);
      for (let i = 0; i < n; i++) if (await l.nth(i).isVisible().catch(() => false)) return l.nth(i);
    }
  }
  throw new Error(`step target not found: ${how} "${what}"`);
}
// Buttons a clip never clicks: an agent run spends Forge LLM, and a difference is accepted only
// by the person whose name goes on it.
const NEVER = /^(Rebuild with the agent|Accept in my name)$|^Let the agent work/i;
async function runSteps(steps) {
  for (const s of steps) {
    const [, verb, arg] = s.match(/^(\w+)\s*(.*)$/) || [];
    if (verb === 'wait') await p.waitForTimeout(Number(arg) * 1000);
    // gone <text>: waits (up to two minutes) until no frame shows the text, such as "is working".
    else if (verb === 'gone') {
      const end = Date.now() + 120000;
      const there = async () => { for (const f of p.frames()) if (await f.getByText(arg, { exact: false }).first().isVisible().catch(() => false)) return true; return false; };
      await p.waitForTimeout(3000);
      while (Date.now() < end && await there()) await p.waitForTimeout(500);
    }
    else if (verb === 'scroll') { await p.mouse.wheel(0, Number(arg)); await p.waitForTimeout(600); }
    // type <text>: types into whatever has focus, at a reading pace. Only plain visible text (a
    // default value), never a password or token: the step and its text are in the command line.
    else if (verb === 'type') { await p.keyboard.type(arg, { delay: 70 }); await p.waitForTimeout(500); await privacy(); }
    // pick <question label> = <option>: a JSM portal question's list, opened and chosen the way a
    // customer does (the label's "for" names the field to click), as two ordinary click steps.
    else if (verb === 'pick') {
      const [label, option] = arg.split('=').map((x) => x.trim());
      let forId = null;
      for (const f of p.frames()) {
        forId = await f.evaluate((l) => [...document.querySelectorAll('label[for]')].find((e) => e.innerText.replace(/\s*\*\s*$/, '').trim() === l)?.getAttribute('for') || null, label).catch(() => null);
        if (forId) break;
      }
      if (!forId) throw new Error(`no question labelled "${label}"`);
      await runSteps([`css [id="${forId}"]`, 'wait 0.8', `option ${option}`]);
    }
    else if (['click', 'css', 'scrollto', 'option'].includes(verb)) {
      if (verb !== 'scrollto' && NEVER.test(arg)) throw new Error(`refused: a clip never clicks "${arg}" (it spends Forge LLM or accepts a difference in someone's name)`);
      const el = await target(verb === 'css' ? 'css' : verb === 'option' ? 'option' : 'text', arg);
      await el.evaluate((e) => e.scrollIntoView({ behavior: 'smooth', block: 'center' }));
      await p.waitForTimeout(900);
      const box = await el.boundingBox();
      if (!box) throw new Error(`step target has no box: ${s}`);
      if (verb !== 'scrollto') {
        const x = box.x + Math.min(box.width / 2, 60);
        const y = box.y + box.height / 2;
        await pointTo(x, y, false);
        // The click lands on a point, not an element: check that point is still the target (the
        // page may have moved during the glide) and is none of the buttons a clip never clicks.
        const hit = await el.evaluate((e, [px, py]) => {
          // Inside a shadow root, the document only sees the host: ask the root itself.
          const root = e.getRootNode();
          const u = (typeof root.elementFromPoint === 'function' ? root : document).elementFromPoint(px, py);
          return { ok: Boolean(u && (e.contains(u) || u.contains(e))), text: (u?.closest('button, a')?.innerText || '').trim() };
        }, [x, y]).catch(() => ({ ok: false, text: '' }));
        if (!hit.ok || NEVER.test(hit.text)) throw new Error(`the point under the pointer is not "${arg}" (it is "${hit.text}"); nothing clicked`);
        await pointTo(x, y, true);
      }
      await p.waitForTimeout(400);
      await privacy();
    } else throw new Error(`unknown step: ${s}`);
  }
}
const steps = (opt('steps') || '').split(';').map((s) => s.trim()).filter(Boolean);

// Set the page up before filming starts, for what a step cannot do on camera (typing in a search).
// rovo-twinform: Rovo chat open, a new conversation, the Twinform agent chosen, its starters shown.
async function prep(name) {
  if (name !== 'rovo-twinform') throw new Error(`unknown --prep ${name}`);
  const input = p.getByText('Ask, @mention, or / for actions');
  await p.getByTestId('platform-ai-button').waitFor({ timeout: 60000 });
  await p.waitForTimeout(3000);
  if (!(await input.isVisible().catch(() => false))) await p.getByTestId('platform-ai-button').click();
  await input.waitFor({ timeout: 30000 });
  const fresh = p.getByTestId('rovo-chat-header-new-chat-button');
  if (await fresh.isEnabled().catch(() => false)) { await fresh.click(); await p.waitForTimeout(2000); }
  await p.getByTestId('agent-title-pressable').click();
  const search = p.getByPlaceholder('Search agents');
  await search.fill('Twinform');
  await p.waitForTimeout(2500);
  // The result is the "Twinform" just under the search box (the picker's list has no roles).
  const s = await search.boundingBox();
  let pick = null;
  for (const l of await p.getByText('Twinform', { exact: true }).all()) {
    const b = await l.boundingBox();
    if (b && b.y > s.y + s.height && b.y < s.y + s.height + 120 && b.x >= s.x - 10 && b.x < s.x + s.width) pick = l;
  }
  if (!pick) throw new Error('the Twinform agent is not in the Rovo agent picker');
  await pick.click();
  await p.getByTestId('rovo-agent-conversation-starter-0').waitFor({ timeout: 30000 });
  await p.waitForTimeout(1500);
}
if (opt('prep')) { await prep(opt('prep')); await privacy(); }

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
  const t0 = Date.now();
  if (steps.length) {
    await p.waitForTimeout(1200);
    // A step that misses ends the steps, not the clip: what was filmed until then is kept.
    try { await runSteps(steps); } catch (e) { console.log(`step failed, clip kept: ${e.message.split('\n')[0]}`); process.exitCode = 1; }
    await p.waitForTimeout(1500);
  }
  const end = t0 + seconds * 1000;
  while (Date.now() < end) {
    if (scroll) await p.mouse.wheel(0, scroll / 10).catch(() => {});
    await p.waitForTimeout(100);
  }
  const length = (Date.now() - t0) / 1000;
  await cdp.send('Page.stopScreencast');
  await p.waitForTimeout(300);
  if (!list.length) throw new Error('no frames arrived (is the window minimised?)');
  // Hold the last frame to the end of the clip, so a page that stopped changing still lasts.
  list.push({ file: list[list.length - 1].file, t: list[0].t + length });
} else {
  const minutes = Number(a);
  const every = Number(b || 30);
  const refresh = opt('refresh');
  const shots = Math.max(1, Math.round((minutes * 60) / every));
  for (let i = 0; i < shots; i++) {
    if (rest.includes('--reload') && i > 0) {
      await p.reload({ waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
      if (waitFor) await shows(waitFor, 60000).catch(() => {});
      // A reload drops the blur and its observer: put them back before the frame is taken.
      await privacy().catch(() => {});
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
const line = `- ${started.toISOString()} \`${base}.mp4\` (${cmd}, ${a}${cmd === 'timelapse' ? ` min every ${b}s` : ' s'}) ${snowPath ? `ServiceNow ${snowPath}` : p.url()}${opt('note') ? `: ${opt('note')}` : ''}\n`;
if (!existsSync(join(OUT, 'LOG.md'))) writeFileSync(join(OUT, 'LOG.md'), '# B-roll log\n\nOne line per clip: when it was filmed, the file, what it shows.\n\n');
appendFileSync(join(OUT, 'LOG.md'), line);
console.log(`saved ${mp4}`);
process.exit(process.exitCode || 0);
