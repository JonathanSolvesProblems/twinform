import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summaryParts } from '../src/frontend/summary.js';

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
