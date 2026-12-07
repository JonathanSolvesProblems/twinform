// Drive a separate Chrome window step by step, for the setup pages that need a person to
// sign in (Atlassian, ServiceNow). The person signs in by hand; every other click is a
// command here. The profile and screenshots live outside the project (and outside OneDrive),
// because they hold session cookies.
//
//   node tools/browser.js open <url>          open (or reuse) the window and go to url
//   node tools/browser.js shot                screenshot + what can be clicked
//   node tools/browser.js click "<name>" [last|n]   click a button/link/tab by its visible name
//   node tools/browser.js check "<name>"      tick a checkbox by its label
//   node tools/browser.js fill "<label>" "<value>"
//   node tools/browser.js press <key>
//   node tools/browser.js wait-url <regex> [seconds]   wait until the address matches (sign-in)
//   node tools/browser.js text                the page's visible text
//   node tools/browser.js forge-login         read the API token shown on the page and run
//                                             forge login with it; the token is never printed

import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const HOME = join(process.env.LOCALAPPDATA || process.env.HOME, 'twinform-browser');
const PROFILE = join(HOME, 'profile');
const SHOTS = join(HOME, 'shots');
const PORT = 9333;
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);

async function connect({ launch = false } = {}) {
  try {
    return await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 8000 });
  } catch {
    if (!launch) throw new Error('No browser window open; run: node tools/browser.js open <url>');
    mkdirSync(PROFILE, { recursive: true });
    // Keep painting windows that are covered or in the background: tools/broll.js films one
    // window while this one is driven, and Chrome otherwise stops a covered window's frames,
    // which hangs a screenshot.
    const keepPainting = ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
      '--disable-background-timer-throttling', '--disable-features=CalculateNativeWinOcclusion'];
    spawn(CHROME, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check', '--window-size=1280,900', ...keepPainting, 'about:blank'], { detached: true, stdio: 'ignore' }).unref();
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      try { return await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 8000 }); } catch { /* starting */ }
    }
    throw new Error('Chrome did not start');
  }
}

// The window tools/broll.js films in is left alone, so a long recording is never navigated away.
async function page(browser) {
  const ctx = browser.contexts()[0];
  const pages = [];
  for (const p of ctx.pages()) {
    if (p.url().startsWith('devtools:')) continue;
    if ((await p.evaluate(() => window.name).catch(() => '')) === 'twinform-broll') continue;
    pages.push(p);
  }
  return pages[pages.length - 1] || ctx.newPage();
}

// ServiceNow classic pages render inside an iframe named gsft_main; commands act there when it exists.
const scope = (p) => p.frames().find((fr) => fr.name() === 'gsft_main') || p;

async function report(p) {
  await p.waitForLoadState('domcontentloaded').catch(() => {});
  await p.waitForTimeout(800);
  mkdirSync(SHOTS, { recursive: true });
  const file = join(SHOTS, 'latest.png');
  await p.screenshot({ path: file }).catch(() => {});
  const S = scope(p);
  if (S !== p) await S.waitForLoadState('domcontentloaded').catch(() => {});
  const items = await S.evaluate(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    // Never an input's value: it can be a secret (a token shown once, a password).
    const name = (e) => (e.getAttribute('aria-label') || (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' ? '' : e.innerText) || (e.type === 'submit' || e.type === 'button' ? e.value : '') || e.placeholder || e.getAttribute('title') || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    const out = [];
    // Pages built from web components keep their controls in shadow roots: look inside them.
    const all = [];
    const walk = (root) => {
      for (const e of root.querySelectorAll('*')) {
        if (e.matches('button, a[href], [role=button], [role=tab], [role=menuitem], input, select, textarea, [role=checkbox]')) all.push(e);
        if (e.shadowRoot) walk(e.shadowRoot);
      }
    };
    walk(document);
    for (const e of all) {
      if (!vis(e)) continue;
      const tag = e.tagName.toLowerCase();
      const kind = tag === 'input' ? `input:${e.type}` : e.getAttribute('role') || tag;
      const n = name(e) || (e.labels && e.labels[0] ? e.labels[0].innerText.trim() : '');
      if (n || tag === 'input') out.push(`${kind}: ${tag === 'input' && e.type === 'password' ? '(password field)' : n}`);
    }
    return [...new Set(out)].slice(0, 60);
  }).catch(() => []);
  console.log(`url: ${p.url()}\ntitle: ${await p.title().catch(() => '')}\nscreenshot: ${file}`);
  console.log(items.map((x) => `  ${x}`).join('\n'));
}

function target(page, name, which) {
  const p = scope(page);
  const re = new RegExp(`^\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'i');
  const loc = p.getByRole('button', { name: re })
    .or(p.getByRole('link', { name: re }))
    .or(p.getByRole('tab', { name: re }))
    .or(p.getByRole('menuitem', { name: re }));
  return which === 'last' ? loc.last() : /^\d+$/.test(which || '') ? loc.nth(Number(which)) : loc.first();
}

const [cmd, a, b] = process.argv.slice(2);
const browser = await connect({ launch: cmd === 'open' });
const p = await page(browser);
try {
  switch (cmd) {
    case 'open':
      if (a) await p.goto(a, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await p.bringToFront();
      await report(p);
      break;
    case 'shot':
      await report(p);
      break;
    case 'click': {
      let t = target(p, a, b);
      if (!(await t.count())) t = scope(p).getByText(a, { exact: false }).first();
      await t.click({ timeout: 10000 });
      await report(p);
      break;
    }
    case 'check':
      await scope(p).getByLabel(a).first().check({ timeout: 10000 });
      await report(p);
      break;
    case 'fill':
      await scope(p).getByLabel(a).or(scope(p).getByPlaceholder(a)).first().fill(b ?? '', { timeout: 10000 });
      await report(p);
      break;
    case 'press':
      await p.keyboard.press(a);
      await report(p);
      break;
    case 'wait-url': {
      const re = new RegExp(a);
      const until = Date.now() + Number(b || 600) * 1000;
      while (!re.test(p.url()) && Date.now() < until) await p.waitForTimeout(1000);
      console.log(re.test(p.url()) ? 'matched' : 'timed out');
      await report(p);
      break;
    }
    case 'text':
      console.log((await scope(p).innerText('body')).slice(0, 6000));
      break;
    case 'frames':
      for (const fr of p.frames()) console.log(`  name="${fr.name()}" url=${fr.url().slice(0, 160)}`);
      break;
    case 'fill-env': {
      // Fill a field with a value from .env, by variable name; the value is never printed.
      const { loadEnv } = await import('./env.js');
      const v = loadEnv()[b];
      if (!v) throw new Error(`${b} is not set in .env`);
      await scope(p).getByLabel(a).or(scope(p).getByPlaceholder(a)).first().fill(v, { timeout: 10000 });
      console.log(`filled "${a}" from ${b}`);
      break;
    }
    case 'upload': {
      // Put a file into the page's (first) file input.
      await scope(p).locator('input[type=file]').first().setInputFiles(a, { timeout: 10000 });
      console.log(`attached ${a}`);
      break;
    }
    case 'has': {
      // Whether text is on the page (shadow DOM included), without printing the page.
      const until = Date.now() + Number(b || 0) * 1000;
      let n = await p.getByText(a, { exact: false }).count();
      while (!n && Date.now() < until) { await p.waitForTimeout(5000); n = await p.getByText(a, { exact: false }).count(); }
      console.log(n ? 'yes' : 'no');
      break;
    }
    case 'snow-env': {
      // ServiceNow developer portal, "Manage my instance": reveal the password with its eye
      // toggle, read it, mask it again, and write URL, user and password to .env.
      // Nothing secret is printed, and no screenshot is taken while it is shown.
      const MASK = /\*{6,}/;
      const label = await p.getByText('Current password', { exact: true }).first().elementHandle({ timeout: 10000 });
      const box = await label.evaluateHandle((l, src) => {
        const mask = new RegExp(src);
        let c = l.parentElement;
        for (let i = 0; i < 4 && c; i++) {
          if (mask.test(c.textContent || '')) return c;
          c = c.parentElement || (c.getRootNode() && c.getRootNode().host) || null;
        }
        return l.parentElement;
      }, MASK.source);
      const isMasked = () => box.evaluate((c, src) => new RegExp(src).test(c.textContent || ''), MASK.source);
      const toggle = (await box.evaluateHandle((c) => c.querySelector('button, [role=button], now-button-iconic, svg, [class*=eye i], [aria-label*=password i]'))).asElement();
      if (!toggle || !(await isMasked())) { console.log('could not find the masked password or its toggle'); break; }
      await toggle.click();
      await p.waitForTimeout(800);
      const password = await box.evaluate((c) => {
        const t = (c.innerText || c.textContent || '').replace('Current password', '').trim();
        const words = t.split(/\s+/).filter((w) => w && !/^\*+$/.test(w));
        return words.length === 1 && words[0].length >= 8 ? words[0] : null;
      });
      if (!(await isMasked())) await toggle.click().catch(() => {});
      const remasked = await isMasked();
      const URL_RE = /https:\/\/dev\d+\.service-now\.com/;
      const url = ((await p.content()).match(URL_RE) || [])[0]
        || ((await p.getByText(URL_RE).first().textContent().catch(() => '')) || '').trim();
      if (!password || !url) { console.log(`not saved: url ${url ? 'ok' : 'missing'}, password ${password ? 'ok' : 'missing'}; masked again: ${remasked}`); break; }
      const { readFileSync, writeFileSync } = await import('node:fs');
      const env = existsSync('.env') ? readFileSync('.env', 'utf8') : '';
      const keep = env.split(/\r?\n/).filter((l) => l && !/^SNOW_(INSTANCE|USER|PASSWORD)=/.test(l));
      const host = url.replace(/^https:\/\//, '').replace(/\/$/, '');
      keep.push(`SNOW_INSTANCE=${host}`, 'SNOW_USER=admin', `SNOW_PASSWORD=${password}`);
      writeFileSync('.env', `${keep.join('\n')}\n`);
      console.log(`wrote .env: SNOW_INSTANCE=${host}, SNOW_USER=admin, SNOW_PASSWORD=(${password.length} characters, not shown); masked again: ${remasked}`);
      break;
    }
    case 'click-blind': {
      // Click, then report only the address: for a click that reveals a secret on screen.
      let t = target(p, a, b);
      if (!(await t.count())) t = scope(p).getByText(a, { exact: false }).first();
      await t.click({ timeout: 10000 });
      await p.waitForTimeout(2500);
      console.log(`clicked; url: ${p.url()}`);
      break;
    }
    case 'forge-login': {
      // Atlassian API tokens start with ATATT; read it from the dialog, and the account email
      // from the signed-in session, then hand both to the Forge CLI. Nothing is printed.
      const token = await p.evaluate(() => {
        const vals = [...document.querySelectorAll('input, textarea')].map((e) => e.value);
        const texts = [document.body.innerText];
        return [...vals, ...texts].map((s) => (s.match(/ATATT[A-Za-z0-9_\-=]{40,}/) || [])[0]).find(Boolean) || null;
      });
      if (!token) throw new Error('No API token visible on the page.');
      const me = await p.request.get('https://id.atlassian.com/gateway/api/me').then((r) => r.json()).catch(() => null);
      const shownEmail = await p.evaluate(() => [...document.querySelectorAll('button')].map((b) => (b.innerText || '').trim()).find((t) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(t)) || null);
      const email = (me && (me.email || me.emailAddress)) || shownEmail;
      if (!email) throw new Error('Could not read the account email from the session.');
      const r = spawnSync('forge', ['login', '-u', email, '-t', token, '--non-interactive'], { encoding: 'utf8', shell: true });
      console.log(r.status === 0 ? `forge login ok for ${email.replace(/^(.).*(@.*)$/, '$1***$2')}` : `forge login failed: ${(r.stderr || r.stdout || '').split(token).join('***').slice(0, 400)}`);
      // On failure the dialog stays open: the token is shown only once, so a retry needs it.
      if (r.status !== 0) { console.log('the token dialog is still open: do not take a screenshot'); break; }
      // Close the dialog so the token is off the screen before anyone takes a screenshot.
      for (const n of ['Done', 'Close']) {
        const b = p.getByRole('button', { name: new RegExp(`^${n}$`, 'i') }).first();
        if (await b.count()) { await b.click().catch(() => {}); break; }
      }
      await p.waitForTimeout(1000);
      const still = await p.evaluate(() => /ATATT[A-Za-z0-9_\-=]{40,}/.test(document.body.innerText + [...document.querySelectorAll('input,textarea')].map((e) => e.value).join(' ')));
      console.log(still ? 'the token is still on screen: do not take a screenshot' : 'token dialog closed');
      break;
    }
    default:
      console.log('commands: open shot click check fill press wait-url text forge-login');
  }
} finally {
  await browser.close().catch(() => {}); // disconnects; the window stays open
}
