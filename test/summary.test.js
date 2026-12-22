import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summaryParts, kindWords, unexplainedWords } from '../src/frontend/summary.js';
import { LOSS_KINDS, CANNOT_ANSWER, DECIDED } from '../src/core/parity/run.js';

// The admin page shows the agent's closing summary; markdown the model wrote anyway must not
// reach a person as raw asterisks and dashes (seen on Order Your Plants, 7 Dec 2026).
test('an inline markdown bullet list becomes paragraphs with bold labels', () => {
  const text = 'Three things are held for you: - **Plant list:** please tell us where it can be read. - **Division:** a pick list in ServiceNow. - **"Autopopulate Divisions" script:** not needed.';
  const parts = summaryParts(text);
  assert.equal(parts.length, 4);
  assert.deepEqual(parts[0], [{ text: 'Three things are held for you:' }]);
  assert.deepEqual(parts[1], [{ text: 'Plant list:', bold: true }, { text: ' please tell us where it can be read.' }]);
  assert.deepEqual(parts[3][0], { text: '"Autopopulate Divisions" script:', bold: true });
  assert.ok(parts.flat().every((s) => !s.text.includes('**')));
});

test('plain sentences stay one paragraph, untouched', () => {
  const text = 'The form now behaves the same in all 37 cases. Nothing is held for you.';
  assert.deepEqual(summaryParts(text), [[{ text }]]);
});

test('line bullets and an unmatched asterisk pair are cleaned', () => {
  assert.deepEqual(summaryParts('Held:\n- one\n* two **'), [[{ text: 'Held:' }], [{ text: 'one' }], [{ text: 'two ' }]]);
  assert.deepEqual(summaryParts(''), []);
});

test('what is not explained yet, and each kind of difference, is said without the code\'s own names', () => {
  const diffs = [{ var: 'unit_price', label: 'Unit price', dim: 'value_live' }];
  assert.deepEqual(unexplainedWords(['unit_price (value_live)', '(form) (submit)', 'unproven: GlideRecord in script:Get the price', 'unproven: default value in owner', 'unit_price (value_live)'], diffs), [
    '"Unit price": its answer while the form is filled in',
    'whether the form can be sent',
    'the script "Get the price" uses something Twinform cannot run (GlideRecord)',
    '"owner" depends on something Twinform cannot run (default value)',
  ]);
  assert.equal(kindWords('multi_row_set'), 'table asked as text');
  // Every kind the check or the agent can write has words of its own.
  for (const k of [...LOSS_KINDS, CANNOT_ANSWER, DECIDED]) assert.ok(!/_/.test(kindWords(k)) && kindWords(k) !== k.replace(/_/g, ' '), k);
});
