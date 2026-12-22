// Whole sections (A19 to A21 in src/core/sim/snow.js, taught by the live portal: tools/live-sections.js),
// answers that only count together, and what a form shows or checks that no question carries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSnowForm, boxGroups, sectionsAround } from '../src/core/sim/snow.js';
import { scenariosFor, triggerVariables } from '../src/core/parity/scenarios.js';
import { parityForItem, lossesOf, play, PUBLISHABLE } from '../src/core/parity/run.js';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { buildFormDesign } from '../src/core/jsm/forms.js';
import { buildCatalog } from '../src/core/snow/catalog.js';
import { evalTerm, parseQuery, termsOf } from '../src/core/snow/query.js';
import { changesSince } from '../src/core/version.js';

const linked = (raw) => { const q = parseQuery(raw); for (const t of termsOf(q)) t.variable = t.field; return q; };
const v = (name, type = 'single_line', extra = {}) => ({
  sysId: `id_${name}`, name, label: name, type, order: 0, active: true, mandatory: false, readOnly: false, hidden: false,
  defaultValue: '', includeNone: false, doNotSelectFirst: false, choices: [], variableSet: '', helpText: '', tooltip: '', ...extra,
});
const policy = (name, raw, actions, extra = {}) => ({ sysId: name, name, order: 100, rawCondition: raw, condition: raw ? linked(raw) : null, reverseIfFalse: true, onLoad: true, runScripts: false, scriptTrue: '', scriptFalse: '', actions: actions.map((a) => ({ visible: 'ignore', mandatory: 'ignore', readOnly: 'ignore', cleared: false, ...a })), ...extra });
const made = (variables, policies = [], extra = {}) => ({ sysId: 'made', name: 'Made', table: 'sc_cat_item', sets: [], shortDescription: '', variables, policies, clientScripts: [], ...extra });
const choices = (...values) => values.map((value, k) => ({ value, label: value || '-- None --', order: k, inactive: false }));
const section = (name, ...inside) => [v(name, 'container_start'), ...inside, v(`${name}_end`, 'container_end')];
const kinds = (it) => lossesOf(it, baselinePlan(it)).map((l) => l.kind);
const loss = (it, kind) => lossesOf(it, baselinePlan(it)).find((l) => l.kind === kind);

test('A19: a policy that requires a section requires every question inside it, and one of them can still be set apart', () => {
  const it = made([v('ship', 'checkbox'), ...section('address', v('street'), v('city'))], [
    policy('need', 'ship=true', [{ variable: 'address', mandatory: 'true' }]),
    policy('not the city', 'ship=true', [{ variable: 'city', mandatory: 'false' }], { order: 200, reverseIfFalse: false }),
  ]);
  const form = createSnowForm(it);
  assert.deepEqual(form.submit().missing, []);
  form.fill('ship', 'true');
  assert.deepEqual(form.submit().missing, ['street']);
  assert.deepEqual(sectionsAround(it).get('city'), ['address']);
});

test('A20: locking a section locks its questions, except a required one with no answer', () => {
  const it = made([v('done', 'checkbox'), ...section('address', v('street', 'single_line', { mandatory: true }), v('city'))], [
    policy('lock', 'done=true', [{ variable: 'address', readOnly: 'true' }]),
  ]);
  const form = createSnowForm(it);
  form.fill('done', 'true');
  let seen = form.observe();
  assert.deepEqual([seen.street.readOnly, seen.city.readOnly], [false, true]);
  form.fill('done', '');
  seen = form.observe();
  assert.equal(seen.city.readOnly, false, 'unlocked again with its section');
});

test('A21: a section stays while a required question inside has no answer, and requiring one brings its section back', () => {
  const stays = createSnowForm(made([...section('address', v('street', 'single_line', { mandatory: true }))], [policy('hide', '', [{ variable: 'address', visible: 'false' }])]));
  assert.equal(stays.observe().street.visible, true);
  const back = createSnowForm(made([v('ship', 'checkbox'), ...section('address', v('street'), v('city'))], [
    policy('hide', '', [{ variable: 'address', visible: 'false' }]),
    policy('need', 'ship=true', [{ variable: 'street', mandatory: 'true' }], { reverseIfFalse: false }),
  ]));
  assert.equal(back.observe().street.visible, false);
  back.fill('ship', 'true');
  const seen = back.observe();
  assert.deepEqual([seen.street.visible, seen.city.visible], [true, true]);
});

test('the copy carries what a policy does to a section, and version 9 touches such a form only', () => {
  const it = made([v('ship', 'checkbox'), ...section('address', v('street'), v('city'))], [policy('need', 'ship=true', [{ variable: 'address', visible: 'true', mandatory: 'true' }])]);
  const r = parityForItem(it, baselinePlan(it));
  assert.deepEqual(r.diffs, [], JSON.stringify(r.diffs));
  assert.deepEqual(changesSince(it, 8).map((c) => c.version), [9]);
  assert.deepEqual(changesSince(made([v('a'), v('b')], [policy('p', 'a=x', [{ variable: 'b', mandatory: 'true' }])]), 8), []);
});

test('a box that has to be ticked with its section, or by a policy script, is tried unticked', () => {
  const bySection = made([v('kind', 'select', { choices: choices('a', 'b') }), ...section('terms', v('agree', 'checkbox'))], [policy('need', 'kind=b', [{ variable: 'terms', mandatory: 'true' }])]);
  assert.ok(triggerVariables(bySection).some((x) => x.name === 'agree'));
  const byScript = made([v('kind', 'select', { choices: choices('a', 'b') }), v('agree', 'checkbox')], [policy('need', 'kind=b', [], { runScripts: true, scriptTrue: "function onCondition() { g_form.setMandatory('agree', true); }" })]);
  assert.ok(triggerVariables(byScript).some((x) => x.name === 'agree'));
  // A label of one variable set does not head the boxes of the next.
  const sets = made([v('l', 'label', { variableSet: 's1' }), v('x', 'checkbox', { variableSet: 's2' })], [], { sets: [{ sysId: 's1', name: 'one' }, { sysId: 's2', name: 'two' }] });
  assert.equal(boxGroups(sets).get('x').labelled, false);
});

test('three answers a condition needs together are tried together, and what shows their questions first', () => {
  const many = (n) => choices(...Array.from({ length: 8 }, (_, k) => `${n}${k}`));
  const it = made([v('a', 'select', { choices: many('a') }), v('b', 'select', { choices: many('b') }), v('c', 'select', { choices: many('c') }), v('d', 'select', { choices: many('d') }), v('why')], [
    policy('show c', 'd=d5', [{ variable: 'c', visible: 'true' }]),
    policy('all three', 'a=a6^b=b7^c=c7', [{ variable: 'why', mandatory: 'true' }]),
  ]);
  const { scenarios, method } = scenariosFor(it);
  assert.notEqual(method, 'exhaustive');
  const hit = scenarios.find((s) => s.name.startsWith('together: ') && s.values.a === 'a6' && s.values.b === 'b7' && s.values.c === 'c7');
  assert.equal(hit?.values.d, 'd5', JSON.stringify(scenarios.filter((s) => s.name.startsWith('together'))));
  assert.ok(!kinds(it).includes('policy_unseen'), 'so the policy was compared');
});

test('an answer to a question that a later one puts on screen is given once it is there', () => {
  const it = made([v('detail', 'select', { includeNone: true, choices: choices('x', 'y') }), v('more', 'checkbox'), v('why')], [
    policy('show', 'more=true', [{ variable: 'detail', visible: 'true' }]),
    policy('need', 'detail=y', [{ variable: 'why', mandatory: 'true' }]),
  ]);
  assert.equal(createSnowForm(it).fill('detail', 'y'), false, 'not on screen yet');
  const r = play(createSnowForm(it), it, { values: { detail: 'y', more: 'true' } }, it.variables, null, { required: false });
  assert.deepEqual([r.filled.detail, r.observed.why.mandatory], [true, true]);
  assert.ok(!kinds(it).includes('policy_unseen'));
});

test('a value ServiceNow works out in a condition is not compared, and "-- None --" is no choice on JSM', () => {
  const [t] = termsOf(parseQuery('owner=javascript:gs.getUserID()'));
  assert.equal(evalTerm(t, 'anyone'), null);
  const it = made([v('kind', 'select', { choices: choices('', 'a', 'b') }), v('why')], [policy('p', 'kind=', [{ variable: 'why', visible: 'true' }])]);
  const { design, map } = buildFormDesign(baselinePlan(it));
  assert.deepEqual(Object.keys(map.vars.kind.choices), ['a', 'b']);
  assert.ok(JSON.stringify(design.conditions).includes('"constraint":[]'), 'a condition on no answer asks for no answer');
  assert.deepEqual(parityForItem(it, baselinePlan(it)).diffs, []);
});

test('what no question carries is named for a person: a widget, a note, a policy never seen, an attachment, a format', () => {
  const it = made([v('kind', 'select', { choices: choices('a', 'b') }), v('note', 'label', { label: 'Read this first' }), v('scan', 'macro', { label: 'Scanner', mandatory: true }), v('phone'), v('owner')], [
    policy('note for b', 'kind=b', [{ variable: 'note', visible: 'true' }]),
    policy('never', 'kind=zzz', [{ variable: 'phone', mandatory: 'true' }]),
  ], { checkedOnSubmit: { attachment: true, formats: { phone: 'Phone number' } } });
  assert.deepEqual(['unsupported_type', 'note_condition', 'attachment', 'format_check'].filter((k) => !kinds(it).includes(k)), []);
  assert.match(loss(it, 'unsupported_type').detail, /"Scanner" is a part of the form that ServiceNow draws with its own code.*although ServiceNow requires it/);
  assert.match(loss(it, 'note_condition').detail, /"Read this first".*policy "note for b"/);
  assert.match(loss(it, 'format_check').detail, /"phone".*"Phone number"/);
  assert.ok(!PUBLISHABLE.has(parityForItem(it, baselinePlan(it)).status), 'and the form waits for one');
  assert.deepEqual(kinds(made([v('phone')])), [], 'nothing is named on a form that has none of it');
  const outside = made([v('ref', 'single_line'), v('phone')], [policy('hide', '', [{ variable: 'ref', visible: 'false' }]), policy('from outside', 'ref=x', [{ variable: 'phone', mandatory: 'true' }])]);
  assert.ok(lossesOf(outside, baselinePlan(outside)).some((l) => ['policy_unseen', 'policy_condition'].includes(l.kind) && l.detail.includes('from outside')));
});

test('an attachment and a format are read from the export, beside the variables', () => {
  const rec = (table, sysId, vals, dv = {}) => ({ table, sysId, v: vals, dv });
  const [it] = buildCatalog([
    rec('sc_cat_item', 'item', { name: 'Loan', active: 'true', mandatory_attachment: 'true' }),
    rec('item_option_new', 'q', { name: 'phone', type: '6', cat_item: 'item', order: '100', validate_regex: 'r1' }, { validate_regex: 'Phone' }),
  ]).items;
  assert.deepEqual(it.checkedOnSubmit, { attachment: true, formats: { phone: 'Phone' } });
  assert.ok(!('regex' in it.variables[0]) && !JSON.stringify(it.variables).includes('Phone'), 'so the form does not count as changed');
});
