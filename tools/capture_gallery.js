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

import { mkdirSync, writeFileSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { snowConn } from './env.js';
import { brandPattern } from './brands.js';

const SITE = 'https://one-atlas-jnew.atlassian.net';
const ADMIN = `${SITE}/jira/settings/apps/b91f5e41-25d9-40b0-8b90-a57824ddb999/9810222f-16e9-452e-b7c8-958ed6ba68a0`;
const OUT = 'devpost/gallery/captures';
// The item the form captures show: one written for this project (src/sample/catalog.js), loaded
// into the instance with the same sys_id, published on the dev site as request type 322. Linux is
// picked on both portals, so its client script (ServiceNow) and its condition (JSM) hide the dock.
const HERO_ITEM = { name: 'Developer Laptop', sysId: 'ab22ada479f5696007c7c62c68d01fe7', portal: 1, requestType: 322, question: 'operating_system', value: 'linux', label: 'Operating system', option: 'Linux', hidden: 'Include a docking station' };
const only = process.argv[2];
mkdirSync(OUT, { recursive: true });

// One line per capture: a shot taken again replaces its line.
const log = (name, from, what) => {
  const file = `${OUT}/LOG.md`;
  const tag = `\`${name}.png\``;
  const keep = existsSync(file) ? readFileSync(file, 'utf8').trimEnd().split('\n').filter((l) => !l.includes(tag)) : [];
  writeFileSync(file, `${[...keep, `- ${new Date().toISOString()} ${tag} ${from}: ${what}`].join('\n')}\n`);
};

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

// Where each question sits inside a capture, in the capture's own pixels, written beside it as
// <name>.json: the hero slide crops the capture by question from this, not by fixed numbers, so a
// capture taken again still crops at the right places. The scale is read from the PNG itself (the
// signed-in Chrome may run at a display scale above 1). `groups` runs in the page and returns
// [{ label, els: [Element] }] for the questions it finds; `left` and `right` are where the question's
// text and controls start and end, not its block (a label can be as wide as the page).
async function questionMap(page, clip, png, groups, file) {
  const scale = readFileSync(png).readUInt32BE(16) / clip.width;
  await page.evaluate(() => {
    // Native controls only: a dropdown drawn over a hidden select (select2, react-select) counts by
    // its text, so `right` can stop short of a dropdown's box.
    const CONTROLS = 'input, select, textarea, [role="combobox"]';
    window.__tfBox = (els) => {
      const rs = [];
      for (const el of els) {
        // The box of what is drawn (text, controls), not of the element: a wrapper can reach well
        // past its question (ServiceNow's select wrapper spans the form).
        // A control clipped to nothing (ServiceNow's select behind its dropdown) is not drawn.
        const drawn = (c) => c.checkVisibility() && getComputedStyle(c).clip === 'auto';
        const b = el.getBoundingClientRect();
        if (el.matches('input, select, textarea') && drawn(el) && b.width > 2) rs.push({ top: b.top + window.scrollY, bottom: b.bottom + window.scrollY, left: b.left, right: b.right });
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let t = walk.nextNode(); t; t = walk.nextNode()) {
          if (!t.textContent.trim() || !t.parentElement.checkVisibility() || t.parentElement.closest('select, option')) continue;
          const r = document.createRange();
          r.selectNodeContents(t);
          const tb = r.getBoundingClientRect();
          if (tb.width) rs.push({ top: tb.top + window.scrollY, bottom: tb.bottom + window.scrollY, left: tb.left, right: tb.right });
        }
        for (const c of [el, ...el.querySelectorAll(CONTROLS)]) {
          if (!c.matches(CONTROLS) || !drawn(c)) continue;
          const cb = c.getBoundingClientRect();
          if (cb.width > 2) rs.push({ top: cb.top + window.scrollY, bottom: cb.bottom + window.scrollY, left: cb.left, right: cb.right });
        }
      }
      return rs;
    };
  });
  const qs = await page.evaluate(groups);
  const out = qs.map((q) => {
    const top = Math.min(...q.rects.map((r) => r.top)) - clip.y;
    const bottom = Math.max(...q.rects.map((r) => r.bottom)) - clip.y;
    const left = Math.min(...q.rects.map((r) => r.left)) - clip.x;
    const right = Math.max(...q.rects.map((r) => r.right)) - clip.x;
    return { label: q.label, top: Math.round(top * scale), bottom: Math.round(bottom * scale), left: Math.round(Math.max(0, left) * scale), right: Math.round(Math.min(right, clip.width) * scale) };
  }).filter((q) => q.bottom > 0 && q.top < clip.height * scale).sort((a, b) => a.top - b.top);
  writeFileSync(file, `${JSON.stringify({ scale: +scale.toFixed(3), width: Math.round(clip.width * scale), height: Math.round(clip.height * scale), questions: out }, null, 1)}\n`);
}

// Small fixed-position things (a chat button, a help bubble) float over whatever a clip takes.
// It also puts the page back at the top: the clips are measured from there. And another company's
// product name in the page (ServiceNow's demo catalog has several, tools/brands.js) is blurred, as
// in the video, by wrapping it in a span. In running text that leaves the layout as it was; a text
// node that is the direct child of a flex or grid box, or SVG text, could move or vanish, so look
// at each capture after a change. The page and every open shadow root in it are searched (Rovo's
// chat draws inside one). Rovo's chat is itself drawn over the page, so its capture only blurs.
const hideFloaters = (page, { floaters = true } = {}) => page.evaluate(([pattern, hide]) => {
  if (hide) window.scrollTo(0, 0);
  for (const e of hide ? document.querySelectorAll('body *') : []) {
    const s = getComputedStyle(e);
    if (s.position !== 'fixed') continue;
    const r = e.getBoundingClientRect();
    if (r.width < 240 && r.height < 240) e.style.visibility = 'hidden';
  }
  const RE = new RegExp(pattern, 'i');
  const hits = [];
  const search = (root) => {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (n.nodeType === 1) { if (n.shadowRoot) search(n.shadowRoot); continue; }
      // Never inside a style or script: "zoom" is a brand and a CSS property.
      if (RE.test(n.textContent) && !n.parentElement?.closest('.tf-blur, style, script, noscript, textarea')) hits.push(n);
    }
  };
  search(document.body);
  for (let n of hits) {
    for (let m = n.textContent.match(RE); m; m = n.textContent.match(RE)) {
      const mid = n.splitText(m.index);
      n = mid.splitText(m[0].length);
      const s = document.createElement('span');
      s.className = 'tf-blur';
      s.style.filter = 'blur(6px)';
      mid.replaceWith(s);
      s.appendChild(mid);
    }
  }
}, [brandPattern(), floaters]);

// Chrome's own capture at twice the pixels, so text stays sharp when a slide scales it (Playwright
// captures an attached Chrome at CSS scale).
async function shot(cdp, path, clip) {
  // Not captureBeyondViewport: it resizes the page to fit the clip, the layout moves, and the
  // crop no longer shows what was measured (a cutover panel crop caught the instance line that way).
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 2 }, captureBeyondViewport: false });
  writeFileSync(path, Buffer.from(data, 'base64'));
}

async function signedInTab(width = 1400) {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9333', { timeout: 30000 });
  const page = await browser.contexts()[0].newPage();
  await page.setViewportSize({ width, height: 1600 });
  const cdp = await page.context().newCDPSession(page);
  return { browser, page, cdp };
}

// The rebuilt item on the JSM customer portal, with the conditional question shown.
// literal: the literal copy tools/literal-copy.js put beside the rebuild for comparison (its request
// type is read from captures/literal-copy.json); the shot is refused unless the question the
// rebuild hides still shows on it.
async function jsmForm(name, width, { literal = false } = {}) {
  const requestType = literal ? JSON.parse(readFileSync(`${OUT}/literal-copy.json`, 'utf8')).requestTypeId : HERO_ITEM.requestType;
  const { page, cdp } = await signedInTab(width);
  try {
    await page.goto(`${SITE}/servicedesk/customer/portal/${HERO_ITEM.portal}/create/${requestType}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('[id^="pf-"]', { timeout: 60000 });
    await page.waitForTimeout(2500);
    // The answer, picked as a customer picks it: open the question's list, click the option.
    const forId = await page.evaluate((l) => [...document.querySelectorAll('label[for^="pf-"]')].find((e) => e.innerText.replace(/\s*\*\s*$/, '').trim() === l)?.getAttribute('for') || null, HERO_ITEM.label);
    if (!forId) throw new Error(`no question labelled "${HERO_ITEM.label}" on the published form`);
    await page.locator(`[id="${forId}"]`).click({ force: true });
    await page.waitForTimeout(500);
    await page.getByRole('option', { name: HERO_ITEM.option, exact: true }).first().click();
    await page.waitForTimeout(1500);
    if (literal) {
      // A checkbox question is labelled by a legend, not a label[for].
      const shown = await page.evaluate((q) => [...document.querySelectorAll('label[for^="pf-"], label[id^="pf-"], legend[id^="pf-"]')].some((e) => e.checkVisibility() && e.innerText.includes(q)), HERO_ITEM.hidden);
      if (!shown) throw new Error(`the literal copy hides "${HERO_ITEM.hidden}" too, so it shows no failure`);
    }
    // The form's own questions and their labels: not the reporter or summary fields above them.
    await hideFloaters(page);
    // The line Twinform writes at the top of the form (the item's price) belongs in the shot too.
    const priced = await page.evaluate(() => {
      const p = [...document.querySelectorAll('p')].find((e) => /^Price: /.test(e.innerText.trim()));
      if (p) p.setAttribute('data-tf-clip', '');
      return p ? p.innerText.trim() : null;
    });
    // The instance's copy of the hero item carries no price (price 0), so no line is expected for it.
    if (!priced && HERO_ITEM.priced) throw new Error('the published form has no price line; publish the item again with this version');
    const clip = await clipOf(page, '[data-tf-clip], [id^="pf-"], [id^="pf-"] + label, label[for^="pf-"], legend[id^="pf-"]', 28);
    await shot(cdp, `${OUT}/${name}.png`, clip);
    await questionMap(page, clip, `${OUT}/${name}.png`, () => {
      const by = new Map();
      const price = document.querySelector('[data-tf-clip]');
      const out = price ? [{ label: price.innerText.trim(), els: [price] }] : [];
      for (const e of document.querySelectorAll('[id^="pf-"], label[for^="pf-"]')) {
        if (!e.checkVisibility()) continue;
        const m = (e.id || e.getAttribute('for') || '').match(/^pf-(?:[0-9a-f-]{36})?-[a-zA-Z]+-(\d+)/);
        if (!m) continue;
        if (!by.has(m[1])) by.set(m[1], { label: '', els: [] });
        const g = by.get(m[1]);
        g.els.push(e);
        if (/-label$/.test(e.id) && !g.label) g.label = e.innerText.replace(/\s*\*\s*$/, '').trim();
      }
      return [...out, ...by.values()].map((g) => ({ label: g.label, rects: window.__tfBox(g.els) }));
    }, `${OUT}/${name}.json`);
    log(name, `JSM customer portal, IT Support, request type ${requestType}, ${width} px wide`, literal ? `${HERO_ITEM.name}, the literal copy (tools/literal-copy.js, for comparison, not published by Twinform): "${HERO_ITEM.option}" picked, and "${HERO_ITEM.hidden}" still shows; questions only, nothing submitted` : `${HERO_ITEM.name} as Twinform published it: ${priced ? `"${priced}" at the top, the priced choices labelled, ` : ''}"${HERO_ITEM.option}" picked, so the question its condition hides is gone; questions only, nothing submitted`);
  } finally { await page.close(); }
}

// The same item on ServiceNow's own Service Portal, the same answer given.
async function snowForm(name, width) {
  const conn = snowConn();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width, height: 2600 }, deviceScaleFactor: 2 });
  try {
    await page.goto(`https://${conn.instance}/login.do`, { waitUntil: 'domcontentloaded' });
    await page.fill('#user_name', conn.user);
    await page.fill('#user_password', conn.password);
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }).catch(() => {}), page.click('#sysverb_login')]);
    await page.goto(`https://${conn.instance}/sp?id=sc_cat_item&sys_id=${HERO_ITEM.sysId}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForFunction(() => { try { return window.angular.element(document.querySelector('sp-variable-layout')).scope().getGlideForm().getFieldNames().length > 0; } catch { return false; } }, null, { timeout: 60000, polling: 250 });
    await page.waitForTimeout(1500);
    await page.evaluate(([q, v]) => window.angular.element(document.querySelector('sp-variable-layout')).scope().getGlideForm().setValue(q, v), [HERO_ITEM.question, HERO_ITEM.value]);
    await page.waitForTimeout(1500);
    // The portal scrolls inside its own containers: put them back at the top before measuring.
    await page.evaluate(() => { window.scrollTo(0, 0); for (const e of document.querySelectorAll('*')) if (e.scrollTop) e.scrollTop = 0; });
    await page.waitForTimeout(300);
    await hideFloaters(page);
    const clip = await clipOf(page, 'sp-variable-layout .form-group', 24);
    await page.screenshot({ path: `${OUT}/${name}.png`, clip, fullPage: true });
    await questionMap(page, clip, `${OUT}/${name}.png`, () => [...document.querySelectorAll('sp-variable-layout .form-group')]
      .filter((g) => g.checkVisibility() && !g.querySelector('.form-group') && g.querySelector('input, select, textarea'))
      .map((g) => {
        const l = g.querySelector('label, legend');
        return { label: (l ? l.innerText : '').replace(/^\s*\*\s*/, '').trim(), rects: window.__tfBox([g]) };
      }), `${OUT}/${name}.json`);
    log(name, `ServiceNow Service Portal of the personal developer instance, ${width} px wide`, `${HERO_ITEM.name}, the sample item loaded into the instance, the same "${HERO_ITEM.value}" given through the portal's g_form, so its client script hides the dock; the variables only, nothing submitted`);
  } finally { await browser.close(); }
}

// The two forms are taken at two widths: the desktop width, and a narrow one (NARROW), where the
// form fills the page and its text stays legible when the hero slide sets the two side by side.
// One item's page in the app, or the catalog, cropped to the parts a slide is about. `steps` drives
// the page (nothing it does is written: answers on the twin view are played, not stored, and Publish is
// clicked only on an item the app refuses); `parts` runs in the page and returns the elements the crop
// must hold. The crop is refused if it would show the signed-in person or the ServiceNow instance.
async function appShot(name, { item, width = 1240, height = 1700, steps, parts, arg, must = [], pad = 18, under = pad, what }) {
  const { page, cdp } = await signedInTab();
  try {
    await page.setViewportSize({ width, height });
    await page.goto(ADMIN, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.getByText('forms can go on the portal now').first().waitFor({ timeout: 90000 });
    await page.waitForTimeout(1500);
    if (item) {
      await page.getByPlaceholder('Find an item').fill(item);
      await page.waitForTimeout(900);
      await page.getByRole('button', { name: item, exact: true }).first().click();
      await page.getByText('Fill in both forms').first().waitFor({ timeout: 60000 });
      await page.getByText(/^(Same questions|\d+ questions? differs?)$/).first().waitFor({ timeout: 60000 });
      await page.waitForTimeout(1200);
    }
    if (steps) await steps(page);
    await page.waitForTimeout(1200);
    await hideFloaters(page);
    const me = await page.evaluate(async () => { const r = await fetch('/rest/api/3/myself', { headers: { Accept: 'application/json' } }); return r.ok ? r.json() : null; });
    if (!me?.displayName) throw new Error('could not read who is signed in, so the crop cannot be checked for their name');
    const measure = () => page.evaluate(([fn, a, p, u]) => {
      const heading = (t) => [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].find((e) => (t instanceof RegExp ? t.test(e.innerText.trim()) : e.innerText.trim() === t));
      const bordered = (e) => { let x = e; while (x && !(parseFloat(getComputedStyle(x).borderTopWidth) > 0 && x.getBoundingClientRect().width > 300)) x = x.parentElement; return x; };
      const holding = (e, ...texts) => { let x = e; while (x && !texts.every((t) => (x.innerText || '').includes(t))) x = x.parentElement; return x; };
      // eslint-disable-next-line no-new-func
      const els = new Function('h', 'a', `return (${fn})(h, a)`)({ heading, bordered, holding }, a);
      if (!els.length || els.some((e) => !e)) return { missing: els.map(Boolean) };
      if (!window.tfScrolled) { window.tfScrolled = true; els[0].scrollIntoView({ block: 'start' }); let c = els[0].parentElement; while (c && !(c.scrollHeight > c.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(c).overflowY))) c = c.parentElement; const lift = Math.max(0, 100 - els[0].getBoundingClientRect().top); if (c) c.scrollTop -= lift; else window.scrollBy(0, -lift); }
      const rs = els.map((e) => e.getBoundingClientRect());
      const x = Math.min(...rs.map((r) => r.left)) - p;
      const top = Math.min(...rs.map((r) => r.top)) - p;
      const clip = { x, y: top + window.scrollY, width: Math.max(...rs.map((r) => r.right)) + p - x, height: Math.max(...rs.map((r) => r.bottom)) + u - top };
      const shown = [];
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const q of range.getClientRects()) if (q.right > x && q.left < x + clip.width && q.bottom > top && q.top < top + clip.height) { shown.push(n.textContent); break; }
      }
      return { clip, shown: shown.join(' '), top, win: window.innerHeight, inView: top >= 0 && top + clip.height <= window.innerHeight };
    }, [String(parts), arg ?? null, pad, under]);
    await measure();
    await page.waitForTimeout(700);
    await hideFloaters(page);
    const box = await measure();
    if (box.missing) throw new Error(`parts of the page are missing: ${box.missing.join(', ')}`);
    if (!box.inView) throw new Error(`the crop (${Math.round(box.clip.width)} x ${Math.round(box.clip.height)}) is not all on screen (top ${Math.round(box.top)}, window ${box.win})`);
    const seen = box.shown.toLowerCase();
    const names = [me.displayName, ...me.displayName.split(/\s+/).filter((w) => w.length >= 3), me.emailAddress].filter(Boolean);
    if (names.some((n) => seen.includes(n.toLowerCase()))) throw new Error('the crop would show the signed-in person');
    if (/service-now\.com|dev\d{5,}/i.test(seen)) throw new Error('the crop would show the ServiceNow instance');
    for (const m of must) if (!box.shown.includes(m)) throw new Error(`the crop does not show "${m}"`);
    await page.evaluate(() => document.activeElement?.blur());
    await shot(cdp, `${OUT}/${name}.png`, box.clip);
    writeFileSync(`${OUT}/${name}.json`, `${JSON.stringify({ width: Math.round(box.clip.width), height: Math.round(box.clip.height), shown: box.shown.replace(/\s+/g, ' ').trim() }, null, 1)}\n`);
    log(name, 'Twinform admin page (Settings, Marketplace apps)', what);
  } finally { await page.close(); }
}

// Pick an answer on the twin view, by the question's label, and wait until both forms were played.
async function answerOn(page, question, option) {
  await page.getByLabel(question, { exact: true }).first().click();
  await page.getByRole('option', { name: option, exact: true }).first().click();
  await page.waitForTimeout(3500);
}

// Income's request type on the developer site, published after the decision on slide 03.
const INCOME_REQUEST_TYPE = '356';
const NARROW = { jsm: 470, snow: 480 };

const SHOTS = {
  'jsm-form': () => jsmForm('jsm-form', 1400),
  'jsm-form-narrow': () => jsmForm('jsm-form-narrow', NARROW.jsm),
  'jsm-literal-form-narrow': () => jsmForm('jsm-literal-form-narrow', NARROW.jsm, { literal: true }),
  'snow-form': () => snowForm('snow-form', 1400),
  'snow-form-narrow': () => snowForm('snow-form-narrow', NARROW.snow),

  // The catalog: what is ready, what waits, and the first rows.
  // Nothing is kept under the last row: the next one would show cut in half.
  catalog: () => appShot('catalog', {
    pad: 14, under: -1, height: 1300, width: 1500, what: 'the catalog page, sorted from Z: how many forms can go on the portal now, the filters and the first rows',
    steps: async (page) => { const h = page.getByRole('button', { name: /Catalog item/ }).first(); const el = (await h.count()) ? h : page.getByText('Catalog item', { exact: true }).first(); await el.click(); await page.waitForTimeout(600); await el.click(); await page.waitForTimeout(600); },
    parts: (h) => { const c = h.heading(/forms can go on the portal now$/); const rows = [...document.querySelectorAll('table tbody tr')]; return [h.bordered(c), document.querySelector('table thead'), rows[7]]; },
    must: ['forms can go on the portal now', 'Waits for a person'],
  }),

  // The two forms side by side on the field-for-field copy: Linux picked, the question that differs marked.
  'twin-literal': () => appShot('twin-literal', {
    item: HERO_ITEM.name, what: `${HERO_ITEM.name}: the field-for-field copy beside ServiceNow with Linux picked; the docking station question is marked`,
    steps: async (page) => { await page.getByRole('button', { name: 'Field-for-field copy' }).click(); await page.waitForTimeout(2500); await answerOn(page, HERO_ITEM.label, HERO_ITEM.option); },
    parts: (h) => [h.bordered(h.heading('Fill in both forms'))],
    must: ['1 question differs', 'ServiceNow does not ask this with these answers.'],
  }),
  'twin-rebuilt': () => appShot('twin-rebuilt', {
    item: HERO_ITEM.name, what: `${HERO_ITEM.name}: the agent's rebuild beside ServiceNow with Linux picked; both hide the question`,
    steps: (page) => answerOn(page, HERO_ITEM.label, HERO_ITEM.option),
    parts: (h) => [h.bordered(h.heading('Fill in both forms'))],
    must: ['Same questions'],
  }),

  // Income after its owner's decision: with the tick box ticked, the co-borrower section shows.
  'income-ticked': () => appShot('income-ticked', {
    item: 'Income', what: 'Income after the decision: "Has Co-Borrower" ticked, the co-borrower section shows on the JSM form',
    steps: async (page) => { await page.getByLabel('Has Co-Borrower', { exact: true }).first().click(); await page.getByRole('option').nth(1).click(); await page.waitForTimeout(3500); },
    parts: (h) => [h.bordered(h.heading('Fill in both forms'))],
    must: ['Has Co-Borrower'],
  }),
  'income-decided': () => appShot('income-decided', {
    item: 'Income', what: 'Income: what a person decided and what the agent did about it, each tool call with its reason',
    parts: (h) => { const a = h.heading(/^What people decided/); const b = h.heading(/^What the agent decided/); return [a, a.parentElement, b, h.holding(b, 'Why')]; },
    must: ['Ask "Has Co-Borrower" as a tick box'],
  }),

  // The gate: Publish on a form held back, and the refusal that names why. Refused before anything is written.
  gate: () => appShot('gate', {
    pad: 14, item: 'Income', what: 'Income: "Publish to the portal" clicked, the app refuses while differences wait for a person and says why; nothing was written',
    steps: async (page) => { await page.getByRole('button', { name: 'Publish to the portal' }).click(); await page.getByText('Not published').first().waitFor({ timeout: 60000 }); },
    parts: (h) => [h.heading('Income'), [...document.querySelectorAll('button')].find((e) => e.innerText.trim() === 'All items'), [...document.querySelectorAll('button')].find((e) => e.innerText.trim() === 'Publish to the portal'), [...document.querySelectorAll('section, [role="alert"], [role="region"], div')].filter((e) => e.innerText && e.innerText.startsWith('Not published') && e.innerText.length > 40)[0]],
    must: ['Not published'],
  }),

  // The same form live on the JSM customer portal once its owner accepted what differs: the tick box
  // they asked for, ticked, and the section it shows. Nothing is submitted.
  async 'income-portal'() {
    const { page, cdp } = await signedInTab(NARROW.jsm);
    try {
      await page.goto(`${SITE}/servicedesk/customer/portal/${HERO_ITEM.portal}/create/${INCOME_REQUEST_TYPE}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForSelector('[id^="pf-"]', { timeout: 60000 });
      await page.waitForTimeout(2500);
      const seen = () => page.evaluate(() => [...document.querySelectorAll('label[id^="pf-"], legend[id^="pf-"], label[for^="pf-"]')].filter((e) => e.checkVisibility()).map((e) => e.innerText.replace(/\s*\*\s*$/, '').trim()));
      const before = await seen();
      if (before.includes('Income (Co-Borrower)')) throw new Error('income-portal: the co-borrower section shows before the box is ticked');
      await page.getByLabel('Has Co-Borrower').first().click({ force: true });
      await page.waitForTimeout(1500);
      const after = await seen();
      if (!after.includes('Income (Co-Borrower)')) throw new Error(`income-portal: ticking the box did not show the section (${after.join(', ')})`);
      await page.evaluate(() => document.activeElement?.blur());
      await hideFloaters(page);
      const clip = await clipOf(page, '[id^="pf-"], label[for^="pf-"], legend[id^="pf-"]', 16);
      await shot(cdp, `${OUT}/income-portal.png`, clip);
      writeFileSync(`${OUT}/income-portal.json`, `${JSON.stringify({ requestType: INCOME_REQUEST_TYPE, before, after }, null, 1)}\n`);
      log('income-portal', `JSM customer portal, IT Support, request type ${INCOME_REQUEST_TYPE}, ${NARROW.jsm} px wide`, 'Income as published after its owner accepted what differs: "Has Co-Borrower" ticked, so the co-borrower section shows; nothing submitted');
    } finally { await page.close(); }
  },

  // What Twinform cannot do in Jira, stated on a published form with the page each step is done on.
  'left-for-you': () => appShot('left-for-you', {
    pad: 14, item: HERO_ITEM.name, width: 1100, what: `${HERO_ITEM.name}, published: the item page names the steps Twinform cannot do and links to each setting; nothing was changed`,
    parts: (h) => [h.heading('Developer Laptop'), [...document.querySelectorAll('button')].find((e) => e.innerText.trim() === 'All items'), [...document.querySelectorAll('section, [role="alert"], [role="region"], div')].filter((e) => e.innerText && /^(One|Two) steps? left for you in Jira/.test(e.innerText) && e.innerText.length > 60)[0]],
    must: ['Hide the Summary.'],
  }),

  // The cutover panel on the work item that follows the migration. Its last line names the
  // ServiceNow instance the catalog was read from, so the crop stops above it.
  async 'cutover-panel'() {
    const { page, cdp } = await signedInTab();
    try {
      await page.goto(`${SITE}/browse/ITO-9642`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      // The context panel opens collapsed in the right sidebar: open it by its header.
      const head = page.getByRole('button', { name: /Twinform cutover/ }).first();
      await head.waitFor({ timeout: 60000 });
      await page.waitForTimeout(3000);
      // Not by its text: Twinform's progress comment on the same work item says the same sentence.
      if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
      await page.getByText(/^Catalog read from/).first().waitFor({ timeout: 60000 });
      await page.waitForTimeout(1500);
      await hideFloaters(page);
      // The panel is the smallest element holding both its header and its source line; the work
      // item view scrolls inside its own column, so it is brought into view before measuring.
      const found = await page.evaluate(() => {
        const src = [...document.querySelectorAll('body *')].filter((e) => e.innerText?.trim().startsWith('Catalog read from')).pop();
        let panel = src;
        while (panel && !(panel.innerText || '').trim().startsWith('Twinform cutover')) panel = panel.parentElement;
        if (!src || !panel) return false;
        panel.setAttribute('data-tf-capture', 'panel');
        src.setAttribute('data-tf-capture', 'source');
        return true;
      });
      if (!found) throw new Error('the cutover panel did not render');
      // The column scrolls inside its own container, and the panel's header sticks to that
      // container's top, under the work item's own sticky toolbar: scrolled past it, the header
      // covers the first line and the toolbar is drawn over the panel. So the container is scrolled
      // back until the top of the panel is the panel itself, not something drawn over it.
      await page.evaluate(() => {
        const p = document.querySelector('[data-tf-capture="panel"]');
        let c = p.parentElement;
        while (c && !(c.scrollHeight > c.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(c).overflowY))) c = c.parentElement;
        if (!c) return;
        c.scrollTop += p.getBoundingClientRect().top - c.getBoundingClientRect().top - 24;
        const clear = () => { const r = p.getBoundingClientRect(); return [r.top + 2, r.top + 40].every((y) => p.contains(document.elementFromPoint(r.left + 20, y))); };
        for (let i = 0; i < 20 && !clear() && c.scrollTop > 0; i++) c.scrollTop -= 24;
      });
      // The click that opened the panel leaves a focus ring on its header.
      await page.evaluate(() => document.activeElement?.blur());
      await page.waitForTimeout(600);
      // The top of the panel: its header, the counts and the first decisions waiting for a person
      // (the admin page has every list in full).
      const box = await page.evaluate(() => {
        window.scrollTo(0, 0);
        const p = document.querySelector('[data-tf-capture="panel"]');
        const r = p.getBoundingClientRect();
        // Down to the third group of decisions: a taller crop is drawn too small on a slide to read.
        const groups = [...p.querySelectorAll('*')].filter((e) => /^\d+ items?: /.test(e.innerText?.trim() || '') && ![...e.children].some((k) => /^\d+ items?: /.test(k.innerText?.trim() || '')));
        const stop = groups[3] || [...p.querySelectorAll('*')].find((e) => e.innerText?.trim() === 'Not explained yet') || document.querySelector('[data-tf-capture="source"]');
        const top = r.top - 4;
        const bottom = stop.getBoundingClientRect().top - 8;
        // Nothing may be drawn over the panel's first line (a sticky header, a toolbar).
        const first = [...p.querySelectorAll('*')].find((e) => /can go on the portal now/.test(e.innerText || '') && !e.children.length)
          || [...p.querySelectorAll('*')].filter((e) => /can go on the portal now/.test(e.innerText || '')).pop();
        const fr = first?.getBoundingClientRect();
        const covered = !fr || !p.contains(document.elementFromPoint(fr.left + 4, fr.top + fr.height / 2));
        const clip = { x: r.left - 6, y: top, width: r.width + 12, height: bottom - top };
        // Every piece of text a person would see inside the crop, measured where it is drawn.
        const shown = [];
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const q of range.getClientRects()) {
            if (q.right > clip.x && q.left < clip.x + clip.width && q.bottom > clip.y && q.top < clip.y + clip.height) { shown.push(n.textContent); break; }
          }
        }
        const atTop = document.elementFromPoint(r.left + 20, r.top + 2);
        return { clip, shown: shown.join(' '), inView: top >= 0 && bottom <= window.innerHeight, covered, topIs: p.contains(atTop), atTop: atTop ? `${atTop.tagName} "${(atTop.innerText || '').slice(0, 40)}"` : 'nothing' };
      });
      // The counts the crop shows, kept beside it so the slide can check them against the results.
      const text = await page.evaluate(() => document.querySelector('[data-tf-capture="panel"]').innerText.split('Decisions waiting')[0]);
      const num = (re) => { const m = text.match(re); if (!m) throw new Error(`the panel does not show ${re}`); return Number(m[1]); };
      const counts = {
        canGoNow: num(/(\d+) of \d+ catalog items/), items: num(/\d+ of (\d+) catalog items/), published: num(/(\d+) (?:is|are) published/),
        ready: num(/Ready (\d+)/), waitForAPerson: num(/Waits for a person (\d+)/),
        differs: /Differs \d+/.test(text) ? num(/Differs (\d+)/) : 0, unproven: /Unproven \d+/.test(text) ? num(/Unproven (\d+)/) : 0,
      };
      // Never write a crop that is the page, that is not all on screen, or that names the instance.
      const { clip } = box;
      if (clip.width > 700 || clip.height > 1200 || clip.height < 120) throw new Error(`the crop is ${Math.round(clip.width)} x ${Math.round(clip.height)}, not the panel`);
      if (!box.inView) throw new Error('the panel is not all on screen');
      if (box.covered) throw new Error('something is drawn over the panel\'s first line');
      if (!box.topIs) throw new Error('the top of the crop is not the panel: ' + box.atTop);
      if (/service-now\.com|dev\d{5,}/i.test(box.shown)) throw new Error('the crop would show the ServiceNow instance');
      await shot(cdp, `${OUT}/cutover-panel.png`, clip);
      writeFileSync(`${OUT}/cutover-panel.json`, `${JSON.stringify(counts, null, 2)}\n`);
      log('cutover-panel', 'Jira work item ITO-9642, the Twinform cutover panel', 'live counts of what can go on the portal and what waits for a person, with the first three groups of decisions; the counts are kept in cutover-panel.json, and the line naming the ServiceNow instance is left out of the crop');
    } finally { await page.close(); }
  },

  // Twinform's latest progress comment on the same work item. It is posted as the app, so its
  // author is Twinform; the signed-in person's name is read from Jira at run time and the crop is
  // refused if it shows it anywhere.
  async 'progress-comment'() {
    const { page, cdp } = await signedInTab();
    try {
      await page.goto(`${SITE}/browse/ITO-9642`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForTimeout(4000);
      // The activity list loads as it scrolls into view.
      const deadline = Date.now() + 60000;
      let found = false;
      while (!found && Date.now() < deadline) {
        found = await page.evaluate(() => {
          for (const e of document.querySelectorAll('body *')) {
            if (e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = e.scrollHeight;
          }
          return [...document.querySelectorAll('[data-testid$="-body"]')].some((b) => b.innerText?.trim().startsWith('Twinform update:'));
        });
        if (!found) await page.waitForTimeout(2000);
      }
      if (!found) throw new Error('no Twinform progress comment on ITO-9642');
      await page.waitForTimeout(1500);
      await hideFloaters(page);
      // The newest comment: comment ids grow.
      await page.evaluate(() => {
        const bodies = [...document.querySelectorAll('[data-testid^="issue-comment-base.ui.comment.ak-comment."][data-testid$="-body"]')]
          .filter((b) => b.innerText?.trim().startsWith('Twinform update:'));
        const id = (b) => Number(b.getAttribute('data-testid').match(/ak-comment\.(\d+)-body$/)[1]);
        const newest = bodies.sort((a, b) => id(b) - id(a))[0];
        const c = document.querySelector(`[data-testid="issue-comment-base.ui.comment.ak-comment.${id(newest)}"]`);
        c.setAttribute('data-tf-capture', 'comment');
        let s = c.parentElement;
        while (s && !(s.scrollHeight > s.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement;
        if (s) s.scrollTop += c.getBoundingClientRect().top - s.getBoundingClientRect().top - 200;
        document.activeElement?.blur();
      });
      const me = await page.evaluate(async () => { const r = await fetch('/rest/api/3/myself', { headers: { Accept: 'application/json' } }); return r.ok ? r.json() : null; });
      if (!me?.displayName) throw new Error('could not read who is signed in, so the crop cannot be checked for their name');
      // The activity list keeps loading and pushes the comment down: wait until it has held still for 2 s.
      const where = () => page.evaluate(() => { const r = document.querySelector('[data-tf-capture="comment"]')?.getBoundingClientRect(); return r ? `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.height)}` : ''; });
      for (let still = 0, last = '', k = 0; still < 4; k++) {
        if (k > 60) throw new Error('the comment never stopped moving');
        const now = await where();
        still = now && now === last ? still + 1 : 0;
        last = now;
        await page.waitForTimeout(500);
      }
      const before = await where();
      const box = await page.evaluate(() => {
        const c = document.querySelector('[data-tf-capture="comment"]');
        const r = c.getBoundingClientRect();
        // Down to the end of its text: the reaction and edit buttons under it are not the message.
        const end = c.querySelector('[data-testid$="-body"]').getBoundingClientRect().bottom;
        const clip = { x: r.left - 12, y: r.top - 12, width: r.width + 24, height: end + 6 - (r.top - 12) };
        const shown = [];
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const q of range.getClientRects()) {
            if (q.right > clip.x && q.left < clip.x + clip.width && q.bottom > clip.y && q.top < clip.y + clip.height) { shown.push(n.textContent); break; }
          }
        }
        // Pictures in the crop (an avatar) are named by their alt text, which says whose they are.
        const pics = [...document.querySelectorAll('img, [role="img"]')].filter((e) => {
          const q = e.getBoundingClientRect();
          return q.width && q.right > clip.x && q.left < clip.x + clip.width && q.bottom > clip.y && q.top < clip.y + clip.height;
        }).map((e) => e.getAttribute('alt') || e.getAttribute('aria-label') || '');
        const atTop = document.elementFromPoint(r.left + 20, r.top + 4);
        return { clip, shown: shown.join(' '), pics, inView: clip.y >= 0 && clip.y + clip.height <= window.innerHeight, topIs: c.contains(atTop) };
      });
      const { clip } = box;
      if (clip.width > 1100 || clip.height > 600 || clip.height < 80) throw new Error(`the crop is ${Math.round(clip.width)} x ${Math.round(clip.height)}, not one comment`);
      if (!box.inView || !box.topIs) throw new Error('the comment is not all on screen');
      const names = [me.displayName, ...me.displayName.split(/\s+/).filter((w) => w.length >= 3), me.emailAddress].filter(Boolean);
      const seen = `${box.shown} ${box.pics.join(' ')}`.toLowerCase();
      if (names.some((n) => seen.includes(n.toLowerCase()))) throw new Error('the crop would show the signed-in person');
      if (/service-now\.com|dev\d{5,}/i.test(seen)) throw new Error('the crop would show the ServiceNow instance');
      // Its counts, kept beside it: the slide checks they are the panel's.
      const said = await page.evaluate(() => document.querySelector('[data-tf-capture="comment"] [data-testid$="-body"]').innerText);
      const m = said.match(/(\d+) of (\d+) catalog items can go on the portal now(?: \([^)]*\))?\. (\d+) wait for a person.*?(\d+) (?:is|are) not explained yet/s);
      if (!m) throw new Error('the comment does not read as a Twinform update');
      await shot(cdp, `${OUT}/progress-comment.png`, clip);
      // A picture of a page that moved shows something the checks above never saw.
      if (await where() !== before) { unlinkSync(`${OUT}/progress-comment.png`); throw new Error('the page moved while the picture was taken: run it again'); }
      writeFileSync(`${OUT}/progress-comment.json`, `${JSON.stringify({ canGoNow: +m[1], items: +m[2], waitForAPerson: +m[3], notExplainedYet: +m[4] }, null, 2)}\n`);
      log('progress-comment', 'Jira work item ITO-9642, activity', "Twinform's newest progress comment, posted as the app; the crop is checked for the signed-in person's name and the instance address");
    } finally { await page.close(); }
  },

  // The Twinform Rovo agent in Jira's own Rovo chat, asked its conversation starter on the work
  // item. This sends one question to Rovo. The chat is put in the sidebar for the capture and
  // back to floating after. The answer and its counts are kept beside the image.
  async 'rovo-answer'() {
    const { page, cdp } = await signedInTab();
    const QUESTION = 'What is left before we switch ServiceNow off?';
    const step = (s) => { if (process.env.DEBUG) console.log('step:', s); };
    let docked = false;
    try {
      await page.goto(`${SITE}/browse/ITO-9642`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      const input = page.getByText('Ask, @mention, or / for actions');
      await page.getByTestId('platform-ai-button').waitFor({ timeout: 60000 });
      await page.waitForTimeout(3000);
      if (!(await input.isVisible().catch(() => false))) await page.getByTestId('platform-ai-button').click();
      await input.waitFor({ timeout: 30000 });
      // A new conversation, so the capture holds only this question.
      const fresh = page.getByTestId('rovo-chat-header-new-chat-button');
      if (await fresh.isEnabled().catch(() => false)) { await fresh.click(); await page.waitForTimeout(2000); }
      step('sidebar');
      await page.getByTestId('rovo-chat-header-switch-mode-button').click();
      await page.waitForTimeout(1500);
      // The mode menu's items carry no menu role: the visible "Sidebar" label is clicked.
      const modeItem = async (label) => {
        for (const l of await page.getByText(label, { exact: true }).all()) if (await l.isVisible()) return l;
        throw new Error(`the chat's "${label}" mode is not offered`);
      };
      // Clicked where it is drawn: the menu's layer fails Playwright's actionability check.
      const at = async (l) => { const b = await l.boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); };
      await at(await modeItem('Sidebar'));
      docked = true;
      await page.waitForTimeout(2500);
      step('agent');
      // The agent, picked by name from the picker's search.
      await page.getByTestId('agent-title-pressable').click();
      const search = page.getByPlaceholder('Search agents');
      await search.fill('Twinform');
      await page.waitForTimeout(2500);
      const s = await search.boundingBox();
      let pick = null;
      for (const l of await page.getByText('Twinform', { exact: true }).all()) {
        const b = await l.boundingBox();
        if (b && b.y > s.y + s.height && b.y < s.y + s.height + 120 && b.x >= s.x - 10 && b.x < s.x + s.width) pick = l;
      }
      if (!pick) throw new Error('the Twinform agent is not in the Rovo agent picker');
      await pick.click();
      step('question');
      await page.getByRole('button', { name: QUESTION }).click();
      step('waiting');
      // Done when the chat's text has stopped changing for ten seconds and holds a number.
      // The chat panel: up from its close button (through a shadow root if it has one) to the
      // element that also holds the input's footnote.
      const closeBtn = await page.getByTestId('rovo-chat-header-close-button').elementHandle();
      const chatText = () => closeBtn.evaluate((c) => {
        let p = c;
        while (p && !(p.innerText || '').includes('Uses AI')) p = p.parentElement || p.getRootNode()?.host;
        return p ? p.innerText : '';
      });
      let last = '', since = Date.now();
      const deadline = Date.now() + 180000;
      while (Date.now() < deadline) {
        await page.waitForTimeout(2000);
        const now = await chatText();
        if (now !== last) { last = now; since = Date.now(); continue; }
        if (Date.now() - since > 10000 && /\d+ of \d+|\b\d{2,}\b/.test(now.split(QUESTION).pop())) break;
      }
      // From the top of the conversation: the question, then the answer.
      await closeBtn.evaluate((c) => {
        let p = c;
        while (p && !((p.innerText || '').includes('Uses AI') && p.getBoundingClientRect().height > 400)) p = p.parentElement || p.getRootNode()?.host;
        for (const e of p.querySelectorAll('*')) if (e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = 0;
      });
      await page.waitForTimeout(1200);
      await hideFloaters(page, { floaters: false });
      // Grammarly's button sits in the input box; it is not part of Jira.
      await page.evaluate(() => { for (const e of document.querySelectorAll('[class*="grammarly"], grammarly-extension, grammarly-desktop-integration, grammarly-popups')) e.style.display = 'none'; });
      const me = await page.evaluate(async () => { const r = await fetch('/rest/api/3/myself', { headers: { Accept: 'application/json' } }); return r.ok ? r.json() : null; });
      if (!me?.displayName) throw new Error('could not read who is signed in, so the crop cannot be checked for their name');
      const box = await closeBtn.evaluate((c) => {
        let p = c;
        while (p && !((p.innerText || '').includes('Uses AI') && p.getBoundingClientRect().height > 400)) p = p.parentElement || p.getRootNode()?.host;
        const r = p.getBoundingClientRect();
        // Down to the context bar: the input box under it is the same in every chat.
        const ctx = [...p.querySelectorAll('*')].filter((e) => /^Context:/.test((e.innerText || '').trim())).pop();
        const bottom = ctx ? ctx.getBoundingClientRect().top - 6 : Math.min(r.bottom, window.innerHeight);
        const clip = { x: r.left, y: r.top, width: r.width, height: bottom - r.top };
        const shown = [];
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const q of range.getClientRects()) {
            if (q.right > clip.x && q.left < clip.x + clip.width && q.bottom > clip.y && q.top < clip.y + clip.height) { shown.push(n.textContent); break; }
          }
        }
        const pics = [...document.querySelectorAll('img, [role="img"]')].filter((e) => {
          const q = e.getBoundingClientRect();
          return q.width && q.right > clip.x && q.left < clip.x + clip.width && q.bottom > clip.y && q.top < clip.y + clip.height;
        }).map((e) => e.getAttribute('alt') || e.getAttribute('aria-label') || '');
        return { clip, shown: shown.join(' '), pics, text: p.innerText };
      });
      const { clip } = box;
      if (clip.width > 900 || clip.height < 300) throw new Error(`the crop is ${Math.round(clip.width)} x ${Math.round(clip.height)}, not the chat`);
      const names = [me.displayName, ...me.displayName.split(/\s+/).filter((w) => w.length >= 3), me.emailAddress].filter(Boolean);
      // The panel's own text too: the page-wide text walk does not see inside a shadow root.
      const seen = `${box.shown} ${box.pics.join(' ')} ${box.text}`.toLowerCase();
      if (names.some((n) => seen.includes(n.toLowerCase()))) throw new Error('the crop would show the signed-in person');
      if (/service-now\.com|dev\d{5,}/i.test(seen)) throw new Error('the crop would show the ServiceNow instance');
      // The answer alone: after Rovo's "Sent by" line, before the feedback buttons.
      const answer = box.text.split(QUESTION).pop().split(/\nSent by [^\n]*\n/).pop().split(/\nGood response\n/)[0].trim();
      const num = (re, k = 1) => { const m = answer.match(re); return m ? Number(m[k]) : null; };
      // Rovo words it differently each time: the count comes before the phrase ("57 items are
      // waiting for a person") or after it in brackets ("waiting for a person (57 items)").
      const either = (...res) => res.map((re) => num(re)).find((n) => n !== null) ?? null;
      const counts = {
        // "38 of 121 items", "38 out of 121", or "38 items can go on the portal now, out of 121".
        canGoNow: num(/(\d+)(?: items? can go on the portal now,?)? (?:out )?of (\d+)/), items: num(/(\d+)(?: items? can go on the portal now,?)? (?:out )?of (\d+)/, 2),
        waitForAPerson: either(/waiting for a person \((\d+) items?\)/i, /(\d+) items? (?:are )?waiting for a person/i),
        notExplainedYet: either(/not (?:yet )?explained(?: yet)? \((\d+) items?\)/i, /(\d+) items? (?:ha(?:ve|s) (?:a )?differences? that )?(?:are |is )?not (?:yet )?explained/i),
      };
      await shot(cdp, `${OUT}/rovo-answer.png`, clip);
      writeFileSync(`${OUT}/rovo-answer.json`, `${JSON.stringify({ askedAt: new Date().toISOString(), agent: 'Twinform (Rovo agent, Jira)', question: QUESTION, answer, counts }, null, 2)}\n`);
      log('rovo-answer', 'Jira work item ITO-9642, Rovo chat with the Twinform agent', 'the agent\'s answer to its own conversation starter; the crop is checked for the signed-in person\'s name and the instance address, and the answer is kept in rovo-answer.json');
    } catch (e) {
      // DEBUG keeps a look at the failed state in tmp/ (gitignored), never in the gallery.
      if (process.env.DEBUG) await page.screenshot({ path: 'tmp/rovo-fail.png' }).catch(() => {});
      throw e;
    } finally {
      if (docked) {
        await page.getByTestId('rovo-chat-header-switch-mode-button').click().catch(() => {});
        await page.waitForTimeout(1500);
        for (const l of await page.getByText('Floating', { exact: true }).all()) {
          const b = await l.boundingBox().catch(() => null);
          if (b && await l.isVisible().catch(() => false)) { await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); break; }
        }
        await page.waitForTimeout(1000);
      }
      await page.close();
    }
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
