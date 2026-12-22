// The agent is asked to end with plain sentences for the migration owner, but a model can still
// write markdown (a run of " - **Label:** text" bullets). A prompt cannot promise a format, so the
// page does not rely on it: this turns the summary into paragraphs of plain and bold segments,
// which the admin page draws with UI Kit's Text and Strong instead of showing raw asterisks.

export function summaryParts(text) {
  const blocks = String(text || '')
    // A bullet written inline (" - **Plant list:** ...") or on its own line starts a new paragraph.
    .replace(/\s+-\s+(?=\*\*)/g, '\n')
    .split(/\n+/)
    .map((b) => b.replace(/^\s*(?:[-*•]|#{1,6})\s+/, '').trim())
    .filter(Boolean);
  return blocks.map((b) => {
    const segs = [];
    const re = /\*\*(.+?)\*\*/g;
    let at = 0;
    for (let m = re.exec(b); m; m = re.exec(b)) {
      if (m.index > at) segs.push({ text: b.slice(at, m.index) });
      segs.push({ text: m[1], bold: true });
      at = m.index + m[0].length;
    }
    if (at < b.length) segs.push({ text: b.slice(at) });
    // An asterisk pair left unmatched is markdown, not text a person wrote.
    return segs.map((s) => ({ ...s, text: s.text.replace(/\*\*/g, '') })).filter((s) => s.text);
  });
}

// What the page calls each kind of difference, in the words of the person who owns the form.
const KIND = {
  reference: 'looked up in a table', table_choices: 'list from a table', multi_row_set: 'table asked as text',
  always_hidden: 'not on the form', read_only: 'can be changed', read_only_lost: 'can be changed', masked: 'not masked',
  unsupported_type: 'part of the form', client_script: 'script', policy_script: 'script in a policy',
  protected_script: 'hidden script', script_unseen: 'script to check', policy_condition: 'filled in from outside',
  person_decision: 'your decision', requester_default: 'starts empty', server_default: 'filled in by ServiceNow',
  policy_unseen: 'policy to check', note_condition: 'note for some answers', attachment: 'attachment not asked for', format_check: 'format of the answer',
  tick_group: 'one box of several', cannot_answer: 'cannot be answered', server_lookup: 'looked up on the server', value_after_submit: 'filled in after sending',
  url_parameter: 'from the page link', not_needed: 'no effect', platform_gap: 'not possible in Jira', other: 'other',
};
export const kindWords = (kind) => KIND[kind] || String(kind || '').replace(/_/g, ' ');

// "unit_price (value_live)" and "unproven: GlideRecord in script:Get price", as the check names them, in
// a sentence with the question's own label.
const WAY = {
  visible: 'whether it is asked', mandatory: 'whether it is required', readOnly: 'whether it can be changed',
  value_live: 'its answer while the form is filled in', value_submitted: 'the answer that is sent',
};
export function unexplainedWords(list, diffs = []) {
  const labelOf = (name) => diffs.find((d) => d.var === name)?.label || name;
  return [...new Set((list || []).map((u) => {
    const ran = /^unproven: (.+) in ([^]+)$/.exec(u);
    if (ran) {
      const [, kind, name] = /^(?:(script|policy-script|policy):)?([^]*)$/.exec(ran[2]);
      return kind ? `the ${kind === 'script' ? 'script' : 'policy'} "${name}" uses something Twinform cannot run (${ran[1]})` : `"${labelOf(name)}" depends on something Twinform cannot run (${ran[1]})`;
    }
    const [, name, way] = /^([^]+) \((\w+)\)$/.exec(u) || [];
    if (name === '(form)') return 'whether the form can be sent';
    return WAY[way] ? `"${labelOf(name)}": ${WAY[way]}` : u;
  }))];
}
