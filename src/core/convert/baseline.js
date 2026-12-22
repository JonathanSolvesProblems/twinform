// The converter without the model: a literal, rule-based translation. It is the ablation
// baseline, so it gets every deterministic piece the agent has (type mapping, condition
// translation, the form builder) and applies them in a fixed order:
//   - each variable becomes a question, with its ServiceNow default;
//   - a field's visibility comes from the last UI policy (by order) that shows or hides it,
//     combined with its container's;
//   - "mandatory" is kept when it is unconditional, or when it follows the same condition
//     that shows the field; any other conditional mandatory is flagged;
//   - read-only, client scripts and policy scripts are flagged, not translated.

import { termsOf } from '../snow/query.js';
import { questionFor, defaultFor, queryToDnf, dnfAnd, dnfKey, inputsWithHeaders, isRequesterDefault, mandatoryOnPortal } from './translate.js';

function ancestorsOf(item) {
  const setById = new Map(item.sets.map((s) => [s.sysId, s]));
  const anc = new Map();
  const stack = [];
  for (const v of item.variables) {
    if (v.type === 'container_end') { stack.pop(); continue; }
    const a = [...stack];
    if (v.variableSet && setById.get(v.variableSet)?.name) a.push(setById.get(v.variableSet).name);
    anc.set(v.name, a);
    if (v.type === 'container_start') stack.push(v.name);
  }
  return anc;
}

// The visibility rule for one name (variable, container or set), from the last policy acting on it.
function visibilityOf(name, item, varsByName, flags) {
  const acts = [];
  for (const p of item.policies) for (const a of p.actions) if (a.variable === name && a.visible !== 'ignore') acts.push({ p, a });
  if (!acts.length) return { t: null, dnf: [] };
  const { p, a } = acts[acts.length - 1];
  if (acts.length > 1) flags.push({ kind: 'several_policies', variables: [name], detail: `${acts.length} UI policies show or hide ${name}; only "${p.name}" (the last by order) was translated.` });
  const conv = queryToDnf(p.condition, varsByName);
  if (conv.error) {
    flags.push({ kind: 'condition', variables: [name], detail: `Policy "${p.name}": ${conv.error}.` });
    return { t: null, dnf: [] };
  }
  if (!conv.dnf.length) {
    // Condition always true: the action simply applies.
    return a.visible === 'false' ? { t: 'never', dnf: [] } : { t: null, dnf: [] };
  }
  if (a.visible === 'true') {
    if (!p.reverseIfFalse) flags.push({ kind: 'no_reverse', variables: [name], detail: `Policy "${p.name}" shows ${name} and never hides it again; translated as shown when its condition holds.` });
    return { t: 'sh', dnf: conv.dnf, policy: p, action: a };
  }
  return { t: 'hide', dnf: conv.dnf, policy: p, action: a };
}

export function baselinePlan(item) {
  const flags = [];
  const varsByName = new Map(item.variables.map((v) => [v.name, v]));
  const anc = ancestorsOf(item);
  const conditions = {};
  const questions = [];
  const creationRules = [];

  for (const { v, header, mrvs } of inputsWithHeaders(item)) {
    if (mrvs) flags.push({ kind: 'multi_row_set', variables: [v.name], detail: `"${v.label}" is a multi-row variable set; JSM forms have no repeating rows, so it is asked as one long-text question, one row per line.` });
    const { q, flag } = questionFor(v);
    if (flag) flags.push({ ...flag, variables: [v.name] });
    if (!q) continue;
    q.header = header;
    const dv = defaultFor(v);
    if (dv !== '') q.defaultValue = dv;

    // Own rule, then each enclosing container or set; "sh" rules combine with AND.
    const rules = [...(anc.get(v.name) || []).map((n) => visibilityOf(n, item, varsByName, flags)), visibilityOf(v.name, item, varsByName, flags)].filter((r) => r.t);
    let t = null;
    let dnf = [];
    if (rules.some((r) => r.t === 'never')) {
      flags.push({ kind: 'always_hidden', variables: [v.name], detail: `${v.name} is always hidden by a policy, so it is left off the JSM form.` });
      continue;
    } else if (rules.length === 1) {
      ({ t, dnf } = rules[0]);
    } else if (rules.length > 1) {
      if (rules.every((r) => r.t === 'sh')) {
        t = 'sh';
        dnf = rules.reduce((acc, r) => (acc === null ? null : dnfAnd(acc, r.dnf)), []);
        if (dnf === null) { flags.push({ kind: 'condition', variables: [v.name], detail: 'Combined container and field conditions are too large.' }); t = null; dnf = []; }
      } else {
        const own = rules[rules.length - 1];
        flags.push({ kind: 'mixed_visibility', variables: [v.name], detail: `${v.name} and its container are shown and hidden by different rules; only the innermost was translated.` });
        ({ t, dnf } = own);
      }
    }
    if (t && dnf.length) {
      const key = dnfKey(t, dnf);
      conditions[key] = { t, dnf };
      q.cond = key;
    }

    // Mandatory.
    // (What a policy does to a section, it does to every question inside it.)
    const called = [v.name, ...(anc.get(v.name) || [])];
    const manActs = [];
    for (const p of item.policies) for (const a of p.actions) if (called.includes(a.variable) && a.mandatory !== 'ignore') manActs.push({ p, a });
    if (manActs.length) {
      const all = rules.every((r) => r.t === 'sh') ? rules : rules.slice(-1);
      const own = all.find((r) => r.policy === manActs[0].p) || null;
      const sameRule = manActs.length === 1 && own &&
        ((own.t === 'sh' && manActs[0].a.mandatory === 'true' && manActs[0].p.reverseIfFalse) ||
         (own.t === 'hide' && manActs[0].a.mandatory === 'false'));
      if (sameRule) {
        // Shown-and-required together; or hidden-and-optional, whose reverse makes it required when shown.
        q.required = own.t === 'sh' ? true : (manActs[0].p.reverseIfFalse ? true : mandatoryOnPortal(v));
      } else {
        flags.push({ kind: 'conditional_mandatory', variables: [v.name], detail: `${v.name} becomes mandatory or optional under a condition that does not match when it is shown.` });
      }
    }
    // A default of "the person filling the form": a JSM question has no such default, so it starts
    // empty and a creation rule fills it with the reporter when left empty. It cannot stay
    // required (the requester would have to pick themselves). JSM cannot tell "left as is" from
    // "cleared", and that one difference is named for a person.
    if (isRequesterDefault(v)) {
      const req = mandatoryOnPortal(v);
      q.required = false;
      creationRules.push({ id: `Requester as ${v.name}`, name: `Requester as ${v.name}`, source: 'default value', when: null, set: [{ var: v.name, expr: 'requester()', onlyIfEmpty: true }] });
      flags.push({ kind: 'requester_default', variables: [v.name], detail: `ServiceNow fills "${v.label || v.name}" with the person filling the form${req ? ' and requires it' : ''}. On JSM it starts empty${req ? ' and optional' : ''}, and Twinform fills it with the reporter when the request is created, so a request left as is ends the same. A requester who clears it gets themselves on JSM, where ServiceNow would ${req ? 'stop the form' : 'submit it empty'}.` });
    }
    if (v.readOnly || item.policies.some((p) => p.actions.some((a) => called.includes(a.variable) && a.readOnly !== 'ignore'))) {
      flags.push({ kind: 'read_only', variables: [v.name], detail: `"${v.label || v.name}" is read-only in ServiceNow${v.readOnly ? '' : ' in some cases'}. A JSM form question cannot be read-only, so the requester can change it.` });
    }
    questions.push(q);
  }

  for (const cs of item.clientScripts) {
    if (cs.hidden) flags.push({ kind: 'protected_script', variables: cs.variable ? [cs.variable] : [], detail: `${cs.type} client script "${cs.name}" belongs to a ServiceNow protected application: its code is hidden, so nobody outside ServiceNow can read or rebuild it.`, script: cs.name });
    else flags.push({ kind: 'client_script', variables: cs.variable ? [cs.variable] : [], detail: `${cs.type} client script "${cs.name}" was not translated.`, script: cs.name });
  }
  for (const p of item.policies) {
    if (p.scriptsHidden) {
      flags.push({ kind: 'protected_script', variables: termsOf(p.condition).map((t) => t.variable), detail: `Policy "${p.name}" runs scripts ServiceNow hides (a protected application), so they cannot be read or rebuilt.`, script: `policy:${p.name}` });
    } else if (p.runScripts && (p.scriptTrue.replace(/function onCondition\(\)\s*\{\s*\}/, '').trim() || p.scriptFalse.replace(/function onCondition\(\)\s*\{\s*\}/, '').trim())) {
      flags.push({ kind: 'policy_script', variables: termsOf(p.condition).map((t) => t.variable), detail: `Policy "${p.name}" runs a script that was not translated.` });
    }
  }

  return {
    item: { sysId: item.sysId, name: item.name },
    requestType: { name: item.name, description: item.shortDescription },
    questions,
    conditions,
    rules: creationRules,
    flags,
    by: 'baseline',
  };
}
