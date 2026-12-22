// The grader for the JSM stand-in (src/core/sim/jsm.js): the Jira Service Management customer
// portal itself, in the signed-in browser.
//
// For every request type Twinform published (its help text says so), this reads the form design
// the portal loads (the portal's own request-create model, so the design graded is the one a
// customer gets, whatever plan produced it), then for every scenario the parity engine plays on
// the item answers the live form the way src/core/parity/run.js play() answers the stand-in (the
// scenario's answers in form order, then a filler in every required question still empty, up to
// three passes) and reads what the portal shows of each question: whether it is on the form,
// whether it is required, and its answer. The stand-in's prediction for the same design and the
// same answers is computed beside it, and every disagreement is listed.
//
// Answers are given the way a customer gives them: a click on a radio button or checkbox, a pick
// from a dropdown's menu, typing into a text box. Nothing is submitted, so no request is created.
// It runs in the Chrome that tools/browser.js drives (signed in to the site already), in a tab of
// its own that it closes; no token leaves the browser.
//
//   node tools/live-jsm.js                 every form Twinform published on the site
//   node tools/live-jsm.js --max 10        at most 10 scenarios per form, spread evenly
//   node tools/live-jsm.js --only "<name>"  one form again; the others keep their last result
// Writes results/live-jsm.json.
//
// What the run does not compare, and says so in its output:
//   - a scenario that turns on a question this tool cannot answer the way a customer would (picking
//     a person, attaching a file): it is listed as not run, never as agreeing. When such a question
//     is only one of the form's, both sides leave it empty, and whether it is shown and required is
//     compared like any other;
//   - a request type whose name matches no catalog item, or several.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { SAMPLE_CATALOG } from '../src/sample/catalog.js';
import { createJsmForm } from '../src/core/sim/jsm.js';
import { CHOICE_TYPES } from '../src/core/jsm/forms.js';
import { play } from '../src/core/parity/run.js';
import { scenariosFor, fillerFor } from '../src/core/parity/scenarios.js';
import { INPUT_TYPES } from '../src/core/snow/catalog.js';

const SITE = 'https://one-atlas-jnew.atlassian.net';
const HELP = 'Rebuilt from ServiceNow by Twinform.';
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const max = Number(opt('max')) || Infinity;
const only = opt('only');
const spread = (list, n) => (list.length <= n ? list : Array.from({ length: n }, (_, k) => list[Math.floor((k * list.length) / n)]));

// The catalog the forms were rebuilt from: the instance's catalog as tools/ablation.js last read it,
// and the bundled sample.
const catalog = [
  ...(existsSync('data/raw/live-catalog.json') ? JSON.parse(readFileSync('data/raw/live-catalog.json', 'utf8')).items : []),
  ...(SAMPLE_CATALOG.items || SAMPLE_CATALOG),
];

// The portal's model keeps a condition's type beside its input; the Forms REST API, which Twinform
// writes and src/core/sim/jsm.js reads, keeps it in the output ({o: {sIds, t}}). Same condition.
function apiShape(design) {
  const conditions = Object.fromEntries(Object.entries(design.conditions || {}).map(([id, c]) => [id, { i: c.i, o: { sIds: c.o.sIds, t: c.o.t ?? c.t } }]));
  return { ...design, conditions };
}

// The map from the catalog item's variables to the form's questions, read off the live design:
// the question key is the variable name (forms.js writes it so), a choice is matched by its label.
function mapFor(design, item) {
  const vars = {};
  const byKey = new Map(item.variables.map((v) => [v.name.slice(0, 50), v]));
  for (const [qid, q] of Object.entries(design.questions)) {
    const v = byKey.get(q.questionKey);
    if (!v) continue;
    const checkbox = v.type === 'checkbox';
    const choices = {};
    if (CHOICE_TYPES.has(q.type)) {
      if (checkbox) choices.true = (q.choices[0] || {}).id;
      else for (const c of q.choices || []) {
        // A priced choice carries its price in the label, as ServiceNow shows it (src/core/convert/prices.js).
        const plain = c.label.replace(/ \[(?:add|subtract) [^\]]*\]$/, '');
        const hit = (v.choices || []).find((x) => (x.label || x.value) === plain) || (v.choices || []).find((x) => x.value === plain);
        if (hit) choices[hit.value] = c.id;
      }
    }
    vars[v.name] = { qid, type: q.type, choices, checkbox };
  }
  const qToVar = new Map(Object.entries(vars).map(([n, m]) => [m.qid, n]));
  const sections = Object.keys(design.sections).map((sid, i) => {
    const qids = (design.layout[i]?.content || []).filter((n) => n.type === 'extension' && n.attrs?.extensionKey === 'question').map((n) => String(n.attrs.parameters.id));
    return { sid, vars: qids.map((q) => qToVar.get(q)).filter(Boolean), cond: (design.sections[sid].conditions || []).join(',') || null };
  });
  return { vars, sections };
}

const browser = await chromium.connectOverCDP('http://127.0.0.1:9333', { timeout: 30000 });
const ctx = browser.contexts()[0];
const page = await ctx.newPage();
await page.goto(`${SITE}/servicedesk/customer/portals`, { waitUntil: 'domcontentloaded', timeout: 60000 });

// Twinform's request types, from the JSM REST API inside the signed-in page.
const published = await page.evaluate(async (help) => {
  const get = async (u) => { const r = await fetch(u, { headers: { Accept: 'application/json' } }); if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); };
  const out = [];
  for (const d of (await get('/rest/servicedeskapi/servicedesk?limit=100')).values) {
    for (const t of (await get(`/rest/servicedeskapi/servicedesk/${d.id}/requesttype?limit=100`)).values) {
      if (t.helpText === help) out.push({ portalId: String(t.portalId || d.id), requestTypeId: String(t.id), name: t.name, projectKey: d.projectKey });
    }
  }
  return out;
}, HELP);

const settle = (ms = 500) => page.waitForTimeout(ms);
let model = null;
page.on('response', async (r) => {
  if (!r.url().includes('/rest/servicedesk/1/customer/models')) return;
  try { const j = await r.json(); if (j.reqCreate) model = j.reqCreate; } catch { /* not this one */ }
});

async function openForm(rt) {
  model = null;
  await page.goto(`${SITE}/servicedesk/customer/portal/${rt.portalId}/create/${rt.requestTypeId}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => document.querySelector('[id^="pf-"]'), null, { timeout: 60000, polling: 250 });
  for (let k = 0; k < 40 && !model; k++) await settle(250);
  // The portal's model named the design proformaTemplateForm until some day after 7 Dec 2026, and
  // proformaForm since (seen 21 Dec 2026).
  const form = [model?.proformaForm, model?.proformaTemplateForm].find((f) => f?.design);
  if (!form) throw new Error('the portal loaded no form for this request type');
  await settle(1000);
  return form;
}

// In the page: what a customer sees of one question, by its id in the form design.
const READ = (qid) => {
  const all = [...document.querySelectorAll('[id^="pf-"]')].filter((e) => new RegExp(`^pf-(?:[0-9a-f-]{36})?-[a-zA-Z]+-${qid}(-option-\\d+)?$`).test(e.id));
  const shown = all.filter((e) => e.checkVisibility());
  if (!shown.length) return { visible: false, mandatory: false, picked: [], text: '' };
  // An attachment box and a person picker have no input that says so: the portal marks their label
  // with an asterisk.
  const starred = shown.some((e) => !!document.getElementById(`${e.id}-label`)?.querySelector('[data-testid="required-asterisk"]'));
  const mandatory = starred || shown.some((e) => e.required || e.getAttribute('aria-required') === 'true');
  const picked = shown.filter((e) => (e.type === 'radio' || e.type === 'checkbox') && e.checked).map((e) => e.id.split('-option-')[1]);
  const box = shown.find((e) => /-singleSelect-|-multiSelect-/.test(e.id));
  const datePicker = shown.find((e) => /-date-\d+$/.test(e.id));
  let text = '';
  if (datePicker) {
    // The date picker keeps the chosen date, as YYYY-MM-DD, in a hidden input beside the text box.
    let wrap = datePicker;
    for (let k = 0; k < 8 && wrap && !wrap.querySelector('input[type="hidden"]'); k++) wrap = wrap.parentElement;
    text = wrap?.querySelector('input[type="hidden"]')?.value || '';
  } else if (box) {
    const ctl = box.closest('[class*="control"]') || box.parentElement;
    text = ctl && !ctl.querySelector('[data-testid$="--placeholder"]') ? ctl.innerText.trim() : '';
  } else {
    const field = shown.find((e) => e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && !['radio', 'checkbox'].includes(e.type)));
    text = field ? field.value : '';
  }
  return { visible: true, mandatory, picked, text, kind: (all[0].id.match(/^pf-(?:[0-9a-f-]{36})?-([a-zA-Z]+)-/) || [])[1] };
};
const readQ = (qid) => page.evaluate(READ, qid);

// The live form's answer to one variable, in the stand-in's terms (src/core/sim/jsm.js fromAnswer).
function valueOf(m, q, seen) {
  if (!seen.visible) return m.checkbox ? 'false' : '';
  if (!CHOICE_TYPES.has(m.type)) return seen.text;
  const inv = Object.fromEntries(Object.entries(m.choices).map(([val, cid]) => [cid, val]));
  let cids = seen.picked;
  if (!cids.length && seen.text) {
    const labels = seen.text.split('\n').map((s) => s.trim()).filter(Boolean);
    cids = (q.choices || []).filter((c) => labels.includes(c.label)).map((c) => c.id);
  }
  if (m.checkbox) return cids.length ? 'true' : 'false';
  return cids.map((c) => inv[c]).join(',');
}

const NOT_SETTABLE = new Set(['at', 'us', 'um', 'ob', 'cc', 'dt', 'ti']);

// A date is typed as the portal's own hint shows one ("e.g. 12/7/2026" is month/day/year), then
// Enter picks it; the read-back compares the YYYY-MM-DD the picker stores.
async function typeDate(field, iso) {
  if (iso === '') {
    await field.click({ force: true });
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Escape');
    return;
  }
  const [y, mo, d] = iso.split('-').map(Number);
  const hint = await field.evaluate((e) => {
    let wrap = e;
    for (let k = 0; k < 8 && wrap && !/e\.g\./.test(wrap.innerText || ''); k++) wrap = wrap.parentElement;
    return ((wrap?.innerText || '').match(/e\.g\.\s*([\d./-]+)/) || [])[1] || '';
  });
  const now = new Date();
  const dayFirst = hint === `${now.getDate()}/${now.getMonth() + 1}/${now.getFullYear()}` && now.getDate() !== now.getMonth() + 1;
  await field.click({ force: true });
  await settle(300);
  await page.keyboard.type(dayFirst ? `${d}/${mo}/${y}` : `${mo}/${d}/${y}`);
  await settle(300);
  await page.keyboard.press('Enter');
  await settle(300);
  await page.keyboard.press('Escape');
}

// The same answering rule as the stand-in's fill(): only a question on the form, only a choice it offers.
async function fillLive(design, map, name, value) {
  const m = map.vars[name];
  if (!m) return false;
  const q = design.questions[m.qid];
  const seen = await readQ(m.qid);
  if (!seen.visible) return false;
  if (NOT_SETTABLE.has(m.type)) throw Object.assign(new Error(`a ${m.type} question (${name}) cannot be answered by this tool`), { notSettable: true });
  const want = String(value);
  if (CHOICE_TYPES.has(m.type)) {
    const parts = m.checkbox ? (want === 'true' ? ['true'] : []) : want === '' ? [] : (m.type === 'cl' || m.type === 'cm') ? want.split(',') : [want];
    const cids = parts.map((p) => m.choices[p]);
    if (cids.some((x) => !x)) return false;
    if (m.type === 'cs' || m.type === 'cm') {
      if (m.type === 'cs' && !cids.length) {
        // A radio button cannot be cleared by a customer.
        return !seen.picked.length;
      }
      for (const opt of (q.choices || []).map((c) => c.id)) {
        const on = seen.picked.includes(opt);
        if (on !== cids.includes(opt)) await page.locator(`[id$="-${seen.kind}-${m.qid}-option-${opt}"]`).click({ force: true });
      }
    } else {
      if (!cids.length) return !seen.text || !(q.choices || []).some((c) => c.label === seen.text);
      const input = page.locator(`[id$="-${seen.kind}-${m.qid}"]`);
      for (const cid of cids) {
        const label = q.choices.find((c) => c.id === cid).label;
        await input.click({ force: true });
        await settle(300);
        await page.getByRole('option', { name: label, exact: true }).first().click();
        await settle(300);
      }
    }
  } else if (m.type === 'da') {
    await typeDate(page.locator(`[id$="-${seen.kind}-${m.qid}"]`), want);
  } else {
    const field = page.locator(`[id$="-${seen.kind}-${m.qid}"]`);
    await field.fill(want);
    await field.blur();
  }
  await settle();
  const after = await readQ(m.qid);
  const got = valueOf(m, q, after);
  if (got !== (m.checkbox ? (want === 'true' ? 'true' : 'false') : want)) throw new Error(`could not set ${name} to ${JSON.stringify(want)}: the form shows ${JSON.stringify(got)}`);
  return true;
}

async function observeLive(design, map) {
  const out = {};
  for (const [name, m] of Object.entries(map.vars)) {
    const seen = await readQ(m.qid);
    out[name] = { visible: seen.visible, mandatory: seen.mandatory, value: valueOf(m, design.questions[m.qid], seen) };
  }
  return out;
}

async function playLive(rt, design, map, item, scenario, inputs) {
  await openForm(rt);
  // In form order, then again for a question that only a later answer put on screen, as play() does.
  const done = new Set();
  for (let pass = 0, more = true; more && pass < 4; pass++) {
    more = false;
    for (const v of inputs) {
      if (done.has(v.name) || !Object.prototype.hasOwnProperty.call(scenario.values, v.name)) continue;
      if (await fillLive(design, map, v.name, scenario.values[v.name])) { done.add(v.name); more = true; }
    }
  }
  for (let pass = 0; pass < 3; pass++) {
    const obs = await observeLive(design, map);
    let changed = false;
    for (const v of inputs) {
      const o = obs[v.name];
      if (!o || !o.mandatory || Object.prototype.hasOwnProperty.call(scenario.values, v.name)) continue;
      if (o.value === '' || (v.type === 'checkbox' && o.value === 'false')) {
        if (await fillLive(design, map, v.name, fillerFor(v))) changed = true;
      }
    }
    if (!changed) break;
  }
  await settle(600);
  return observeLive(design, map);
}

const cbNorm = (m, x) => (m.checkbox && (x === 'false' || x === '') ? '' : String(x ?? ''));
function disagreements(map, predicted, live) {
  const out = [];
  for (const [name, m] of Object.entries(map.vars)) {
    const p = predicted[name];
    const l = live[name];
    if (p.visible !== l.visible) { out.push({ var: name, dim: 'visible', standIn: p.visible, live: l.visible }); continue; }
    if (!p.visible) continue;
    if (p.mandatory !== l.mandatory) out.push({ var: name, dim: 'mandatory', standIn: p.mandatory, live: l.mandatory });
    if (cbNorm(m, p.value) !== cbNorm(m, l.value)) out.push({ var: name, dim: 'value', standIn: p.value, live: l.value });
  }
  return out;
}

const report = [];
const skipped = [];
try {
  for (const rt of published.filter((x) => !only || x.name === only)) {
    const hits = catalog.filter((i) => i.name.slice(0, 60) === rt.name);
    const ids = [...new Set(hits.map((i) => i.sysId))];
    if (ids.length !== 1) { skipped.push({ name: rt.name, requestTypeId: rt.requestTypeId, why: ids.length ? `${ids.length} catalog items have this name` : 'no catalog item has this name' }); continue; }
    const item = hits[0];
    let form;
    try {
      form = await openForm(rt);
    } catch (e) {
      skipped.push({ name: rt.name, requestTypeId: rt.requestTypeId, why: String(e.message || e).split('\n')[0] });
      continue;
    }
    const design = apiShape(form.design);
    const map = mapFor(design, item);
    const pub = { design, map, rules: [] };
    const inputs = item.variables.filter((v) => INPUT_TYPES.has(v.type) && map.vars[v.name] && !NOT_SETTABLE.has(map.vars[v.name].type));
    const { scenarios } = scenariosFor(item);
    const atLoad = createJsmForm(pub).observe();
    const rows = [];
    for (const sc of spread(scenarios, max)) {
      const predicted = play(createJsmForm(pub), item, sc, inputs).observed;
      const changedFromLoad = Object.keys(map.vars).some((n) => ['visible', 'mandatory'].some((k) => predicted[n][k] !== atLoad[n][k]));
      let live;
      try {
        const asks = Object.keys(sc.values).find((n) => sc.values[n] !== '' && NOT_SETTABLE.has(map.vars[n]?.type));
        if (asks) throw Object.assign(new Error(`a ${map.vars[asks].type} question (${asks}) cannot be answered by this tool`), { notSettable: true });
        live = await playLive(rt, design, map, item, sc, inputs);
      } catch (e) {
        rows.push({ scenario: sc.values, error: String(e.message || e).split('\n')[0], notSettable: !!e.notSettable });
        continue;
      }
      rows.push({ scenario: sc.values, changedFromLoad, disagreements: disagreements(map, predicted, live) });
    }
    const ran = rows.filter((r) => !r.error);
    const agree = ran.filter((r) => !r.disagreements.length).length;
    console.log(`${rt.name}: ${agree} of ${ran.length} scenarios agree${rows.length - ran.length ? `, ${rows.length - ran.length} could not run` : ''}`);
    for (const r of ran.filter((x) => x.disagreements.length).slice(0, 3)) console.log(`   ${JSON.stringify(r.scenario)} -> ${r.disagreements.map((d) => `${d.var}.${d.dim}: stand-in ${JSON.stringify(d.standIn)}, live ${JSON.stringify(d.live)}`).join('; ')}`);
    for (const r of rows.filter((x) => x.error).slice(0, 2)) console.log(`   not run: ${r.error}`);
    const conditions = Object.values(design.conditions);
    report.push({
      name: rt.name, sysId: item.sysId, requestTypeId: rt.requestTypeId, formUpdated: form.updated || null,
      questions: Object.keys(map.vars).length, conditions: { sh: conditions.filter((c) => c.o.t === 'sh').length, hide: conditions.filter((c) => c.o.t === 'hide').length, fieldChecks: conditions.filter((c) => (c.i.groups || []).length).length },
      scenariosInItem: scenarios.length, scenarios: rows.length, ran: ran.length, agree, rows,
    });
  }
} finally {
  await page.close();
}

// One form again: the others as they were graded last, in the same order.
if (only && report.length) {
  const last = JSON.parse(readFileSync('results/live-jsm.json', 'utf8'));
  const again = new Map(report.map((r) => [r.requestTypeId, r]));
  report.splice(0, report.length, ...last.items.map((r) => again.get(r.requestTypeId) || r));
}
const sum = (fn) => report.reduce((n, r) => n + fn(r), 0);
const ranRows = (fn) => sum((r) => r.rows.filter((x) => !x.error && fn(x)).length);
const total = sum((r) => r.ran);
const agreed = sum((r) => r.agree);
const fieldChecks = sum((r) => r.ran * r.questions);
const fieldMisses = sum((r) => r.rows.filter((x) => !x.error).reduce((m, x) => m + x.disagreements.length, 0));
const changedByConditions = ranRows((x) => x.changedFromLoad);
const changedAgreed = ranRows((x) => x.changedFromLoad && !x.disagreements.length);
const notRun = sum((r) => r.scenarios - r.ran);
const covered = { sh: sum((r) => r.conditions.sh), hide: sum((r) => r.conditions.hide), fieldChecks: sum((r) => r.conditions.fieldChecks) };
console.log(`
${published.length} forms Twinform published, ${report.length} graded. ${agreed} of ${total} scenarios: the stand-in and the live portal show the same form. ${fieldMisses} disagreements over ${fieldChecks} question observations.`);
console.log(`In ${changedByConditions} of them a section condition changed what the form shows; ${changedAgreed} of those agree.`);
console.log(`Conditions on the graded forms: ${covered.sh} show, ${covered.hide} hide, ${covered.fieldChecks} with field checks. Not run: ${notRun} scenario(s). Skipped: ${skipped.length} form(s).`);
// A run that graded nothing says so and leaves the last results as they are.
if (!report.length) { for (const x of skipped) console.error(`${x.name}: ${x.why}`); console.error('nothing was graded, so results/live-jsm.json is unchanged'); process.exit(1); }
mkdirSync('results', { recursive: true });
writeFileSync('results/live-jsm.json', `${JSON.stringify({
  readAt: new Date().toISOString(),
  site: '<Jira site>',
  method: 'JSM customer portal, the form design read from the portal\'s own request-create model; answers given as a customer gives them (a click on a radio button or checkbox, a pick from a dropdown menu, typing) in form order, then a filler in each empty required question (three passes), each answer read back; nothing submitted; on the form = the question\'s input is displayed; required = the input is marked required, or the question\'s label carries the asterisk; a person picker and an attachment box are left empty on both sides.',
  maxScenariosPerItem: Number.isFinite(max) ? max : null,
  published: published.length, graded: report.length,
  scenarios: total, agreed, fieldChecks, fieldMisses, changedByConditions, changedAgreed, notRun, conditionsCovered: covered,
  skipped, items: report,
}, null, 1)}
`);
console.log('wrote results/live-jsm.json');
process.exit(0);
