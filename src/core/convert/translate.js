// Pieces every converter shares, with or without the model: variable types to JSM question
// types, ServiceNow conditions to JSM checks, and the default each variable starts on.

import { INPUT_TYPES, LAYOUT_TYPES } from '../snow/catalog.js';
import { choicesOf, isRequesterDefault, mandatoryOnPortal, checkboxDefault } from '../sim/snow.js';

export { isRequesterDefault, mandatoryOnPortal };


export function questionFor(v) {
  const base = { var: v.name, label: v.label, description: v.helpText || v.tooltip || '', required: mandatoryOnPortal(v) };
  const choices = choicesOf(v);
  const fromTable = (v.lookupTable || v.choiceTable) && !v.choices.length;
  switch (v.type) {
    case 'single_line': case 'wide_single_line': case 'duration': return { q: { ...base, type: 'ts' } };
    case 'ip_address': return { q: { ...base, type: 'ts', regex: { pattern: '^((\\d{1,3}\\.){3}\\d{1,3}|[0-9A-Fa-f:]*:[0-9A-Fa-f:.]+)$', message: 'Enter an IP address' } } };
    case 'masked': return { q: { ...base, type: 'ts' }, flag: { kind: 'masked', detail: 'Masked input is shown in clear text on a JSM form.' } };
    case 'multi_line': case 'html': return { q: { ...base, type: 'tl' } };
    case 'email': return { q: { ...base, type: 'te' } };
    case 'url': return { q: { ...base, type: 'tu' } };
    case 'date': return { q: { ...base, type: 'da' } };
    case 'date_time': return { q: { ...base, type: 'dt' } };
    case 'select':
    case 'lookup_select':
      if (v.choicesUnavailable) return { q: { ...base, type: 'cd', choices }, flag: { kind: 'table_choices', detail: `Choices come from the ${v.choicesUnavailable.table} table, but ${v.choicesUnavailable.reason} (ServiceNow answered ${v.choicesUnavailable.status}); the JSM list has no choices.` } };
      if (v.choicesTruncated) return { q: { ...base, type: 'cd', choices }, flag: { kind: 'table_choices', detail: `Choices come from the ${v.lookupTable} table, which has more rows than the 200 copied; the JSM list is incomplete.` } };
      return { q: { ...base, type: 'cd', choices }, flag: fromTable ? { kind: 'table_choices', detail: `Choices come from the ${v.lookupTable || v.choiceTable} table; they are copied as fixed choices when read from the instance.` } : null };
    case 'multiple_choice': case 'yes_no': case 'numeric_scale': return { q: { ...base, type: 'cs', choices } };
    case 'checkbox': return { q: { ...base, type: 'cm', checkbox: true, choices: [{ value: 'true', label: v.label }] } };
    case 'list_collector': case 'lookup_multiple_choice':
      // A list of people is a multi-user question on a JSM form.
      if (v.type === 'list_collector' && (v.listTable || v.reference) === 'sys_user') return { q: { ...base, type: 'um' } };
      return { q: { ...base, type: 'cl', choices }, flag: fromTable || !choices.length ? { kind: 'table_choices', detail: `Choices come from the ${v.lookupTable || v.choiceTable || v.reference || 'source'} table.` } : null };
    case 'requested_for': return { q: { ...base, type: 'us' } };
    case 'reference':
      if (v.reference === 'sys_user') return { q: { ...base, type: 'us' } };
      return { q: { ...base, type: 'ts' }, flag: { kind: 'reference', detail: `Points at ServiceNow table ${v.reference || '(unknown)'}, which has no counterpart in Jira; asked as text.` } };
    case 'attachment': return { q: { ...base, type: 'at' } };
    default: return { q: null, flag: { kind: 'unsupported_type', detail: `Variable type ${v.type} has no JSM form equivalent.` } };
  }
}

export function defaultFor(v) {
  if (v.defaultValue && !/^javascript:/i.test(v.defaultValue)) return checkboxDefault(v);
  if (v.type === 'yes_no') return v.includeNone ? '' : 'Yes';
  if ((v.type === 'select' && !v.includeNone) || (v.type === 'multiple_choice' && !v.doNotSelectFirst)) return v.choices[0]?.value ?? '';
  return '';
}

const CHOICEISH = new Set(['select', 'lookup_select', 'multiple_choice', 'yes_no', 'numeric_scale', 'list_collector', 'lookup_multiple_choice']);

// One ServiceNow term to one JSM check, or an error saying why not.
export function termToCheck(term, varsByName) {
  const v = varsByName.get(term.variable);
  if (!v) return { error: `condition reads ${term.field}, which is not a variable on this item` };
  if (!INPUT_TYPES.has(v.type)) return { error: `condition reads ${v.name}, a ${v.type} that is not a question` };
  const val = term.value;
  if (/^javascript:/i.test(val)) return { error: `condition compares ${v.name} with a value ServiceNow works out (${val.slice(0, 60)})` };
  if (v.type === 'checkbox') {
    if ((term.op === '=' && val === 'true') || (term.op === '!=' && val === 'false')) return { check: { var: v.name, op: 'in', values: ['true'] } };
    if ((term.op === '=' && val === 'false') || (term.op === '!=' && val === 'true')) return { check: { var: v.name, op: 'notin', values: ['true'] } };
  }
  const choice = CHOICEISH.has(v.type);
  switch (term.op) {
    case '=': return { check: { var: v.name, op: choice ? 'in' : 'eq', values: [val] } };
    case '!=': return { check: { var: v.name, op: choice ? 'notin' : 'neq', values: [val] } };
    case 'ISEMPTY': case 'EMPTYSTRING': return { check: { var: v.name, op: 'empty', values: [] } };
    case 'ISNOTEMPTY': return { check: { var: v.name, op: 'notempty', values: [] } };
    case 'LIKE': return { check: { var: v.name, op: 'contains', values: [val] } };
    case 'NOT LIKE': case 'DOESNOTCONTAIN': return { check: { var: v.name, op: 'notcontains', values: [val] } };
    case 'IN': return choice ? { check: { var: v.name, op: 'in', values: val.split(',') } } : { error: `IN on the text variable ${v.name}` };
    case 'NOT IN': return choice ? { check: { var: v.name, op: 'notin', values: val.split(',') } } : { error: `NOT IN on the text variable ${v.name}` };
    case '>': return { check: { var: v.name, op: 'gt', values: [val] } };
    case '>=': return { check: { var: v.name, op: 'gte', values: [val] } };
    case '<': return { check: { var: v.name, op: 'lt', values: [val] } };
    case '<=': return { check: { var: v.name, op: 'lte', values: [val] } };
    case 'BETWEEN': return { check: { var: v.name, op: 'between', values: val.split('@') } };
    default: return { error: `operator ${term.op} (in "${term.raw}") has no JSM form equivalent` };
  }
}

// A parsed ServiceNow query to a DNF of JSM checks: OR over groups of AND.
export function queryToDnf(query, varsByName, cap = 64) {
  if (!query) return { dnf: [] };
  const out = [];
  for (const clauses of query.groups) {
    let partial = [[]];
    for (const terms of clauses) {
      const options = [];
      for (const t of terms) {
        const r = termToCheck(t, varsByName);
        if (r.error) return { error: r.error };
        options.push(r.check);
      }
      const next = [];
      for (const p of partial) for (const o of options) next.push([...p, o]);
      partial = next;
      if (partial.length > cap) return { error: `condition expands past ${cap} combinations` };
    }
    out.push(...partial);
  }
  return { dnf: out };
}

export function dnfAnd(a, b, cap = 64) {
  if (!a.length) return b;
  if (!b.length) return a;
  const out = [];
  for (const x of a) for (const y of b) out.push([...x, ...y]);
  return out.length > cap ? null : out;
}

export const dnfKey = (t, dnf) => `${t}:${JSON.stringify(dnf)}`;

// Variables, in form order, with the headers that precede them (labels, container titles).
export function inputsWithHeaders(item) {
  const out = [];
  let pending = null;
  const emittedSets = new Set();
  for (const v of item.variables) {
    if (v.type === 'mrvs_column') {
      const set = item.sets.find((s) => s.sysId === v.variableSet);
      if (set && !emittedSets.has(set.sysId)) {
        emittedSets.add(set.sysId);
        const cols = item.variables.filter((x) => x.variableSet === set.sysId).map((x) => x.label);
        out.push({
          v: { name: set.name, label: set.title || set.name, type: 'multi_line', mandatory: false, helpText: `One row per line: ${cols.join(' | ')}`, choices: [], defaultValue: '' },
          header: pending,
          mrvs: set,
        });
        pending = null;
      }
      continue;
    }
    if (v.type === 'label' || v.type === 'rich_text_label' || v.type === 'container_start') {
      if (v.label && v.label.trim()) pending = v.label.trim();
      continue;
    }
    if (LAYOUT_TYPES.has(v.type)) continue;
    if (!INPUT_TYPES.has(v.type)) continue;
    out.push({ v, header: pending });
    pending = null;
  }
  return out;
}
