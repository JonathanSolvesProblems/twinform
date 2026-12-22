// The agent's tools. Each one changes the JSM plan for one catalog item (or reads it), and
// every change re-runs parity at once, so the model sees the effect of what it chose in the
// same tool result. Errors come back structured (isError, errorCategory, isRetryable).

import { CHECK_OPS, CHOICE_TYPES } from '../core/jsm/forms.js';
import { dnfKey } from '../core/convert/translate.js';
import { validateRule, REQUESTER } from '../core/rules/engine.js';
import { parityForItem, STRUCTURAL_KINDS, canAccept } from '../core/parity/run.js';

const checkSchema = {
  type: 'object',
  properties: {
    variable: { type: 'string', description: 'ServiceNow variable name of the question the check reads.' },
    op: { type: 'string', enum: [...CHECK_OPS] },
    values: { type: 'array', items: { type: 'string' }, description: 'ServiceNow values (choice values, not labels). Empty for empty/notempty; two for between.' },
  },
  required: ['variable', 'op', 'values'],
  additionalProperties: false,
};
const dnfSchema = {
  type: 'array',
  description: 'OR of groups; each group is an AND of checks. Example: [[{"variable":"employee_type","op":"in","values":["Contractor"]}]]',
  items: { type: 'array', items: checkSchema },
};

export const TOOL_DEFS = [
  {
    name: 'set_visibility',
    description: [
      'Change when one question is shown on the JSM form. JSM shows or hides whole sections, so Twinform regroups questions into sections by their condition; you only state the condition per question.',
      'Input: variable (ServiceNow name), mode = always | show_when | hide_when, when = DNF of checks over other questions (omit for always), reason (one sentence, shown to the migration owner).',
      'Example: hide admin_rights for contractors: {"variable":"admin_rights","mode":"hide_when","when":[[{"variable":"employee_type","op":"in","values":["Contractor"]}]],"reason":"Policy hides admin rights for contractors."}',
      'Ops: in / notin (choice values; checkbox questions use in ["true"] for checked), eq / neq / contains / notcontains (text), empty / notempty, gt / gte / lt / lte / between (numbers). No startswith or regex: JSM forms cannot express them.',
      'Edge cases: a check may only read questions that are on the form; a hidden question counts as empty to other conditions.',
      'source: when this change carries over a client script (or "policy:<name>" script) that shows or hides fields, name it exactly; the script then counts as carried over, and parity is the proof.',
      'Use set_visibility for show/hide behaviour. Use set_question for required, default value, or removing a question. Use add_rule when a value must be computed.',
    ].join('\n'),
    input_schema: {
      type: 'object',
      properties: {
        variable: { type: 'string' },
        mode: { type: 'string', enum: ['always', 'show_when', 'hide_when'] },
        when: dnfSchema,
        source: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['variable', 'mode', 'reason'],
      additionalProperties: false,
    },
  },
  {
    name: 'set_question',
    description: [
      'Change one question on the JSM form: whether it is required (enforced only while its section is shown), its default answer, or remove it from the form (or put a removed one back).',
      'Input: variable, and any of required (boolean), default_value (ServiceNow value; "" clears it), remove (true removes, false restores), plus reason.',
      'Example: {"variable":"justification","required":true,"reason":"ServiceNow requires it whenever it is shown."}',
      'Edge cases: removing a question the requester could see in ServiceNow will show as a visibility difference; remove only fields ServiceNow never shows. ServiceNow still stored a hidden field on the request, so a removed field is listed for a person to accept.',
      'source: when this change carries over a client script (or "policy:<name>" script), name it exactly, as in set_visibility.',
      'Use set_visibility for conditions. Use add_rule to fill a value automatically.',
    ].join('\n'),
    input_schema: {
      type: 'object',
      properties: {
        variable: { type: 'string' },
        required: { type: 'boolean' },
        default_value: { type: 'string' },
        remove: { type: 'boolean' },
        source: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['variable', 'reason'],
      additionalProperties: false,
    },
  },
  {
    name: 'add_rule',
    description: [
      'Add (or replace, by name) a creation-time rule: it runs once when the JSM request is created and writes values into the request. This is how a client script that computes or clears values is carried over; the requester sees the result after submitting instead of while typing.',
      'Input: name, source (the ServiceNow client script name it replaces, exactly as given, or "policy:<policy name>"), when (DNF of checks, or omit to always run), set: [{variable, expression, only_if_empty}], reason.',
      'Expressions: numbers, \'strings\', variable names, + - * / ( ), == != < <= > >=, && || !, and functions num, str, round(x,n), concat, if(c,a,b), empty(x), min, max, lower, upper, trim, and requester() (the person who raised the request, for a user question: what g_form.setValue(field, g_user.userID) did). Arithmetic and string coercion follow JavaScript, like the client script did (\'\' - 5 is -5; \'\' + 5 is \'5\').',
      'Example: {"name":"loan amount","source":"onChange Down Payment","set":[{"variable":"loan_amount","expression":"if(property_value - down_payment < 0, \'\', property_value - down_payment)","only_if_empty":false}],"reason":"Script computes the loan amount."}',
      'Edge cases: a rule reads only answers on this form and who raised the request; it cannot call ServiceNow, look up a table, or read the URL. Those scripts cannot be carried over: flag them with flag_difference instead.',
      'Use add_rule for values. Use set_visibility / set_question for showing, hiding and requiring.',
    ].join('\n'),
    input_schema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        source: { type: 'string' },
        when: dnfSchema,
        set: {
          type: 'array',
          items: {
            type: 'object',
            properties: { variable: { type: 'string' }, expression: { type: 'string' }, only_if_empty: { type: 'boolean' } },
            required: ['variable', 'expression'],
            additionalProperties: false,
          },
        },
        reason: { type: 'string' },
      },
      required: ['name', 'source', 'set', 'reason'],
      additionalProperties: false,
    },
  },
  {
    name: 'flag_difference',
    description: [
      'Record a difference you cannot remove, in words the migration owner will read, with what you propose. The item is then held until a person accepts it by name; it is never published silently.',
      'Input: variables (the ServiceNow variables affected), script (the client script or "policy:<name>" it concerns, if any), kind, what_differs (one sentence a requester-facing owner understands), proposal (what Twinform or a person should do).',
      'Kinds: server_lookup (script calls the server, e.g. GlideAjax or GlideRecord), read_only_lost (JSM questions cannot be read-only), value_after_submit, url_parameter, not_needed (script has no effect a requester can trigger, say why), platform_gap, other.',
      'Example: {"variables":["institution","branch"],"script":"Auto populate PI information","kind":"server_lookup","what_differs":"ServiceNow fills the PI\'s institution and branch from the user record as soon as the PI is picked; JSM asks the requester to type them.","proposal":"Fill them on creation from the requester\'s Atlassian profile once the directory mapping is confirmed."}',
      'Use flag_difference only after trying set_visibility, set_question or add_rule; a fixable difference should be fixed, not flagged.',
    ].join('\n'),
    input_schema: {
      type: 'object',
      properties: {
        variables: { type: 'array', items: { type: 'string' } },
        script: { type: 'string' },
        kind: { type: 'string', enum: ['server_lookup', 'read_only_lost', 'value_after_submit', 'url_parameter', 'not_needed', 'platform_gap', 'other'] },
        what_differs: { type: 'string' },
        proposal: { type: 'string' },
      },
      required: ['variables', 'kind', 'what_differs', 'proposal'],
      additionalProperties: false,
    },
  },
  {
    name: 'inspect_parity',
    description: [
      'Read the full parity detail for one variable (or the whole item): every difference with the requester inputs that produce it, and what each platform showed. Read-only; changes nothing.',
      'Input: variable (optional), limit (optional, default 5 examples).',
      'Example: {"variable":"admin_rights"}',
      'Every change tool already returns a parity summary; use inspect_parity when you need the inputs behind a difference before choosing a fix.',
    ].join('\n'),
    input_schema: {
      type: 'object',
      properties: { variable: { type: 'string' }, limit: { type: 'integer' } },
      additionalProperties: false,
    },
  },
];

// Forge LLM tool shape.
export const TOOLS = TOOL_DEFS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));

const err = (category, description, retryable = false) => ({ isError: true, errorCategory: category, isRetryable: retryable, description });

export function paritySummary(result, limit = 8) {
  return {
    status: result.status,
    scenarios: result.scenarios,
    counts: result.counts,
    differences: result.diffs.slice(0, limit).map((d) => ({ variable: d.var, dimension: d.dim, scenarios: d.scenarios, inputs: d.example.scenario, servicenow: d.example.snow, jsm: d.example.jsm })),
    more_differences: Math.max(0, result.diffs.length - limit),
    unproven: result.unproven.slice(0, 6),
    unexplained: result.unexplained.slice(0, 12),
    open_losses: result.losses.map((l) => `${l.kind}: ${l.script || (l.variables || []).join(', ')}${canAccept(l) && l.kind !== 'script_unseen' ? '' : ` (${l.detail})`}`).slice(0, 12),
  };
}

export function createSession(item, plan) {
  const s = {
    item,
    plan,
    decisions: [],
    removed: new Map(),
    parity: null,
  };
  s.rerun = () => { s.parity = parityForItem(item, s.plan); return s.parity; };
  s.rerun();
  return s;
}

function questionVars(plan) {
  return new Map(plan.questions.map((q) => [q.var, q]));
}

function validateDnf(dnf, qs, self) {
  for (const g of dnf || []) {
    if (!Array.isArray(g) || !g.length) return 'each group must be a non-empty list of checks';
    for (const c of g) {
      if (!CHECK_OPS.has(c.op)) return `op ${c.op} is not available on JSM forms`;
      const q = qs.get(c.variable);
      if (!q) return `${c.variable} is not a question on this form`;
      if (c.variable === self) return `${self} cannot depend on itself`;
      if (CHOICE_TYPES.has(q.type) && ['in', 'notin', 'eq', 'neq'].includes(c.op)) {
        const vals = new Set((q.choices || []).map((x) => x.value));
        const bad = (c.values || []).filter((v) => !vals.has(v));
        if (bad.length) return `${bad.join(', ')} is not a choice value of ${c.variable}; its values are ${[...vals].join(' | ')}`;
      }
    }
  }
  return null;
}

const toChecks = (dnf) => (dnf || []).map((g) => g.map((c) => ({ var: c.variable, op: c.op, values: c.values || [] })));

function scriptNames(item) {
  return new Set([...item.clientScripts.map((c) => c.name), ...item.policies.map((p) => `policy:${p.name}`)]);
}

// A show/hide or removal change that replaces a script: the script counts as carried over.
function carry(plan, source, variable, via) {
  plan.carried = (plan.carried || []).filter((c) => !(c.source === source && c.variable === variable));
  plan.carried.push({ source, variable, via });
}

export function runTool(session, name, input) {
  const { plan } = session;
  const qs = questionVars(plan);
  const record = (extra) => session.decisions.push({ tool: name, ...extra, at: new Date().toISOString() });
  if ((name === 'set_visibility' || name === 'set_question') && input.source && !scriptNames(session.item).has(input.source)) {
    return err('validation', `source must name a client script of this item or "policy:<name>"; got "${input.source}". Scripts: ${[...scriptNames(session.item)].join(' | ')}`);
  }
  const hiddenSource = (s) => s && (session.item.clientScripts.some((c) => c.name === s && c.hidden) || session.item.policies.some((p) => `policy:${p.name}` === s && p.scriptsHidden));
  if (['set_visibility', 'set_question', 'add_rule'].includes(name) && hiddenSource(input.source)) {
    return err('validation', `"${input.source}" is a protected ServiceNow script: its code is hidden, so no change can claim to carry it over. Flag it with flag_difference instead.`);
  }
  switch (name) {
    case 'set_visibility': {
      const q = qs.get(input.variable);
      if (!q) return err('validation', `${input.variable} is not a question on this form.`);
      if (input.mode === 'always') {
        delete q.cond;
      } else {
        if (!input.when || !input.when.length) return err('validation', 'show_when and hide_when need a "when" condition.');
        const bad = validateDnf(input.when, qs, input.variable);
        if (bad) return err('validation', bad);
        const t = input.mode === 'show_when' ? 'sh' : 'hide';
        const dnf = toChecks(input.when);
        const key = dnfKey(t, dnf);
        plan.conditions[key] = { t, dnf };
        q.cond = key;
      }
      if (input.source) carry(plan, input.source, input.variable, 'visibility');
      record({ variables: [input.variable], mode: input.mode, source: input.source, reason: input.reason });
      return { ok: true, parity: paritySummary(session.rerun()) };
    }
    case 'set_question': {
      // Every check comes before the first change, so a refused call leaves the form as it was:
      // the model is told nothing happened, and nothing did.
      const back = input.remove === false ? session.removed.get(input.variable) : null;
      if (input.remove === false && !back) return err('validation', `${input.variable} was not removed.`);
      const q = back ? back.q : qs.get(input.variable);
      if (!q) return err('validation', `${input.variable} is not a question on this form.`);
      if (input.default_value === REQUESTER) return err('validation', `A JSM question cannot start on the person filling the form. Use add_rule with requester() to fill ${input.variable} when the request is created.`);
      if (input.default_value !== undefined && input.default_value !== '' && CHOICE_TYPES.has(q.type) && !q.checkbox && !(q.choices || []).some((c) => c.value === input.default_value)) {
        return err('validation', `${input.default_value} is not a choice value of ${q.var}.`);
      }
      if (input.remove === true) {
        const dependents = plan.questions.filter((x) => x.cond && plan.conditions[x.cond]?.dnf.some((g) => g.some((c) => c.var === q.var)));
        if (dependents.length) return err('business', `Other questions' conditions read ${q.var}: ${dependents.map((d) => d.var).join(', ')}. Change those first.`);
      }
      if (back) {
        plan.questions.splice(Math.min(back.index, plan.questions.length), 0, back.q);
        session.removed.delete(input.variable);
        plan.carried = (plan.carried || []).filter((c) => !(c.variable === input.variable && c.via === 'removed'));
      }
      if (input.remove === true) {
        const index = plan.questions.indexOf(q);
        plan.questions.splice(index, 1);
        session.removed.set(q.var, { q, index });
      }
      if (typeof input.required === 'boolean') q.required = input.required;
      if (input.default_value === '') delete q.defaultValue;
      else if (input.default_value !== undefined) q.defaultValue = input.default_value;
      if (input.source) carry(plan, input.source, input.variable, input.remove ? 'removed' : 'question');
      record({ variables: [input.variable], required: input.required, default_value: input.default_value, remove: input.remove, source: input.source, reason: input.reason });
      return { ok: true, parity: paritySummary(session.rerun()) };
    }
    case 'add_rule': {
      const known = new Set(plan.questions.map((q) => q.var));
      const rule = {
        id: input.name,
        name: input.name,
        source: input.source,
        when: toChecks(input.when),
        set: (input.set || []).map((x) => ({ var: x.variable, expr: x.expression, onlyIfEmpty: !!x.only_if_empty })),
        reason: input.reason,
      };
      if (!scriptNames(session.item).has(input.source)) return err('validation', `source must name a client script of this item or "policy:<name>"; got "${input.source}".`);
      const errors = validateRule(rule, known);
      const badWhen = validateDnf(input.when, qs, null);
      if (badWhen) errors.push(badWhen);
      if (errors.length) return err('validation', errors.join('; '));
      plan.rules = (plan.rules || []).filter((r) => r.name !== rule.name).concat([rule]);
      record({ variables: rule.set.map((x) => x.var), rule: rule.name, source: rule.source, reason: input.reason });
      return { ok: true, parity: paritySummary(session.rerun()) };
    }
    case 'flag_difference': {
      const known = new Set(session.item.variables.map((v) => v.name).concat(session.item.sets.map((x) => x.name)));
      const unknown = (input.variables || []).filter((v) => !known.has(v));
      if (unknown.length) return err('validation', `Not variables of this item: ${unknown.join(', ')}.`);
      // Fields a structural flag already names (a reference asked as text, choices copied from a
      // table) would reach the person twice, once per flag. With no script named, the explanation
      // and proposal join that flag instead, and the person accepts one thing.
      const structural = plan.flags.filter((f) => f.by !== 'agent' && STRUCTURAL_KINDS.has(f.kind) && !f.acceptedBy);
      const hosts = input.script ? [] : (input.variables || []).map((v) => structural.find((f) => (f.variables || []).includes(v)));
      if (hosts.length && hosts.every(Boolean)) {
        const into = [...new Set(hosts)];
        for (const f of into) (f.notes = f.notes || []).push({ by: 'agent', kind: input.kind, detail: input.what_differs, proposal: input.proposal });
        record({ variables: input.variables, flag: input.kind, mergedInto: into.map((f) => f.kind) });
        return { ok: true, merged_into: into.map((f) => `${f.kind}: ${f.detail}`), note: 'These fields already carry a flag for a loss the scenarios cannot see; your explanation and proposal were added to it rather than filed twice.', parity: paritySummary(session.rerun()) };
      }
      plan.flags.push({ by: 'agent', kind: input.kind, variables: input.variables, script: input.script || undefined, detail: input.what_differs, proposal: input.proposal });
      record({ variables: input.variables, flag: input.kind, script: input.script });
      return { ok: true, parity: paritySummary(session.rerun()) };
    }
    case 'inspect_parity': {
      const r = session.parity;
      const lim = Math.max(1, Math.min(input.limit || 5, 20));
      const ds = r.diffs.filter((d) => !input.variable || d.var === input.variable);
      return {
        ok: true,
        status: r.status,
        differences: ds.slice(0, 40).map((d) => ({ variable: d.var, dimension: d.dim, scenarios: d.scenarios, example_inputs: d.example.scenario, servicenow: d.example.snow, jsm: d.example.jsm })),
        examples: r.examples.slice(0, lim),
        unproven: r.unproven,
        unexplained: r.unexplained,
      };
    }
    default:
      return err('validation', `Unknown tool ${name}.`);
  }
}
