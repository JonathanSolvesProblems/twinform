// The bundled sample catalog: what the literal translation gets wrong on each item, and
// that the agent's tools can reach a publishable form for every item. The tool calls here
// are written by hand (no model): they prove each item is fixable with the tools as they
// stand, not that a model finds the fix.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE, SAMPLE_CATALOG } from '../src/sample/catalog.js';
import { toUnloadXml } from '../src/sample/unload.js';
import { recordsFromXml } from '../src/core/snow/records.js';
import { buildCatalog } from '../src/core/snow/catalog.js';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { parityForItem, PUBLISHABLE, acceptLossInPlan, lossesOf, flagId } from '../src/core/parity/run.js';
import { agentStartPlan } from '../src/agent/rebuild.js';
import { createSession, runTool } from '../src/agent/tools.js';

const byName = (n) => SAMPLE_CATALOG.items.find((i) => i.name === n);
const lab = [[{ variable: 'access_level', op: 'in', values: ['lab'] }]];

function call(s, name, input) {
  const r = runTool(s, name, input);
  assert.ok(!r.isError, `${name} failed: ${r.description}`);
  return r;
}

function acceptAll(s) {
  const stamp = { accountId: 'test-owner', at: '2026-12-04T00:00:00Z' };
  while (acceptLossInPlan(s.item, s.plan, 0, stamp));
  return s.rerun();
}

test('the sample written as ServiceNow XML reads back as the same catalog', () => {
  const back = buildCatalog(recordsFromXml(toUnloadXml(SAMPLE.records)), { sample: 'Twinform sample catalog' });
  const shape = (c) => c.items.map((i) => ({ name: i.name, vars: i.variables.map((v) => [v.name, v.type, v.mandatory, v.choices.length]), policies: i.policies.map((p) => p.rawCondition), scripts: i.clientScripts.map((s) => s.script) }));
  assert.deepEqual(shape(back), shape(SAMPLE_CATALOG));
});

test('the literal translation publishes 2 of the 7 sample items', () => {
  const status = Object.fromEntries(SAMPLE_CATALOG.items.map((i) => [i.name, parityForItem(i, baselinePlan(i)).status]));
  assert.deepEqual(status, {
    'Building Access Badge': 'differs',
    'Developer Laptop': 'differs',
    'New Starter Kit': 'same_except_flagged',
    'Shared Mailbox': 'same',
    'Software Purchase': 'held_for_person',
    'VPN Access': 'same',
    'Vendor Account': 'held_for_person',
  });
});

test('Developer Laptop: the dock script becomes a condition and the item is the same', () => {
  const s = createSession(byName('Developer Laptop'), agentStartPlan(byName('Developer Laptop')));
  assert.equal(s.parity.status, 'differs');
  call(s, 'set_visibility', { variable: 'docking_station', mode: 'hide_when', when: [[{ variable: 'operating_system', op: 'in', values: ['linux'] }]], source: 'Linux ships without a dock', reason: 'The script hides the dock for Linux.' });
  assert.equal(s.parity.status, 'same');
});

test('Building Access Badge: conditions move off the hidden flag; dropping the flag waits for a person', () => {
  const item = byName('Building Access Badge');
  const s = createSession(item, agentStartPlan(item));
  assert.equal(s.parity.status, 'differs');
  call(s, 'set_visibility', { variable: 'safety_training', mode: 'show_when', when: lab, source: 'Flag restricted areas', reason: 'The flag is set exactly when the lab is chosen.' });
  call(s, 'set_visibility', { variable: 'lab_supervisor', mode: 'show_when', when: lab, source: 'Flag restricted areas', reason: 'Same.' });
  const blocked = runTool(s, 'set_question', { variable: 'restricted_area', remove: true, source: 'Hide the restricted flag', reason: 'Never shown in ServiceNow.' });
  assert.ok(!blocked.isError, blocked.description);
  assert.equal(s.parity.status, 'same_except_flagged');
  assert.deepEqual(lossesOf(item, s.plan).map((l) => l.kind), ['always_hidden']);
  assert.equal(acceptAll(s).status, 'accepted');
});

test('Building Access Badge: removing the flag while a condition still reads it is refused', () => {
  const item = byName('Building Access Badge');
  const s = createSession(item, agentStartPlan(item));
  const r = runTool(s, 'set_question', { variable: 'restricted_area', remove: true, reason: 'try' });
  assert.ok(r.isError);
  assert.match(r.description, /safety_training/);
});

test('Software Purchase: prices become creation-time rules; read-only is a named loss', () => {
  const item = byName('Software Purchase');
  const s = createSession(item, agentStartPlan(item));
  call(s, 'add_rule', { name: 'price per seat', source: 'Price per seat', set: [{ variable: 'unit_price', expression: "if(product == 'figma', '180', if(product == 'jetbrains', '299', if(product == 'acrobat', '240', '')))" }], reason: 'Script sets the price from the product.' });
  call(s, 'add_rule', { name: 'total', source: 'Total for the seats', set: [{ variable: 'total_cost', expression: "if(empty(unit_price), '', str(num(unit_price) * (num(seats) || 0)))" }], reason: 'Script multiplies price by seats.' });
  // What the rules cannot fix is read-only; every price and total now matches on submit.
  assert.deepEqual([...new Set(s.parity.diffs.map((d) => d.dim))].sort(), ['readOnly', 'value_live']);
  call(s, 'flag_difference', { variables: ['unit_price', 'total_cost'], kind: 'read_only_lost', what_differs: 'The requester can type a price; ServiceNow did not let them.', proposal: 'Twinform overwrites both on creation, so a typed value never reaches the request.' });
  assert.equal(s.parity.status, 'held_for_person', JSON.stringify(s.parity.unexplained));
  assert.equal(acceptAll(s).status, 'accepted');
});

test('Vendor Account: a server lookup is held back until a person accepts it', () => {
  const item = byName('Vendor Account');
  const s = createSession(item, agentStartPlan(item));
  assert.equal(s.parity.status, 'differs');
  assert.ok(s.parity.counts.unproven > 0, 'the lookup callback leaves scenarios unproven');
  call(s, 'flag_difference', { variables: ['vendor_id'], script: 'Look up the supplier', kind: 'server_lookup', what_differs: 'ServiceNow looks the supplier up by tax number and fills the supplier number; JSM leaves it empty.', proposal: 'The finance agent looks it up when the request arrives.' });
  assert.equal(s.parity.status, 'held_for_person');
  assert.ok(!PUBLISHABLE.has(s.parity.status));
  assert.equal(acceptAll(s).status, 'accepted');
});

test('New Starter Kit: the equipment table is the only loss', () => {
  const item = byName('New Starter Kit');
  const s = createSession(item, agentStartPlan(item));
  assert.equal(s.parity.status, 'same_except_flagged');
  assert.deepEqual(lossesOf(item, s.plan).map((l) => l.kind), ['multi_row_set']);
  assert.equal(acceptAll(s).status, 'accepted');
});

// ServiceNow hides the code of its own protected application records (the Table API returns
// the script empty). Such a script must never count as one that does nothing.
test('a protected script is unproven, a loss for a person, and cannot be claimed as carried over', () => {
  const item = structuredClone(byName('Developer Laptop'));
  for (const cs of item.clientScripts) { cs.script = ''; cs.hidden = true; }
  const r = parityForItem(item, baselinePlan(item));
  assert.ok(r.counts.unproven > 0, 'scenarios that run the hidden script are unproven');
  assert.ok(!PUBLISHABLE.has(r.status));
  const losses = lossesOf(item, baselinePlan(item));
  assert.ok(losses.some((l) => l.kind === 'protected_script'));
  const s = createSession(item, agentStartPlan(item));
  const res = runTool(s, 'set_visibility', { variable: 'docking_station', mode: 'always', source: item.clientScripts[0].name, reason: 'test' });
  assert.equal(res.isError, true);
  assert.match(res.description, /protected/);
  // Flagging it is the way through: the item is then held for a person, never published.
  call(s, 'flag_difference', { variables: ['docking_station'], script: item.clientScripts[0].name, kind: 'other', what_differs: 'hidden code', proposal: 'check on the instance' });
  assert.equal(s.parity.status, 'held_for_person');
});

// A loss the scenarios cannot see is already a flag (here, a multi-row set asked as text). The
// agent explaining the same fields again must not make the person accept the same loss twice.
test('a flag on fields a structural flag names joins that flag instead of adding a second', () => {
  const item = byName('New Starter Kit');
  const s = createSession(item, agentStartPlan(item));
  const before = lossesOf(item, s.plan).length;
  const res = call(s, 'flag_difference', { variables: ['kit_items'], kind: 'platform_gap', what_differs: 'One row per item becomes one line of text.', proposal: 'Split the lines into Assets records on creation.' });
  assert.ok(res.merged_into, 'reported as merged');
  assert.equal(lossesOf(item, s.plan).length, before, 'no second loss to accept');
  const host = s.plan.flags.find((f) => f.kind === 'multi_row_set');
  assert.equal(host.notes[0].proposal, 'Split the lines into Assets records on creation.');
  // Naming a script makes it a different difference, filed on its own.
  call(s, 'flag_difference', { variables: ['kit_items'], script: 'Fill kit rows', kind: 'other', what_differs: 'x', proposal: 'y' });
  assert.equal(lossesOf(item, s.plan).length, before + 1);
});

// "The person filling the form" is the most common ServiceNow default. It is compared as one
// symbol on both sides, carried over as a creation rule, and the one difference JSM cannot avoid
// (a cleared field gets the requester) is named for a person, never hidden.
test('a gs.getUserID() default becomes a creation rule and one named difference', async () => {
  const { runRules, REQUESTER } = await import('../src/core/rules/engine.js');
  const item = structuredClone(byName('Developer Laptop'));
  item.variables.push({ ...item.variables.find((v) => v.type !== 'label'), sysId: 'x1', name: 'requested_for', label: 'Requested for', type: 'requested_for', mandatory: true, defaultValue: 'javascript:gs.getUserID()', choices: [], order: 1 });
  const plan = baselinePlan(item);
  assert.ok(plan.rules.some((r) => r.set[0].var === 'requested_for' && r.set[0].expr === 'requester()'));
  assert.equal(plan.questions.find((q) => q.var === 'requested_for').required, false);
  const r = parityForItem(item, plan);
  assert.ok(!r.unproven.some((u) => u.in === 'requested_for'), 'the default is no longer unproven');
  assert.ok(r.losses.some((l) => l.kind === 'requester_default'), 'the cleared-field difference is named');
  assert.deepEqual(runRules(plan.rules.filter((x) => x.set[0].var === 'requested_for'), { requested_for: '' }).values.requested_for, REQUESTER);
  assert.equal(runRules(plan.rules.filter((x) => x.set[0].var === 'requested_for'), { requested_for: '' }, { requester: 'acc-42' }).values.requested_for, 'acc-42');
  assert.equal(runRules(plan.rules.filter((x) => x.set[0].var === 'requested_for'), { requested_for: 'acc-7' }, { requester: 'acc-42' }).values.requested_for, 'acc-7');
});

// Agent work that predates an engine change touching its item is redone; other items keep it.
test('an engine change marks only the agent plans it affects as stale', async () => {
  const { changesSince, ENGINE } = await import('../src/core/version.js');
  const plain = byName('Developer Laptop');
  const withRequester = structuredClone(plain);
  withRequester.variables.push({ ...plain.variables[0], sysId: 'x2', name: 'manager', type: 'reference', defaultValue: 'javascript: gs.getUserID();' });
  assert.equal(changesSince(plain, 1).length, 0);
  assert.equal(changesSince(withRequester, 1).length, 1);
  assert.equal(changesSince(withRequester, ENGINE).length, 0);
  // A Requested For variable with no default: touched by version 2 (it starts on the requester) and 3.
  const withRequestedFor = structuredClone(plain);
  withRequestedFor.variables.push({ ...plain.variables[0], sysId: 'x3', name: 'requested_for', type: 'requested_for', mandatory: false, defaultValue: '' });
  assert.deepEqual(changesSince(withRequestedFor, 2).map((c) => c.version), [3]);
  assert.equal(changesSince(withRequestedFor, 1).length, 2);
});

// The live portal requires a Requested For variable and fills it with the person filling the
// form, whatever its record says (A12); the stand-in and the literal translation follow it.
test('a Requested For variable starts on the requester and is required on the ServiceNow side', async () => {
  const { createSnowForm, mandatoryOnPortal } = await import('../src/core/sim/snow.js');
  const { REQUESTER } = await import('../src/core/rules/engine.js');
  const item = structuredClone(byName('Developer Laptop'));
  item.variables.push({ ...item.variables.find((v) => v.type !== 'label'), sysId: 'x4', name: 'requested_for', label: 'Requested for', type: 'requested_for', mandatory: false, defaultValue: '', hidden: false, readOnly: false, choices: [], order: 1 });
  const seen = createSnowForm(item).observe().requested_for;
  assert.equal(seen.value, REQUESTER);
  assert.equal(seen.mandatory, true);
  assert.equal(mandatoryOnPortal({ type: 'single_line', mandatory: false }), false);
  const plan = baselinePlan(item);
  assert.equal(plan.questions.find((q) => q.var === 'requested_for').required, false);
  const flag = plan.flags.find((f) => f.kind === 'requester_default');
  assert.match(flag.detail, /and requires it/);
});

// Accepting by id names the loss a person was shown: after one acceptance, the id of the loss
// that was second still finds that loss, where its old position now holds a different one.
test('a loss accepted by id is the one named, even after others moved up the list', () => {
  const item = byName('Software Purchase');
  const plan = structuredClone(baselinePlan(item));
  const open = () => lossesOf(item, plan).filter((f) => !f.acceptedBy);
  const before = open();
  assert.ok(before.length >= 2, 'needs two open losses');
  const ids = before.map(flagId);
  assert.equal(new Set(ids).size, ids.length, 'ids are distinct');
  const stamp = { accountId: 'test-owner', at: '2026-12-08T00:00:00Z' };
  assert.ok(acceptLossInPlan(item, plan, ids[0], stamp));
  const second = acceptLossInPlan(item, plan, ids[1], stamp);
  assert.equal(flagId(second), ids[1]);
  assert.equal(acceptLossInPlan(item, plan, ids[1], stamp), null, 'an accepted loss is not open any more');
  assert.equal(acceptLossInPlan(item, plan, 'fnosuch', stamp), null);
});
