// The migration report: one Confluence page for the people who own the catalog, and the short
// progress comment for the work item that asked for the migration. Pure functions over stored
// results, so the page says only what the results say.

const LABEL = {
  same: 'Same', same_on_submit: 'Same on submit', accepted: 'Accepted by a person',
  same_except_flagged: 'Waits for a person', held_for_person: 'Held for a person', differs: 'Differs', unproven: 'Unproven',
};
const READY = new Set(['same', 'same_on_submit', 'accepted']);
const PERSON = new Set(['same_except_flagged', 'held_for_person']);

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cell = (s) => `<td>${s}</td>`;
const head = (...cols) => `<tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr>`;

export function countsOf(rows) {
  const c = { items: rows.length, ready: 0, person: 0, open: 0, agent: 0, published: 0 };
  for (const r of rows) {
    if (READY.has(r.status)) c.ready++;
    else if (PERSON.has(r.status)) c.person++;
    else c.open++;
    if (r.by === 'agent') c.agent++;
    if (r.published) c.published++;
  }
  return c;
}

// rows: [{ sysId, name, status, by, scenarios, differences, published, portalPath,
//          flags: [{ kind, what, proposal }], firstDifference }]
// adminPath: the Twinform admin page, where a person accepts a difference by name.
export function reportPage({ instance, readAt, rows, adminPath, at = new Date().toISOString() }) {
  const c = countsOf(rows);
  const byName = (a, b) => a.name.localeCompare(b.name);
  const ready = rows.filter((r) => READY.has(r.status)).sort(byName);
  const person = rows.filter((r) => PERSON.has(r.status)).sort(byName);
  const open = rows.filter((r) => !READY.has(r.status) && !PERSON.has(r.status)).sort(byName);
  const date = (s) => (s ? String(s).slice(0, 16).replace('T', ' ') + ' UTC' : 'unknown');
  // An unproven item has not been shown to differ: only the live check can decide it.
  const differs = open.filter((r) => r.status === 'differs').length, live = open.length - differs;
  const notYet = [differs && `${differs} ${differs === 1 ? 'behaves' : 'behave'} differently for a reason nobody has named`,
    live && `${live} ${live === 1 ? 'calls' : 'call'} the ServiceNow server, so only a live check can decide ${live === 1 ? 'it' : 'them'}`].filter(Boolean).join(', and ');
  const out = [];
  out.push(`<p>Catalog read from <strong>${esc(instance)}</strong> on ${esc(date(readAt))}. Written by Twinform on ${esc(date(at))}.</p>`);
  out.push(`<p><strong>${c.ready} of ${c.items}</strong> items can go on the Jira Service Management portal now. ${c.person} wait for a person to accept a difference that is named below. ${c.open} ${c.open === 1 ? 'is' : 'are'} not explained yet${notYet ? `: ${notYet}` : ''}. The Twinform agent has rebuilt ${c.agent} of the ${c.items} items. ${c.published} ${c.published === 1 ? 'is' : 'are'} published on the portal.</p>`);
  out.push('<p>How this is checked: Twinform plays the same requester inputs through a stand-in of the ServiceNow form and through the JSM form, and compares what each shows, requires and submits. "Same" means every scenario matched. "Same on submit" means a value ServiceNow computed while the requester typed is filled in when the request is created. Nothing here is published until it is the same, or a person has accepted each difference by name.</p>');
  out.push(`<p>To accept a difference, open the item on the <a href="${esc(adminPath)}">Twinform admin page</a>.</p>`);

  out.push(`<h2>Waiting for a person (${person.length})</h2>`);
  if (person.length) {
    out.push(`<table><tbody>${head('Item', 'Status', 'What differs', 'Proposal')}`);
    for (const r of person) {
      const flags = r.flags.length ? r.flags : [{ what: '', proposal: '' }];
      flags.forEach((f, i) => {
        out.push(`<tr>${i === 0 ? `<td rowspan="${flags.length}"><strong>${esc(r.name)}</strong></td><td rowspan="${flags.length}">${esc(LABEL[r.status])}</td>` : ''}${cell(esc(f.what))}${cell(esc(f.proposal || ''))}</tr>`);
      });
    }
    out.push('</tbody></table>');
  } else out.push('<p>None.</p>');

  out.push(`<h2>Not explained yet (${open.length})</h2>`);
  if (open.length) {
    out.push(`<table><tbody>${head('Item', 'Status', 'Differences', 'First difference')}`);
    for (const r of open) out.push(`<tr>${cell(`<strong>${esc(r.name)}</strong>`)}${cell(esc(LABEL[r.status] || r.status))}${cell(esc(r.differences))}${cell(esc(r.firstDifference || ''))}</tr>`);
    out.push('</tbody></table>');
  } else out.push('<p>None.</p>');

  out.push(`<h2>Can go on the portal (${ready.length})</h2>`);
  if (ready.length) {
    out.push(`<table><tbody>${head('Item', 'Status', 'Scenarios', 'Portal')}`);
    for (const r of ready) out.push(`<tr>${cell(esc(r.name))}${cell(esc(LABEL[r.status]))}${cell(esc(r.scenarios))}${cell(r.published && r.portalPath ? `<a href="${esc(r.portalPath)}">Open on the portal</a>` : 'Not published yet')}</tr>`);
    out.push('</tbody></table>');
  } else out.push('<p>None yet.</p>');
  return { title: `Twinform migration report: ${instance}`, body: out.join('\n') };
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
export function firstDifferenceOf(result) {
  const diffs = result?.diffs || [];
  const d = diffs.find((x) => x.dim !== 'value_live') || diffs[0];
  if (!d) return (result?.losses || [])[0]?.detail || (result?.unexplained || [])[0] || 'a difference is not yet explained';
  const what = (DIM[d.dim] || ((s, j) => `${d.dim} differs (ServiceNow ${shown(s)}, JSM ${shown(j)})`))(d.example.snow, d.example.jsm);
  const when = Object.entries(d.example.scenario || {}).map(([k, v]) => `${k} = ${v || '(empty)'}`).join(', ') || 'the form opens';
  return d.var === '(form)' ? `${what}, when ${when}` : `${d.var}: ${what}, when ${when}`;
}

// What a person decides for each kind of open difference, in the words a catalog owner uses.
const DECISION = {
  reference: 'a ServiceNow table with no Jira counterpart is asked as text',
  table_choices: 'choices that came from a ServiceNow table are fixed or asked as text',
  multi_row_set: 'a multi-row set is asked as one long text question',
  always_hidden: 'a field ServiceNow kept hidden is left off the JSM form',
  read_only: 'a read-only field becomes editable',
  masked: 'a masked field shows what the requester types',
  unsupported_type: 'a field type JSM forms do not have',
  client_script: 'a client script was not carried over',
  policy_script: 'a policy script was not carried over',
  protected_script: 'a script ServiceNow hides cannot be read or rebuilt',
  requester_default: 'a field that defaults to the requester starts empty and is filled on submit',
};

// "What is left before we switch ServiceNow off?": the counts, the decisions waiting for a
// person grouped by kind (most items first), and the items nobody has explained yet.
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
    notExplained: open.slice(0, limit).map((r) => ({ item: r.name, status: LABEL[r.status] || r.status, firstDifference: r.firstDifference || null })),
    notExplainedNotListed: Math.max(0, open.length - limit),
    report: reportUrl,
  };
}

// The progress comment: what changed since the last one, and where the detail is.
export function progressComment({ now, before, reportUrl }) {
  const delta = (k) => (before ? now[k] - before[k] : 0);
  const sign = (n) => (n > 0 ? ` (${n} more than at the last update)` : n < 0 ? ` (${-n} fewer than at the last update)` : '');
  return [
    `Twinform update: ${now.ready} of ${now.items} catalog items can go on the portal now${sign(delta('ready'))}.`,
    `${now.person} wait for a person to accept a named difference; ${now.open} are not explained yet. The agent has rebuilt ${now.agent} items so far.`,
    reportUrl ? 'The report lists every item and what a person needs to decide.' : '',
  ].filter(Boolean).join(' ');
}
