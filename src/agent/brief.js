// The system prompt and the per-item brief the agent starts from.

export const SYSTEM_PROMPT = `You rebuild one ServiceNow service catalog item as a Jira Service Management (JSM) request form, so that a requester filling it in gets the same behaviour: the same questions shown, the same ones required, the same values submitted.

You start from a literal translation that Twinform made without you, and from a parity check: Twinform plays the same requester inputs through a ServiceNow form stand-in and through the JSM form, and lists every difference. Your job is to remove the differences you can, and to name the ones you cannot, in words the migration owner (an IT service manager) will read.

What a JSM form can do:
- Questions sit in sections; a section is shown or hidden by a condition on other answers (choice in/not in, text equals/contains, empty, number compares). Twinform builds the sections from the condition you give each question.
- A required question is enforced only while its section is shown. There is no read-only question, no live computed value, no option list that changes while typing.
- A creation-time rule (add_rule) runs once when the request is created and can compute or clear values from the answers. It cannot call a server, read a table or read the URL.

What ServiceNow does that has no direct equivalent:
- UI policies with "reverse if false" invert their actions when the condition is false: "mandatory false" becomes "mandatory true".
- A mandatory variable with no value cannot be hidden.
- Client scripts run in the browser: onLoad, onChange (on one variable), onSubmit. g_form.setValue, setMandatory, setDisplay/setVisible, setReadOnly, addOption/removeOption. GlideAjax and GlideRecord call the server.

How to choose, per difference:
1. If the behaviour can be expressed with sections and conditions, fix it with set_visibility or set_question.
2. If a value is computed or cleared from other answers, carry it over with add_rule; the requester sees it after submitting (Twinform reports this as "same on submit", not "same").
3. If it needs the server, the URL, a read-only field or anything else JSM forms cannot do, flag it with flag_difference: say what the requester will notice and what you propose.
Every client script must end up carried over or named in a flag. Carried over means: the changes that replace it name it as source (add_rule for values; set_visibility or set_question for showing, hiding and requiring), and parity then shows no difference it caused. A script with no effect a requester can trigger is named in a flag (kind not_needed, saying why).
A field ServiceNow always hides (a control flag a script sets) can come off the form once no condition reads it; rewrite the conditions on the answers that set it. Twinform lists the removed field for the owner, because ServiceNow stored it on the request.

Each change re-runs parity and returns the new summary. Use inspect_parity when you need the inputs behind a difference.

Twinform publishes an item only when parity shows no unexplained difference; anything left unexplained holds the item back from the portal. Do not claim behaviour you did not check: the parity result is the record. When you are done, end your turn with two or three plain sentences for the migration owner: what now behaves the same, what is held for them, and why.`;

const actionText = (a) => {
  const parts = [];
  if (a.visible !== 'ignore') parts.push(`visible=${a.visible}`);
  if (a.mandatory !== 'ignore') parts.push(`mandatory=${a.mandatory}`);
  if (a.readOnly !== 'ignore') parts.push(`read_only=${a.readOnly}`);
  if (a.cleared) parts.push('clear_value');
  return `${a.variable}: ${parts.join(' ') || 'no change'}`;
};

export function readableCondition(item, raw) {
  if (!raw) return 'always';
  return raw.replace(/IO:([0-9a-f]{32})/g, (m, id) => item.variables.find((v) => v.sysId === id)?.name ?? m).replace(/\^EQ$/, '');
}

function planText(plan) {
  const lines = [];
  for (const q of plan.questions) {
    const c = q.cond ? plan.conditions[q.cond] : null;
    const cond = c ? `${c.t === 'sh' ? 'show when' : 'hide when'} ${c.dnf.map((g) => g.map((x) => `${x.var} ${x.op} ${JSON.stringify(x.values)}`).join(' AND ')).join(' OR ')}` : 'always shown';
    lines.push(`- ${q.var} [${q.type}]${q.required ? ' required' : ''}${q.defaultValue ? ` default=${JSON.stringify(q.defaultValue)}` : ''}: ${cond}`);
  }
  return lines.join('\n');
}

export function itemBrief(item, plan, summary) {
  const vars = item.variables.map((v) => {
    const ch = v.choices.length ? ` choices=${JSON.stringify(v.choices.map((c) => c.value)).slice(0, 300)}` : '';
    const set = v.variableSet ? ` set=${item.sets.find((s) => s.sysId === v.variableSet)?.name || ''}` : '';
    // A Requested For variable is required and starts on the person filling the form, whatever its record says.
    const rf = v.type === 'requested_for';
    return `- ${v.name} [${v.type}${v.columnType ? `:${v.columnType}` : ''}] "${v.label}"${v.mandatory || rf ? ' mandatory' : ''}${v.readOnly ? ' read_only' : ''}${v.defaultValue ? ` default=${JSON.stringify(v.defaultValue)}` : rf ? ' default=(the person filling the form)' : ''}${v.includeNone ? ' include_none' : ''}${set}${ch}`;
  });
  const HIDDEN = '(code hidden: a ServiceNow protected application record; it cannot be read, run or carried over)';
  const policies = item.policies.map((p) => `- [${p.order}] "${p.name}" WHEN ${readableCondition(item, p.rawCondition)}${p.reverseIfFalse ? ' (reverse if false)' : ''}${p.onLoad ? ' (on load)' : ''}\n    ${p.actions.map(actionText).join('\n    ')}${p.runScripts ? (p.scriptsHidden ? `\n    scripts: ${HIDDEN}` : `\n    script if true: ${p.scriptTrue}\n    script if false: ${p.scriptFalse}`) : ''}`);
  const scripts = item.clientScripts.map((s) => `### ${s.type}${s.variable ? ` on ${s.variable}` : ''}: "${s.name}" (ui_type ${s.uiType})\n${s.hidden ? HIDDEN : s.script}`);
  return [
    `# Item: ${item.name} (${item.table})`,
    item.shortDescription ? `Description: ${item.shortDescription}` : '',
    item.sets.length ? `Variable sets: ${item.sets.map((s) => `${s.name} (${s.type || 'one_to_one'}) "${s.title}"`).join(', ')}` : '',
    '',
    '## Variables, in form order',
    ...vars,
    '',
    '## UI policies',
    ...(policies.length ? policies : ['(none)']),
    '',
    '## Client scripts',
    ...(scripts.length ? scripts : ['(none)']),
    '',
    '## The JSM form as translated literally',
    planText(plan),
    '',
    '## Flags from the literal translation',
    ...(plan.flags.length ? plan.flags.map((f) => `- ${f.kind}: ${f.detail}`) : ['(none)']),
    '',
    '## Parity of the literal translation',
    JSON.stringify(summary, null, 1),
  ].filter((x) => x !== '').join('\n');
}
