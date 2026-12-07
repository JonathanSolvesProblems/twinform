// Live captures for the gallery (tools/render_gallery.js composes them into slides). Each shot is
// taken from the live product and cropped to the thing itself: a form, a panel, a message. Never
// the site header, an avatar, the reporter field or an address bar, so no name, email or
// instance address ends up in a published image.
//
//   node tools/capture_gallery.js              every shot
//   node tools/capture_gallery.js jsm-form     one shot, by name
// Writes devpost/gallery/captures/<name>.png and a line per shot in captures/LOG.md (when, from
// where, what it shows).
//
// The JSM and Jira shots run in the Chrome tools/browser.js drives (signed in already), in a tab
// of their own that is closed after. The ServiceNow shot signs in to the instance in .env in a
// headless browser of its own; the login is never printed. Nothing is submitted or published:
// the publish shot clicks Publish on an item parity holds back, which the app refuses before it
// writes anything (src/forge/app.js publishItem).

import { mkdirSync, appendFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { snowConn } from './env.js';

const SITE = 'https://one-atlas-jnew.atlassian.net';
const ADMIN = `${SITE}/jira/settings/apps/b91f5e41-25d9-40b0-8b90-a57824ddb999/9810222f-16e9-452e-b7c8-958ed6ba68a0`;
const OUT = 'devpost/gallery/captures';
const IPHONE = { name: 'Apple iPhone 13 pro', sysId: '73b1bafa9752cd1021983d1e6253afb5', portal: 1, requestType: 321, question: 'is_this_a_replacement_for_a_lost_or_broken_iphone' };
const only = process.argv[2];
mkdirSync(OUT, { recursive: true });

const log = (name, from, what) => appendFileSync(`${OUT}/LOG.md`, `- ${new Date().toISOString()} \`${name}.png\` ${from}: ${what}\n`);

// The union of the boxes of the elements a selector matches, padded, as a screenshot clip.
async function clipOf(page, selector, pad = 20) {
  const box = await page.evaluate(([sel, p]) => {
    const rs = [...document.querySelectorAll(sel)].filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height);
    if (!rs.length) return null;
    const x = Math.min(...rs.map((r) => r.left)) - p;
    const y = Math.min(...rs.map((r) => r.top + window.scrollY)) - p;
    const w = Math.max(...rs.map((r) => r.right)) + p - x;
    const h = Math.max(...rs.map((r) => r.bottom + window.scrollY)) + p - y;
    return { x: Math.max(0, x), y: Math.max(0, y), width: w, height: h };
  }, [selector, pad]);
  if (!box) throw new Error(`nothing on the page matches ${selector}`);
  return box;
}

// Small fixed-position things (a chat button, a help bubble) float over whatever a clip takes.
// It also puts the page back at the top: the clips are measured from there.
const hideFloaters = (page) => page.evaluate(() => {
  window.scrollTo(0, 0);
  for (const e of document.querySelectorAll('body *')) {
    const s = getComputedStyle(e);
    if (s.position !== 'fixed') continue;
    const r = e.getBoundingClientRect();
    if (r.width < 240 && r.height < 240) e.style.visibility = 'hidden';
  }
});

// Chrome's own capture at twice the pixels, so text stays sharp when a slide scales it (Playwright
// captures an attached Chrome at CSS scale).
async function shot(cdp, path, clip) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 2 }, captureBeyondViewport: true });
  writeFileSync(path, Buffer.from(data, 'base64'));
}

async function signedInTab() {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9333', { timeout: 30000 });
  const page = await browser.contexts()[0].newPage();
  await page.setViewportSize({ width: 1400, height: 1600 });
  const cdp = await page.context().newCDPSession(page);
  return { browser, page, cdp };
}

const SHOTS = {
  // The rebuilt item on the JSM customer portal, with the conditional question shown.
  async 'jsm-form'() {
    const { page, cdp } = await signedInTab();
    try {
      await page.goto(`${SITE}/servicedesk/customer/portal/${IPHONE.portal}/create/${IPHONE.requestType}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForSelector('[id^="pf-"]', { timeout: 60000 });
      await page.waitForTimeout(2500);
      await page.locator('[id$="-radio-1-option-1"]').click({ force: true });
      await page.waitForTimeout(1500);
      // The form's own questions and their labels: not the reporter or summary fields above them.
      await hideFloaters(page);
      await shot(cdp, `${OUT}/jsm-form.png`, await clipOf(page, '[id^="pf-"], [id^="pf-"] + label, label[for^="pf-"], legend[id^="pf-"]', 28));
      log('jsm-form', 'JSM customer portal, IT Support, request type 321', `${IPHONE.name} as Twinform published it, "Yes" picked on the replacement question so the section it shows is open; questions only, nothing submitted`);
    } finally { await page.close(); }
  },

  // The same item on ServiceNow's own Service Portal, the same answer given.
  async 'snow-form'() {
    const conn = snowConn();
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1400, height: 2600 }, deviceScaleFactor: 2 });
    try {
      await page.goto(`https://${conn.instance}/login.do`, { waitUntil: 'domcontentloaded' });
      await page.fill('#user_name', conn.user);
      await page.fill('#user_password', conn.password);
      await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }).catch(() => {}), page.click('#sysverb_login')]);
      await page.goto(`https://${conn.instance}/sp?id=sc_cat_item&sys_id=${IPHONE.sysId}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
      await page.waitForFunction(() => { try { return window.angular.element(document.querySelector('sp-variable-layout')).scope().getGlideForm().getFieldNames().length > 0; } catch { return false; } }, null, { timeout: 60000, polling: 250 });
      await page.waitForTimeout(1500);
      await page.evaluate((q) => window.angular.element(document.querySelector('sp-variable-layout')).scope().getGlideForm().setValue(q, 'yes'), IPHONE.question);
      await page.waitForTimeout(1500);
      // The portal scrolls inside its own containers: put them back at the top before measuring.
      await page.evaluate(() => { window.scrollTo(0, 0); for (const e of document.querySelectorAll('*')) if (e.scrollTop) e.scrollTop = 0; });
      await page.waitForTimeout(300);
      await hideFloaters(page);
      await page.screenshot({ path: `${OUT}/snow-form.png`, clip: await clipOf(page, 'sp-variable-layout .form-group', 24), fullPage: true });
      log('snow-form', "ServiceNow Service Portal of the personal developer instance", `${IPHONE.name}, ServiceNow's own demo item, the same "yes" given through the portal's g_form; the variables only, nothing submitted`);
    } finally { await browser.close(); }
  },

  // The gate: Publish on an item parity holds back, and the refusal that names why.
  async gate() {
    const { page, cdp } = await signedInTab();
    try {
      await page.goto(ADMIN, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.getByText('items can go on the portal now').first().waitFor({ timeout: 60000 });
      await page.getByRole('button', { name: 'Order Your Plants', exact: true }).first().click();
      await page.getByRole('button', { name: 'Publish to the portal' }).waitFor({ timeout: 60000 });
      await page.getByRole('button', { name: 'Publish to the portal' }).click();
      const msg = page.getByText('does not behave the same yet').first();
      await msg.waitFor({ timeout: 60000 });
      await page.waitForTimeout(800);
      await hideFloaters(page);
      const box = await page.evaluate(() => {
        const h = [...document.querySelectorAll('h1,h2,h3,h4')].find((e) => e.innerText.trim() === 'Order Your Plants');
        const m = [...document.querySelectorAll('section, [role="alert"], [role="region"], div')].filter((e) => e.innerText && e.innerText.startsWith('Not published') && e.innerText.includes('does not behave the same yet'))[0];
        const back = [...document.querySelectorAll('button')].find((e) => e.innerText.trim() === 'All items');
        const rs = [back, h, m].filter(Boolean).map((e) => e.getBoundingClientRect());
        const x = Math.min(...rs.map((r) => r.left)) - 24;
        const y = Math.min(...rs.map((r) => r.top + window.scrollY)) - 14;
        return { x, y, width: Math.max(...rs.map((r) => r.right)) + 24 - x, height: Math.max(...rs.map((r) => r.bottom + window.scrollY)) + 10 - y };
      });
      await hideFloaters(page);
      await shot(cdp, `${OUT}/gate.png`, box);
      log('gate', 'Twinform admin page (Jira settings, Apps)', 'Order Your Plants: "Publish to the portal" clicked, the app refuses and names the first difference; nothing was written');
    } finally { await page.close(); }
  },

  // What the agent decided, on the item it brought from "differs" to "same".
  async 'agent-decisions'() {
    const { page, cdp } = await signedInTab();
    try {
      await page.goto(ADMIN, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.getByText('items can go on the portal now').first().waitFor({ timeout: 60000 });
      await page.getByRole('button', { name: 'Developer Laptop', exact: true }).first().click();
      const head = page.getByText(/^What the agent decided/).first();
      await head.waitFor({ timeout: 60000 });
      await page.waitForTimeout(800);
      await hideFloaters(page);
      const box = await page.evaluate(() => {
        const h = [...document.querySelectorAll('h1,h2,h3,h4')].find((e) => e.innerText.trim() === 'Developer Laptop');
        const d = [...document.querySelectorAll('h1,h2,h3,h4')].find((e) => e.innerText.startsWith('What the agent decided'));
        const table = d && (d.parentElement.querySelector('table') || d.nextElementSibling);
        const rs = [h, d, table].filter(Boolean).map((e) => e.getBoundingClientRect());
        const x = Math.min(...rs.map((r) => r.left)) - 24;
        const y = Math.min(...rs.map((r) => r.top + window.scrollY)) - 14;
        return { x, y, width: Math.max(...rs.map((r) => r.right)) + 24 - x, height: Math.min(1400, Math.max(...rs.map((r) => r.bottom + window.scrollY)) + 24 - y) };
      });
      await hideFloaters(page);
      await shot(cdp, `${OUT}/agent-decisions.png`, box);
      log('agent-decisions', 'Twinform admin page (Jira settings, Apps)', 'Developer Laptop: the item header and the agent\'s decisions, each tool call with its reason');
    } finally { await page.close(); }
  },
};

for (const [name, shot] of Object.entries(SHOTS)) {
  if (only && only !== name) continue;
  try {
    await shot();
    console.log(`wrote ${OUT}/${name}.png`);
  } catch (e) {
    console.log(`${name}: ${String(e.message || e).split('\n')[0]}`);
    process.exitCode = 1;
  }
}
process.exit(process.exitCode || 0);
