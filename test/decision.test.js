// A person's decision carried out by the agent, driven by a scripted stand-in for the model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentStartPlan } from '../src/agent/rebuild.js';
import { applyDecision, runDecisionTool, decisionBrief, DECISION_TOOLS } from '../src/agent/decision.js';
import { TOOLS, createSession, runTool, paritySummary } from '../src/agent/tools.js';
import { acceptLossInPlan, flagId, parityForItem } from '../src/core/parity/run.js';
import { twinState } from '../src/core/parity/twin.js';
import { firstDifferenceOf } from '../src/core/report.js';
import { parseQuery, termsOf } from '../src/core/snow/query.js';

// A condition with each term tied to its variable, as the importer leaves it.
const linked = (raw) => { const q = parseQuery(raw); for (const t of termsOf(q)) t.variable = t.field; return q; };
const v = (name, type, extra = {}) => ({
  sysId: `id_${name}`, name, label: name, type, order: 0, active: true, mandatory: false, readOnly: false, hidden: false,
  defaultValue: '', includeNone: false, doNotSelectFirst: false, choices: [], variableSet: '', helpText: '', tooltip: '', ...extra,
});
const action = (variable, visible) => ({ variable, visible, mandatory: 'ignore', readOnly: 'ignore', cleared: false });
const policy = (name, rawCondition, actions) => ({ name, order: 100, rawCondition, condition: linked(rawCondition), reverseIfFalse: true, onLoad: true, runScripts: false, scriptTrue: '', scriptFalse: '', actions });

// The shape of ServiceNow's public "Income" item: a hidden tick box a server lookup sets, and a
// second question that depends on it.
function incomeItem() {
  return {
    sysId: 'income', name: 'Income', table: 'sc_cat_item_producer', sets: [], shortDescription: '',
    variables: [v('income', 'multi_line', { label: 'Income' }), v('has_co', 'checkbox', { label: 'Has Co-Borrower' }), v('co_income', 'multi_line', { label: 'Income (Co-Borrower)' })],
    policies: [
      policy('hide co-borrower fields', 'has_co=false', [action('co_income', 'false')]),
      policy('hide self', '', [action('has_co', 'false')]),
    ],
    clientScripts: [{ name: 'get record from url param', type: 'onLoad', variable: '', uiType: '10', appliesTo: 'item', script: "function onLoad() { var gr = new GlideRecord('loan'); gr.query(function (r) { g_form.setValue('has_co', r.has_co); }); }" }],
  };
}

// What a first agent run leaves: the section always shown, the lookup named for a person.
function rebuilt(item) {
  const s = createSession(item, agentStartPlan(item));
  assert.ok(!runTool(s, 'set_visibility', { variable: 'co_income', mode: 'always', reason: 'The lookup cannot run.' }).isError);
  assert.ok(!runTool(s, 'flag_difference', { variables: ['co_income'], script: 'get record from url param', kind: 'server_lookup', what_differs: 'JSM always shows the co-borrower section.', proposal: 'Ask Has Co-Borrower as a tick box.' }).isError);
  return s.plan;
}

const scripted = (turns) => {
  let i = 0;
  const seen = [];
  return {
    name: 'scripted', seen,
    async chat({ messages, tools }) {
      seen.push({ messages: structuredClone(messages), tools: tools.map((t) => t.function.name) });
      const step = turns[i++];
      if (!step || step.text) return { choices: [{ finish_reason: 'end_turn', message: { role: 'assistant', content: step?.text || 'done' } }], usage: { input_tokens: 1 } };
      return { choices: [{ finish_reason: 'tool_use', message: { role: 'assistant', content: '', tool_calls: step.calls.map((c, k) => ({ id: `t${i}_${k}`, type: 'function', function: { name: c[0], arguments: c[1] } })) } }], usage: { input_tokens: 1 } };
    },
  };
};

const TICK_BOX = [
  ['ask_hidden_question', { variable: 'has_co', reason: 'The owner asked for a tick box.' }],
  ['set_visibility', { variable: 'co_income', mode: 'show_when', when: [[{ variable: 'has_co', op: 'in', values: ['true'] }]], reason: 'Shown when ticked.' }],
];

test('a decision puts the hidden question on the form, and the result still waits for the person', async () => {
  const item = incomeItem();
  const plan = rebuilt(item);
  const old = flagId(plan.flags.find((f) => f.kind === 'server_lookup'));
  const model = scripted([
    { calls: TICK_BOX },
    { calls: [['withdraw_flag', { id: old, reason: 'The section no longer always shows.' }],
      ['flag_difference', { variables: ['has_co', 'co_income'], script: 'get record from url param', kind: 'person_decision', what_differs: 'The requester ticks Has Co-Borrower; ServiceNow looked it up.', proposal: 'Accept it.' }]] },
    { text: 'The form now asks Has Co-Borrower.' },
  ]);
  const r = await applyDecision(item, plan, 'Ask Has Co-Borrower as a visible tick box and show the section when it is ticked.', model);
  assert.equal(r.outcome, 'end_turn');
  assert.ok(r.trace.every((t) => t.ok), JSON.stringify(r.trace));
  assert.deepEqual(r.plan.questions.map((q) => q.var), ['income', 'has_co', 'co_income'], 'added where ServiceNow lists it');
  assert.equal(r.parity.status, 'held_for_person');
  assert.ok(!r.plan.flags.some((f) => f.kind === 'always_hidden' || f.kind === 'server_lookup'));
  assert.ok(plan.flags.some((f) => f.kind === 'server_lookup'), 'the plan the owner looked at is untouched');
  // Accepting it by name is what makes it publishable.
  const open = r.parity.losses.map(flagId);
  for (const id of open) assert.ok(acceptLossInPlan(item, r.plan, id, { accountId: 'a', at: 'now' }));
  assert.equal(parityForItem(item, r.plan).status, 'accepted');
});

test('a decision whose difference nobody names is held as unexplained, never passed', async () => {
  const item = incomeItem();
  const plan = rebuilt(item);
  const old = flagId(plan.flags.find((f) => f.kind === 'server_lookup'));
  const r = await applyDecision(item, plan, 'Ask it.', scripted([{ calls: [...TICK_BOX, ['withdraw_flag', { id: old, reason: 'Settled.' }]] }]));
  assert.ok(['differs', 'unproven'].includes(r.parity.status), r.parity.status);
  assert.ok(r.parity.unexplained.length);
});

test('a flag a person accepted, or the translation wrote, cannot be withdrawn', () => {
  const item = incomeItem();
  const s = createSession(item, rebuilt(item));
  const mine = s.plan.flags.find((f) => f.kind === 'server_lookup');
  mine.acceptedBy = { accountId: 'a', at: 'now' };
  assert.match(runDecisionTool(s, 'withdraw_flag', { id: flagId(mine), reason: 'x' }).description, /accepted/);
  const theirs = s.plan.flags.find((f) => f.by !== 'agent');
  assert.match(runDecisionTool(s, 'withdraw_flag', { id: flagId(theirs), reason: 'x' }).description, /translation/);
  assert.match(runDecisionTool(s, 'ask_hidden_question', { variable: 'income', reason: 'x' }).description, /already on the form/);
  assert.match(runDecisionTool(s, 'ask_hidden_question', { variable: 'nope', reason: 'x' }).description, /not a variable/);
});

test('a rebuild never gets the two decision tools', () => {
  const names = (ts) => ts.map((t) => t.function.name);
  assert.equal(TOOLS.length, 5);
  assert.deepEqual(names(DECISION_TOOLS).slice(5), ['ask_hidden_question', 'withdraw_flag']);
  assert.ok(!JSON.stringify(TOOLS).includes('person_decision'));
});

test('the brief shows the form and flags as they are now, with ids, and the decision last', () => {
  const item = incomeItem();
  const plan = rebuilt(item);
  const s = createSession(item, plan);
  const b = decisionBrief(item, plan, paritySummary(s.parity), 'Ask it as a tick box.');
  assert.ok(b.includes('## The JSM form as it is now') && b.includes('## Flags on the item now') && b.includes('## Parity of the form as it is now'));
  assert.ok(!b.includes('literal translation'));
  assert.ok(b.includes(flagId(plan.flags.find((f) => f.kind === 'server_lookup'))));
  assert.match(b, /not on the JSM form\nhas_co\n/);
  assert.ok(b.endsWith('Ask it as a tick box.'));
});

// ServiceNow fills "Has Co-Borrower" in itself. Once requesters answer it, the section that depends on
// it is compared with ServiceNow holding the same answer, not with ServiceNow never having one.
test('what follows from a question the owner chose to ask is compared with the same answer in ServiceNow', async () => {
  const item = incomeItem();
  const plan = rebuilt(item);
  const old = flagId(plan.flags.find((f) => f.kind === 'server_lookup'));
  const flag = { variables: ['has_co'], script: 'get record from url param', kind: 'person_decision', what_differs: 'The requester ticks it; ServiceNow looked it up.', proposal: 'Accept it.' };
  const r = await applyDecision(item, plan, 'Ask Has Co-Borrower.', scripted([{ calls: [...TICK_BOX, ['withdraw_flag', { id: old, reason: 'Settled.' }], ['flag_difference', flag]] }]));
  assert.equal(r.parity.status, 'held_for_person', JSON.stringify(r.parity.unexplained));
  assert.deepEqual(r.parity.diffs.map((d) => d.var), ['has_co'], 'the section itself behaves the same');
  assert.match(firstDifferenceOf(r.parity), /^"Has Co-Borrower": ServiceNow hides it/);
  const row = (t, n) => t.rows.find((x) => x.var === n);
  const ticked = twinState(item, r.plan, { has_co: 'true' });
  assert.deepEqual([row(ticked, 'co_income').snow.shown, row(ticked, 'co_income').jsm.shown], [true, true]);
  assert.equal(row(ticked, 'has_co').snow.held, 'Ticked');
  assert.deepEqual(row(ticked, 'has_co').explained, { decided: true, accepted: false });
  assert.deepEqual([ticked.differ, ticked.open], [1, 0]);
  const not = twinState(item, r.plan, {});
  assert.deepEqual([row(not, 'co_income').snow.shown, row(not, 'co_income').jsm.shown], [false, false]);
});

// A form that shows the section the wrong way round is still caught: holding the answer hides nothing.
test('a section that opens on the wrong answer still differs after a decision', async () => {
  const item = incomeItem();
  const wrong = [TICK_BOX[0], ['set_visibility', { variable: 'co_income', mode: 'hide_when', when: [[{ variable: 'has_co', op: 'in', values: ['true'] }]], reason: 'Wrong on purpose.' }],
    ['flag_difference', { variables: ['has_co'], script: 'get record from url param', kind: 'person_decision', what_differs: 'Asked.', proposal: 'Accept it.' }]];
  const plan = rebuilt(item);
  const old = flagId(plan.flags.find((f) => f.kind === 'server_lookup'));
  const r = await applyDecision(item, plan, 'Ask it.', scripted([{ calls: [...wrong, ['withdraw_flag', { id: old, reason: 'x' }]] }]));
  assert.ok(r.parity.diffs.some((d) => d.var === 'co_income' && d.dim === 'visible'));
  assert.ok(['differs', 'unproven'].includes(r.parity.status), r.parity.status);
  assert.ok(twinState(item, r.plan, { has_co: 'true' }).open >= 1);
});
