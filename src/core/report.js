// The cutover state for the people who own the catalog: what is left (the panel on the work item
// that asked for the migration, the Rovo agent and the MCP tools all answer from it) and the short
// progress comment on that work item. Pure functions over stored results, so they say only what
// the results say.

const LABEL = {
  same: 'Same', same_on_submit: 'Same on submit', accepted: 'Accepted by a person',
  same_except_flagged: 'Waits for a person', held_for_person: 'Held for a person', differs: 'Differs', unproven: 'Unproven',
};
const READY = new Set(['same', 'same_on_submit', 'accepted']);
const PERSON = new Set(['same_except_flagged', 'held_for_person']);

// open = not explained yet: differs (shown to behave differently, cause not named) plus unproven
// (the ServiceNow form uses code only ServiceNow can run, so only the live check can decide; not shown to differ).
export function countsOf(rows) {
  const c = { items: rows.length, ready: 0, person: 0, open: 0, differs: 0, unproven: 0, agent: 0, published: 0, older: 0 };
  for (const r of rows) {
    if (READY.has(r.status)) c.ready++;
    else if (PERSON.has(r.status)) c.person++;
    else { c.open++; if (r.status === 'differs') c.differs++; else c.unproven++; }
    if (r.by === 'agent') c.agent++;
    if (r.published) c.published++;
    if (r.olderOnPortal) c.older++;
  }
  return c;
}
// Whether two sets of counts would give the same progress comment (every count it states).
// The last comment counts only on the work item it was posted on. When the migration's work item
// changes, the new one gets its own first comment and its own link, never the old item's.
export const lastReportOn = (last, workItemKey) => (last && workItemKey && last.marked === workItemKey ? last : null);

export const sameCounts = (a, b) => !!a && !!b
  && ['items', 'ready', 'person', 'open', 'differs', 'unproven', 'agent'].every((k) => a[k] === b[k]) && (a.older || 0) === (b.older || 0);

// "13 are not explained yet: 5 behave differently for a reason nobody has named, and 8 use code only
// ServiceNow can run, so only a live check can decide them."
export function notExplainedSentence(c) {
  const parts = [c.differs && `${c.differs} ${c.differs === 1 ? 'behaves' : 'behave'} differently for a reason nobody has named`,
    c.unproven && `${c.unproven} ${c.unproven === 1 ? 'uses' : 'use'} code only ServiceNow can run, so only a live check can decide ${c.unproven === 1 ? 'it' : 'them'}`].filter(Boolean);
  return `${c.open} ${c.open === 1 ? 'is' : 'are'} not explained yet${parts.length ? `: ${parts.join(', and ')}` : ''}.`;
}

// The first thing a requester would see differently, with the inputs that show it. A value that
// differs only while the form is filled in (and is the same once submitted) is what "same on
// submit" means, so it is named only when nothing else differs.
const shown = (x) => (x === '' || x == null ? '(empty)' : JSON.stringify(x));
const DIM = {
  visible: (s) => (s ? 'ServiceNow shows it, JSM would hide it' : 'ServiceNow hides it, JSM would show it'),
  mandatory: (s) => (s ? 'ServiceNow requires it, JSM would not' : 'JSM would require it, ServiceNow does not'),
  readOnly: (s) => (s ? 'ServiceNow makes it read-only, JSM would let the requester change it' : 'JSM would make it read-only, ServiceNow lets the requester change it'),
  value_live: (s, j) => `while the form is filled in it shows ${shown(s)} in ServiceNow and ${shown(j)} in JSM`,
  value_submitted: (s, j) => `the request is submitted with ${shown(s)} in ServiceNow and ${shown(j)} in JSM`,
  submit: (s, j) => `ServiceNow ${s === 'accepted' ? 'accepts the form' : `stops it (${s})`}, JSM ${j === 'accepted' ? 'accepts it' : `stops it (${j})`}`,
};
// say: how to write one answer, given its question's name (the item page has the form's own words).
export function firstDifferenceOf(result, say = (k, v) => `${k} = ${v || '(empty)'}`) {
  const diffs = result?.diffs || [];
  const d = diffs.find((x) => x.dim !== 'value_live') || diffs[0];
  if (!d) return (result?.losses || [])[0]?.detail || (result?.unexplained || [])[0] || 'a difference is not yet explained';
  const what = (DIM[d.dim] || ((s, j) => `${d.dim} differs (ServiceNow ${shown(s)}, JSM ${shown(j)})`))(d.example.snow, d.example.jsm);
  const when = Object.entries(d.example.scenario || {}).map(([k, v]) => say(k, v)).join(', ') || 'the form opens';
  return d.var === '(form)' ? `${what}, when ${when}` : `${d.label ? `"${d.label}"` : d.var}: ${what}, when ${when}`;
}

// What a person decides for each kind of open difference, in the words a catalog owner uses.
const DECISION = {
  reference: 'a ServiceNow table with no Jira counterpart is asked as text',
  table_choices: 'choices that came from a ServiceNow table are fixed or asked as text',
  multi_row_set: 'a multi-row set is asked as one long text question',
  always_hidden: 'a field ServiceNow kept hidden is left off the JSM form',
  read_only: 'a read-only field becomes editable',
  masked: 'a masked field shows what the requester types',
  unsupported_type: 'a part of the form JSM forms do not have',
  client_script: 'a client script was not carried over',
  policy_script: 'a policy script was not carried over',
  protected_script: 'a script ServiceNow hides cannot be read or rebuilt',
  script_unseen: 'part of a carried-over script does something Twinform cannot run or compare',
  policy_condition: 'a question depends on something ServiceNow fills in from outside the form',
  person_decision: 'the owner decided the JSM form should differ here',
  requester_default: 'a field that defaults to the requester starts empty and is filled on submit',
  server_default: 'a value ServiceNow worked out on its server when the form opened is typed by the requester',
  tick_group: 'ServiceNow asks for any one box of a group, and the JSM form for one in particular',
  policy_unseen: 'no answer tried brings a policy into effect, so it was not compared',
  note_condition: 'a note ServiceNow shows for some answers only is shown with the question it stands before',
  attachment: 'ServiceNow requires an attachment, and the JSM form does not ask for one',
  format_check: 'ServiceNow checks the format of an answer, and the JSM form accepts any text',
  cannot_answer: 'a required question has an empty list, so nobody could send the form: change it',
  // The kinds the agent's flag_difference tool records (src/agent/tools.js). "other" keeps the
  // generic wording, since the agent's own sentence on each item says what it is.
  server_lookup: 'a value ServiceNow looked up on its server while the form was filled in',
  read_only_lost: 'a field ServiceNow kept read-only can be changed by the requester',
  value_after_submit: 'a value ServiceNow set while the form was filled in is set when the request is created',
  url_parameter: 'a value ServiceNow took from the link that opened the form',
  not_needed: 'a script the agent found has no effect a requester can see',
  platform_gap: 'something a JSM form cannot do',
};

// An unproven item's form uses code the comparison cannot run (a server call, a ServiceNow script
// library), so the difference it shows was seen without it and is said to be.
const firstDifferenceShown = (r) => {
  if (!r.firstDifference) return null;
  return r.status === 'unproven' ? `only a live check can decide, since its form uses code only ServiceNow can run; without that code, ${r.firstDifference}` : r.firstDifference;
};

// "What is left before we switch ServiceNow off?": the counts, the decisions waiting for a
// person grouped by kind (most items first), and the items nobody has explained yet.
// "Can go on the portal" is about the form a requester fills in. What happens after the request is
// submitted is outside the comparison, and every reader of this result is told so: the panel, the
// Rovo agent and any MCP client.
export const NOT_COMPARED = 'Twinform compares the form a requester fills in. Approvals, routing and fulfilment (what happens after the request is submitted) are not compared or rebuilt: set them up in Jira Service Management before ServiceNow is switched off.';

// What ServiceNow does with a request once it is submitted, in one phrase: "runs the flow X for the
// group Y, and promises delivery in 5 days". Read from the catalog item, so it names the work a person
// sets up in JSM.
export function afterSubmitText(a) {
  if (!a) return '';
  const quoted = (kind, name) => (/^one this export/.test(name) ? `a ${kind} the export does not name` : `the ${kind} "${name}"`);
  const runs = [a.flow && quoted('flow', a.flow), a.workflow && quoted('workflow', a.workflow), a.plan && quoted('delivery plan', a.plan)].filter(Boolean);
  const parts = [runs.length && `runs ${runs.join(' and ')}`, a.creates && `creates a record in ${a.creates}`, a.group && `gives it to ${quoted('group', a.group)}`,
    a.delivery && `promises delivery in ${a.delivery.replace(/^1 Days$/, '1 day').replace(/ (Days|Hours|Minutes)$/, (x) => x.toLowerCase())}`].filter(Boolean);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts.join('');
}

// The processes behind the catalog, each once, with the items that run it: the list of what is
// still to set up in Jira Service Management, most used first.
export function processesOf(rows) {
  const by = new Map();
  for (const r of rows) {
    const a = r.afterSubmit || {};
    for (const kind of ['flow', 'workflow', 'plan']) {
      if (!a[kind] || /^one this export/.test(a[kind])) continue;
      const key = `${kind}|${a[kind]}`;
      const g = by.get(key) || { kind: kind === 'plan' ? 'delivery plan' : kind, name: a[kind], items: [], groups: new Set() };
      g.items.push(r.name);
      if (a.group) g.groups.add(a.group);
      by.set(key, g);
    }
  }
  return [...by.values()].sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name))
    .map((g) => ({ kind: g.kind, name: g.name, itemCount: g.items.length, groups: [...g.groups].sort().slice(0, 5), examples: g.items.sort().slice(0, 5) }));
}

export function whatIsLeft(rows, { reportUrl = null, limit = 10 } = {}) {
  const c = countsOf(rows);
  const groups = new Map();
  for (const r of rows.filter((x) => PERSON.has(x.status))) {
    for (const kind of new Set(r.flags.map((f) => f.kind))) {
      const g = groups.get(kind) || { kind, decision: DECISION[kind] || 'a difference the agent named', items: [] };
      g.items.push(r.name);
      groups.set(kind, g);
    }
  }
  const decisions = [...groups.values()].sort((a, b) => b.items.length - a.items.length || a.kind.localeCompare(b.kind))
    .map((g) => ({ kind: g.kind, decision: g.decision, itemCount: g.items.length, examples: g.items.sort().slice(0, 5) }));
  const open = rows.filter((r) => !READY.has(r.status) && !PERSON.has(r.status)).sort((a, b) => a.name.localeCompare(b.name));
  // Counted by status for every open item, not only the listed ones, so a reader of a short
  // list does not have to guess how the rest split.
  const notExplainedByStatus = {};
  for (const r of open) { const k = LABEL[r.status] || r.status; notExplainedByStatus[k] = (notExplainedByStatus[k] || 0) + 1; }
  return {
    items: c.items, canGoNow: c.ready, waitForAPerson: c.person, notExplainedYet: c.open, rebuiltByAgent: c.agent, published: c.published,
    done: c.ready === c.items,
    decisionsWaiting: decisions,
    notExplainedByStatus,
    notExplained: open.slice(0, limit).map((r) => ({ item: r.name, status: LABEL[r.status] || r.status, firstDifference: firstDifferenceShown(r) })),
    notExplainedNotListed: Math.max(0, open.length - limit),
    notCompared: NOT_COMPARED,
    processesToSetUp: processesOf(rows).slice(0, limit),
    processCount: processesOf(rows).length,
    // Published, but in no portal group: customers open it by its link only until a person adds it.
    publishedNotListed: rows.filter((r) => r.notListed).map((r) => r.name).sort(),
    // Changed here (a decision, an undo, a change in ServiceNow) since it was published: the portal
    // keeps the form it was given until someone publishes this one.
    changedSincePublished: rows.filter((r) => r.olderOnPortal).map((r) => r.name).sort(),
    handedOver: rows.filter((r) => r.handover).map((r) => ({ item: r.name, workItem: r.handover.key })),
    report: reportUrl,
  };
}

// The progress comment on the migration work item: what changed since the last one. The detail is
// in the Twinform cutover panel beside it, on the same work item.
export function progressComment({ now, before }) {
  const delta = (k) => (before ? now[k] - before[k] : 0);
  const sign = (n) => (n > 0 ? ` (${n} more than at the last update)` : n < 0 ? ` (${-n} fewer than at the last update)` : '');
  return [
    `Twinform update: ${now.ready} of ${now.items} catalog items can go on the portal now${sign(delta('ready'))}.`,
    `${now.person} wait for a person to accept a named difference.`,
    now.differs !== undefined ? notExplainedSentence(now) : `${now.open} are not explained yet.`,
    ...(now.older ? [`${now.older} published ${now.older === 1 ? 'form has' : 'forms have'} changed since: the portal keeps the old one until it is published again.`] : []),
    `The agent has rebuilt ${now.agent} items so far. The Twinform cutover panel on this work item lists what a person needs to decide.`,
  ].join(' ');
}
