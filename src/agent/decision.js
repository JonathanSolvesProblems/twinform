// A person's decision, carried out: the item was rebuilt, its owner read what is held and said what
// to do instead ("ask Has Co-Borrower as a tick box"). The agent changes the form as it is now, parity
// runs after every change, and whatever then differs from ServiceNow on purpose is named in a flag
// that quotes the decision. The person accepts that flag like any other: asking is not accepting.
//
// It has the five rebuild tools and two more a rebuild never gets, because only a person may decide
// to ask requesters something ServiceNow does not ask.

import { INPUT_TYPES } from '../core/snow/catalog.js';
import { questionFor, defaultFor, inputsWithHeaders } from '../core/convert/translate.js';
import { flagId, wordsOf, DECIDED } from '../core/parity/run.js';
import { SYSTEM_PROMPT, itemBrief } from './brief.js';
import { TOOL_DEFS, createSession, runTool, paritySummary } from './tools.js';
import { runLoop } from './rebuild.js';

export const ASK_MAX = 1000;

const EXTRA_TOOLS = [
  {
    name: 'ask_hidden_question',
    description: [
      'Put on the JSM form a ServiceNow variable that ServiceNow keeps hidden from the requester, because the owner decided the requester should answer it.',
      'Input: variable (ServiceNow name; it must be a variable of this item that is not on the form now), required (optional boolean), reason.',
      'Example: {"variable":"case_has_co_borrower","reason":"The owner asked for a visible tick box instead of the server lookup."}',
      'It is added where ServiceNow lists it, always shown, with its ServiceNow type and choices. Conditions can read it from then on. Any "always hidden" flag on it is dropped, since it is now asked.',
      'The form then asks something ServiceNow does not, so parity reports a difference: name it with flag_difference, kind person_decision.',
    ].join('\n'),
    input_schema: {
      type: 'object',
      properties: { variable: { type: 'string' }, required: { type: 'boolean' }, reason: { type: 'string' } },
      required: ['variable', 'reason'],
      additionalProperties: false,
    },
  },
  {
    name: 'withdraw_flag',
    description: [
      'Remove one open flag that an earlier agent run wrote and that the owner\'s decision makes untrue.',
      'Input: id (the flag\'s id as listed in the brief, for example f1x2y3z), reason.',
      'Edge cases: a flag a person accepted cannot be withdrawn, nor one Twinform\'s translation wrote. If a difference the flag named is still there, parity reports it as unexplained and the item is held, so withdraw a flag only after the change that settles it, and name what is left in a new flag.',
    ].join('\n'),
    input_schema: { type: 'object', properties: { id: { type: 'string' }, reason: { type: 'string' } }, required: ['id', 'reason'], additionalProperties: false },
  },
];

// The rebuild tools, with one more kind of flag: a difference a person decided on.
const withDecisionKind = (t) => (t.name !== 'flag_difference' ? t : {
  ...t,
  description: `${t.description}\nKind person_decision: the owner decided this difference; say what they decided and what the requester notices.`,
  input_schema: { ...t.input_schema, properties: { ...t.input_schema.properties, kind: { type: 'string', enum: [...t.input_schema.properties.kind.enum, DECIDED] } } },
});
export const DECISION_TOOLS = [...TOOL_DEFS.map(withDecisionKind), ...EXTRA_TOOLS]
  .map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));

const DECISION_PROMPT = `${SYSTEM_PROMPT}

This run is different. The item was already rebuilt, and its owner has read the result and decided something. Carry out that decision on the JSM form as it is now, and nothing else:
- Change only what the decision needs. Everything already settled, and every flag a person accepted, stays.
- A decision may make the JSM form differ from ServiceNow on purpose, for example by asking requesters something ServiceNow looked up. Make the change, then name every variable that now differs in one flag_difference of kind person_decision: what was decided, and what the requester notices.
- Withdraw an open flag only when the decision makes it untrue.
- If a JSM form or a creation-time rule cannot do what was decided, or the decision is not about this form, change nothing and say so. Do not do something close to it instead.
- The owner still accepts the result by name. Do not say it is accepted or published.
End with two or three plain sentences for the owner: what the form does now, what still differs from ServiceNow, and anything you did not do.`;

const flagLine = (f) => `- ${flagId(f)} ${f.by === 'agent' ? 'written by the agent' : 'written by the translation'}${f.acceptedBy ? ', ACCEPTED by a person' : ''}, ${f.kind} (${(f.variables || []).join(', ') || f.script || 'the item'}): ${wordsOf(f)}${[f.proposal, ...(f.notes || []).map((n) => n.proposal)].filter(Boolean).map((p) => ` Proposed: ${p}`).join('')}`;

export function decisionBrief(item, plan, summary, ask) {
  const onForm = new Set(plan.questions.map((q) => q.var));
  const hidden = item.variables.filter((v) => INPUT_TYPES.has(v.type) && !onForm.has(v.name)).map((v) => v.name);
  return [
    itemBrief(item, plan, summary)
      .replace('## The JSM form as translated literally', '## The JSM form as it is now')
      .replace(/## Flags from the literal translation\n[\s\S]*?\n## Parity of the literal translation/, `## Flags on the item now\n${plan.flags.map(flagLine).join('\n') || '(none)'}\n## Parity of the form as it is now`),
    '## Variables of this item that are not on the JSM form',
    hidden.join(', ') || '(none)',
    '## Creation-time rules now',
    (plan.rules || []).map((r) => `- "${r.name}" (from ${r.source}): ${r.set.map((x) => `${x.var} = ${x.expr}`).join('; ')}`).join('\n') || '(none)',
    '## What the owner decided',
    ask,
  ].join('\n');
}

const err = (description) => ({ isError: true, errorCategory: 'validation', isRetryable: false, description });

export function runDecisionTool(session, name, input) {
  const { plan, item } = session;
  const record = (extra) => session.decisions.push({ tool: name, reason: input.reason, ...extra, at: new Date().toISOString() });
  if (name === 'ask_hidden_question') {
    if (plan.questions.some((q) => q.var === input.variable)) return err(`${input.variable} is already on the form. Change it with set_visibility or set_question.`);
    const order = inputsWithHeaders(item);
    const at = order.findIndex((x) => x.v.name === input.variable);
    if (at < 0) return err(`${input.variable} is not a variable of this item that a form can ask.`);
    const { v } = order[at];
    const { q, flag } = questionFor(v);
    if (!q) return err(`${input.variable} has a type JSM forms cannot ask (${v.type}).`);
    if (typeof input.required === 'boolean') q.required = input.required;
    const dv = defaultFor(v);
    if (dv !== '') q.defaultValue = dv;
    const later = new Set(order.slice(at + 1).map((x) => x.v.name));
    const before = plan.questions.findIndex((x) => later.has(x.var));
    plan.questions.splice(before < 0 ? plan.questions.length : before, 0, q);
    plan.flags = plan.flags.filter((f) => !(f.kind === 'always_hidden' && (f.variables || []).length === 1 && f.variables[0] === v.name));
    if (flag) plan.flags.push({ ...flag, variables: [v.name] });
    record({ variables: [v.name] });
    return { ok: true, parity: paritySummary(session.rerun()) };
  }
  if (name === 'withdraw_flag') {
    const f = plan.flags.find((x) => flagId(x) === input.id);
    if (!f) return err(`There is no flag ${input.id} on this item now.`);
    if (f.acceptedBy) return err('A person accepted this flag; it stays as they accepted it.');
    if (f.by !== 'agent') return err('This flag comes from the translation, not from an agent run; it goes away only when the form no longer loses what it names.');
    plan.flags = plan.flags.filter((x) => x !== f);
    record({ variables: f.variables, flag: `withdrawn: ${f.detail}` });
    return { ok: true, parity: paritySummary(session.rerun()) };
  }
  return runTool(session, name, input);
}

// from: the plan the owner looked at. It is copied, never changed in place: when the run does not
// finish, the caller keeps what it had.
export async function applyDecision(item, from, ask, transport, options = {}) {
  const plan = structuredClone(from);
  plan.flags = plan.flags || [];
  const session = createSession(item, plan);
  return runLoop({
    session,
    system: DECISION_PROMPT,
    user: decisionBrief(item, plan, paritySummary(session.parity, 12), ask),
    tools: DECISION_TOOLS,
    run: runDecisionTool,
  }, transport, options);
}
