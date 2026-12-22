// Ways a form could be called the same when it is not. Each was a real gap, found by a review of
// this code on 21 December 2026, and each must now be caught.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SampleCatalog } from '../src/sample/define.js';
import { SAMPLE_CATALOG } from '../src/sample/catalog.js';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { agentStartPlan } from '../src/agent/rebuild.js';
import { createSession, runTool } from '../src/agent/tools.js';
import { parityForItem, lossesOf, PUBLISHABLE } from '../src/core/parity/run.js';
import { scenariosFor, domainOf } from '../src/core/parity/scenarios.js';
import { createSnowForm } from '../src/core/sim/snow.js';
import { unseenIn } from '../src/core/sim/unseen.js';
import { buildFormDesign, answerFor } from '../src/core/jsm/forms.js';
import { parseQuery, termsOf } from '../src/core/snow/query.js';

// A condition with each term tied to its variable, as the importer leaves it.
const linked = (raw) => { const q = parseQuery(raw); for (const t of termsOf(q)) t.variable = t.field; return q; };
const v = (name, type, extra = {}) => ({
  sysId: `id_${name}`, name, label: name, type, order: 0, active: true, mandatory: false, readOnly: false, hidden: false,
  defaultValue: '', includeNone: false, doNotSelectFirst: false, choices: [], variableSet: '', helpText: '', tooltip: '', ...extra,
});
const choices = (list) => list.map((x, i) => ({ value: x, label: x, order: i }));
const policy = (rawCondition, action) => ({ name: 'p', order: 100, rawCondition, condition: linked(rawCondition), reverseIfFalse: true, onLoad: true, runScripts: false, scriptTrue: '', scriptFalse: '', actions: [{ visible: 'ignore', mandatory: 'ignore', readOnly: 'ignore', cleared: false, ...action }] });
const item = (variables, { policies = [], clientScripts = [] } = {}) => ({ sysId: 'x', name: 'X', table: 'sc_cat_item', shortDescription: '', sets: [], variables, policies, clientScripts });
const script = (name, body, variable = '') => ({ name, type: variable ? 'onChange' : 'onLoad', variable, uiType: '10', appliesTo: 'item', script: body });

test('a condition on the JSM form that ServiceNow never had is varied, and caught', () => {
  const it = item([v('floor', 'select', { choices: choices(['one', 'two']) }), v('badge', 'single_line', { mandatory: true })]);
  const s = createSession(it, agentStartPlan(it));
  assert.equal(s.parity.status, 'same');
  runTool(s, 'set_visibility', { variable: 'badge', mode: 'show_when', when: [[{ variable: 'floor', op: 'in', values: ['one'] }]], reason: 'wrong' });
  assert.equal(s.parity.status, 'differs');
  assert.ok(s.parity.diffs.some((d) => d.var === 'badge' && d.example.scenario.floor === 'two'));
});

test('a question a creation-time rule reads is varied too', () => {
  const it = item([v('a', 'single_line'), v('b', 'single_line')], { clientScripts: [script('fill b', "function onLoad() { }")] });
  const s = createSession(it, agentStartPlan(it));
  const r = runTool(s, 'add_rule', { name: 'r', source: 'fill b', set: [{ variable: 'b', expression: "if(empty(a), '', 'from a')" }], reason: 'wrong' });
  assert.ok(!r.isError, r.description);
  assert.equal(s.parity.status, 'differs');
});

test('a rule on the 18th choice of a list is tried', () => {
  const countries = Array.from({ length: 18 }, (_, i) => `c${i + 1}`);
  const it = item([v('country', 'select', { choices: choices(countries) }), v('tax_id', 'single_line')], { policies: [policy('country=c18', { variable: 'tax_id', mandatory: 'true' })] });
  assert.ok(!PUBLISHABLE.has(parityForItem(it, baselinePlan(it)).status));
  // Past the size where every combination is played, the named choice is still among those kept.
  const many = item([...it.variables, ...['p', 'q', 'r'].map((n) => v(n, 'select', { choices: choices(countries) }))], {
    policies: [...it.policies, ...['p', 'q', 'r'].map((n) => policy(`${n}=c1`, { variable: 'tax_id', mandatory: 'true' }))],
  });
  const { domains, method } = scenariosFor(many);
  assert.equal(method, 'sampled', 'never said to be every combination');
  assert.ok(domains.country.includes('c18'));
});

test('a rule on a date is tried the day before, on the day and the day after', () => {
  const it = item([v('start', 'date'), v('why', 'single_line')], { policies: [policy('start>2027-06-01', { variable: 'why', visible: 'true' })] });
  for (const d of ['2027-05-31', '2027-06-01', '2027-06-02']) assert.ok(domainOf(it.variables[0], it).includes(d), d);
});

test('a script carried over is held when it also uses what the stand-in cannot run or compare', () => {
  for (const [body, what] of [
    ["function onLoad() { if (!g_user.hasRole('itil')) g_form.setDisplay('a', false); }", /roles/],
    ["function onLoad() { setTimeout(function () { g_form.setDisplay('a', false); }, 500); }", /timer/],
    ["function onLoad() { g_form.removeOption('plan', 'pro'); }", /list of choices/],
    ["function onLoad() { if (!confirm('Sure?')) g_form.setDisplay('a', false); }", /confirm/],
  ]) {
    const it = item([v('a', 'single_line'), v('plan', 'select', { choices: choices(['basic', 'pro']) })], { clientScripts: [script('s', body)] });
    const s = createSession(it, agentStartPlan(it));
    runTool(s, 'set_question', { variable: 'a', required: false, source: 's', reason: 'no change, only the name' });
    assert.ok(!PUBLISHABLE.has(s.parity.status), body);
    assert.match(lossesOf(it, s.plan).find((l) => l.kind === 'script_unseen')?.detail || '', what);
  }
  // Words in a comment or a message are not code, and who the requester is can be carried over.
  assert.deepEqual(unseenIn("function onLoad() { // setTimeout( window.x\n g_form.addInfoMessage('see top.html'); g_form.setValue('u', g_user.userID); }"), []);
});

test('"asked as text" does not explain that a field is required on one side only', () => {
  const it = item([v('kind', 'select', { choices: choices(['x', 'y']) }), v('ref', 'reference', { reference: 'cmn_location' })], { policies: [policy('kind=y', { variable: 'ref', mandatory: 'true' })] });
  const r = parityForItem(it, agentStartPlan(it));
  assert.equal(r.status, 'differs');
  assert.ok(r.unexplained.some((u) => u.startsWith('ref (mandatory)')), r.unexplained.join('; '));
  // Once the agent has written about it, the same flag does explain it.
  const s = createSession(it, agentStartPlan(it));
  runTool(s, 'flag_difference', { variables: ['ref'], kind: 'platform_gap', what_differs: 'Required only for y in ServiceNow; optional here.', proposal: 'Accept.' });
  assert.equal(s.parity.status, 'held_for_person');
});

test('an answer ServiceNow stores for a hidden question is reported', () => {
  const it = item([v('type', 'select', { choices: choices(['desk', 'laptop']) }), v('size', 'select', { choices: choices(['24', '27']) })], { policies: [policy('type=laptop', { variable: 'size', visible: 'false' })] });
  assert.deepEqual(parityForItem(it, baselinePlan(it)).hiddenValues, [{ var: 'size', value: '24' }]);
});

test('a script cannot reach this process through import() or eval', async () => {
  globalThis.__twinformSecret = 'host-only';
  const it = (body) => createSnowForm(item([v('cc', 'single_line')], { clientScripts: [script('s', body)] }));
  const viaImport = it("function onLoad() { import('fs').catch(function (e) { g_form.setValue('cc', e.constructor.constructor('return globalThis.__twinformSecret')()); }); }");
  const viaEval = it("function onLoad() { eval(\"g_form.setValue('cc', 'ran')\"); }");
  await new Promise((r) => { setTimeout(r, 50); });
  for (const f of [viaImport, viaEval]) {
    assert.equal(f.observe().cc.value, '');
    assert.ok(f.log.unproven.length, 'and the scenario is unproven, not passed');
  }
  delete globalThis.__twinformSecret;
});

test('a rule writes each answer in the shape its question stores', () => {
  const it = item([v('d', 'date'), v('site', 'select', { choices: choices(['Toronto, ON', 'Montreal']) }), v('tags', 'list_collector', { choices: choices(['a', 'b']) }), v('ok', 'checkbox'), v('t', 'single_line')]);
  const { vars } = buildFormDesign(baselinePlan(it)).map;
  assert.deepEqual(answerFor(vars.d, '2027-01-31'), { date: '2027-01-31' });
  assert.deepEqual(answerFor(vars.site, 'Toronto, ON'), { choices: [vars.site.choices['Toronto, ON']] });
  assert.deepEqual(answerFor(vars.tags, 'a,b'), { choices: [vars.tags.choices.a, vars.tags.choices.b] });
  assert.equal(answerFor(vars.site, 'Paris'), null);
  assert.deepEqual(answerFor(vars.ok, 'true'), { choices: [vars.ok.choices.true] });
  assert.deepEqual(answerFor(vars.t, 5), { text: '5' });
});

test('the seven sample items build a form and keep their scenarios small', () => {
  for (const it of SAMPLE_CATALOG.items) assert.ok(parityForItem(it, baselinePlan(it)).scenarios <= 60, it.name);
  assert.ok(SampleCatalog);
});

test('a script that never ends makes the form unproven, and is waited for once, not once per scenario', () => {
  const it = structuredClone(SAMPLE_CATALOG.items.find((i) => i.name === 'Developer Laptop'));
  it.clientScripts.push({ ...it.clientScripts[0], sysId: 'endless', name: 'never ends', type: 'onLoad', variable: '', script: 'function onLoad() { while (true) {} }' });
  const started = Date.now();
  const r = parityForItem(it, baselinePlan(it));
  assert.equal(r.status, 'unproven');
  assert.equal(r.counts.unproven, r.scenarios);
  assert.ok(r.scenarios > 5 && Date.now() - started < 5 * 5000);
});
