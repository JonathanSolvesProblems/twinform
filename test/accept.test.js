// An acceptance covers what the person was shown, and no more.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_CATALOG } from '../src/sample/catalog.js';
import { agentStartPlan } from '../src/agent/rebuild.js';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { createSession, runTool } from '../src/agent/tools.js';
import { parityForItem, acceptLossInPlan, carryAcceptances, reopenChanged, lossesOf, flagId, wordsOf, PUBLISHABLE } from '../src/core/parity/run.js';
import { simplestScenario, twinState } from '../src/core/parity/twin.js';

const item = (n) => SAMPLE_CATALOG.items.find((i) => i.name === n);
const me = { accountId: 'a', at: '2026-12-21T12:00:00.000Z' };
const acceptAll = (it, plan) => { for (const f of lossesOf(it, plan).filter((x) => !x.acceptedBy)) assert.ok(acceptLossInPlan(it, plan, flagId(f), me)); };
// A form where every difference is named by the agent and accepted: what a person signed off.
function signedOff(name) {
  const it = item(name);
  const s = createSession(it, agentStartPlan(it));
  const open = [...new Set(s.parity.diffs.map((d) => d.var))].filter((v) => v !== '(form)');
  if (open.length) assert.ok(!runTool(s, 'flag_difference', { variables: open, kind: 'other', what_differs: 'JSM cannot do this the same way.', proposal: 'Accept it.' }).isError);
  acceptAll(it, s.plan);
  const result = parityForItem(it, s.plan);
  assert.ok(PUBLISHABLE.has(result.status), `${name}: ${result.status} ${result.unexplained}`);
  return { it, before: { plan: s.plan, diffs: result.diffs } };
}

for (const name of ['Vendor Account', 'New Starter Kit']) {
  test(`${name}: accepted, then a question is taken off the form: held again, and the flag says why`, () => {
    const { it, before } = signedOff(name);
    const flagged = new Set(before.plan.flags.flatMap((f) => f.variables || []));
    const targets = before.plan.questions.map((q) => q.var).filter((v) => flagged.has(v) && !Object.values(before.plan.conditions || {}).some((c) => JSON.stringify(c).includes(`"${v}"`)));
    assert.ok(targets.length);
    for (const variable of targets) {
      const s = createSession(it, structuredClone(before.plan));
      assert.ok(!runTool(s, 'set_question', { variable, remove: true, reason: 'x' }).isError);
      const reopened = carryAcceptances(it, s.plan, before);
      assert.ok(reopened.some((f) => f.variables.includes(variable)), `${variable} was not asked again`);
      assert.match(wordsOf(reopened[0]), /^Accepted on 2026-12-21, and open again because the form changed since \(/);
      const now = parityForItem(it, s.plan);
      assert.ok(!PUBLISHABLE.has(now.status), `${variable}: ${now.status}`);
      // Accepted once more, on what it shows now, it goes through, and the note is gone.
      acceptAll(it, s.plan);
      assert.ok(!s.plan.flags.some((f) => f.reopened));
    }
  });
}

test('the same form again keeps every acceptance, and so does a change to another question', () => {
  for (const name of ['Vendor Account', 'New Starter Kit']) {
    const { it, before } = signedOff(name);
    const same = structuredClone(before.plan);
    assert.deepEqual(carryAcceptances(it, same, before), []);
    assert.ok(PUBLISHABLE.has(parityForItem(it, same).status));
    assert.deepEqual(reopenChanged(it, same, before), []);
  }
  const { it, before } = signedOff('Vendor Account');
  const flagged = new Set(before.plan.flags.flatMap((f) => f.variables || []));
  const other = before.plan.questions.find((q) => !flagged.has(q.var));
  if (other) {
    const s = createSession(it, structuredClone(before.plan));
    runTool(s, 'set_question', { variable: other.var, required: !other.required, reason: 'x' });
    assert.deepEqual(carryAcceptances(it, s.plan, before), [], 'nothing about the accepted questions changed');
    assert.ok(!PUBLISHABLE.has(parityForItem(it, s.plan).status), 'the new difference is held on its own');
  }
});

test('a difference a newer check finds on the same form reopens the acceptance', () => {
  const { it, before } = signedOff('Vendor Account');
  const d = before.diffs.find((x) => x.var !== '(form)');
  if (!d) return;
  const older = { plan: before.plan, diffs: before.diffs.filter((x) => x !== d) };
  const plan = structuredClone(before.plan);
  assert.ok(reopenChanged(it, plan, older).some((f) => f.variables.includes(d.var)));
});

test('an acceptance does not carry over to a flag that says something else now', () => {
  const it = item('Vendor Account');
  const f = { kind: 'reference', variables: ['x'], detail: 'Asked as text.' };
  assert.equal(flagId(f), flagId({ ...f, notes: [] }), 'a flag without notes keeps its id');
  assert.notEqual(flagId({ ...f, notes: [{ detail: 'The list has 12 names.' }] }), flagId({ ...f, notes: [{ detail: 'The list is empty.' }] }));
  const plan = agentStartPlan(it);
  plan.flags.push({ ...f, notes: [{ detail: 'The list has 12 names.' }], acceptedBy: me });
  const next = agentStartPlan(it);
  next.flags.push({ ...f, notes: [{ detail: 'The list is empty.' }] });
  carryAcceptances(it, next, { plan, diffs: [] });
  assert.ok(!next.flags.at(-1).acceptedBy);
});

test('a script carried over in part, accepted, is counted as accepted and named in the report', () => {
  const it = structuredClone(item('VPN Access'));
  it.clientScripts.push({ sysId: 's9', name: 'Role check', type: 'onLoad', variable: '', uiType: '10', order: 1, appliesTo: 'item', script: "function onLoad() { if (g_user.hasRole('admin')) { return; } }" });
  const plan = baselinePlan(it);
  plan.flags = (plan.flags || []).filter((f) => f.script !== 'Role check');
  plan.carried = [...(plan.carried || []), { source: 'Role check', variable: '', via: 'question' }];
  const loss = lossesOf(it, plan).find((f) => f.kind === 'script_unseen');
  assert.ok(loss, JSON.stringify(lossesOf(it, plan)));
  acceptAll(it, plan);
  const r = parityForItem(it, plan);
  assert.equal(r.status, 'accepted');
  assert.ok(r.acceptedLosses >= 1);
});

test('"when the requester enters" lists every answer the difference needs, and playing them shows it', () => {
  let listed = 0;
  for (const it of SAMPLE_CATALOG.items) {
    for (const plan of [baselinePlan(it), agentStartPlan(it)]) {
      for (const d of parityForItem(it, plan).diffs) {
        const s = simplestScenario(it, plan, d);
        if (Object.keys(s.scenario).length) listed++;
        if (!['visible', 'mandatory', 'readOnly'].includes(d.dim)) continue;
        const row = twinState(it, plan, s.scenario).rows.find((r) => r.var === d.var);
        assert.ok(row.differs.includes(d.dim), `${it.name} ${d.var} ${d.dim} with ${JSON.stringify(s.scenario)}`);
      }
    }
  }
  assert.ok(listed);
});

test('a price that comes from the application picked says which application', () => {
  const it = item('Software Purchase');
  const plan = baselinePlan(it);
  for (const d of parityForItem(it, plan).diffs.filter((x) => x.dim.startsWith('value'))) {
    const s = simplestScenario(it, plan, d);
    assert.deepEqual([Object.keys(s.scenario), s.snow], [['product'], '180'], d.dim);
  }
});
