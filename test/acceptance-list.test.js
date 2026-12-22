// What a person accepted is listed with who and when, can be taken back, and never disappears without a
// word when the form is made again. And the fixed rules the agent is compared with get a fair chance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kvs } from '@forge/kvs';
import { SAMPLE_CATALOG } from '../src/sample/catalog.js';
import { agentStartPlan } from '../src/agent/rebuild.js';
import { createSession, runTool } from '../src/agent/tools.js';
import { parityForItem, acceptLossInPlan, takeBackInPlan, acceptedOf, lapsedFrom, lossesOf, flagId, wordsOf, PUBLISHABLE } from '../src/core/parity/run.js';
import { repairItem } from '../src/core/convert/repair.js';
import { buildFormDesign } from '../src/core/jsm/forms.js';
import { REQUESTER } from '../src/core/rules/engine.js';
import { eraseAccountIn } from '../src/core/privacy.js';
import { parseQuery, termsOf } from '../src/core/snow/query.js';
import { acceptLoss, takeBack, itemDetail, saveSettings, publishesIn } from '../src/forge/app.js';

const item = (n) => structuredClone(SAMPLE_CATALOG.items.find((i) => i.name === n));
const me = { accountId: '5be24ad8b1653240376955d2', at: '2026-12-21T12:00:00.000Z' };
const linked = (raw) => { const q = parseQuery(raw); for (const t of termsOf(q)) t.variable = t.field; return q; };
const v = (name, type, extra = {}) => ({
  sysId: `id_${name}`, name, label: name, type, order: 0, active: true, mandatory: false, readOnly: false, hidden: false,
  defaultValue: '', includeNone: false, doNotSelectFirst: false, choices: [], variableSet: '', helpText: '', tooltip: '', ...extra,
});
const policy = (name, raw, actions) => ({ name, order: 100, rawCondition: raw, condition: linked(raw), reverseIfFalse: true, onLoad: true, runScripts: false, scriptTrue: '', scriptFalse: '', actions: actions.map((a) => ({ visible: 'ignore', mandatory: 'ignore', readOnly: 'ignore', cleared: false, ...a })) });
const made = (variables, policies = []) => ({ sysId: 'made', name: 'Made', table: 'sc_cat_item', sets: [], shortDescription: '', variables, policies, clientScripts: [] });

// Forge storage, in memory, written the way the app writes it.
function storage(entries) {
  const db = new Map();
  let writes = 0;
  const put = (k, o) => { db.set(k, { chunks: 1, at: `write ${++writes}` }); db.set(`${k}#0`, JSON.stringify(o)); };
  for (const [k, o] of Object.entries(entries)) put(k, o);
  Object.assign(kvs, { get: async (k) => structuredClone(db.get(k)), set: async (k, o) => { db.set(k, structuredClone(o)); }, delete: async (k) => { db.delete(k); } });
  return { read: (k) => JSON.parse(db.get(`${k}#0`)) };
}

test('an acceptance is listed with who and when, and taking it back holds the form again', () => {
  const it = item('New Starter Kit');
  const plan = agentStartPlan(it);
  const open = lossesOf(it, plan);
  assert.ok(open.length);
  for (const f of open) assert.ok(acceptLossInPlan(it, plan, flagId(f), me));
  assert.ok(PUBLISHABLE.has(parityForItem(it, plan).status));
  const [first] = acceptedOf(plan);
  assert.equal(first.acceptedBy.accountId, me.accountId);
  assert.equal(takeBackInPlan(plan, 'fnothere', '2026-12-22T09:00:00.000Z'), null);
  const id = flagId(first);
  assert.ok(takeBackInPlan(plan, id, '2026-12-22T09:00:00.000Z'));
  assert.ok(!PUBLISHABLE.has(parityForItem(it, plan).status));
  const waiting = lossesOf(it, plan).filter((f) => !f.acceptedBy);
  assert.equal(waiting.length, 1, 'only the one taken back waits, once');
  assert.match(wordsOf(waiting[0]), /^Accepted on 2026-12-21, and taken back on 2026-12-22\./);
  assert.ok(acceptLossInPlan(it, plan, id, me));
  assert.ok(PUBLISHABLE.has(parityForItem(it, plan).status));
  assert.ok(!plan.flags.some((f) => f.reopened));
});

for (const name of SAMPLE_CATALOG.items.map((i) => i.name)) {
  test(`${name}: every acceptance can be taken back, and then waits exactly once`, () => {
    const it = item(name);
    const s = createSession(it, agentStartPlan(it));
    const vars = [...new Set(s.parity.diffs.map((d) => d.var))].filter((x) => x !== '(form)');
    if (vars.length) runTool(s, 'flag_difference', { variables: vars, kind: 'other', what_differs: 'JSM cannot do this.', proposal: 'Accept it.' });
    for (const f of lossesOf(it, s.plan)) acceptLossInPlan(it, s.plan, flagId(f), me);
    for (const id of acceptedOf(s.plan).map(flagId)) {
      const plan = structuredClone(s.plan);
      takeBackInPlan(plan, id, '2026-12-22T09:00:00.000Z');
      assert.equal(lossesOf(it, plan).filter((f) => !f.acceptedBy).length, 1);
      assert.ok(!PUBLISHABLE.has(parityForItem(it, plan).status));
    }
  });
}

test('acceptances on a form that is made again are kept with the reason, not lost, and a closed account is erased from them', () => {
  const it = item('New Starter Kit');
  const old = { plan: agentStartPlan(it) };
  for (const f of lossesOf(it, old.plan)) acceptLossInPlan(it, old.plan, flagId(f), me);
  const n = acceptedOf(old.plan).length;
  const fresh = agentStartPlan(it);
  const lapsed = lapsedFrom(old, fresh, 'the form changed in ServiceNow, so it was made again', '2026-12-22T02:00:00.000Z');
  assert.equal(lapsed.length, n);
  assert.equal(lapsed[0].why, 'the form changed in ServiceNow, so it was made again');
  // The next time it is made again, the earlier ones are still there, once each.
  assert.equal(lapsedFrom({ plan: fresh, lapsed }, agentStartPlan(it), 'x', '2026-12-23T02:00:00.000Z').length, n);
  // What still counts, or is open again and says so, is not listed a second time.
  assert.equal(lapsedFrom(old, structuredClone(old.plan), 'x', '2026-12-22T02:00:00.000Z').length, 0);
  assert.equal(eraseAccountIn({ lapsed }, me.accountId), n);
  assert.ok(lapsed.every((f) => f.acceptedBy.accountId === null && f.acceptedBy.at));
});

test('the fixed rules repair a section JSM cannot build, and name what stays different', () => {
  // As on the public "Income" form: a flag nobody ever sees decides whether the section shows.
  const it = made([v('has_co', 'checkbox'), v('income', 'single_line'), v('co_income', 'single_line')], [
    policy('never seen', '', [{ variable: 'has_co', visible: 'false' }]),
    policy('co', 'has_co=false', [{ variable: 'co_income', visible: 'false' }]),
  ]);
  const start = parityForItem(it, agentStartPlan(it));
  assert.equal(start.publishProblems.length, 1, 'Jira cannot build that section');
  assert.equal(start.status, 'differs');
  const r = repairItem(it);
  assert.ok(r.tried > 0);
  assert.equal(r.parity.publishProblems.length, 0);
  assert.notEqual(r.parity.status, 'differs');
  assert.deepEqual(r.parity.unexplained, []);
});

test('no question can start on the person filling the form: the tool says what to do instead, and the form leaves it empty', () => {
  const it = made([v('who', 'single_line'), v('why', 'single_line')]);
  const s = createSession(it, agentStartPlan(it));
  const r = runTool(s, 'set_question', { variable: 'who', default_value: REQUESTER, reason: 'x' });
  assert.equal(r.isError, true);
  assert.match(r.description, /add_rule with requester\(\)/);
  assert.ok(!s.plan.questions.find((q) => q.var === 'who').defaultValue);
  s.plan.questions.find((q) => q.var === 'who').defaultValue = REQUESTER;
  assert.ok(!JSON.stringify(buildFormDesign(s.plan).design).includes(REQUESTER));
});

test('in the app: the item page lists what was accepted, taking it back holds the form, and an unknown id is refused', async () => {
  const it = item('New Starter Kit');
  const plan = agentStartPlan(it);
  const db = storage({ 'item:x': it, 'result:x': { plan, ...parityForItem(it, plan) } });
  const before = await itemDetail('x');
  assert.deepEqual([before.result.accepted, before.result.lapsed], [[], []]);
  for (const l of before.result.losses.filter((l) => l.canAccept)) await acceptLoss('x', l.id, 'me');
  const after = await itemDetail('x');
  assert.ok(PUBLISHABLE.has(after.result.status));
  assert.ok(after.result.accepted.length);
  assert.ok(after.result.accepted.every((a) => a.by === 'me' && a.at && a.words && a.id));
  await assert.rejects(takeBack('x', 'fnothere'), /no longer on this item/);
  await takeBack('x', after.result.accepted[0].id);
  const again = await itemDetail('x');
  assert.ok(!PUBLISHABLE.has(again.result.status));
  assert.equal(again.result.accepted.length, after.result.accepted.length - 1);
  assert.ok(!PUBLISHABLE.has(db.read('result:x').status), 'the stored result is held, not only the page');
});

// "Income", a public form: whether its co-borrower section shows depends on a flag ServiceNow fills in
// from the page link. No scenario shows that, so the app says it itself, whoever rebuilt the form.
const fromOutside = () => made([v('has_co', 'checkbox', { label: 'Has Co-Borrower' }), v('income', 'single_line'), v('co_income', 'single_line', { label: 'Co-borrower income' })], [
  policy('never seen', '', [{ variable: 'has_co', visible: 'false' }]),
  policy('co', 'has_co=false', [{ variable: 'co_income', visible: 'false' }]),
]);
const conditionLoss = (it, plan) => lossesOf(it, plan).filter((l) => l.kind === 'policy_condition');

test('a policy that depends on something filled in from outside the form is told, and holds the form', () => {
  const it = fromOutside();
  // The rules take the question off the form, since no scenario shows it: the policy is told all the same.
  const r = repairItem(it);
  const [loss] = conditionLoss(it, r.plan);
  assert.match(loss.detail, /whether "Co-borrower income" is asked or required depends on "Has Co-Borrower" \(policy "co"\)/);
  assert.equal(r.parity.status, 'same_except_flagged');
  // Accepting every other difference does not publish the form.
  for (const f of lossesOf(it, r.plan).filter((l) => l.kind !== 'policy_condition')) assert.ok(acceptLossInPlan(it, r.plan, flagId(f), me));
  assert.ok(!PUBLISHABLE.has(parityForItem(it, r.plan).status));
  assert.ok(acceptLossInPlan(it, r.plan, flagId(conditionLoss(it, r.plan)[0]), me));
  assert.ok(PUBLISHABLE.has(parityForItem(it, r.plan).status));
  assert.equal(conditionLoss(it, r.plan).length, 1, 'accepted once, not said again');
});

test('it is not said twice when the agent named it, and not said when the form can follow the policy', () => {
  const it = fromOutside();
  const s = createSession(it, agentStartPlan(it));
  runTool(s, 'flag_difference', { variables: ['co_income'], kind: 'platform_gap', what_differs: 'ServiceNow shows it by has_co, from the loan case.', proposal: 'Ask it.' });
  assert.equal(conditionLoss(it, s.plan).length, 0);
  const other = createSession(it, agentStartPlan(it));
  runTool(other, 'flag_difference', { variables: ['co_income'], kind: 'other', what_differs: 'The help text is shorter.', proposal: 'Accept it.' });
  assert.equal(conditionLoss(it, other.plan).length, 1, 'a note about something else does not cover it');
  // A script on the form sets the flag from an answer: the scenarios play it, so nothing is out of reach.
  const scripted = fromOutside();
  scripted.clientScripts = [{ sysId: 's', name: 'flag', type: 'onChange', variable: 'income', uiType: '10', order: 1, script: "function onChange(c,o,n){ g_form.setValue('has_co', n ? 'true' : 'false'); }" }];
  assert.equal(conditionLoss(scripted, agentStartPlan(scripted)).length, 0);
  assert.equal(SAMPLE_CATALOG.items.flatMap((x) => conditionLoss(x, agentStartPlan(x))).length, 0);
});

// Forms already on a portal stay there when the admin picks another service space, and so do their rules.
test('creation rules keep running in a space Twinform published to before', async () => {
  storage({});
  assert.equal(await publishesIn('ITS'), false);
  await saveSettings({ projectKey: 'ITS' });
  await saveSettings({ projectKey: 'HR' });
  await saveSettings({ dailyRuns: 5 });
  assert.equal(await publishesIn('HR'), true);
  assert.equal(await publishesIn('ITS'), true);
  assert.equal(await publishesIn('OPS'), false);
  await saveSettings({ projectKey: 'ITS' });
  assert.equal(await publishesIn('HR'), true);
});
