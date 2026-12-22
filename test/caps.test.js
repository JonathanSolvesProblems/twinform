import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthCap, agentOff, jobDecision, RUNS_PER_MONTH, heldBackMessage } from '../src/forge/app.js';

// Agent runs are paid by the developer on every site that installs the app. These pin the
// levers that bound that spend.
test('the monthly cap is the default unless the developer sets a sane one', () => {
  assert.equal(monthCap({}), RUNS_PER_MONTH);
  assert.equal(monthCap({ TWINFORM_RUNS_PER_MONTH: '60' }), 60);
  for (const bad of ['0', '-5', '1000', 'lots', '2.5']) assert.equal(monthCap({ TWINFORM_RUNS_PER_MONTH: bad }), RUNS_PER_MONTH, bad);
});

test('the off switch turns agent runs off only when set to off', () => {
  assert.equal(agentOff({}), false);
  assert.equal(agentOff({ TWINFORM_AGENT: 'off' }), true);
  assert.equal(agentOff({ TWINFORM_AGENT: 'OFF' }), true);
  assert.equal(agentOff({ TWINFORM_AGENT: 'on' }), false);
});

test('a queue event delivered again after a timeout does not start a second run', () => {
  assert.equal(jobDecision({ state: 'queued', token: 't1' }, 't1'), 'run');
  assert.equal(jobDecision({ state: 'running', token: 't1' }, 't1'), 'retried');
  assert.equal(jobDecision({ state: 'queued', token: 't2' }, 't1'), 'superseded');
  assert.equal(jobDecision(null, 't1'), 'run');
});

test('the refusal does not say "does not behave the same" when only a decision is waiting', () => {
  const why = 'restricted_area is not on the JSM form.';
  const waiting = heldBackMessage('Building Access Badge', { status: 'same_except_flagged', diffs: [], losses: [{ detail: why }] }, why);
  assert.equal(waiting, 'Held back: "Building Access Badge" behaves the same in every scenario, but one decision waits for a person. restricted_area is not on the JSM form.');
  const two = heldBackMessage('X', { status: 'same_except_flagged', diffs: [], losses: [{}, {}] }, 'a');
  assert.match(two, /but 2 decisions wait for a person\. a\.$/);
  const held = heldBackMessage('Income', { status: 'held_for_person', diffs: [{}], losses: [{}, {}] }, '"Has Co-Borrower": ServiceNow hides it, JSM would show it, when the form opens');
  assert.match(held, /^Held back: every difference in "Income" is explained, but 2 decisions wait for a person\. "Has Co-Borrower"/);
  const differs = heldBackMessage('Order Your Plants', { status: 'differs', diffs: [{}], losses: [] }, 'pot_size: ServiceNow hides it, JSM would show it, when the form opens');
  assert.match(differs, /^Held back: "Order Your Plants" does not behave the same yet\. pot_size/);
  assert.ok(waiting.startsWith('Held back'), 'the page shows a refusal as "Not published" only when it starts with "Held back"');
});
