// The agent loop and tools, driven by a scripted stand-in for the model (no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rebuildItem } from '../src/agent/rebuild.js';
import { parseQuery } from '../src/core/snow/query.js';

const v = (name, type, extra = {}) => ({
  sysId: `id_${name}`, name, label: name, type, order: 0, active: true, mandatory: false, readOnly: false, hidden: false,
  defaultValue: '', includeNone: false, doNotSelectFirst: false, choices: [], variableSet: '', helpText: '', tooltip: '', ...extra,
});

function loanItem() {
  const item = {
    sysId: 'loan', name: 'Loan', table: 'sc_cat_item', sets: [], policies: [],
    variables: [v('property_value', 'single_line'), v('down_payment', 'single_line'), v('loan_amount', 'single_line'), v('notes', 'multi_line')],
    clientScripts: [{
      name: 'onChange Down Payment', type: 'onChange', variable: 'down_payment', uiType: '10', appliesTo: 'item',
      script: "function onChange(control, oldValue, newValue, isLoading) { if (isLoading) return; var a = g_form.getValue('property_value') - newValue; if (a < 0) a = ''; else a = '' + a; g_form.setValue('loan_amount', a); }",
    }],
  };
  item.policies = item.policies.map((p) => ({ ...p, condition: parseQuery(p.rawCondition) }));
  return item;
}

function scripted(turns) {
  let i = 0;
  const calls = [];
  return {
    name: 'scripted',
    calls,
    async chat({ messages, tools }) {
      calls.push({ messages: messages.length, tools: tools.map((t) => t.function.name) });
      const step = turns[i++];
      if (!step) return { choices: [{ finish_reason: 'end_turn', message: { role: 'assistant', content: 'done' } }], usage: {} };
      if (step.text) return { choices: [{ finish_reason: 'end_turn', message: { role: 'assistant', content: step.text } }], usage: { input_tokens: 10, output_tokens: 5 } };
      return {
        choices: [{ finish_reason: 'tool_use', message: { role: 'assistant', content: '', tool_calls: step.calls.map((c, k) => ({ id: `t${i}_${k}`, type: 'function', index: k, function: { name: c[0], arguments: c[1] } })) } }],
        usage: { input_tokens: 100, output_tokens: 20 },
      };
    },
  };
}

test('the literal translation of a computing script differs; the agent carries it over as a rule', async () => {
  const model = scripted([
    { calls: [['inspect_parity', { variable: 'loan_amount' }]] },
    // First attempt runs on every request, but the script only fires once a down payment is typed.
    { calls: [['add_rule', { name: 'loan amount', source: 'onChange Down Payment', set: [{ variable: 'loan_amount', expression: "if(property_value - down_payment < 0, '', '' + (property_value - down_payment))" }], reason: 'The script computes it.' }]] },
    { calls: [['add_rule', { name: 'loan amount', source: 'onChange Down Payment', when: [[{ variable: 'down_payment', op: 'notempty', values: [] }]], set: [{ variable: 'loan_amount', expression: "if(property_value - down_payment < 0, '', '' + (property_value - down_payment))" }], reason: 'Only once a down payment is entered, like the onChange script.' }]] },
    { text: 'Loan amount is now computed when the request is created.' },
  ]);
  const r = await rebuildItem(loanItem(), model);
  assert.equal(r.outcome, 'end_turn');
  assert.equal(r.trace.length, 3);
  assert.ok(r.trace.every((t) => t.ok));
  assert.equal(r.trace[1].status, 'differs', 'parity catches the rule that fires on an untouched form');
  assert.equal(r.parity.status, 'same_on_submit', JSON.stringify(r.parity.diffs.slice(0, 3)));
  assert.equal(r.decisions[0].rule, 'loan amount');
  assert.equal(r.summary, 'Loan amount is now computed when the request is created.');
});

test('a bad tool call comes back as a structured validation error and the loop goes on', async () => {
  const model = scripted([
    { calls: [['set_visibility', { variable: 'notes', mode: 'show_when', when: [[{ variable: 'nope', op: 'in', values: ['x'] }]], reason: 'r' }]] },
    { calls: [['add_rule', { name: 'x', source: 'not a script', set: [{ variable: 'loan_amount', expression: '1' }], reason: 'r' }]] },
    { text: 'Stopping.' },
  ]);
  const r = await rebuildItem(loanItem(), model);
  assert.deepEqual(r.trace.map((t) => t.ok), [false, false]);
  assert.equal(r.parity.status, 'differs');
  assert.ok(r.parity.losses.some((l) => l.kind === 'client_script'), 'an unported script stays a loss');
});

test('a refused set_question leaves the form as it was', async () => {
  const withInsured = () => { const item = loanItem(); item.variables.push(v('insured', 'yes_no')); return item; };
  const untouched = (await rebuildItem(withInsured(), scripted([{ text: 'Nothing to do.' }]))).plan.questions;
  const model = scripted([
    // A bad default must not let the removal or the required change through before it is refused.
    { calls: [['set_question', { variable: 'insured', remove: true, default_value: 'Maybe', reason: 'r' }]] },
    { calls: [['set_question', { variable: 'insured', required: true, default_value: 'Maybe', reason: 'r' }]] },
    { text: 'Stopping.' },
  ]);
  const r = await rebuildItem(withInsured(), model);
  assert.deepEqual(r.trace.map((t) => t.ok), [false, false]);
  assert.deepEqual(r.plan.questions, untouched);
  assert.equal(r.decisions.length, 0);
});

test('a flagged script is held for a person, not published', async () => {
  const model = scripted([
    { calls: [['flag_difference', { variables: ['loan_amount'], script: 'onChange Down Payment', kind: 'value_after_submit', what_differs: 'Loan amount is not computed.', proposal: 'Owner decides.' }]] },
    { text: 'Held.' },
  ]);
  const r = await rebuildItem(loanItem(), model);
  assert.equal(r.parity.status, 'held_for_person');
});

test('max_tokens is recorded as not done', async () => {
  const model = { name: 'cut', async chat() { return { choices: [{ finish_reason: 'max_tokens', message: { role: 'assistant', content: 'Half a sen' } }], usage: {} }; } };
  const r = await rebuildItem(loanItem(), model);
  assert.equal(r.outcome, 'max_tokens');
});
