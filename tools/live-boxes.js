// How ServiceNow's own Service Portal treats tick boxes and locked questions that become required: the
// evidence behind assumptions A1, A2, A13, A17 and A18 of the stand-in (src/core/sim/snow.js).
//
// It opens the items with the most tick boxes on the instance in .env, and for the first two boxes of each
// group asks the portal's own g_form, one step at a time: is a required unticked box in the portal's list of
// unanswered questions (that list is what stops Submit), does ticking another box of the group clear it, and
// can it be hidden or locked while it is required. Nothing is submitted. The login is never printed.
// The groups are the portal's: on Borrower and Loan it leaves out a question whose table the instance does
// not have, so two boxes that question stands between become one group there. One box under a label, on
// Borrower, is kept shown like the first of a group with no label; nothing on that form requires it.
//
//   node tools/live-boxes.js            12 items; writes results/live-boxes.json

import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { snowConn } from './env.js';
import { readCatalog } from '../src/forge/servicenow.js';

const conn = snowConn();
const boxesOf = (i) => i.variables.filter((v) => v.type === 'checkbox').length;
const items = (await readCatalog({ itemQuery: 'active=true', conn, fetchFn: fetch })).items.filter(boxesOf).sort((a, b) => boxesOf(b) - boxesOf(a) || a.name.localeCompare(b.name));

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1400, height: 1200 } });
const first = await context.newPage();
await first.goto(`https://${conn.instance}/login.do`, { waitUntil: 'domcontentloaded', timeout: 90000 });
await first.fill('#user_name', conn.user);
await first.fill('#user_password', conn.password);
await Promise.all([first.waitForNavigation({ waitUntil: 'domcontentloaded' }).catch(() => {}), first.click('#sysverb_login')]);

// Runs in the portal's page.
async function askThePortal() {
  const layout = () => window.angular.element(document.querySelector('sp-variable-layout')).scope();
  const g = layout().getGlideForm();
  const names = g.getFieldNames();
  const typeOf = (n) => g.getField(n).type;
  const required = () => { let s = layout(); while (s && !(s.c && Array.isArray(s.c.mandatory))) s = s.$parent; return s.c.mandatory.map((f) => f.name); };
  const shown = (n) => { const el = document.getElementById(`sp_formfield_${n}`); const group = el && el.closest('.form-group'); return group ? group.checkVisibility() : g.isVisible(n); };
  const tick = () => new Promise((r) => { setTimeout(r, 120); });
  // The portal puts boxes that follow one another under one container.
  const groups = [];
  let open = null;
  for (const n of names) {
    if (typeOf(n) === 'checkbox_container') { open = { container: n, boxes: [] }; groups.push(open); } else if (typeOf(n) === 'boolean' && open) open.boxes.push(n); else open = null;
  }
  const rows = [];
  for (const { container, boxes } of groups) {
    for (const [at, n] of boxes.slice(0, 2).entries()) {
      const reset = async () => { for (const b of boxes) { g.setMandatory(b, false); g.setValue(b, 'false'); } g.setReadOnly(n, false); g.setDisplay(n, true); await tick(); };
      const does = async (...steps) => { await reset(); for (const [what, ...args] of steps) g[what](...args); await tick(); };
      const other = boxes.find((b) => b !== n);
      const row = { box: n, place: at + 1, boxesInGroup: boxes.length, underALabel: !container.startsWith('IO:') };
      await does(['setMandatory', n, true]);
      row.unansweredWhileUnticked = required().includes(container);
      if (other) { g.setValue(other, 'true'); await tick(); row.unansweredOnceAnotherIsTicked = required().includes(container); }
      await does(['setMandatory', n, true], ['setDisplay', n, false]);
      row.staysShownWhenHidden = shown(n);
      await does(['setMandatory', n, true], ['setReadOnly', n, true]);
      row.staysOpenWhenLocked = !g.isReadOnly(n);
      await does(['setDisplay', n, false], ['setMandatory', n, true]);
      row.requiringShowsIt = shown(n);
      await does(['setReadOnly', n, true], ['setMandatory', n, true]);
      row.requiringUnlocksIt = !g.isReadOnly(n);
      await reset();
      rows.push(row);
    }
  }
  return rows;
}

const asked = [];
const todo = items.slice();
const worker = async (page) => {
  while (asked.length < 12 && todo.length) {
    const item = todo.shift();
    try {
      await page.goto(`https://${conn.instance}/sp?id=sc_cat_item&sys_id=${item.sysId}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
      await page.waitForFunction(() => { try { return window.angular.element(document.querySelector('sp-variable-layout')).scope().getGlideForm().getFieldNames().length > 0; } catch { return false; } }, null, { timeout: 60000 });
      await page.waitForTimeout(1200);
      asked.push({ item: item.name, rows: await page.evaluate(askThePortal) });
    } catch (e) { console.log(`${item.name}: skipped, ${String(e.message || e).split('\n')[0].replaceAll(conn.instance, '<instance>')}`); }
  }
};
await Promise.all([worker(first), worker(await context.newPage()), worker(await context.newPage())]);
await browser.close();

const rows = asked.flatMap((a) => a.rows);
const all = (key, want = rows) => `${want.filter((r) => r[key]).length} of ${want.length}`;
const opens = rows.filter((r) => r.place === 1 && !r.underALabel);
const others = rows.filter((r) => !opens.includes(r));
const said = {
  'a required box left unticked is an unanswered question': all('unansweredWhileUnticked'),
  'it still is once another box of its group is ticked': all('unansweredOnceAnotherIsTicked', rows.filter((r) => 'unansweredOnceAnotherIsTicked' in r)),
  'a hidden one is shown when it becomes required': all('requiringShowsIt'),
  'a locked one is unlocked when it becomes required': all('requiringUnlocksIt'),
  'the first box of a group with no label, required: hiding it is refused': all('staysShownWhenHidden', opens),
  'the same box: locking it is refused': all('staysOpenWhenLocked', opens),
  'any other box, required: hiding it is refused': all('staysShownWhenHidden', others),
  'any other box: locking it is refused': all('staysOpenWhenLocked', others),
};
for (const [k, v] of Object.entries(said)) console.log(`${v}  ${k}`);
mkdirSync('results', { recursive: true });
writeFileSync('results/live-boxes.json', `${JSON.stringify({ readAt: new Date().toISOString(), instance: '<personal developer instance>', boxes: rows.length, said, items: asked.sort((a, b) => a.item.localeCompare(b.item)) }, null, 1)}\n`);
console.log('wrote results/live-boxes.json');
process.exit(0);
