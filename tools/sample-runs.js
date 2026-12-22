// The agent's recorded runs on the sample forms, as steps that can be played again: what Claude chose,
// in the tools' own inputs, with the time each choice took and the status after it. The public page
// (tools/build-try.js) replays them, so a visitor sees a real run without starting one.
//
//   node tools/sample-runs.js <file>     writes results/sample-runs.json from the item pages' data of the
//                                        app (what its "item" call returned), read on the test site
//
// The app stores the form a run ended with, each decision and its time, not the tools' raw inputs. So the
// inputs are put back together from those, and a run is kept only when playing them again gives exactly
// the form the app stored, with the same status after every step.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { SAMPLE_CATALOG } from '../src/sample/catalog.js';
import { agentStartPlan } from '../src/agent/rebuild.js';
import { createSession } from '../src/agent/tools.js';
import { runDecisionTool } from '../src/agent/decision.js';

export const FILE = 'results/sample-runs.json';

// Plays a run's steps with the agent's own tools. Returns the form as it was before the first step and
// after each one, with the status each time.
export function replay(item, run) {
  const session = createSession(item, agentStartPlan(item));
  const states = [{ plan: structuredClone(session.plan), status: session.parity.status }];
  for (const step of run.steps) {
    const r = runDecisionTool(session, step.tool, step.input);
    if (r.isError) throw new Error(`${run.item}: ${step.tool} refused: ${r.description}`);
    states.push({ plan: structuredClone(session.plan), status: session.parity.status });
  }
  return states;
}

const checksOf = (dnf) => dnf.map((g) => g.map((c) => ({ variable: c.var, op: c.op, values: c.values })));

function stepsOf(result) {
  const flags = (result.plan.flags || []).filter((f) => f.by === 'agent');
  const ran = result.trace.filter((t) => t.tool && t.tool !== 'inspect_parity');
  if (ran.some((t) => !t.ok) || ran.length !== result.decisions.length) throw new Error('a call failed or is missing, so the steps cannot be put back together');
  return result.decisions.map((d, i) => {
    const variable = d.variables[0];
    const q = result.plan.questions.find((x) => x.var === variable);
    const said = { ...(d.source ? { source: d.source } : {}), ...(d.reason ? { reason: d.reason } : {}) };
    let input;
    if (d.tool === 'set_visibility') input = { variable, mode: d.mode, ...(d.mode === 'always' ? {} : { when: checksOf(result.plan.conditions[q.cond].dnf) }), ...said };
    else if (d.tool === 'set_question') input = { variable, ...Object.fromEntries(['required', 'default_value', 'remove'].filter((k) => d[k] !== undefined).map((k) => [k, d[k]])), ...said };
    else if (d.tool === 'add_rule') {
      const rule = result.plan.rules.find((r) => r.name === d.rule);
      input = { name: rule.name, source: rule.source, ...(rule.when.length ? { when: checksOf(rule.when) } : {}), set: rule.set.map((x) => ({ variable: x.var, expression: x.expr, only_if_empty: x.onlyIfEmpty })), reason: rule.reason };
    } else if (d.tool === 'flag_difference') {
      const at = flags.findIndex((f) => f.kind === d.flag && (f.script || '') === (d.script || '') && String(f.variables) === String(d.variables));
      const [f] = flags.splice(at, 1);
      input = { variables: f.variables, ...(f.script ? { script: f.script } : {}), kind: f.kind, what_differs: f.detail, proposal: f.proposal };
    } else throw new Error(`no way to put back a ${d.tool} call`);
    return { turn: ran[i].turn, ms: ran[i].ms, tool: d.tool, status: ran[i].status, input };
  });
}

// What decides how a form behaves and what waits on it.
const formOf = (plan) => {
  const used = new Set(plan.questions.map((q) => q.cond).filter(Boolean));
  return JSON.stringify({ questions: plan.questions, conditions: Object.fromEntries(Object.entries(plan.conditions).filter(([k]) => used.has(k)).sort()), rules: plan.rules || [], flags: plan.flags.map(({ acceptedBy, reopened, ...f }) => f), carried: plan.carried || [] });
};

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const pages = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  const runs = [];
  for (const item of SAMPLE_CATALOG.items) {
    const result = pages[item.name]?.result;
    if (!result || result.by !== 'agent') { console.log(`${item.name}: no agent run`); continue; }
    const ask = result.asks?.[0]?.text;
    const run = { item: item.name, model: result.model, at: result.decisions[0].at.slice(0, 10), ms: result.ms, ...(ask ? { ask } : {}), steps: stepsOf(result), summary: result.summary };
    const states = replay(item, run);
    if (formOf(states.at(-1).plan) !== formOf(result.plan)) throw new Error(`${item.name}: the replay does not give the form the app stored`);
    run.steps.forEach((s, i) => { if (states[i + 1].status !== s.status) throw new Error(`${item.name}: after step ${i + 1} the replay says ${states[i + 1].status}, the app said ${s.status}`); });
    runs.push(run);
    console.log(`${item.name}: ${run.steps.length} steps, ${(run.ms / 1000).toFixed(1)} s, ends ${states.at(-1).status}; the replay gives the stored form`);
  }
  writeFileSync(FILE, `${JSON.stringify({ what: 'Recorded runs of the agent (Claude on Forge LLM, inside the app) on the sample forms, as steps that play again to exactly the form the app stored', source: 'the item pages of the app on the test site', readAt: new Date().toISOString().slice(0, 10), runs }, null, 1)}\n`);
  console.log(`wrote ${FILE}`);
}
