// The ablation: the agent's own starting plan and its own five tools, driven by fixed rules
// instead of Forge LLM. After every change it sees what the model sees (the parity result),
// and it may try far more changes than the model ever does: for the differences it is shown,
// every single-check condition on every other question, every required flag, every value
// ServiceNow showed. It keeps a change only when parity improves. What it cannot do is read a
// client script and understand what it is for.
//
// So the gap between this and the agent is what the model alone added, with the tools held
// equal (rule: an ablation that removes the model keeps every tool the model had).

import { agentStartPlan } from '../../agent/rebuild.js';
import { createSession, runTool } from '../../agent/tools.js';
import { parityForItem } from '../parity/run.js';
import { CHOICE_TYPES } from '../jsm/forms.js';

const MAX_VALUES = 12;

// Lower is better: a difference that blocks publishing weighs more than one that only shows
// while typing (value_live: the request still ends up the same), and a form JSM cannot build
// weighs most.
export function scoreOf(r) {
  let s = (r.publishProblems?.length || 0) * 1e6;
  for (const d of r.diffs) s += d.dim === 'value_live' ? d.scenarios : 1000 * d.scenarios;
  return s;
}

function trialOf(session) {
  const t = { ...session, plan: structuredClone(session.plan), decisions: [], removed: new Map(session.removed) };
  t.rerun = () => { t.parity = parityForItem(t.item, t.plan); return t.parity; };
  return t;
}

// The scripts and script-running policies that mention a variable by name: the only source
// attribution a rule can make without reading what the script means.
function scriptsMentioning(item, variable) {
  const re = new RegExp(`['"]${variable.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`);
  const hits = [
    ...item.clientScripts.filter((c) => c.variable === variable || re.test(c.script || '')).map((c) => c.name),
    ...item.policies.filter((p) => p.runScripts && (re.test(p.scriptTrue || '') || re.test(p.scriptFalse || ''))).map((p) => `policy:${p.name}`),
  ];
  return [...new Set(hits)];
}

const literal = (x) => `'${String(x).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

export function candidatesFor(session, d) {
  const { plan, item } = session;
  const v = d.var;
  const q = plan.questions.find((x) => x.var === v);
  const sources = scriptsMentioning(item, v);
  const source = sources.length === 1 ? sources[0] : undefined;
  const reason = 'Rule-based repair (ablation, no model).';
  const out = [];
  const others = plan.questions.filter((x) => x.var !== v);
  if (d.dim === 'visible' && q) {
    out.push({ tool: 'set_visibility', input: { variable: v, mode: 'always', source, reason } });
    for (const o of others) {
      const checks = [{ variable: o.var, op: 'notempty', values: [] }];
      if (CHOICE_TYPES.has(o.type)) for (const c of (o.choices || []).slice(0, MAX_VALUES)) checks.push({ variable: o.var, op: 'in', values: [c.value] });
      for (const c of checks) {
        out.push({ tool: 'set_visibility', input: { variable: v, mode: 'show_when', when: [[c]], source, reason } });
        out.push({ tool: 'set_visibility', input: { variable: v, mode: 'hide_when', when: [[c]], source, reason } });
      }
    }
    if (d.example.snow === false) out.push({ tool: 'set_question', input: { variable: v, remove: true, source, reason } });
  }
  if (d.dim === 'mandatory' && q) out.push({ tool: 'set_question', input: { variable: v, required: !q.required, source, reason } });
  if ((d.dim === 'value_submitted' || d.dim === 'value_live') && q) {
    const want = d.example.snow;
    if (want != null && typeof want !== 'object') {
      out.push({ tool: 'set_question', input: { variable: v, default_value: String(want), source, reason } });
      const ruleSource = source || sources[0];
      if (ruleSource) {
        out.push({ tool: 'add_rule', input: { name: `set ${v}`, source: ruleSource, set: [{ variable: v, expression: literal(want), only_if_empty: false }], reason } });
        // The same constant, only in the scenario family where ServiceNow showed it.
        for (const [k, val] of Object.entries(d.example.scenario || {})) {
          if (k === v || !plan.questions.some((x) => x.var === k)) continue;
          const o = plan.questions.find((x) => x.var === k);
          const check = val === '' ? { variable: k, op: 'empty', values: [] } : CHOICE_TYPES.has(o.type) ? { variable: k, op: 'in', values: [String(val)] } : { variable: k, op: 'eq', values: [String(val)] };
          out.push({ tool: 'add_rule', input: { name: `set ${v} when ${k}`, source: ruleSource, when: [[check]], set: [{ variable: v, expression: literal(want), only_if_empty: false }], reason } });
        }
      }
    }
  }
  return out;
}

const SERVER = /GlideAjax|GlideRecord|getReference|g_scratchpad/;

export function repairItem(item, { maxSteps = 40, diffsPerStep = 8, log = () => {} } = {}) {
  const t0 = Date.now();
  const plan = agentStartPlan(item);
  plan.by = 'rules';
  const session = createSession(item, plan);
  const start = session.parity;
  let tried = 0;
  let kept = 0;
  for (let step = 0; step < maxSteps && session.parity.diffs.length; step++) {
    const current = scoreOf(session.parity);
    let best = null;
    let bestScore = current;
    for (const d of session.parity.diffs.slice(0, diffsPerStep)) {
      for (const c of candidatesFor(session, d)) {
        const t = trialOf(session);
        const res = runTool(t, c.tool, c.input);
        tried++;
        if (res.isError) continue;
        const s = scoreOf(t.parity);
        if (s < bestScore) { bestScore = s; best = c; }
      }
    }
    if (!best) break;
    runTool(session, best.tool, best.input);
    kept++;
    log(`  step ${step + 1}: ${best.tool} ${best.input.variable || best.input.name} -> ${session.parity.status} (score ${current} -> ${bestScore})`);
  }
  // What is left gets flagged, by pattern: a script that calls the server, or a difference
  // the search could not remove. A flag holds the item for a person; it never publishes it.
  const r = session.parity;
  const flaggedScripts = new Set();
  for (const u of r.unproven) {
    const name = String(u.in || '').replace(/^script:/, '');
    const cs = item.clientScripts.find((c) => c.name === name);
    if (!cs || flaggedScripts.has(name)) continue;
    flaggedScripts.add(name);
    runTool(session, 'flag_difference', {
      variables: cs.variable ? [cs.variable] : [], script: name, kind: SERVER.test(cs.script || '') ? 'server_lookup' : 'other',
      what_differs: `Client script "${name}" could not be reproduced on the JSM form.`, proposal: 'A person reviews the script.',
    });
  }
  const left = [...new Set(session.parity.diffs.map((d) => d.var))].filter((v) => item.variables.some((x) => x.name === v));
  if (left.length) {
    runTool(session, 'flag_difference', {
      variables: left, kind: 'other', what_differs: `These fields behave differently on the JSM form: ${left.join(', ')}.`, proposal: 'A person reviews them.',
    });
  }
  const final = session.rerun();
  return { plan: session.plan, parity: final, start, decisions: session.decisions, tried, kept, ms: Date.now() - t0 };
}
