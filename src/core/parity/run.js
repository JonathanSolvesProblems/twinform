// Parity: play the same requester through the ServiceNow form and the rebuilt JSM form,
// then compare what each shows, requires and submits.
//
// Per scenario the outcome is one of:
//   same            every variable is shown, required and valued the same, before and after submit
//   same_on_submit  the submitted request is the same, but a value appears only after
//                   submission in JSM (a creation-time rule) where ServiceNow showed it live
//   differs         something a requester sees or submits is different
//   unproven        the ServiceNow side called something the stand-in cannot run (a server
//                   call, the page), so only the live check can decide
//
// An item is "same" only when every scenario is same (or same_on_submit, counted apart),
// and nothing the scenarios cannot measure was lost on the way: a flag of a LOSS_KINDS kind
// (a table turned into text, a read-only field made editable, a script not carried over)
// holds the item at "same_except_flagged" until a person accepts it by name.

// Flags for behaviour the scenarios do not compare, so parity alone cannot clear them.
export const LOSS_KINDS = new Set([
  'multi_row_set', 'read_only', 'masked', 'reference', 'table_choices', 'unsupported_type',
  'client_script', 'policy_script', 'always_hidden',
]);
// Flags whose loss the scenarios cannot see at all; no converter change can clear them.
export const STRUCTURAL_KINDS = new Set(['multi_row_set', 'masked', 'reference', 'table_choices', 'unsupported_type', 'always_hidden']);

const PORTAL = new Set(['1', '10']);
const emptyPolicyScript = (s) => !s || !s.replace(/function onCondition\(\)\s*\{\s*\}/, '').trim();

// What a person still has to look at: every loss flag, the agent's own flags, and every
// script that was neither carried over as a rule nor named in a flag.
export function lossesOf(item, plan) {
  const flags = plan.flags || [];
  const losses = flags.filter((f) => LOSS_KINDS.has(f.kind) || f.by === 'agent');
  const ported = new Set((plan.rules || []).map((r) => r.source));
  const named = new Set(flags.filter((f) => f.script).map((f) => f.script));
  for (const cs of item.clientScripts.filter((x) => PORTAL.has(String(x.uiType)))) {
    if (!ported.has(cs.name) && !named.has(cs.name)) losses.push({ kind: 'client_script', script: cs.name, variables: cs.variable ? [cs.variable] : [], detail: `${cs.type} client script "${cs.name}" was not carried over.` });
  }
  for (const p of item.policies.filter((x) => x.runScripts && (!emptyPolicyScript(x.scriptTrue) || !emptyPolicyScript(x.scriptFalse)))) {
    const key = `policy:${p.name}`;
    if (!ported.has(key) && !named.has(key)) losses.push({ kind: 'policy_script', script: key, variables: [], detail: `Policy "${p.name}" runs a script that was not carried over.` });
  }
  return losses.filter((f) => !f.acceptedBy);
}

// Item status from the scenario counts and the losses. "held_for_person" means every
// difference is named in a flag a person must accept before the item can be published.
export function statusOf(item, plan, counts, diffs, unproven, problems) {
  if (problems && problems.length) return { status: 'differs', losses: lossesOf(item, plan), unexplained: problems.map((p) => p.error) };
  let parity = 'same';
  if (counts.differs) parity = 'differs';
  else if (counts.unproven) parity = 'unproven';
  else if (counts.same_on_submit) parity = 'same_on_submit';
  const losses = lossesOf(item, plan);
  if (parity === 'same' || parity === 'same_on_submit') return { status: losses.length ? 'same_except_flagged' : parity, losses, unexplained: [] };
  const coveredVars = new Set(losses.flatMap((f) => f.variables || []));
  const coveredScripts = new Set(losses.filter((f) => f.script).map((f) => f.script));
  const unexplained = [
    ...new Set(diffs.filter((d) => !coveredVars.has(d.var)).map((d) => `${d.var} (${d.dim})`)),
    ...unproven.filter((u) => !coveredScripts.has(String(u.in).replace(/^script:/, '')) && !coveredVars.has(u.in)).map((u) => `unproven: ${u.what} in ${u.in}`),
  ];
  return { status: unexplained.length ? parity : 'held_for_person', losses, unexplained };
}

import { createSnowForm } from '../sim/snow.js';
import { createJsmForm } from '../sim/jsm.js';
import { buildFormDesign } from '../jsm/forms.js';
import { INPUT_TYPES } from '../snow/catalog.js';
import { scenariosFor, fillerFor } from './scenarios.js';

const norm = (v, isCheckbox) => (isCheckbox && (v === 'false' || v === '') ? '' : v ?? '');

function play(form, item, scenario, inputs) {
  const filled = {};
  for (const v of inputs) {
    if (Object.prototype.hasOwnProperty.call(scenario.values, v.name)) filled[v.name] = form.fill(v.name, scenario.values[v.name]);
  }
  for (let pass = 0; pass < 3; pass++) {
    const obs = form.observe();
    let changed = false;
    for (const v of inputs) {
      const o = obs[v.name];
      if (!o || !o.mandatory) continue;
      if (Object.prototype.hasOwnProperty.call(scenario.values, v.name)) continue;
      if (o.value === '' || (v.type === 'checkbox' && o.value === 'false')) {
        if (form.fill(v.name, fillerFor(v))) changed = true;
      }
    }
    if (!changed) break;
  }
  const observed = form.observe();
  const submitted = form.submit();
  return { observed, submitted, filled };
}

export function compare(item, snow, jsm) {
  const diffs = [];
  const inputs = item.variables.filter((v) => INPUT_TYPES.has(v.type));
  const absent = { visible: false, mandatory: false, readOnly: false, value: '' };
  for (const v of inputs) {
    const s = snow.observed[v.name];
    const j = jsm.observed[v.name] || absent;
    const cb = v.type === 'checkbox';
    if (s.visible !== j.visible) { diffs.push({ var: v.name, dim: 'visible', snow: s.visible, jsm: j.visible }); continue; }
    if (!s.visible) continue;
    if (s.mandatory !== j.mandatory) diffs.push({ var: v.name, dim: 'mandatory', snow: s.mandatory, jsm: j.mandatory });
    if (s.readOnly !== j.readOnly) diffs.push({ var: v.name, dim: 'readOnly', snow: s.readOnly, jsm: j.readOnly });
    if (norm(s.value, cb) !== norm(j.value, cb)) diffs.push({ var: v.name, dim: 'value_live', snow: s.value, jsm: j.value });
  }
  if (snow.submitted.ok !== jsm.submitted.ok) {
    diffs.push({ var: '(form)', dim: 'submit', snow: snow.submitted.ok ? 'accepted' : `blocked: ${snow.submitted.missing.join(', ') || 'script'}`, jsm: jsm.submitted.ok ? 'accepted' : `blocked: ${jsm.submitted.missing.join(', ')}` });
  } else if (snow.submitted.ok) {
    for (const v of inputs) {
      if (!snow.observed[v.name].visible) continue;
      const cb = v.type === 'checkbox';
      const a = norm(snow.submitted.values[v.name], cb);
      const b = norm(jsm.submitted.values[v.name], cb);
      if (a !== b) diffs.push({ var: v.name, dim: 'value_submitted', snow: a, jsm: b });
    }
  }
  return diffs;
}

export function gradeScenario(diffs, unproven) {
  if (diffs.some((d) => d.dim !== 'value_live')) return unproven ? 'unproven' : 'differs';
  if (diffs.length) return unproven ? 'unproven' : 'same_on_submit';
  return unproven ? 'unproven' : 'same';
}

// Run parity for one item against one plan. Returns a result record ready to commit.
export function parityForItem(item, plan, opts = {}) {
  const built = buildFormDesign(plan);
  const published = { design: built.design, map: built.map, rules: plan.rules || [] };
  const { scenarios, vars, method, space } = scenariosFor(item, opts);
  const inputs = item.variables.filter((v) => INPUT_TYPES.has(v.type));
  const counts = { same: 0, same_on_submit: 0, differs: 0, unproven: 0 };
  const diffIndex = new Map();
  const unprovenWhy = new Map();
  const examples = [];
  for (const sc of scenarios) {
    const snowForm = createSnowForm(item);
    const snow = play(snowForm, item, sc, inputs);
    const jsm = play(createJsmForm(published), item, sc, inputs);
    const unproven = snowForm.log.unproven.length > 0;
    for (const u of snowForm.log.unproven) {
      const key = `${u.api || u.kind || 'error'}|${u.in || ''}`;
      if (!unprovenWhy.has(key)) unprovenWhy.set(key, { what: u.api || u.kind || 'error', in: u.in || '', detail: u.detail || u.error || '' });
    }
    const diffs = compare(item, snow, jsm);
    const grade = gradeScenario(diffs, unproven);
    counts[grade]++;
    for (const d of diffs) {
      const key = `${d.var}|${d.dim}`;
      if (!diffIndex.has(key)) diffIndex.set(key, { var: d.var, dim: d.dim, scenarios: 0, example: { scenario: sc.values, snow: d.snow, jsm: d.jsm } });
      diffIndex.get(key).scenarios++;
    }
    if (diffs.length && examples.length < 3) examples.push({ scenario: sc.values, grade, diffs: diffs.slice(0, 6) });
  }
  const total = scenarios.length;
  const diffList = [...diffIndex.values()].sort((a, b) => b.scenarios - a.scenarios);
  const unprovenList = [...unprovenWhy.values()];
  const { status, losses, unexplained } = statusOf(item, plan, counts, diffList, unprovenList, built.problems);
  return {
    item: { sysId: item.sysId, name: item.name },
    by: plan.by,
    status,
    scenarios: total,
    method,
    space,
    triggerVariables: vars,
    counts,
    diffs: diffList,
    unproven: unprovenList,
    unexplained,
    losses,
    examples,
    flags: plan.flags,
    publishProblems: built.problems,
    rules: plan.rules || [],
    questions: plan.questions.length,
    sections: built.map.sections.length,
    conditions: Object.keys(built.design.conditions).length,
  };
}
