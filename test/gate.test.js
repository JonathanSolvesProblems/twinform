// Ways a form could reach the portal with a difference nobody accepted, each closed, and two ways a
// form was held although a person had accepted everything on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kvs } from '@forge/kvs';
import { SAMPLE_CATALOG } from '../src/sample/catalog.js';
import { agentStartPlan } from '../src/agent/rebuild.js';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { createSession, runTool } from '../src/agent/tools.js';
import { parityForItem, acceptLossInPlan, carryAcceptances, reopenChanged, lossesOf, flagId, shownId, PUBLISHABLE } from '../src/core/parity/run.js';
import { scenariosFor } from '../src/core/parity/scenarios.js';
import { parseQuery, termsOf } from '../src/core/snow/query.js';
import { acceptLoss, undoDecision } from '../src/forge/app.js';

const item = (n) => structuredClone(SAMPLE_CATALOG.items.find((i) => i.name === n));
const me = { accountId: 'a', at: '2026-12-21T12:00:00.000Z' };
const acceptAll = (it, plan) => { for (const f of lossesOf(it, plan).filter((x) => !x.acceptedBy)) assert.ok(acceptLossInPlan(it, plan, flagId(f), me)); };
const agentFlag = (variables, detail, extra = {}) => ({ kind: 'other', by: 'agent', variables, detail, proposal: '', ...extra });
const status = (it, plan) => parityForItem(it, plan).status;

const linked = (raw) => { const q = parseQuery(raw); for (const t of termsOf(q)) t.variable = t.field; return q; };
const v = (name, type, extra = {}) => ({
  sysId: `id_${name}`, name, label: name, type, order: 0, active: true, mandatory: false, readOnly: false, hidden: false,
  defaultValue: '', includeNone: false, doNotSelectFirst: false, choices: [], variableSet: '', helpText: '', tooltip: '', ...extra,
});
const policy = (name, raw, actions) => ({ name, order: 100, rawCondition: raw, condition: linked(raw), reverseIfFalse: true, onLoad: true, runScripts: false, scriptTrue: '', scriptFalse: '', actions: actions.map((a) => ({ visible: 'ignore', mandatory: 'ignore', readOnly: 'ignore', cleared: false, ...a })) });
const made = (variables, policies = [], clientScripts = []) => ({ sysId: 'made', name: 'Made', table: 'sc_cat_item', sets: [], shortDescription: '', variables, policies, clientScripts });

test('a difference still waiting for a person is not accepted by withdrawing its flag', () => {
  const it = item('Vendor Account');
  const plan = agentStartPlan(it);
  const vars = [...new Set(parityForItem(it, plan).diffs.map((d) => d.var))].filter((x) => x !== '(form)');
  assert.ok(vars.length);
  plan.flags.push(agentFlag(vars, 'These can be edited now.'), agentFlag(vars, 'These are filled in after submitting.'));
  for (const f of lossesOf(it, plan).filter((x) => x.detail !== 'These are filled in after submitting.')) acceptLossInPlan(it, plan, flagId(f), me);
  const before = { plan: structuredClone(plan), diffs: parityForItem(it, plan).diffs };
  assert.ok(!PUBLISHABLE.has(status(it, plan)), 'one still waits');
  plan.flags = plan.flags.filter((f) => f.detail !== 'These are filled in after submitting.');
  assert.ok(PUBLISHABLE.has(status(it, plan)), 'the accepted flag would cover it');
  const reopened = carryAcceptances(it, plan, before);
  assert.ok(reopened.some((f) => f.detail === 'These can be edited now.' && /nobody had accepted yet/.test(f.reopened)));
  assert.ok(!PUBLISHABLE.has(status(it, plan)));
});

test('a question only JSM asks, accepted as optional and empty, is asked again when it becomes required or pre-filled', () => {
  const it = made([v('name', 'single_line'), v('has_co', 'checkbox'), v('case', 'single_line')], [policy('hide', '', [{ variable: 'has_co', visible: 'false' }, { variable: 'case', visible: 'false' }])]);
  const plan = agentStartPlan(it);
  for (const [name, type] of [['has_co', 'cm'], ['case', 'ts']]) if (!plan.questions.some((q) => q.var === name)) {
    const with_ = agentStartPlan(made([v(name, type === 'cm' ? 'checkbox' : 'single_line')]));
    plan.questions.push(with_.questions[0]);
  }
  plan.flags.push(agentFlag(['has_co', 'case'], 'JSM asks both.'));
  acceptAll(it, plan);
  assert.ok(PUBLISHABLE.has(status(it, plan)), JSON.stringify(parityForItem(it, plan).unexplained));
  const before = { plan: structuredClone(plan), diffs: parityForItem(it, plan).diffs };
  for (const [name, change] of [['case', { required: true }], ['case', { defaultValue: 'CASE-1' }], ['has_co', { defaultValue: 'true' }]]) {
    const next = structuredClone(before.plan);
    Object.assign(next.questions.find((q) => q.var === name), change);
    assert.ok(reopenChanged(it, next, before).length, `${name} ${JSON.stringify(change)}`);
    assert.ok(!PUBLISHABLE.has(status(it, next)));
  }
});

test('a rule that writes where ServiceNow asks nothing is a difference', () => {
  const it = item('Shared Mailbox');
  const plan = agentStartPlan(it);
  acceptAll(it, plan);
  assert.ok(PUBLISHABLE.has(status(it, plan)));
  plan.rules = [{ id: 'r1', name: 'x', source: 'x', when: [[{ var: 'mailbox_type', op: 'notin', values: ['team'] }]], set: [{ var: 'team_name', expr: "'Finance'" }] }];
  const r = parityForItem(it, plan);
  assert.ok(r.diffs.some((d) => d.var === 'team_name' && d.dim === 'value_submitted'), JSON.stringify(r.diffs));
  assert.ok(!PUBLISHABLE.has(r.status));
});

test('a rule that writes into a table is a difference that "asked as text" does not explain', () => {
  const it = item('New Starter Kit');
  const plan = agentStartPlan(it);
  acceptAll(it, plan);
  assert.ok(PUBLISHABLE.has(status(it, plan)));
  plan.rules = [{ id: 'r1', name: 'x', source: 'x', when: null, set: [{ var: 'kit_items', expr: "'Laptop | 1'" }] }];
  assert.ok(!PUBLISHABLE.has(status(it, plan)));
});

test('a table taken off the form after it was accepted is asked again', () => {
  const it = item('New Starter Kit');
  it.policies.push(policy('no kit', '', [{ variable: 'kit_items', visible: 'false' }]));
  // A form that asks the table although ServiceNow always hides it, as an owner may have decided.
  const plan = baselinePlan(item('New Starter Kit'));
  assert.ok(plan.questions.some((q) => q.var === 'kit_items'));
  acceptAll(it, plan);
  const before = { plan: structuredClone(plan), diffs: parityForItem(it, plan).diffs };
  plan.questions = plan.questions.filter((q) => q.var !== 'kit_items');
  assert.ok(reopenChanged(it, plan, before).some((f) => f.variables.includes('kit_items')));
});

test('a policy script carried over is held when it also asks for a role', () => {
  const it = item('VPN Access');
  Object.assign(it.policies[0], { runScripts: true, scriptTrue: "function onCondition() { if (g_user.hasRole('admin')) { g_form.addInfoMessage('x'); } }" });
  const plan = baselinePlan(it);
  plan.flags = (plan.flags || []).filter((f) => f.script !== `policy:${it.policies[0].name}`);
  plan.carried = [...(plan.carried || []), { source: `policy:${it.policies[0].name}`, variable: '', via: 'question' }];
  assert.ok(lossesOf(it, plan).some((f) => f.kind === 'script_unseen' && f.script === `policy:${it.policies[0].name}`), JSON.stringify(lossesOf(it, plan)));
  assert.ok(!PUBLISHABLE.has(status(it, plan)));
});

test('a value a rule compares with is one of the answers tried', () => {
  const it = item('Shared Mailbox');
  const plan = agentStartPlan(it);
  acceptAll(it, plan);
  plan.rules = [{ id: 'r1', name: 'x', source: 'x', when: null, set: [{ var: 'mailbox_address', expr: "if(lower(mailbox_address) == 'sales', 'support', mailbox_address)" }] }];
  assert.ok(scenariosFor(it, { plan }).scenarios.some((s) => s.values.mailbox_address === 'sales'));
  assert.ok(parityForItem(it, plan).diffs.some((d) => d.var === 'mailbox_address' && d.dim === 'value_submitted'));
});

test('a submit blocked by different questions in different scenarios is explained when each is named, and only then', () => {
  const choices = ['a', 'b'].map((value, order) => ({ value, label: value, order }));
  const it = made([v('kind', 'select', { choices }), v('one', 'single_line'), v('two', 'single_line')], [
    policy('one for a', 'kind=a', [{ variable: 'one', mandatory: 'true' }]), policy('two for b', 'kind=b', [{ variable: 'two', mandatory: 'true' }]),
  ]);
  // The JSM form asks both and requires both, always; the requester answers neither.
  const plan = agentStartPlan(it);
  for (const q of plan.questions) { delete q.cond; q.required = false; }
  const r0 = parityForItem(it, plan);
  assert.ok(['one', 'two'].every((n) => r0.diffs.some((d) => d.var === n && d.dim === 'mandatory')));
  const all = structuredClone(plan);
  all.flags.push(agentFlag(['one', 'two'], 'Not required in JSM.'));
  assert.equal(status(it, all), 'held_for_person', JSON.stringify(parityForItem(it, all).unexplained));
  acceptAll(it, all);
  assert.equal(status(it, all), 'accepted');
  const half = structuredClone(plan);
  half.flags.push(agentFlag(['one'], 'Not required in JSM.'));
  acceptAll(it, half);
  assert.equal(status(it, half), 'differs');
});

test('a question the owner asked for may be required: what depends on it is compared with the same answer', () => {
  const it = made([v('has_co', 'checkbox'), v('co_name', 'single_line')], [policy('hide self', '', [{ variable: 'has_co', visible: 'false' }]), policy('co', 'has_co=true', [{ variable: 'co_name', visible: 'true' }])]);
  const plan = agentStartPlan(it);
  if (!plan.questions.some((q) => q.var === 'has_co')) plan.questions.unshift(agentStartPlan(made([v('has_co', 'checkbox')])).questions[0]);
  plan.questions.find((q) => q.var === 'has_co').required = true;
  plan.flags = [{ ...agentFlag(['has_co'], 'The owner decided to ask it.'), kind: 'person_decision' }];
  const r = parityForItem(it, plan);
  assert.ok(!r.diffs.some((d) => d.var === 'co_name'), JSON.stringify(r.diffs));
  acceptAll(it, plan);
  assert.equal(status(it, plan), 'accepted', JSON.stringify(parityForItem(it, plan).unexplained));
});

// The app's own functions, on a storage kept in memory.
function storage(entries) {
  const db = new Map();
  const put = (k, o) => { db.set(k, { chunks: 1 }); db.set(`${k}#0`, JSON.stringify(o)); };
  for (const [k, o] of Object.entries(entries)) if (k.startsWith('job:') || k.startsWith('sum:')) db.set(k, o); else put(k, o);
  Object.assign(kvs, { get: async (k) => structuredClone(db.get(k)), set: async (k, o) => { db.set(k, structuredClone(o)); }, delete: async (k) => { db.delete(k); } });
  return { read: (k) => JSON.parse(db.get(`${k}#0`)), put };
}

test('an acceptance given on a page opened before the form changed is refused', async () => {
  const it = item('Vendor Account');
  const plan = agentStartPlan(it);
  const vars = [...new Set(parityForItem(it, plan).diffs.map((d) => d.var))].filter((x) => x !== '(form)');
  plan.flags.push(agentFlag(vars, 'Filled in by hand in JSM.'));
  const db = storage({ 'item:x': it, 'result:x': { plan, ...parityForItem(it, plan), } });
  const flag = lossesOf(it, plan).find((f) => f.detail === 'Filled in by hand in JSM.');
  const id = shownId(plan, flag);
  const other = plan.questions.find((q) => !vars.includes(q.var));
  const changed = structuredClone(plan);
  changed.questions.find((q) => q.var === (other || plan.questions[0]).var).required = !(other || plan.questions[0]).required;
  db.put('result:x', { plan: changed });
  await assert.rejects(acceptLoss('x', id, 'me'), /form changed since you were shown/);
  assert.ok(!db.read('result:x').plan.flags.some((f) => f.acceptedBy));
  db.put('result:x', { plan });
  const r = await acceptLoss('x', id, 'me');
  assert.equal(r.openLosses, lossesOf(it, plan).filter((f) => !f.acceptedBy).length - 1);
  // The next one on the same page still goes through: accepting does not change the form.
  const next = lossesOf(it, db.read('result:x').plan).find((f) => !f.acceptedBy);
  if (next) await acceptLoss('x', shownId(db.read('result:x').plan, next), 'me');
});

test('a run that is going on is noticed before the form is read', async () => {
  const it = item('Vendor Account');
  const plan = agentStartPlan(it);
  storage({ 'item:x': it, 'result:x': { plan }, 'before:x': { plan }, 'job:x': { state: 'running', at: new Date().toISOString() } });
  const reads = [];
  const get = kvs.get;
  kvs.get = async (k) => { reads.push(k); return get(k); };
  await assert.rejects(acceptLoss('x', 0, 'me'), /agent is working/);
  await assert.rejects(undoDecision('x'), /agent is working/);
  assert.deepEqual(reads, ['job:x', 'job:x']);
});

test('undo asks again about a difference the check did not know when it was accepted', async () => {
  const it = item('Vendor Account');
  const plan = agentStartPlan(it);
  const d = parityForItem(it, plan).diffs.find((x) => x.var !== '(form)');
  plan.flags.push(agentFlag([...new Set(parityForItem(it, plan).diffs.map((x) => x.var))].filter((x) => x !== '(form)'), 'All of it.'));
  acceptAll(it, plan);
  const now = parityForItem(it, plan);
  assert.ok(PUBLISHABLE.has(now.status));
  const db = storage({ 'item:x': it, 'result:x': { plan }, 'before:x': { plan, diffs: now.diffs.filter((x) => x.var !== d.var) } });
  const r = await undoDecision('x');
  assert.ok(!PUBLISHABLE.has(r.status), r.status);
  assert.ok(db.read('result:x').plan.flags.some((f) => f.reopened));
});
