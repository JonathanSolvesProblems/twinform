// Platform rules the live Service Portal taught the ServiceNow stand-in (tools/live-snow.js):
// A13 to A18 in src/core/sim/snow.js (A19 to A21: test/sections.test.js). Each test is the smallest form that shows the rule.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSnowForm, boxGroups } from '../src/core/sim/snow.js';
import { defaultFor } from '../src/core/convert/translate.js';
import { domainOf, triggerVariables } from '../src/core/parity/scenarios.js';
import { parityForItem } from '../src/core/parity/run.js';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { buildCatalog } from '../src/core/snow/catalog.js';
import { changesSince } from '../src/core/version.js';

const variable = (o) => ({
  sysId: o.name, label: o.name, order: 100, active: true, mandatory: false, readOnly: false, hidden: false, defaultValue: '',
  includeNone: false, doNotSelectFirst: false, reference: '', listTable: '', referenceQual: '', lookupTable: '', lookupValue: '',
  lookupLabel: '', choiceTable: '', choiceField: '', helpText: '', tooltip: '', exampleText: '', scaleMin: 0, scaleMax: 5,
  catItem: 'item', variableSet: '', choices: [], ...o,
});
const item = (variables, policies = []) => ({ sysId: 'item', name: 'Test item', table: 'sc_req_item', variables, policies, clientScripts: [], sets: [] });
const choice = (value, order = 100) => ({ value, label: value, order, inactive: false });

test('A13: making a hidden empty variable mandatory shows it; one with a value stays hidden', () => {
  const kind = variable({ name: 'kind', type: 'select', includeNone: true, choices: [choice('create'), choice('edit', 200)] });
  const members = variable({ name: 'members', type: 'single_line' });
  const note = variable({ name: 'note', type: 'single_line', defaultValue: 'kept' });
  const action = (v, visible, mandatory) => ({ sysId: `${v}-${visible}`, variable: v, order: 100, visible, mandatory, readOnly: 'ignore', cleared: false });
  const policy = (name, cond, actions) => ({ sysId: name, name, order: 100, active: true, onLoad: true, reverseIfFalse: false, appliesCatalog: true, appliesTo: 'item', catItem: 'item', variableSet: '', rawCondition: cond, condition: cond ? { groups: [[[{ field: 'kind', op: '=', value: 'create', raw: cond, variable: 'kind' }]]] } : null, runScripts: false, scriptTrue: '', scriptFalse: '', scriptsHidden: false, uiType: '0', actions });
  const it = item([kind, members, note], [
    policy('hide at load', '', [action('members', 'false', 'ignore'), action('note', 'false', 'ignore')]),
    policy('create', 'kind=create', [action('members', 'false', 'true'), action('note', 'false', 'true')]),
  ]);
  const form = createSnowForm(it);
  assert.equal(form.observe().members.visible, false);
  form.fill('kind', 'create');
  const seen = form.observe();
  assert.deepEqual([seen.members.visible, seen.members.mandatory], [true, true], 'empty and mandatory: shown, as on the portal');
  assert.equal(seen.note.visible, false, 'has a value: stays hidden');
  assert.ok(changesSince(it, 2).length, 'version 3 touches the item');
});

test('A14: choices with the same order are listed by value, ignoring case', () => {
  const rec = (table, sysId, v) => ({ table, sysId, v, dv: {} });
  const records = [
    rec('sc_cat_item', 'item', { name: 'Loaner Laptop', active: 'true' }),
    rec('item_option_new', 'q', { name: 'how_long', type: '5', cat_item: 'item', include_none: 'false', order: '100' }),
    ...['3 days', '1 day', '1 week', '2 weeks', '1 month'].map((x, k) => rec('question_choice', `c${k}`, { question: 'q', value: x, text: x, order: '100' })),
  ];
  const q = buildCatalog(records).items[0].variables[0];
  assert.deepEqual(q.choices.map((c) => c.value), ['1 day', '1 month', '1 week', '2 weeks', '3 days']);
  assert.equal(createSnowForm(item([q])).observe().how_long.value, '1 day', 'starts where the portal starts');
});

test('A15: a checkbox default written "True" is "true" on both sides', () => {
  const cb = variable({ name: 'eclipse_ide', type: 'checkbox', defaultValue: 'True' });
  assert.equal(createSnowForm(item([cb])).observe().eclipse_ide.value, 'true');
  assert.equal(defaultFor(cb), 'true');
});

test('A16: a select without "-- None --" cannot be emptied by the requester', () => {
  const site = variable({ name: 'site', type: 'select', choices: [choice('CNS'), choice('Other', 200)] });
  assert.ok(!domainOf(site, item([site])).includes(''), 'not offered as a scenario answer');
  const form = createSnowForm(item([site]));
  assert.equal(form.fill('site', ''), false, 'refused');
  assert.equal(form.observe().site.value, 'CNS');
  const withNone = variable({ name: 'site', type: 'select', includeNone: true, choices: [choice('CNS')] });
  assert.ok(domainOf(withNone, item([withNone])).includes(''));
});

const always = (actions) => ({ sysId: 'p', name: 'p', order: 100, active: true, onLoad: true, reverseIfFalse: false, appliesCatalog: true, appliesTo: 'item', catItem: 'item', variableSet: '', rawCondition: '', condition: null, runScripts: false, scriptTrue: '', scriptFalse: '', scriptsHidden: false, uiType: '0', actions });
const act = (name, o) => ({ sysId: `a-${name}`, variable: name, order: 100, visible: 'ignore', mandatory: 'ignore', readOnly: 'ignore', cleared: false, ...o });

test('A17: a locked question with no value can be answered once it is made mandatory; one with a value stays locked', () => {
  const it = item([variable({ name: 'cost', type: 'single_line', readOnly: true }), variable({ name: 'owner', type: 'single_line', readOnly: true, defaultValue: 'kept' })], [always([act('cost', { mandatory: 'true' }), act('owner', { mandatory: 'true' })])]);
  const seen = createSnowForm(it).observe();
  assert.deepEqual([seen.cost.readOnly, seen.cost.mandatory], [false, true]);
  assert.equal(seen.owner.readOnly, true);
  assert.deepEqual(changesSince(it, 7).map((c) => c.version), [8]);
});

test('A18: a mandatory box has to be ticked, and one ticked box answers for the boxes beside it', () => {
  const box = (name, o) => variable({ name, type: 'checkbox', defaultValue: 'false', ...o });
  const it = item([box('email', { mandatory: true }), box('phone'), variable({ name: 'note', type: 'single_line' }), box('agree')]);
  const groups = boxGroups(it);
  assert.deepEqual([groups.get('email').boxes, groups.get('agree').boxes], [['email', 'phone'], ['agree']]);
  const form = createSnowForm(it);
  assert.deepEqual(form.submit().missing, ['email'], 'left unticked, the form is not sent');
  form.fill('phone', 'true');
  assert.deepEqual(form.submit().missing, [], 'the other box of the group is enough');
  // The scenarios try the whole group, and a JSM form that needs the one box says so to a person.
  assert.deepEqual(triggerVariables(it).map((v) => v.name).sort(), ['email', 'phone']);
  const r = parityForItem(it, baselinePlan(it));
  assert.ok(r.losses.some((l) => l.kind === 'tick_group' && /any one of "?email"? (and|or) "?phone"? is ticked/.test(l.detail)), JSON.stringify(r.losses));
  assert.notEqual(r.status, 'same');
  assert.deepEqual(changesSince(it, 7).map((c) => c.version), [8]);
  assert.deepEqual(changesSince(item([box('agree')]), 7), [], 'a box nobody has to tick is not touched');
});

test('A1 and A2 with tick boxes: the first of a group is kept on the page while it is required, the others are not', () => {
  const box = (name, o) => variable({ name, type: 'checkbox', defaultValue: 'false', mandatory: true, ...o });
  const hideAll = [always(['first', 'second'].map((n) => act(n, { visible: 'false' })))];
  const seen = createSnowForm(item([box('first'), box('second')], hideAll)).observe();
  assert.deepEqual([seen.first.visible, seen.second.visible], [true, false]);
  const labelled = createSnowForm(item([variable({ name: 'l', type: 'label' }), box('first'), box('second')], hideAll)).observe();
  assert.deepEqual([labelled.first.visible, labelled.second.visible], [false, false], 'under a label none is kept');
});
