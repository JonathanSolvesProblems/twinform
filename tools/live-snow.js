// The grader for the ServiceNow stand-in: ServiceNow's own Service Portal form, in a real browser.
//
// For every scenario the parity engine plays, this opens the item on the live portal of the
// instance in .env, answers it the way src/core/parity/run.js play() answers the stand-in (the
// scenario's answers in form order, then a filler in every mandatory field still empty, up to
// three passes), and reads what the portal shows: whether each variable is visible (its form
// group is displayed), mandatory, read-only, and its value. The stand-in's prediction for the same
// scenario is computed beside it, and every disagreement is listed. It also reads the portal's own list
// of required questions still unanswered, which is what stops Submit, and compares it with the ones the
// stand-in says would stop it.
//
// Answers are set with the portal's own g_form.setValue, which runs the item's onChange client
// scripts and UI policies on the instance. Nothing is submitted, so no request is created. Several
// pages share the items (--pages, 4 unless told otherwise).
// The login comes from .env and is never printed.
//
//   node tools/live-snow.js                 the 7 sample items (loaded by tools/snow-load.js)
//   node tools/live-snow.js --corpus        the public corpus items on the instance, read with the
//                                           app's own reader (tools/snow-load.js loads them)
//   node tools/live-snow.js --demo          ServiceNow's own demo catalog (active items with questions)
//   node tools/live-snow.js --max 10        at most 10 scenarios per item, spread evenly over its list
//   node tools/live-snow.js --demo --item "Name"   that item only, every scenario of it, printed and not written
//   node tools/live-snow.js --demo --again  only the items of the last run that the portal was too slow for,
//                                           with the rest of its results kept
//   node tools/live-snow.js --headed        watch it
// Writes results/live-snow-<sample|corpus|demo>.json.
//
// What the run does not compare, and says so in its output:
//   - a variable that points at a table the instance does not have (the corpus items come from
//     scoped apps that are not installed): the portal leaves it off the form, so it is left out of
//     both sides, and an item with nothing left is skipped;
//   - an item the portal itself cannot show (its catalog widget fails, for example on a flow the
//     instance does not have): skipped, with the portal's error;
//   - a scenario the stand-in calls unproven (a server call): the stand-in makes no claim on it,
//     so its rows are listed but not counted as agreeing or disagreeing.

import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { snowConn } from './env.js';
import { SAMPLE_CATALOG } from '../src/sample/catalog.js';
import { boxGroups, createSnowForm } from '../src/core/sim/snow.js';
import { play } from '../src/core/parity/run.js';
import { scenariosFor, fillerFor } from '../src/core/parity/scenarios.js';
import { INPUT_TYPES } from '../src/core/snow/catalog.js';
import { REQUESTER } from '../src/core/rules/engine.js';
import { readCatalog } from '../src/forge/servicenow.js';
import { CORPUS_CATEGORY } from './corpus.js';

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const source = args.includes('--corpus') ? 'corpus' : args.includes('--demo') ? 'demo' : 'sample';
const only = opt('item');
const max = Number(opt('max')) || (source === 'sample' || only ? Infinity : 20);
const headed = args.includes('--headed');
const outFile = `results/live-snow-${source}.json`;
const conn = snowConn();
const hasQuestions = (i) => i.variables.some((v) => INPUT_TYPES.has(v.type));
const read = async (itemQuery) => (await readCatalog({ itemQuery, conn, fetchFn: fetch })).items.filter(hasQuestions);
const allItems = source === 'corpus' ? await read(`category=${CORPUS_CATEGORY}${only ? `^name=${only}` : ''}`)
  // As tools/ablation.js groups it: not the corpus, and not the seven sample items written for this project.
  : source === 'demo' ? (await read(`active=true${only ? `^name=${only}` : ''}`)).filter((i) => i.category !== 'Twinform public corpus' && !(SAMPLE_CATALOG.items || SAMPLE_CATALOG).some((s) => s.sysId === i.sysId))
  : (SAMPLE_CATALOG.items || SAMPLE_CATALOG);
// Up to n scenarios, spread evenly over the list, so a cap does not keep only the first ones.
const spread = (list, n) => (list.length <= n ? list : Array.from({ length: n }, (_, k) => list[Math.floor((k * list.length) / n)]));

// Tables the variables point at that the instance does not have.
const auth = `Basic ${Buffer.from(`${conn.user}:${conn.password}`).toString('base64')}`;
const tableOf = (v) => v.reference || v.lookupTable || v.listTable || '';
const wanted = [...new Set(allItems.flatMap((i) => i.variables.filter((v) => INPUT_TYPES.has(v.type)).map(tableOf)).filter(Boolean))];
const present = new Set();
for (let k = 0; k < wanted.length; k += 50) {
  const q = `nameIN${wanted.slice(k, k + 50).join(',')}`;
  const r = await fetch(`https://${conn.instance}/api/now/table/sys_db_object?sysparm_query=${encodeURIComponent(q)}&sysparm_fields=name&sysparm_limit=100`, { headers: { Authorization: auth, Accept: 'application/json' } });
  if (!r.ok) throw new Error(`reading sys_db_object: ServiceNow answered ${r.status}`);
  for (const row of (await r.json()).result) present.add(row.name);
}
const missingTable = (v) => INPUT_TYPES.has(v.type) && tableOf(v) && !present.has(tableOf(v));
// The item as this instance can render it: variables on a missing table are left out of both sides.
const leftOut = [];
const items = [];
for (const item of allItems.filter((i) => !only || i.name === only)) {
  const gone = item.variables.filter(missingTable);
  for (const v of gone) leftOut.push({ item: item.name, sysId: item.sysId, variable: v.name, table: tableOf(v) });
  const kept = { ...item, variables: item.variables.filter((v) => !missingTable(v)) };
  if (hasQuestions(kept)) items.push(kept);
}
const skipped = allItems.filter((i) => !items.some((x) => x.sysId === i.sysId)).map((i) => ({ name: i.name, sysId: i.sysId, why: 'every question points at a table this instance does not have' }));

const browser = await chromium.launch({ headless: !headed });
const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
// Each worker has its own page; `page` is the one of whoever is asking.
const mine = new AsyncLocalStorage();
const first = await context.newPage();
const page = new Proxy({}, { get: (_, k) => { const p = mine.getStore()?.page || first; return typeof p[k] === 'function' ? p[k].bind(p) : p[k]; } });
await page.goto(`https://${conn.instance}/login.do`, { waitUntil: 'domcontentloaded', timeout: 90000 });
await page.fill('#user_name', conn.user);
await page.fill('#user_password', conn.password);
await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }).catch(() => {}), page.click('#sysverb_login')]);

// In the page: the portal's GlideForm, and what a requester sees of one variable.
const LIVE = `
  window.__tf = {
    g() { return window.angular.element(document.querySelector('sp-variable-layout')).scope().getGlideForm(); },
    ready() { try { return this.g().getFieldNames().length > 0; } catch { return false; } },
    has(n) { return this.g().getFieldNames().includes(n); },
    seen(n) {
      const g = this.g();
      if (!g.getFieldNames().includes(n)) return { visible: false, mandatory: false, readOnly: false, value: '', notOnPortal: true };
      const el = document.getElementById('sp_formfield_' + n);
      const group = el && el.closest('.form-group');
      const visible = group ? group.checkVisibility() : g.isVisible(n);
      let value = String(g.getValue(n) ?? '');
      // The signed-in user is the person filling the form: compared as the stand-in's symbol (A11, A12).
      if (value && window.NOW && value === window.NOW.user_id) value = ${JSON.stringify(REQUESTER)};
      return { visible, mandatory: visible && g.isMandatory(n), readOnly: g.isReadOnly(n), value };
    },
    // The options the portal offers for a choice question, or null when it is not one.
    options(n) {
      const f = this.g().getField(n);
      return f && Array.isArray(f.choices) ? f.choices.map((c) => String(c.value ?? '')) : null;
    },
    set(n, v) { this.g().setValue(n, v); },
    // The portal's list of required questions with no answer: Submit does nothing while it is not empty.
    // A group of tick boxes is listed once, under its own name.
    unanswered() {
      let s = window.angular.element(document.querySelector('sp-variable-layout')).scope();
      while (s && !(s.c && Array.isArray(s.c.mandatory))) s = s.$parent;
      if (!s) return null;
      const names = this.g().getFieldNames();
      return s.c.mandatory.map((f) => (f.type === 'checkbox_container' ? { box: names[names.indexOf(f.name) + 1] } : { name: f.name }));
    },
  };`;

const settle = (ms = 400) => page.waitForTimeout(ms);

async function openItem(item) {
  await page.goto(`https://${conn.instance}/sp?id=sc_cat_item&sys_id=${item.sysId}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.evaluate(LIVE);
  // Either the form is ready, or the portal says its catalog widget failed (for example a flow the
  // instance does not have): then the item cannot be shown to a requester at all.
  // Or it refuses the item (one marked "Hide on Service Portal" is answered this way).
  const REFUSED = 'You are either not authorized or record is not valid';
  await page.waitForFunction((refused) => (window.__tf && window.__tf.ready()) || document.body.innerText.includes('Failing widget') || document.body.innerText.includes(refused), REFUSED, { timeout: 60000, polling: 250 });
  if (!(await page.evaluate(() => window.__tf.ready()))) {
    const text = await page.evaluate(() => document.body.innerText);
    const why = text.includes(REFUSED) ? `it answers "${REFUSED}"` : (text.match(/Error\s+([^\n]+)/) || [])[1] || 'the catalog widget failed';
    throw Object.assign(new Error(`the portal cannot show this item: ${why.slice(0, 200)}`), { portal: true });
  }
  await settle(1200); // onLoad scripts and UI policies
}

const seen = (n) => page.evaluate((x) => window.__tf.seen(x), n);
const observeLive = async (inputs) => Object.fromEntries(await Promise.all(inputs.map(async (v) => [v.name, await seen(v.name)])));

// The same answering rule as play(): a requester can answer only what they see and can edit, and
// a choice only among the options on offer.
async function fillLive(v, value) {
  const s = await seen(v.name);
  if (!s.visible || s.readOnly) return false;
  // g_form.setValue keeps a value the list does not offer; a requester could not pick it.
  const offered = await page.evaluate((n) => window.__tf.options(n), v.name);
  if (offered && value !== '' && !offered.includes(String(value))) return false;
  // Empty only where the list offers "-- None --" (its value is ''), as the stand-in's fill rule.
  if (offered && value === '' && s.value !== '' && !offered.includes('')) return false;
  await page.evaluate(([n, x]) => window.__tf.set(n, x), [v.name, String(value)]);
  await settle();
  if (['select', 'multiple_choice', 'yes_no', 'numeric_scale'].includes(v.type) && value !== '') {
    return (await seen(v.name)).value === String(value);
  }
  return true;
}

async function playLive(item, scenario, inputs) {
  await openItem(item);
  // In form order, then again for a question that only a later answer put on screen, as play() does.
  const done = new Set();
  for (let pass = 0, more = true; more && pass < 4; pass++) {
    more = false;
    for (const v of inputs) {
      if (done.has(v.name) || !Object.prototype.hasOwnProperty.call(scenario.values, v.name)) continue;
      if (await fillLive(v, scenario.values[v.name])) { done.add(v.name); more = true; }
    }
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
  return { shown: await observeLive(inputs), unanswered: await page.evaluate(() => window.__tf.unanswered()) };
}

// The questions that stop Submit on each side, a group of tick boxes named by its first box. An attachment
// and a widget are left out: the grader cannot upload a file or work a widget. Any other name the portal lists
// that the stand-in does not know (a table with no row yet) is kept, so it counts as a disagreement.
function stopsSubmit(item, inputs, missing, unanswered) {
  const groups = boxGroups(item);
  const nameOf = (n) => groups.get(n)?.boxes[0] ?? n;
  const asked = new Set(inputs.map((v) => v.name));
  const left = new Set(item.variables.filter((v) => v.type === 'attachment' || (!asked.has(v.name) && v.type !== 'mrvs_column')).map((v) => v.name));
  const tidy = (names) => [...new Set(names.filter((n) => !left.has(n)).map(nameOf))].sort();
  return { standIn: tidy(missing), live: tidy(unanswered.map((x) => x.box ?? x.name)) };
}

const cbNorm = (v, x) => (v.type === 'checkbox' && (x === 'false' || x === '') ? '' : String(x ?? ''));
function disagreements(inputs, predicted, live) {
  const out = [];
  for (const v of inputs) {
    const p = predicted[v.name];
    const l = live[v.name];
    if (l.notOnPortal) { if (p.visible) out.push({ var: v.name, dim: 'not_on_portal', standIn: true, live: false }); continue; }
    if (p.visible !== l.visible) { out.push({ var: v.name, dim: 'visible', standIn: p.visible, live: l.visible }); continue; }
    if (!p.visible) continue;
    if (p.mandatory !== l.mandatory) out.push({ var: v.name, dim: 'mandatory', standIn: p.mandatory, live: l.mandatory });
    if (p.readOnly !== l.readOnly) out.push({ var: v.name, dim: 'readOnly', standIn: p.readOnly, live: l.readOnly });
    // An attachment is a file upload on the portal, which setValue cannot make; its value is not compared.
    if (v.type !== 'attachment' && cbNorm(v, p.value) !== cbNorm(v, l.value)) out.push({ var: v.name, dim: 'value', standIn: p.value, live: l.value });
  }
  return out;
}

// A page that loads too slowly, or never answers, says nothing about either form: it is tried again.
const within = (ms, work) => { let t; return Promise.race([work, new Promise((_, no) => { t = setTimeout(() => no(new Error(`no answer in ${ms / 1000} s`)), ms); })]).finally(() => clearTimeout(t)); };
// Each try after the first has a page of its own: a late answer of the one before would otherwise go on
// filling in the form being read.
async function patiently(fn, times = 3) {
  for (let k = 1; ; k++) {
    try { return await within(150000, fn()); } catch (e) {
      if (e.portal || k === times) throw e;
      await new Promise((r) => { setTimeout(r, 5000); });
      const [slot, old] = [mine.getStore(), mine.getStore().page];
      slot.page = await context.newPage();
      await within(15000, old.close()).catch(() => {});
    }
  }
}

const report = [];
let queue = items.map((item, k) => ({ item, k }));
if (args.includes('--again')) {
  const last = JSON.parse(readFileSync(outFile, 'utf8'));
  const settled = new Map(last.items.filter((r) => !r.errors).map((r) => [r.sysId, r]));
  const refused = last.skipped.filter((x) => /^the portal cannot show/.test(x.why));
  report.push(...queue.filter((q) => settled.has(q.item.sysId)).map((q) => ({ ...settled.get(q.item.sysId), k: q.k })));
  skipped.push(...refused);
  queue = queue.filter((q) => !settled.has(q.item.sysId) && !refused.some((x) => x.sysId === q.item.sysId));
}
async function grade({ item, k }) {
  const inputs = item.variables.filter((v) => INPUT_TYPES.has(v.type));
  const { scenarios } = scenariosFor(item);
  const atLoad = createSnowForm(item).observe();
  try {
    await patiently(() => openItem(item));
  } catch (e) {
    skipped.push({ name: item.name, sysId: item.sysId, why: e.portal ? e.message : `could not open it: ${String(e.message || e).split('\n')[0]}` });
    console.log(`${item.name}: skipped, ${e.message}`);
    return;
  }
  const rows = [];
  for (const sc of spread(scenarios, max)) {
    const form = createSnowForm(item);
    const { observed: predicted, submitted } = play(form, item, sc, inputs);
    // Whether a script or UI policy changed what the form shows, so agreement here is not just
    // two forms left as they loaded.
    const changedFromLoad = inputs.some((v) => ['visible', 'mandatory', 'readOnly'].some((k) => predicted[v.name][k] !== atLoad[v.name][k]));
    let live;
    try {
      live = await patiently(() => playLive(item, sc, inputs));
    } catch (e) {
      rows.push({ scenario: sc.values, error: String(e.message || e).split('\n')[0] });
      continue;
    }
    const wrong = disagreements(inputs, predicted, live.shown);
    const stop = live.unanswered && stopsSubmit(item, inputs, submitted.missing, live.unanswered);
    if (stop && stop.standIn.join() !== stop.live.join()) wrong.push({ var: '(form)', dim: 'submit', standIn: stop.standIn.join(', ') || 'can be sent', live: stop.live.join(', ') || 'can be sent' });
    rows.push({ scenario: sc.values, changedFromLoad, standInUnproven: form.log.unproven.length > 0, submitCompared: !!stop, stopped: !!stop?.live.length, disagreements: wrong });
  }
  const ran = rows.filter((r) => !r.error);
  // The stand-in claims a form only where it calls nothing it cannot run.
  const decided = ran.filter((r) => !r.standInUnproven);
  const agree = decided.filter((r) => !r.disagreements.length).length;
  const notRun = rows.length - ran.length;
  console.log(`${item.name}: ${agree} of ${decided.length} scenarios agree${ran.length - decided.length ? `, ${ran.length - decided.length} unproven` : ''}${notRun ? `, ${notRun} could not run` : ''}`);
  for (const r of decided.filter((x) => x.disagreements.length).slice(0, 3)) console.log(`   ${JSON.stringify(r.scenario)} -> ${r.disagreements.map((d) => `${d.var}.${d.dim}: stand-in ${JSON.stringify(d.standIn)}, live ${JSON.stringify(d.live)}`).join('; ')}`);
  report.push({ sysId: item.sysId, name: item.name, questions: inputs.length, scenariosInItem: scenarios.length, scenarios: rows.length, decided: decided.length, agree, unproven: ran.length - decided.length, errors: notRun, rows, k });
}
const pages = [first, ...await Promise.all(Array.from({ length: Math.max(1, Math.min(Number(opt('pages')) || 4, queue.length)) - 1 }, () => context.newPage()))];
await Promise.all(pages.map((p) => mine.run({ page: p }, async () => { for (let next = queue.shift(); next; next = queue.shift()) await grade(next); })));
await within(15000, browser.close()).catch(() => {}); // the results are in hand either way
report.sort((a, b) => a.k - b.k).forEach((r) => { delete r.k; });

const sum = (fn) => report.reduce((n, r) => n + fn(r), 0);
const rowsWhere = (fn) => sum((r) => r.rows.filter((x) => !x.error && fn(x)).length);
const decidedRow = (x) => !x.standInUnproven;
const total = sum((r) => r.decided);
const agreed = sum((r) => r.agree);
const fieldChecks = sum((r) => r.decided * r.questions);
const fieldMisses = sum((r) => r.rows.filter((x) => !x.error && decidedRow(x)).reduce((m, x) => m + x.disagreements.length, 0));
const changedByScripts = rowsWhere((x) => decidedRow(x) && x.changedFromLoad);
const changedAgreed = rowsWhere((x) => decidedRow(x) && x.changedFromLoad && !x.disagreements.length);
const submitCompared = rowsWhere((x) => decidedRow(x) && x.submitCompared);
const submitStopped = rowsWhere((x) => decidedRow(x) && x.stopped);
const unproven = rowsWhere((x) => x.standInUnproven);
const errors = sum((r) => r.errors);
console.log(`
${agreed} of ${total} scenarios: the stand-in and the live portal show the same form. ${fieldMisses} field disagreements over ${fieldChecks} variable observations.`);
console.log(`In ${changedByScripts} of them a script or UI policy changed what the form shows; ${changedAgreed} of those agree.`);
console.log(`In ${submitCompared} of them what stops Submit was compared too; it is stopped in ${submitStopped}.`);
console.log(`Not counted: ${unproven} scenario(s) the stand-in calls unproven (it makes no claim on them), ${errors} that could not run, ${leftOut.length} question(s) on a table this instance does not have, ${skipped.length} item(s) skipped (${[...new Set(skipped.map((x) => x.why.split(':')[0]))].join('; ') || 'none'}).`);
if (only) process.exit(0); // a look at one item, not a result
mkdirSync('results', { recursive: true });
writeFileSync(outFile, `${JSON.stringify({
  readAt: new Date().toISOString(),
  instance: '<personal developer instance>',
  method: 'Service Portal, answers set with the portal g_form.setValue in form order (a choice only among the options the portal offers), then a filler in each empty mandatory field (three passes), nothing submitted; the required questions still unanswered (what stops Submit) are read from the portal\'s own list; visible = the variable form group is displayed; the signed-in user is compared as the person filling the form; an attachment variable is compared on visible, mandatory and read-only only (a file upload cannot be made with setValue).',
  source: { sample: 'sample items', corpus: 'public corpus, read from the instance', demo: 'ServiceNow demo catalog, read from the instance' }[source],
  maxScenariosPerItem: Number.isFinite(max) ? max : null,
  counted: 'scenarios the stand-in decides (it calls nothing it cannot run); an unproven one is listed with its rows but not counted',
  unprovenNote: 'A scenario the stand-in calls unproven (a server call) is not settled by this run: the instance may not hold the server code it calls (for example the VendorLookup script include).',
  scenarios: total, agreed, fieldChecks, fieldMisses, changedByScripts, changedAgreed, submitCompared, submitStopped, unproven, errors,
  leftOut, skipped, items: report,
}, null, 1)}
`);
console.log(`wrote ${outFile}`);
process.exit(0);
