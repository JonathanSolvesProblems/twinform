// The JSM customer portal does not apply "hide" conditions (seen live, 7 Dec 2026), so every hide
// is written as a show of its negation, and the stand-in ignores any hide it is given (J6).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFormDesign, showOf } from '../src/core/jsm/forms.js';
import { createJsmForm } from '../src/core/sim/jsm.js';

const plan = (cond) => ({
  questions: [
    { var: 'os', label: 'OS', type: 'cd', choices: [{ value: 'mac', label: 'macOS' }, { value: 'linux', label: 'Linux' }] },
    { var: 'n', label: 'N', type: 'ts' },
    { var: 'dock', label: 'Dock', type: 'cm', checkbox: true, choices: [{ value: 'true', label: 'Dock' }], cond: 'c1' },
  ],
  conditions: { c1: cond },
});

const visibleFor = (p, answers) => {
  const { design, map } = buildFormDesign(p);
  const f = createJsmForm({ design, map });
  for (const [k, v] of Object.entries(answers)) f.fill(k, v);
  return f.observe().dock.visible;
};

test('a hide condition is written as a show condition, and the form behaves as the hide meant', () => {
  const p = plan({ t: 'hide', dnf: [[{ var: 'os', op: 'in', values: ['linux'] }]] });
  const { design, problems } = buildFormDesign(p);
  assert.deepEqual(problems, []);
  assert.ok(Object.values(design.conditions).every((c) => c.o.t === 'sh'), 'no hide condition is published');
  assert.equal(visibleFor(p, { os: 'linux' }), false);
  assert.equal(visibleFor(p, { os: 'mac' }), true);
  assert.equal(visibleFor(p, {}), true, 'no answer: shown, as before it was hidden');
});

test('the negation of an OR of ANDs is multiplied back out, and a number compare keeps "or empty"', () => {
  const c = showOf({ t: 'hide', dnf: [[{ var: 'os', op: 'in', values: ['linux'] }, { var: 'n', op: 'gt', values: ['5'] }], [{ var: 'n', op: 'eq', values: ['0'] }]] });
  // not((linux and n>5) or n=0) = (not linux or n<=5 or n empty) and n!=0
  assert.equal(c.t, 'sh');
  assert.deepEqual(c.dnf.map((g) => g.map((x) => `${x.var} ${x.op}`)), [['os notin', 'n neq'], ['n lte', 'n neq'], ['n empty', 'n neq']]);
  const p = plan({ t: 'hide', dnf: [[{ var: 'os', op: 'in', values: ['linux'] }, { var: 'n', op: 'gt', values: ['5'] }], [{ var: 'n', op: 'eq', values: ['0'] }]] });
  assert.equal(visibleFor(p, { os: 'linux', n: '9' }), false);
  assert.equal(visibleFor(p, { os: 'linux', n: '3' }), true);
  assert.equal(visibleFor(p, { os: 'linux' }), true);
  assert.equal(visibleFor(p, { os: 'mac', n: '0' }), false);
});

test('a show condition is left as it is', () => {
  const c = { t: 'sh', dnf: [[{ var: 'os', op: 'in', values: ['linux'] }]] };
  assert.equal(showOf(c), c);
});

test('a hide that grows too large to write as a show is a problem, so the item cannot be published', () => {
  const dnf = Array.from({ length: 4 }, () => [1, 2, 3].map((k) => ({ var: 'n', op: 'eq', values: [String(k)] })));
  assert.match(showOf({ t: 'hide', dnf }).error, /does not apply hide conditions/);
  assert.equal(buildFormDesign(plan({ t: 'hide', dnf })).problems.length, 1);
});

test('the stand-in does not apply a hide condition it is given (J6)', () => {
  const { design, map } = buildFormDesign(plan({ t: 'sh', dnf: [[{ var: 'os', op: 'in', values: ['linux'] }]] }));
  for (const c of Object.values(design.conditions)) c.o.t = 'hide';
  const f = createJsmForm({ design, map });
  f.fill('os', 'linux');
  assert.equal(f.observe().dock.visible, true);
});
