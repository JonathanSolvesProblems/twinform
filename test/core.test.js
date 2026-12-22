import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuery, evalQuery } from '../src/core/snow/query.js';
import { createSnowForm } from '../src/core/sim/snow.js';
import { createJsmForm } from '../src/core/sim/jsm.js';
import { buildFormDesign } from '../src/core/jsm/forms.js';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { parityForItem } from '../src/core/parity/run.js';
import { runRules, validateRule } from '../src/core/rules/engine.js';

const v = (name, type, extra = {}) => ({
  sysId: `id_${name}`, name, label: name, type, order: 0, active: true, mandatory: false, readOnly: false, hidden: false,
  defaultValue: '', includeNone: false, doNotSelectFirst: false, choices: [], variableSet: '', helpText: '', tooltip: '', ...extra,
});
const ch = (...vals) => vals.map((x, i) => ({ value: x, label: x, order: i }));
const policy = (name, cond, actions, extra = {}) => ({
  sysId: `p_${name}`, name, order: 100, active: true, onLoad: true, reverseIfFalse: true, appliesCatalog: true,
  condition: parseQuery(cond), rawCondition: cond, runScripts: false, scriptTrue: '', scriptFalse: '', uiType: '0',
  actions: actions.map((a) => ({ visible: 'ignore', mandatory: 'ignore', readOnly: 'ignore', cleared: false, ...a })), ...extra,
});
const fixTerms = (item) => {
  for (const p of item.policies) for (const g of p.condition?.groups ?? []) for (const c of g) for (const t of c) {
    const id = t.field.replace(/^IO:/, '');
    t.variable = item.variables.find((x) => x.sysId === id)?.name ?? t.field;
  }
  return item;
};
const laptopItem = () => fixTerms({
  sysId: 'item1', name: 'Developer Laptop', table: 'sc_cat_item', sets: [], clientScripts: [],
  variables: [
    v('employee_type', 'select', { choices: ch('Employee', 'Contractor') }),
    v('admin_rights', 'yes_no', { includeNone: true }),
    v('justification', 'multi_line'),
  ],
  policies: [
    policy('contractors get no admin', 'IO:id_employee_type=Contractor^EQ', [{ variable: 'admin_rights', visible: 'false' }]),
    policy('justify admin', 'IO:id_admin_rights=Yes^EQ', [{ variable: 'justification', visible: 'true', mandatory: 'true' }]),
  ],
});

test('encoded query: OR binds tighter than AND, NQ starts a new group', () => {
  const q = parseQuery('IO:a=1^ORIO:a=2^IO:b=x^NQIO:c=y^EQ');
  const val = (m) => (f) => m[f] ?? '';
  assert.equal(evalQuery(q, val({ 'IO:a': '2', 'IO:b': 'x' })).result, true);
  assert.equal(evalQuery(q, val({ 'IO:a': '2', 'IO:b': 'z' })).result, false);
  assert.equal(evalQuery(q, val({ 'IO:c': 'y' })).result, true);
});

test('reverse if false undoes the action, and mandatory false reverses to true', () => {
  const item = fixTerms({
    sysId: 'i', name: 'x', table: 'sc_cat_item', sets: [], clientScripts: [],
    variables: [v('flag', 'checkbox'), v('detail', 'single_line')],
    policies: [policy('hide detail when flag', 'IO:id_flag=true^EQ', [{ variable: 'detail', visible: 'false', mandatory: 'false' }])],
  });
  const f = createSnowForm(item);
  assert.deepEqual(f.observe().detail, { visible: true, mandatory: true, readOnly: false, value: '' });
  f.fill('flag', 'true');
  assert.equal(f.observe().detail.visible, false);
});

test('A1: a mandatory empty variable cannot be hidden', () => {
  const item = fixTerms({
    sysId: 'i', name: 'x', table: 'sc_cat_item', sets: [], clientScripts: [],
    variables: [v('flag', 'checkbox'), v('detail', 'single_line', { mandatory: true })],
    policies: [policy('hide only', 'IO:id_flag=true^EQ', [{ variable: 'detail', visible: 'false' }])],
  });
  const f = createSnowForm(item);
  f.fill('flag', 'true');
  assert.equal(f.observe().detail.visible, true);
});

test('client script writes through g_form and server calls mark the scenario unproven', () => {
  const item = laptopItem();
  item.variables.push(v('cost', 'single_line'), v('total', 'single_line'), v('owner', 'single_line'));
  item.clientScripts = [
    { name: 'total', type: 'onChange', variable: 'cost', uiType: '10', appliesTo: 'item', script: "function onChange(c,o,n,l){ if (l) return; g_form.setValue('total', n * 2); }" },
    { name: 'ajax', type: 'onChange', variable: 'owner', uiType: '10', appliesTo: 'item', script: "function onChange(c,o,n,l){ if (l) return; var ga = new GlideAjax('X'); ga.getXMLAnswer(function(a){ g_form.setValue('total', a); }); }" },
  ];
  const f = createSnowForm(item);
  f.fill('cost', '21');
  assert.equal(f.observe().total.value, '42');
  assert.equal(f.log.unproven.length, 0);
  f.fill('owner', 'bob');
  assert.equal(f.log.unproven[0].kind, 'callback_skipped');
});

// A catalog script is code anyone with catalog rights in ServiceNow can write. Each payload
// below tries a known way out of node:vm to this process; the script writes what it reached.
test('a catalog script cannot reach the app process through any object it is given', () => {
  const ways = [
    "g_form.getValue.constructor('return process')()",
    "this.constructor.constructor('return process')()",
    "Object.getPrototypeOf(GlideAjax).constructor('return process')()",
    "g_scratchpad.constructor.constructor('return process')()",
    "console.log.constructor('return process')()",
    "getMessage.constructor('return process')()",
    "g_form.getFieldNames().constructor.constructor('return process')()",
    "(function(){ try { g_form.setValue({ get toString() { throw 1; } }); } catch (e) { return e.constructor.constructor('return process')(); } })()",
    "(function(){ try { null.x; } catch (e) { return e.constructor.constructor('return process')(); } })()",
    "new GlideAjax('X').constructor.constructor('return process')()",
  ];
  for (const way of ways) {
    const item = laptopItem();
    item.variables.push(v('cost', 'single_line'), v('leak', 'single_line'));
    item.clientScripts = [{ name: 'try', type: 'onChange', variable: 'cost', uiType: '10', appliesTo: 'item',
      script: `function onChange(c,o,n,l){ if (l) return; var p; try { p = ${way}; } catch (e) { p = null; } g_form.setValue('leak', p && typeof p.pid === 'number' ? 'process ' + p.pid : 'none'); }` }];
    const f = createSnowForm(item);
    f.fill('cost', '1');
    assert.equal(f.observe().leak.value, 'none', way);
  }
});

test('a catalog script that never ends is stopped and recorded', () => {
  const item = laptopItem();
  item.variables.push(v('cost', 'single_line'), v('total', 'single_line'));
  item.clientScripts = [
    { name: 'loop', type: 'onChange', variable: 'cost', uiType: '10', appliesTo: 'item', script: 'function onChange(c,o,n,l){ if (l) return; for(;;){} }' },
  ];
  const f = createSnowForm(item);
  const t0 = Date.now();
  f.fill('cost', '1');
  assert.ok(Date.now() - t0 < 10000);
  assert.ok(f.log.errors.some((e) => /timed out/i.test(e.error)));
});

test('a choice whose label contains a comma round-trips through the JSM form', () => {
  const item = fixTerms({
    sysId: 'i', name: 'x', table: 'sc_cat_item', sets: [], clientScripts: [], policies: [],
    variables: [v('material', 'select', { choices: ch('Slides', 'Block (fixed, embedded)') })],
  });
  const b = buildFormDesign(baselinePlan(item));
  const j = createJsmForm({ design: b.design, map: b.map });
  assert.equal(j.fill('material', 'Block (fixed, embedded)'), true);
  assert.equal(j.observe().material.value, 'Block (fixed, embedded)');
});

test('baseline rebuild of the laptop item behaves the same in every scenario', () => {
  const item = laptopItem();
  const r = parityForItem(item, baselinePlan(item));
  assert.equal(r.status, 'same', JSON.stringify(r.diffs));
  assert.ok(r.scenarios >= 6);
});

test('a single choice condition publishes as a choice input; two checks publish as groups', () => {
  const item = laptopItem();
  const b = buildFormDesign(baselinePlan(item));
  const conds = Object.values(b.design.conditions);
  assert.ok(conds.some((c) => c.i.co && Object.keys(c.i.co.cIds).length === 1 && !c.i.groups));
  assert.ok(conds.every((c) => ['sh', 'hide'].includes(c.o.t)));
});

test('rules follow JavaScript coercion and refuse unknown variables', () => {
  const rule = { id: 'r1', set: [{ var: 'loan_amount', expr: "if(property_value - down_payment < 0, '', property_value - down_payment)" }] };
  assert.equal(runRules([rule], { property_value: '300000', down_payment: '50000', loan_amount: '' }).values.loan_amount, '250000');
  assert.equal(runRules([rule], { property_value: '', down_payment: '5', loan_amount: '' }).values.loan_amount, '');
  assert.deepEqual(validateRule({ set: [{ var: 'x', expr: 'y + 1' }] }, new Set(['x'])), ['reads y, which is not on the form']);
});
