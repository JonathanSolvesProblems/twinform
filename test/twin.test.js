// The twin view shows what the parity check compares, one set of answers at a time.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_CATALOG } from '../src/sample/catalog.js';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { agentStartPlan } from '../src/agent/rebuild.js';
import { createSession, runTool } from '../src/agent/tools.js';
import { parityForItem } from '../src/core/parity/run.js';
import { scenariosFor } from '../src/core/parity/scenarios.js';
import { twinState, controlsOf, simplestScenario, firstDifferentAnswers } from '../src/core/parity/twin.js';

const item = (n) => SAMPLE_CATALOG.items.find((i) => i.name === n);
const row = (t, v) => t.rows.find((r) => r.var === v);

function rebuiltLaptop() {
  const it = item('Developer Laptop');
  const s = createSession(it, agentStartPlan(it));
  const r = runTool(s, 'set_visibility', { variable: 'docking_station', mode: 'hide_when', when: [[{ variable: 'operating_system', op: 'in', values: ['linux'] }]], source: 'Linux ships without a dock', reason: 'The script hides the dock for Linux.' });
  assert.ok(!r.isError);
  return s.plan;
}

test('Linux on the literal copy: ServiceNow hides the dock, the JSM form still shows it', () => {
  const it = item('Developer Laptop');
  const t = twinState(it, baselinePlan(it), { operating_system: 'linux' });
  assert.equal(row(t, 'docking_station').snow.shown, false);
  assert.equal(row(t, 'docking_station').jsm.shown, true);
  assert.deepEqual(row(t, 'docking_station').differs, ['visible']);
  assert.equal(row(t, 'operating_system').snow.value, 'Linux');
  assert.equal(t.differ, 1);
});

test('Linux on the rebuilt form: both hide it and nothing differs', () => {
  const t = twinState(item('Developer Laptop'), rebuiltLaptop(), { operating_system: 'linux' });
  assert.equal(row(t, 'docking_station').jsm.shown, false);
  assert.equal(t.differ, 0);
});

test('the view opens on the fewest answers that show a difference', () => {
  const it = item('Developer Laptop');
  assert.deepEqual(firstDifferentAnswers(it, baselinePlan(it)), { operating_system: 'linux' });
  assert.deepEqual(firstDifferentAnswers(it, rebuiltLaptop()), {});
  assert.deepEqual(firstDifferentAnswers(item('VPN Access'), baselinePlan(item('VPN Access'))), {});
});

test('a difference is explained by the answers it needs and no others, with the same values', () => {
  const it = item('Developer Laptop');
  const plan = baselinePlan(it);
  const d = parityForItem(it, plan).diffs.find((x) => x.var === 'docking_station' && x.dim === 'visible');
  assert.ok(Object.keys(d.example.scenario).length > 1);
  assert.deepEqual(simplestScenario(it, plan, d), { scenario: { operating_system: 'linux' }, snow: d.example.snow, jsm: d.example.jsm });
});

test('the view agrees with the parity check on every scenario of every sample item', () => {
  for (const it of SAMPLE_CATALOG.items) {
    const plan = baselinePlan(it);
    const inPlay = new Set(parityForItem(it, plan).diffs.filter((d) => d.dim === 'visible').map((d) => d.var));
    const inView = new Set();
    for (const sc of scenariosFor(it).scenarios) for (const r of twinState(it, plan, sc.values).rows) if (r.differs.includes('visible')) inView.add(r.var);
    assert.deepEqual([...inView].sort(), [...inPlay].sort(), it.name);
  }
});

test('a multi-row table asked as text is shown as not compared, never as the same', () => {
  const it = item('New Starter Kit');
  const t = twinState(it, baselinePlan(it), {});
  assert.ok(t.rows.some((r) => r.rowsNotCompared && r.snow.table));
});

test('the answers offered are the form’s own words', () => {
  const os = controlsOf(item('Developer Laptop')).find((c) => c.var === 'operating_system');
  assert.deepEqual(os.options.map((o) => o.label), ['macOS', 'Windows', 'Linux', '(left empty)']);
});

test('a table a policy hides is shown as hidden, and the person who accepts the item is told', () => {
  const it = structuredClone(item('New Starter Kit'));
  it.policies.push({ sysId: 'p-kit', name: 'no kit', order: 900, onLoad: true, reverseIfFalse: false, runScripts: false, condition: null, actions: [{ sysId: 'a-kit', policy: 'p-kit', variable: 'kit_items', order: 1, visible: 'false', mandatory: 'ignore', readOnly: 'ignore', cleared: false }] });
  const plan = baselinePlan(item('New Starter Kit'));
  const t = row(twinState(it, plan, {}), 'kit_items');
  assert.deepEqual([t.snow.shown, t.jsm.shown, t.differs], [false, true, ['visible']]);
  const r = parityForItem(it, plan);
  assert.deepEqual(r.tablesShownDifferently.map((x) => [x.var, x.snow, x.jsm, x.scenarios]), [['kit_items', false, true, r.scenarios]]);
  assert.ok(r.losses.some((l) => l.kind === 'multi_row_set'), 'a form with a table always waits for a person');
  assert.deepEqual(parityForItem(item('New Starter Kit'), plan).tablesShownDifferently, []);
});
