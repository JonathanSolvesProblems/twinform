// The grader for the ServiceNow stand-in: ServiceNow's own Service Portal form, in a real browser.
//
// For every scenario the parity engine plays, this opens the item on the live portal of the
// instance in .env, answers it the way src/core/parity/run.js play() answers the stand-in (the
// scenario's answers in form order, then a filler in every mandatory field still empty, up to
// three passes), and reads what the portal shows: whether each variable is visible (its form
// group is displayed), mandatory, read-only, and its value. The stand-in's prediction for the same
// scenario is computed beside it, and every disagreement is listed.
//
// Answers are set with the portal's own g_form.setValue, which runs the item's onChange client
// scripts and UI policies on the instance. Nothing is submitted, so no request is created.
// The login comes from .env and is never printed.
//
//   node tools/live-snow.js                 the 7 sample items (loaded by tools/snow-load.js)
//   node tools/live-snow.js --max 10        at most 10 scenarios per item
//   node tools/live-snow.js --headed        watch it
// Writes results/live-snow-sample.json.

import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { snowConn } from './env.js';
import { SAMPLE_CATALOG } from '../src/sample/catalog.js';
import { createSnowForm } from '../src/core/sim/snow.js';
import { play } from '../src/core/parity/run.js';
import { scenariosFor, fillerFor } from '../src/core/parity/scenarios.js';
import { INPUT_TYPES } from '../src/core/snow/catalog.js';

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const max = Number(opt('max')) || Infinity;
const headed = args.includes('--headed');
const items = SAMPLE_CATALOG.items || SAMPLE_CATALOG;

const conn = snowConn();
const browser = await chromium.launch({ headless: !headed });
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
await page.goto(`https://${conn.instance}/login.do`, { waitUntil: 'domcontentloaded' });
await page.fill('#user_name', conn.user);
await page.fill('#user_password', conn.password);
await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }).catch(() => {}), page.click('#sysverb_login')]);

// In the page: the portal's GlideForm, and what a requester sees of one variable.
const LIVE = `
  window.__tf = {
    g() { return window.angular.element(document.querySelector('sp-variable-layout')).scope().getGlideForm(); },
    ready(names) { try { const f = this.g().getFieldNames(); return names.every((n) => f.includes(n)); } catch { return false; } },
    seen(n) {
      const g = this.g();
      const el = document.getElementById('sp_formfield_' + n);
      const group = el && el.closest('.form-group');
      const visible = group ? group.checkVisibility() : g.isVisible(n);
      return { visible, mandatory: visible && g.isMandatory(n), readOnly: g.isReadOnly(n), value: String(g.getValue(n) ?? '') };
    },
    set(n, v) { this.g().setValue(n, v); },
  };`;

const settle = (ms = 400) => page.waitForTimeout(ms);

async function openItem(item, names) {
  await page.goto(`https://${conn.instance}/sp?id=sc_cat_item&sys_id=${item.sysId}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.evaluate(LIVE);
  await page.waitForFunction((n) => window.__tf && window.__tf.ready(n), names, { timeout: 60000, polling: 250 });
  await settle(1200); // onLoad scripts and UI policies
}

const seen = (n) => page.evaluate((x) => window.__tf.seen(x), n);
const observeLive = async (inputs) => Object.fromEntries(await Promise.all(inputs.map(async (v) => [v.name, await seen(v.name)])));

// The same answering rule as play(): a requester can answer only what they see and can edit, and
// a choice only among the options on offer.
async function fillLive(v, value) {
  const s = await seen(v.name);
  if (!s.visible || s.readOnly) return false;
  await page.evaluate(([n, x]) => window.__tf.set(n, x), [v.name, String(value)]);
  await settle();
  if (['select', 'multiple_choice', 'yes_no', 'numeric_scale'].includes(v.type) && value !== '') {
    return (await seen(v.name)).value === String(value);
  }
  return true;
}

async function playLive(item, scenario, inputs) {
  await openItem(item, inputs.map((v) => v.name));
  for (const v of inputs) {
    if (Object.prototype.hasOwnProperty.call(scenario.values, v.name)) await fillLive(v, scenario.values[v.name]);
  }
  for (let pass = 0; pass < 3; pass++) {
    const obs = await observeLive(inputs);
    let changed = false;
    for (const v of inputs) {
      const o = obs[v.name];
      if (!o.mandatory || Object.prototype.hasOwnProperty.call(scenario.values, v.name)) continue;
      if (o.value === '' || (v.type === 'checkbox' && o.value === 'false')) {
        if (await fillLive(v, fillerFor(v))) changed = true;
      }
    }
    if (!changed) break;
  }
  await settle(800);
  return observeLive(inputs);
}

const cbNorm = (v, x) => (v.type === 'checkbox' && (x === 'false' || x === '') ? '' : String(x ?? ''));
function disagreements(inputs, predicted, live) {
  const out = [];
  for (const v of inputs) {
    const p = predicted[v.name];
    const l = live[v.name];
    if (p.visible !== l.visible) { out.push({ var: v.name, dim: 'visible', standIn: p.visible, live: l.visible }); continue; }
    if (!p.visible) continue;
    if (p.mandatory !== l.mandatory) out.push({ var: v.name, dim: 'mandatory', standIn: p.mandatory, live: l.mandatory });
    if (p.readOnly !== l.readOnly) out.push({ var: v.name, dim: 'readOnly', standIn: p.readOnly, live: l.readOnly });
    // An attachment is a file upload on the portal, which setValue cannot make; its value is not compared.
    if (v.type !== 'attachment' && cbNorm(v, p.value) !== cbNorm(v, l.value)) out.push({ var: v.name, dim: 'value', standIn: p.value, live: l.value });
  }
  return out;
}

const report = [];
for (const item of items) {
  const inputs = item.variables.filter((v) => INPUT_TYPES.has(v.type));
  const { scenarios } = scenariosFor(item);
  const atLoad = createSnowForm(item).observe();
  const rows = [];
  for (const sc of scenarios.slice(0, max)) {
    const form = createSnowForm(item);
    const predicted = play(form, item, sc, inputs).observed;
    // Whether a script or UI policy changed what the form shows, so agreement here is not just
    // two forms left as they loaded.
    const changedFromLoad = inputs.some((v) => ['visible', 'mandatory', 'readOnly'].some((k) => predicted[v.name][k] !== atLoad[v.name][k]));
    let live;
    try {
      live = await playLive(item, sc, inputs);
    } catch (e) {
      rows.push({ scenario: sc.values, error: String(e.message || e).split('\n')[0] });
      continue;
    }
    rows.push({ scenario: sc.values, changedFromLoad, standInUnproven: form.log.unproven.length > 0, disagreements: disagreements(inputs, predicted, live) });
  }
  const ran = rows.filter((r) => !r.error);
  const agree = ran.filter((r) => !r.disagreements.length).length;
  console.log(`${item.name}: ${agree} of ${ran.length} scenarios agree${rows.length - ran.length ? `, ${rows.length - ran.length} could not run` : ''}`);
  for (const r of ran.filter((x) => x.disagreements.length).slice(0, 3)) console.log(`   ${JSON.stringify(r.scenario)} -> ${r.disagreements.map((d) => `${d.var}.${d.dim}: stand-in ${JSON.stringify(d.standIn)}, live ${JSON.stringify(d.live)}`).join('; ')}`);
  report.push({ sysId: item.sysId, name: item.name, scenarios: rows.length, agree, errors: rows.length - ran.length, rows });
}
await browser.close();

const total = report.reduce((n, r) => n + r.scenarios - r.errors, 0);
const agreed = report.reduce((n, r) => n + r.agree, 0);
const fieldChecks = report.reduce((n, r) => n + r.rows.filter((x) => !x.error).length * items.find((i) => i.sysId === r.sysId).variables.filter((v) => INPUT_TYPES.has(v.type)).length, 0);
const fieldMisses = report.reduce((n, r) => n + r.rows.reduce((m, x) => m + (x.disagreements?.length || 0), 0), 0);
const ok = (fn) => report.reduce((n, r) => n + r.rows.filter((x) => !x.error && fn(x)).length, 0);
const changedByScripts = ok((x) => x.changedFromLoad);
const changedAgreed = ok((x) => x.changedFromLoad && !x.disagreements.length);
const unproven = ok((x) => x.standInUnproven);
console.log(`\n${agreed} of ${total} scenarios: the stand-in and the live portal show the same form. ${fieldMisses} field disagreements over ${fieldChecks} variable observations.`);
console.log(`In ${changedByScripts} of them a script or UI policy changed what the form shows; ${changedAgreed} of those agree. ${unproven} scenario(s) the stand-in calls unproven stay unproven: the instance holds the sample's catalog records, not the server code they call.`);
mkdirSync('results', { recursive: true });
writeFileSync('results/live-snow-sample.json', `${JSON.stringify({
  readAt: new Date().toISOString(),
  instance: '<personal developer instance>',
  method: 'Service Portal, answers set with the portal g_form.setValue in form order, then a filler in each empty mandatory field (three passes), nothing submitted; visible = the variable form group is displayed; an attachment variable is compared on visible, mandatory and read-only only (a file upload cannot be made with setValue).',
  unprovenNote: 'A scenario the stand-in calls unproven (a server call) is not settled by this run: the instance holds the sample catalog records, not the server code they call (for example the VendorLookup script include).',
  scenarios: total, agreed, fieldChecks, fieldMisses, changedByScripts, changedAgreed, unproven, items: report,
}, null, 1)}\n`);
console.log('wrote results/live-snow-sample.json');
