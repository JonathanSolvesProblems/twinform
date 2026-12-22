// The public "try both forms" page. The two forms, the comparison and the publish verdict are the app's own
// modules (engine/, copied from src/core by tools/build-site.js); this file only draws them. Nothing the
// visitor types leaves the page.

import { ITEMS } from './items.js';
import { twinState, simplestScenario, firstDifferentAnswers, inWords } from './engine/core/parity/twin.js';
import { parityForItem, PUBLISHABLE } from './engine/core/parity/run.js';
import { choicesOf } from './engine/core/sim/snow.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.filter((x) => x !== null && x !== undefined));
  return e;
};
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const state = { at: 0, copy: 'literal', answers: {} };
const checks = new Map(); // "item|copy" -> the parity result, worked out once
const current = () => ITEMS[state.at];
const planOf = () => current()[state.copy];
const LISTS = new Set(['select', 'multiple_choice', 'yes_no', 'numeric_scale', 'lookup_select']);

const WHY = {
  visible: (r) => (r.snow.shown ? 'ServiceNow asks this. This form does not.' : r.snow.held ? 'ServiceNow fills this in itself and never asks it.' : 'ServiceNow does not ask this with these answers.'),
  mandatory: (r) => (r.snow.required ? 'ServiceNow requires an answer here.' : 'ServiceNow does not require an answer here.'),
  readOnly: (r) => (r.snow.readOnly ? 'ServiceNow locks this field.' : 'ServiceNow lets the requester change this field.'),
  value_live: (r) => (r.snow.value ? `ServiceNow shows "${r.snow.value}" here.` : 'ServiceNow leaves this empty.'),
};

function answer(name, value) {
  state.answers = { ...state.answers, [name]: value };
  setTimeout(draw); // after a Tab has moved the focus, so draw() can give it back
}

// One question on one form, as a control the visitor can answer. Both forms take the same answers.
function control(v, side, id) {
  const common = { id, disabled: !!side.readOnly };
  if (side.table) return el('div', { className: 'table' }, 'A table with several rows');
  if (!v) return el('textarea', { ...common, rows: 2, placeholder: 'One row per line' });
  if (v.type === 'checkbox') {
    return el('label', { className: 'tick' }, el('input', { ...common, type: 'checkbox', checked: side.value === 'Ticked', onchange: (e) => answer(v.name, String(e.target.checked)) }), ' Yes');
  }
  if (LISTS.has(v.type)) {
    const choices = choicesOf(v);
    const chosen = choices.find((c) => c.label === side.value);
    const s = el('select', { ...common, onchange: (e) => answer(v.name, e.target.value) });
    if (v.includeNone || !chosen) s.append(el('option', { value: '', textContent: 'Select...', selected: !chosen }));
    for (const c of choices) if (c.value !== '') s.append(el('option', { value: c.value, textContent: c.label, selected: c === chosen }));
    return s;
  }
  const typed = { ...common, value: side.value, onchange: (e) => answer(v.name, e.target.value) };
  if (v.type === 'date') return el('input', { ...typed, type: 'date' });
  if (v.type === 'multi_line') return el('textarea', { ...typed, rows: 2 });
  return el('input', { ...typed, type: 'text' });
}

// Red is a difference nobody has explained; amber is one Twinform named, which waits for a person.
function question(v, side, label, where, marks, named = false) {
  const id = `${where}-${v ? v.name : label}`;
  const mark = marks.length ? (named ? ' named' : ' wrong') : '';
  const notes = marks.map((m) => el('p', { className: 'why' }, m));
  if (!side.shown) {
    return el('div', { className: `q gone${mark}` }, el('p', {}, `Not shown: ${label}${side.held ? `, which ServiceNow would hold as "${side.held}"` : ''}`), ...notes);
  }
  return el('div', { className: `q${mark}` },
    el(v?.type === 'checkbox' || side.table ? 'div' : 'label', { className: 'name', ...(v?.type === 'checkbox' || side.table ? {} : { htmlFor: id }) }, label, side.required ? el('span', { className: 'star', title: 'required' }, ' *') : null, side.readOnly ? el('span', { className: 'note' }, ' read-only') : null),
    control(v, side, id), ...notes);
}

function draw() {
  const { item } = current();
  const focus = document.activeElement?.id;
  const t = twinState(item, planOf(), state.answers);
  const named = (r) => state.copy === 'rebuilt' && !!r.explained;
  const by = new Map(item.variables.map((v) => [v.name, v]));
  $('twin').replaceChildren(
    el('h3', {}, 'ServiceNow'), el('h3', {}, state.copy === 'literal' ? 'JSM, copied field for field' : 'JSM, rebuilt by Twinform'),
    ...t.rows.flatMap((r) => [
      question(by.get(r.var), r.snow, r.label, 'snow', []),
      question(by.get(r.var), r.jsm, r.jsmLabel, 'jsm', r.rowsNotCompared ? [] : [...r.differs.map((d) => WHY[d](r)), ...(named(r) ? ['Twinform names this one. It waits for a person to accept it.'] : [])], named(r)),
    ]),
  );
  $('verdict').className = !t.differ ? 'good' : t.rows.every((r) => !r.differs.length || named(r)) ? 'waits' : 'bad';
  $('verdict').textContent = t.differ ? `${count(t.differ, 'question differs', 'questions differ')} with these answers` : 'Both forms ask, require and show the same with these answers';
  $('unproven').textContent = t.unproven.length ? `This form also calls ServiceNow's server (${t.unproven.join(', ')}), which nothing outside ServiceNow can run, so the left side may be missing what the server would fill in.` : '';
  if (focus && focus !== document.activeElement?.id) document.getElementById(focus)?.focus();
}

// The whole check: every combination of answers that changes the form, on this page, in the visitor's browser.
function check() {
  const { item } = current();
  const key = `${state.at}|${state.copy}`;
  if (!checks.has(key)) {
    const t0 = performance.now();
    const result = parityForItem(item, planOf());
    const words = inWords(item);
    const ms = performance.now() - t0;
    // What is sent differs because what is shown does: one line for the two.
    const shown = new Set(result.diffs.filter((d) => d.dim === 'value_live').map((d) => d.var));
    checks.set(key, { result, ms, diffs: result.diffs.filter((d) => d.dim !== 'value_submitted' || !shown.has(d.var)).map((d) => {
      const s = simplestScenario(item, planOf(), d, { until: Date.now() + 1500 });
      return { ...d, answers: s.scenario, when: Object.entries(s.scenario).map(([k, v]) => words(k, v)).join(' and ') };
    }) });
  }
  return checks.get(key);
}

const DIM = { visible: 'asked on one form only', mandatory: 'required on one form only', readOnly: 'locked on one form only', value_live: 'shows a different answer', value_submitted: 'sent with a different answer', submit: 'one form cannot be sent' };

// A question by its label where the app's note uses its variable name.
const labelled = (text) => current().item.variables.reduce((s, v) => s.replace(new RegExp(`\\b${v.name}\\b`, 'g'), () => (/_/.test(v.name) ? `"${v.label}"` : v.name)), text);

function drawCheck() {
  const { result, ms, diffs } = check();
  const ok = PUBLISHABLE.has(result.status);
  const { differs, unproven } = result.counts;
  const found = [differs ? `${differs === result.scenarios ? 'Every one' : differs} ${differs === 1 || differs === result.scenarios ? 'gives' : 'give'} a different form.` : '', unproven ? `${unproven} cannot be decided without ServiceNow's server, so Twinform does not call them the same.` : ''].filter(Boolean);
  $('played').textContent = `Twinform filled in both forms with ${count(result.scenarios, 'combination', 'combinations')} of answers, here in your browser, in ${Math.max(1, Math.round(ms))} ms. ${found.join(' ') || 'All of them behave the same.'}`;
  $('diffs').replaceChildren(...diffs.map((d) => el('li', {},
    el('strong', {}, d.label || (d.var === '(form)' ? 'The form' : d.var)), `: ${DIM[d.dim] || d.dim}${d.when ? `, when ${d.when}` : ''}. `,
    el('button', { type: 'button', className: 'link', onclick: () => { state.answers = { ...d.answers }; draw(); $('verdict').scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); } }, 'Show it above'))));
  const waits = result.losses.length;
  $('gate').className = ok ? 'good' : result.unexplained.length ? 'bad' : 'waits';
  $('gate').textContent = ok ? 'Publish: allowed. It behaves the same, so it can go on the portal.'
    : result.unexplained.length ? 'Publish: refused. It behaves differently and nobody has explained why.'
      : `Publish: refused until a person decides. ${count(waits, 'decision waits', 'decisions wait')}.`;
  $('waits').replaceChildren(...(ok || result.unexplained.length ? [] : result.losses.map((l) => el('li', {}, labelled(l.detail)))));
}

function open(at, copy) {
  Object.assign(state, { at, copy });
  for (const b of document.querySelectorAll('#items button')) b.setAttribute('aria-pressed', String(+b.dataset.at === at));
  for (const b of document.querySelectorAll('#copies button')) b.setAttribute('aria-pressed', String(b.dataset.copy === copy));
  $('about').textContent = current().about;
  draw();
  $('played').textContent = 'Playing every combination of answers on both forms...';
  $('diffs').replaceChildren(); $('waits').replaceChildren();
  $('gate').className = ''; $('gate').textContent = '';
  setTimeout(() => { if (state.at === at && state.copy === copy) drawCheck(); }, 30);
}

$('items').replaceChildren(...ITEMS.map((x, i) => el('button', { type: 'button', 'data-at': String(i), onclick: () => { state.answers = firstDifferentAnswers(x.item, x.literal); open(i, 'literal'); } }, x.item.name)));
for (const b of document.querySelectorAll('#copies button')) b.addEventListener('click', () => open(state.at, b.dataset.copy));
$('again').addEventListener('click', () => { state.answers = {}; draw(); });
state.answers = firstDifferentAnswers(ITEMS[0].item, ITEMS[0].literal);
open(0, 'literal');
document.body.dataset.ready = 'yes';
