// How ServiceNow's own Service Portal treats a whole section of a form (a container, or a one-to-one
// variable set) that a script or a UI policy requires, locks or hides: the evidence behind assumptions
// A19, A20 and A21 of the stand-in (src/core/sim/snow.js).
//
// It opens items with sections on the instance in .env, and for the first two sections of each asks the
// portal's own g_form, one step at a time, about one question inside that is on screen and editable (and
// about another one beside it). Nothing is submitted. The login is never printed.
//
//   node tools/live-sections.js            12 items; writes results/live-sections.json

import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { snowConn } from './env.js';
import { readCatalog } from '../src/forge/servicenow.js';
import { sectionsAround } from '../src/core/sim/snow.js';

const ITEMS = 12;
const TYPES = new Set(['single_line', 'multi_line', 'wide_single_line', 'select', 'reference', 'checkbox']);
const conn = snowConn();
const want = [];
for (const item of (await readCatalog({ itemQuery: 'active=true', conn, fetchFn: fetch })).items) {
  const tables = new Set(item.sets.filter((s) => s.type === 'one_to_many').map((s) => s.name));
  const around = sectionsAround(item);
  const inside = new Map();
  for (const v of item.variables.filter((x) => TYPES.has(x.type))) for (const s of around.get(v.name).filter((n) => !tables.has(n))) inside.set(s, [...(inside.get(s) || []), v.name]);
  // Up to three questions, and a tick box if the section has one.
  const isBox = (n) => item.variables.find((v) => v.name === n).type === 'checkbox';
  const sections = [...inside].slice(0, 2).map(([section, q]) => ({ section, isSet: item.sets.some((s) => s.name === section), questions: [...new Set([...q.slice(0, 3), ...q.filter(isBox).slice(0, 1)])] }));
  if (sections.length) want.push({ sysId: item.sysId, name: item.name, sections });
}
want.sort((a, b) => b.sections.length - a.sections.length || b.sections.flatMap((s) => s.questions).length - a.sections.flatMap((s) => s.questions).length || a.name.localeCompare(b.name));

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1400, height: 1200 } });
const first = await context.newPage();
await first.goto(`https://${conn.instance}/login.do`, { waitUntil: 'domcontentloaded', timeout: 90000 });
await first.fill('#user_name', conn.user);
await first.fill('#user_password', conn.password);
await Promise.all([first.waitForNavigation({ waitUntil: 'domcontentloaded' }).catch(() => {}), first.click('#sysverb_login')]);

// Runs in the portal's page.
async function askThePortal(sections) {
  const layout = () => window.angular.element(document.querySelector('sp-variable-layout')).scope();
  const g = layout().getGlideForm();
  const names = g.getFieldNames();
  const unanswered = () => { let s = layout(); while (s && !(s.c && Array.isArray(s.c.mandatory))) s = s.$parent; return s.c.mandatory.map((f) => f.name); };
  const shown = (n) => { const el = document.getElementById(`sp_formfield_${n}`); const group = el && el.closest('.form-group'); return group ? group.checkVisibility() : g.isVisible(n); };
  const tick = () => new Promise((r) => { setTimeout(r, 150); });
  const isBox = (n) => g.getField(n).type === 'boolean';
  const rows = [];
  for (const { section, isSet, questions } of sections) {
    const open = questions.filter((x) => names.includes(x) && shown(x) && !g.isReadOnly(x));
    // A choice that starts on its first value always has an answer, so it cannot show the empty case.
    const can = (x) => { const was = g.getValue(x); g.setValue(x, ''); const empty = g.getValue(x) === ''; g.setValue(x, was); return empty; };
    const n = open.find((x) => !isBox(x) && can(x));
    if (!n) continue;
    const o = open.find((x) => x !== n && !isBox(x));
    const box = open.find(isBox);
    const all = [n, ...(o ? [o] : []), ...(box ? [box] : [])];
    const reset = async () => { g.setDisplay(section, true); g.setMandatory(section, false); g.setReadOnly(section, true); g.setReadOnly(section, false); for (const x of all) { g.setMandatory(x, false); g.setReadOnly(x, false); g.setDisplay(x, true); g.setValue(x, isBox(x) ? 'false' : ''); } await tick(); };
    const after = async (...steps) => { await reset(); for (const [what, ...a] of steps) { g[what](...a); await tick(); } };
    const row = { section, isVariableSet: isSet, question: n };
    await after(['setMandatory', section, true]);
    row.requiringItRequiresTheQuestion = g.isMandatory(n) && unanswered().includes(n);
    if (o) row.andAnotherOne = g.isMandatory(o);
    g.setMandatory(n, false); await tick();
    row.oneCanStillBeReleased = !g.isMandatory(n);
    await after(['setMandatory', n, true], ['setMandatory', section, false]);
    row.releasingItReleasesTheQuestion = !g.isMandatory(n);
    await after(['setReadOnly', section, true]);
    row.lockingItLocksTheQuestion = g.isReadOnly(n);
    g.setReadOnly(section, false); await tick();
    row.unlockingItUnlocksTheQuestion = !g.isReadOnly(n);
    await after(['setMandatory', n, true], ['setReadOnly', section, true]);
    row.aRequiredEmptyQuestionStaysOpen = !g.isReadOnly(n);
    await after(['setReadOnly', n, true], ['setReadOnly', section, false]);
    row.unlockingASectionThatWasNotLockedDoesNothing = g.isReadOnly(n);
    await after(['setDisplay', section, false]);
    row.hidingItHidesTheQuestion = !shown(n);
    g.setMandatory(n, true); await tick();
    row.requiringAnEmptyQuestionInsideShowsItAgain = shown(n) && (!o || shown(o));
    await after(['setMandatory', n, true], ['setDisplay', section, false]);
    row.hidingItIsRefusedWhileARequiredQuestionIsEmpty = shown(n);
    if (box) { await after(['setMandatory', box, true], ['setDisplay', section, false]); row.hidingItIsRefusedWhileARequiredBoxIsUnticked = shown(box); }
    await reset();
    rows.push(row);
  }
  return rows;
}

const asked = [];
const todo = want.slice();
const worker = async (page) => {
  while (asked.length < ITEMS && todo.length) {
    const { sysId, name, sections } = todo.shift();
    try {
      await page.goto(`https://${conn.instance}/sp?id=sc_cat_item&sys_id=${sysId}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await page.waitForFunction(() => { try { return window.angular.element(document.querySelector('sp-variable-layout')).scope().getGlideForm().getFieldNames().length > 0; } catch { return false; } }, null, { timeout: 30000 });
      await page.waitForTimeout(1200);
      const rows = await page.evaluate(askThePortal, sections);
      if (rows.length && asked.length < ITEMS) { asked.push({ item: name, rows }); console.log(`${name}: ${rows.length} section(s)`); }
    } catch (e) { console.log(`${name}: skipped, ${String(e.message || e).split('\n')[0].replaceAll(conn.instance, '<instance>')}`); }
  }
};
await Promise.all([worker(first), worker(await context.newPage()), worker(await context.newPage())]);
await browser.close();

const rows = asked.flatMap((a) => a.rows);
const all = (key) => { const has = rows.filter((r) => key in r); return `${has.filter((r) => r[key]).length} of ${has.length}`; };
const said = {
  'requiring a section requires the question inside it': all('requiringItRequiresTheQuestion'),
  'and another question inside it': all('andAnotherOne'),
  'one question can still be released by itself': all('oneCanStillBeReleased'),
  'releasing a section releases a question required by itself': all('releasingItReleasesTheQuestion'),
  'locking a section locks the question inside it': all('lockingItLocksTheQuestion'),
  'unlocking it unlocks the question': all('unlockingItUnlocksTheQuestion'),
  'a required question with no answer stays open when its section is locked': all('aRequiredEmptyQuestionStaysOpen'),
  'unlocking a section that was not locked leaves a question locked by itself': all('unlockingASectionThatWasNotLockedDoesNothing'),
  'hiding a section hides the question inside it': all('hidingItHidesTheQuestion'),
  'requiring an empty question inside a hidden section shows the section again': all('requiringAnEmptyQuestionInsideShowsItAgain'),
  'hiding a section is refused while a required question inside is empty': all('hidingItIsRefusedWhileARequiredQuestionIsEmpty'),
  'hiding a section is refused while a required box inside is unticked': all('hidingItIsRefusedWhileARequiredBoxIsUnticked'),
};
for (const [k, v] of Object.entries(said)) console.log(`${v}  ${k}`);
mkdirSync('results', { recursive: true });
writeFileSync('results/live-sections.json', `${JSON.stringify({ readAt: new Date().toISOString(), instance: '<personal developer instance>', sections: rows.length, said, items: asked.sort((a, b) => a.item.localeCompare(b.item)) }, null, 1)}\n`);
console.log('wrote results/live-sections.json');
process.exit(0);
