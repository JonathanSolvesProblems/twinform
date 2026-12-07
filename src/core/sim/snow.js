// A stand-in for a ServiceNow catalog form on the Service Portal: variable defaults,
// catalog UI policies, and catalog client scripts run against a g_form stand-in.
//
// It is graded against the live ServiceNow portal (tools/live-snow.js, results/live-snow-sample.json). Every semantic choice
// it makes that the platform documentation does not pin down is listed in ASSUMPTIONS, and
// anything it cannot execute (server calls, DOM access, unknown APIs) is recorded in
// log.unsupported so a result that depends on it is reported as unproven, never as a pass.

import vm from 'node:vm';
import { evalQuery, termsOf } from '../snow/query.js';
import { INPUT_TYPES } from '../snow/catalog.js';
import { REQUESTER } from '../rules/engine.js';
// "The person filling the form", the most common default in a ServiceNow catalog. A Requested For
// variable with no default starts on that person too (A12).
export const isRequesterDefault = (v) => (v.type === 'requested_for' && !v.defaultValue)
  || /^javascript:\s*gs\.getUserID\(\)\s*;?\s*$/i.test(v.defaultValue || '');
// Whether the portal requires the variable when the form loads: its Mandatory box, and always for
// a Requested For variable (A12).
export const mandatoryOnPortal = (v) => !!v.mandatory || v.type === 'requested_for';
// A checkbox default written "True" or "FALSE" is the value "true" or "false" on the portal (seen on
// Developer Laptop (Mac)).
export const checkboxDefault = (v) => (v.type === 'checkbox' && /^(true|false)$/i.test(v.defaultValue || '') ? v.defaultValue.toLowerCase() : v.defaultValue);


export const ASSUMPTIONS = {
  A1: 'g_form.setDisplay(false) on a mandatory variable with no value does nothing (the platform keeps it visible).',
  A2: 'g_form.setReadOnly(true) on a mandatory variable with no value does nothing.',
  A3: 'A UI policy action with "Clear the variable value" clears the value when the policy condition is true.',
  A4: 'Form load order: defaults, onLoad client scripts, onChange client scripts with isLoading=true, then UI policies marked On load, in order.',
  A5: 'On a change: onChange client scripts for that variable run first, then the UI policies whose condition names it, in order.',
  A6: 'g_form.setValue fires the target variable\'s onChange scripts and UI policies when the value changes.',
  A7: 'A select box without "Include none" and a multiple choice without "Do not select first" start on their first choice; a Yes/No without "Include none" starts on Yes.',
  A8: 'UI policy scripts and client scripts run on the portal when their UI type is Mobile / Service Portal or All.',
  A9: 'An "Execute if false" policy script runs only when "Reverse if false" is set.',
  A10: 'A script ServiceNow hides (protected application record, code returned empty) is not run: every scenario in which it would run is unproven.',
  A11: 'A default of gs.getUserID() is the person filling the form; both sides are compared on the same symbol for that person.',
  A12: 'A Requested For variable with no default starts on the person filling the form (ServiceNow documents this), and the portal requires it whatever its Mandatory box says (not documented; seen on the live portal on Miro, Apple USB-C charge cable and Create/Update Plant, tools/live-snow.js).',
  A13: 'g_form.setMandatory(true) on a hidden variable with no value shows it, and it stays shown until something hides it again; one with a value stays hidden. A UI policy action that makes a variable mandatory and hidden at once therefore leaves an empty one shown (seen on the live portal on Manage Knowledge Ownership Group).',
  A14: 'Choices with the same order number are listed by value, ignoring case (src/core/snow/catalog.js), so a select box without "Include none" starts on the first of them by value (seen on the live portal on Loaner Laptop, Request for Backup, Install Software, Create a Standalone Schema).',
  A15: 'A checkbox default written "True" or "FALSE" is the value "true" or "false" (seen on the live portal on Developer Laptop (Mac)).',
  A16: 'A requester cannot empty a select box or Yes/No without "Include none", nor a multiple choice that starts on a choice; scenarios do not offer that answer and the stand-in refuses it (seen on the live portal on Submit Tissue Request).',
};

const PORTAL_UI_TYPES = new Set(['1', '10']);

function initialValue(v, log) {
  if (isRequesterDefault(v)) return REQUESTER;
  if (v.defaultValue) {
    if (/^javascript:/i.test(v.defaultValue)) {
      log.unproven.push({ kind: 'dynamic_default', api: 'default value', in: v.name, detail: v.defaultValue.slice(0, 120) });
      return '';
    }
    return checkboxDefault(v);
  }
  if (v.type === 'checkbox') return 'false';
  if (v.type === 'yes_no') return v.includeNone ? '' : 'Yes';
  if ((v.type === 'select' && !v.includeNone) || (v.type === 'multiple_choice' && !v.doNotSelectFirst)) {
    return v.choices.length ? v.choices[0].value : '';
  }
  return '';
}

export function choicesOf(v) {
  if (v.type === 'yes_no') return [{ value: 'Yes', label: 'Yes' }, { value: 'No', label: 'No' }];
  if (v.type === 'checkbox') return [{ value: 'true', label: 'checked' }, { value: 'false', label: 'unchecked' }];
  if (v.type === 'numeric_scale') {
    const out = [];
    for (let i = v.scaleMin; i <= v.scaleMax && out.length < 20; i++) out.push({ value: String(i), label: String(i) });
    return out;
  }
  return v.choices.map((c) => ({ value: c.value, label: c.label }));
}

export function createSnowForm(item) {
  // unsupported: everything the stand-in could not run (informational).
  // unproven: the subset that may have changed what the form shows or holds, which makes a
  // scenario's ServiceNow side uncertain: a write after an unsupported read in the same
  // script, a callback that never ran, a dynamic default, an unreadable condition.
  // platform: a platform rule learnt from the live portal that changed the form (A13), so an
  // engine change can tell which items it touches (src/core/version.js).
  const log = { unsupported: [], unproven: [], errors: [], messages: [], platform: [] };
  const vars = new Map(item.variables.map((v) => [v.name, v]));
  const setByName = new Map(item.sets.map((s) => [s.name, s]));
  const setById = new Map(item.sets.map((s) => [s.sysId, s]));
  const state = new Map();

  // Ancestors: enclosing containers, and the variable set as a container of its own.
  const ancestors = new Map();
  const stack = [];
  for (const v of item.variables) {
    if (v.type === 'container_end') {
      stack.pop();
      continue;
    }
    const anc = [...stack];
    if (v.variableSet && setById.get(v.variableSet)?.name) anc.push(setById.get(v.variableSet).name);
    ancestors.set(v.name, anc);
    if (v.type === 'container_start') stack.push(v.name);
  }

  const resolve = (field) => {
    if (field == null) return null;
    let f = String(field);
    if (f.startsWith('variables.')) f = f.slice(10);
    if (f.startsWith('IO:')) {
      const v = item.variables.find((x) => x.sysId === f.slice(3));
      return v ? v.name : null;
    }
    if (vars.has(f) || setByName.has(f)) return f;
    return null;
  };

  const st = (name) => state.get(name);
  const isEffectivelyVisible = (name) => {
    const s = st(name);
    if (!s || !s.visible) return false;
    return (ancestors.get(name) || []).every((a) => !st(a) || st(a).visible);
  };

  // ---- g_form stand-in -------------------------------------------------------------
  let depth = 0;
  let current = null; // the script or policy currently running, for the log
  const frames = []; // one per running script: { label, sawUnsupported }
  const unsupported = (api, detail = '') => {
    log.unsupported.push({ kind: 'api', api, detail, in: current });
    if (frames.length) frames[frames.length - 1].sawUnsupported = true;
  };
  const wrote = (name, what) => {
    if (frames.some((f) => f.sawUnsupported)) {
      log.unproven.push({ kind: 'tainted_write', api: what, detail: `${name} written after a call the stand-in cannot run`, in: current });
    }
  };

  function setValue(name, value, fromUser = false) {
    const s = st(name);
    if (!s) return;
    const nv = value == null ? '' : String(value);
    wrote(name, 'setValue');
    const old = s.value;
    s.value = nv;
    if (old !== nv) change(name, old, nv, fromUser);
  }

  function setDisplay(name, show) {
    const s = st(name);
    if (!s) return;
    wrote(name, 'setDisplay');
    if (!show && s.mandatory && s.value === '' && vars.has(name)) return; // A1
    s.visible = !!show;
  }

  function setMandatory(name, m) {
    const s = st(name);
    wrote(name, 'setMandatory');
    if (!s) return;
    s.mandatory = !!m;
    if (m && s.value === '' && vars.has(name) && !s.visible) { // A13
      s.visible = true;
      log.platform.push({ rule: 'A13', in: name });
    }
  }

  function setReadOnly(name, ro) {
    const s = st(name);
    if (!s) return;
    wrote(name, 'setReadOnly');
    if (ro && s.mandatory && s.value === '') return; // A2
    s.readOnly = !!ro;
  }

  const gForm = {
    getValue: (f) => { const n = resolve(f); return n && st(n) ? st(n).value : ''; },
    setValue: (f, val) => { const n = resolve(f); if (n) setValue(n, val); else unsupported('g_form.setValue', `unknown field ${f}`); },
    clearValue: (f) => { const n = resolve(f); if (n) setValue(n, ''); },
    getBooleanValue: (f) => { const n = resolve(f); const x = n && st(n) ? st(n).value : ''; return x === 'true' || x === 'Yes'; },
    getIntValue: (f) => { const n = resolve(f); return parseInt(n && st(n) ? st(n).value : '', 10) || 0; },
    getDecimalValue: (f) => { const n = resolve(f); return parseFloat(n && st(n) ? st(n).value : '') || 0; },
    getDisplayValue: (f) => {
      const n = resolve(f);
      if (!n || !st(n)) return '';
      const v = vars.get(n);
      const c = v && choicesOf(v).find((x) => x.value === st(n).value);
      return c ? c.label : st(n).value;
    },
    setDisplay: (f, show) => { const n = resolve(f); if (n) setDisplay(n, show); },
    setVisible: (f, show) => { const n = resolve(f); if (n) setDisplay(n, show); },
    isVisible: (f) => { const n = resolve(f); return n ? isEffectivelyVisible(n) : false; },
    setMandatory: (f, m) => { const n = resolve(f); if (n) setMandatory(n, m); },
    isMandatory: (f) => { const n = resolve(f); return !!(n && st(n) && st(n).mandatory); },
    setReadOnly: (f, ro) => { const n = resolve(f); if (n) setReadOnly(n, ro); },
    setReadonly: (f, ro) => { const n = resolve(f); if (n) setReadOnly(n, ro); },
    setDisabled: (f, ro) => { const n = resolve(f); if (n) setReadOnly(n, ro); },
    isReadOnly: (f) => { const n = resolve(f); return !!(n && st(n) && st(n).readOnly); },
    addOption: (f, value, label, index) => {
      const n = resolve(f);
      if (!n || !st(n)) return;
      const opts = st(n).options;
      if (opts.some((o) => o.value === String(value))) return;
      const o = { value: String(value), label: label == null ? String(value) : String(label) };
      if (index == null || index >= opts.length) opts.push(o); else opts.splice(index, 0, o);
    },
    removeOption: (f, value) => {
      const n = resolve(f);
      if (!n || !st(n)) return;
      st(n).options = st(n).options.filter((o) => o.value !== String(value));
      if (st(n).value === String(value)) setValue(n, st(n).options[0]?.value ?? '');
    },
    clearOptions: (f) => { const n = resolve(f); if (n && st(n)) st(n).options = []; },
    getLabelOf: (f) => { const n = resolve(f); return n && st(n) ? st(n).label : ''; },
    setLabelOf: (f, label) => { const n = resolve(f); if (n && st(n)) st(n).label = String(label); },
    showFieldMsg: (f, msg, type) => log.messages.push({ field: resolve(f), msg: String(msg), type: type || 'info' }),
    hideFieldMsg: () => {},
    hideAllFieldMsgs: () => {},
    addInfoMessage: (msg) => log.messages.push({ msg: String(msg), type: 'info' }),
    addErrorMessage: (msg) => log.messages.push({ msg: String(msg), type: 'error' }),
    clearMessages: () => {},
    hasField: (f) => resolve(f) != null,
    getFieldNames: () => [...vars.keys()],
    getTableName: () => item.table,
    getSysId: () => '-1',
    getUniqueValue: () => '-1',
    isNewRecord: () => true,
    flash: () => {},
    submit: () => unsupported('g_form.submit'),
    getReference: (f) => unsupported('g_form.getReference', String(f)),
    getControl: (f) => { unsupported('g_form.getControl', String(f)); return null; },
    getElement: (f) => { unsupported('g_form.getElement', String(f)); return null; },
  };
  const gFormProxy = new Proxy(gForm, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'symbol') return undefined;
      return () => unsupported(`g_form.${String(prop)}`);
    },
  });

  // Anything that reaches the server or the page is recorded, and returns an inert stub.
  const inert = (api) => {
    const fn = function (...args) {
      unsupported(api, args.map((a) => (typeof a === 'string' ? a : typeof a)).join(', ').slice(0, 120));
      if (args.some((a) => typeof a === 'function')) {
        log.unproven.push({ kind: 'callback_skipped', api, detail: 'a callback passed here never runs in the stand-in', in: current });
      }
      return proxy;
    };
    const proxy = new Proxy(fn, {
      get: (_t, prop) => (prop === Symbol.toPrimitive ? () => '' : prop === 'then' ? undefined : inert(`${api}.${String(prop)}`)),
      construct: (_t, args) => {
        unsupported(`new ${api}`, args.map((a) => (typeof a === 'string' ? a : typeof a)).join(', ').slice(0, 120));
        return proxy;
      },
    });
    return proxy;
  };

  const sandbox = {
    g_form: gFormProxy,
    g_user: inert('g_user'),
    g_scratchpad: {},
    g_service_catalog: inert('g_service_catalog'),
    GlideAjax: inert('GlideAjax'),
    GlideRecord: inert('GlideRecord'),
    GlideDateTime: inert('GlideDateTime'),
    spModal: inert('spModal'),
    top: inert('top'), window: inert('window'), document: inert('document'),
    jQuery: inert('jQuery'), $: inert('$'), $j: inert('$j'),
    alert: inert('alert'), confirm: inert('confirm'), getMessage: (m) => String(m),
    setTimeout: (fn) => { unsupported('setTimeout'); return 0; },
    console: { log: () => {}, info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    __a: [],
  };
  const ctx = vm.createContext(sandbox);
  const compiled = new Map();

  function runScript(src, fnName, args, label) {
    if (!src || !src.trim()) return undefined;
    const key = `${fnName}\u0000${src}`;
    let script = compiled.get(key);
    if (!script) {
      try {
        script = new vm.Script(`(function(){\n${src}\n;if (typeof ${fnName} !== 'function') return '__nofn__';\nreturn ${fnName}.apply(null, __a);\n})()`);
      } catch (e) {
        log.errors.push({ in: label, error: `syntax: ${e.message}` });
        compiled.set(key, null);
        return undefined;
      }
      compiled.set(key, script);
    }
    if (!script) return undefined;
    const prev = current;
    current = label;
    frames.push({ label, sawUnsupported: false });
    sandbox.__a = args;
    try {
      const r = script.runInContext(ctx, { timeout: 200 });
      return r === '__nofn__' ? undefined : r;
    } catch (e) {
      log.errors.push({ in: label, error: String(e && e.message ? e.message : e).slice(0, 200) });
      log.unproven.push({ kind: 'script_error', api: label, detail: String(e && e.message ? e.message : e).slice(0, 200), in: label });
      return undefined;
    } finally {
      frames.pop();
      current = prev;
    }
  }

  // A10: ServiceNow hides the code of records in its own protected applications, and the
  // Table API returns their script empty. Such a script is not one that does nothing: every
  // scenario in which it would run is unproven, with the reason.
  function runHidden(label) {
    log.unproven.push({ kind: 'protected_script', api: 'protected script', in: label, detail: 'ServiceNow hides this script\'s code (a protected application record), so the stand-in cannot run it.' });
  }
  const runCs = (cs, fnName, args) => (cs.hidden ? runHidden(`script:${cs.name}`) : runScript(cs.script, fnName, args, `script:${cs.name}`));

  // ---- UI policies ------------------------------------------------------------------
  const onPortal = (x) => PORTAL_UI_TYPES.has(String(x.uiType));
  const policiesByVar = new Map();
  for (const p of item.policies) {
    for (const t of termsOf(p.condition)) {
      const n = t.variable;
      if (!policiesByVar.has(n)) policiesByVar.set(n, []);
      if (!policiesByVar.get(n).includes(p)) policiesByVar.get(n).push(p);
    }
  }

  function condValue(term) {
    const n = resolve(term.variable) || resolve(term.field);
    return n && st(n) ? st(n).value : '';
  }

  function applyPolicy(p) {
    const { result, unsupported: bad } = evalQuery(p.condition, (field) => {
      const term = termsOf(p.condition).find((t) => t.field === field);
      return term ? condValue(term) : '';
    });
    if (bad.length) log.unproven.push({ kind: 'condition', api: 'condition', in: `policy:${p.name}`, detail: bad.map((t) => t.raw).join(' ^ ') });
    if (!result && !p.reverseIfFalse) return;
    const flip = (x) => (x === 'ignore' ? null : result ? x === 'true' : x !== 'true');
    for (const a of p.actions) {
      const n = resolve(a.variable);
      if (!n) continue;
      const vis = flip(a.visible);
      const man = flip(a.mandatory);
      const ro = flip(a.readOnly);
      if (vis === false) {
        if (man !== null) setMandatory(n, man);
        if (result && a.cleared) setValue(n, ''); // A3
        setDisplay(n, false);
      } else {
        if (vis === true) setDisplay(n, true);
        if (man !== null) setMandatory(n, man);
        if (result && a.cleared) setValue(n, ''); // A3
      }
      if (ro !== null) setReadOnly(n, ro);
    }
    if (p.runScripts && onPortal(p) && p.scriptsHidden) {
      if (result || p.reverseIfFalse) runHidden(`policy-script:${p.name}`);
    } else if (p.runScripts && onPortal(p)) {
      if (result) runScript(p.scriptTrue, 'onCondition', [], `policy-script:${p.name}`);
      else if (p.reverseIfFalse) runScript(p.scriptFalse, 'onCondition', [], `policy-script:${p.name}`); // A9
    }
  }

  // ---- events -------------------------------------------------------------------------
  const scripts = item.clientScripts.filter(onPortal);
  const onChangeBy = new Map();
  for (const cs of scripts.filter((s) => s.type === 'onChange')) {
    if (!onChangeBy.has(cs.variable)) onChangeBy.set(cs.variable, []);
    onChangeBy.get(cs.variable).push(cs);
  }

  function change(name, oldV, newV) {
    if (depth > 12) {
      log.errors.push({ in: name, error: 'change loop deeper than 12' });
      return;
    }
    depth++;
    try {
      for (const cs of onChangeBy.get(name) || []) runCs(cs, 'onChange', [null, oldV, newV, false, false]); // A5, A6
      for (const p of policiesByVar.get(name) || []) applyPolicy(p);
    } finally {
      depth--;
    }
  }

  function load() {
    for (const s of item.sets) state.set(s.name, { value: '', visible: true, mandatory: false, readOnly: false, label: s.title, options: [] });
    for (const v of item.variables) {
      state.set(v.name, {
        value: initialValue(v, log),
        visible: !v.hidden,
        mandatory: mandatoryOnPortal(v),
        readOnly: v.readOnly,
        label: v.label,
        options: choicesOf(v).map((c) => ({ ...c })),
      });
    }
    // A4
    depth++;
    for (const cs of scripts.filter((s) => s.type === 'onLoad')) runCs(cs, 'onLoad', []);
    for (const cs of scripts.filter((s) => s.type === 'onChange')) {
      const n = cs.variable;
      // On load an onChange script runs with isLoading true. Most return at once, but a
      // hidden one cannot be checked for that, so it makes every scenario unproven.
      runCs(cs, 'onChange', [null, '', st(n) ? st(n).value : '', true, false]);
    }
    depth--;
    for (const p of item.policies.filter((x) => x.onLoad)) applyPolicy(p);
  }

  // A requester can only answer a variable that is on screen and editable.
  function fill(name, value) {
    const s = st(name);
    if (!s || !isEffectivelyVisible(name) || s.readOnly) return false;
    const v = vars.get(name);
    if (v && ['select', 'multiple_choice', 'yes_no', 'numeric_scale'].includes(v.type) && value !== '' &&
        !s.options.some((o) => o.value === String(value))) return false;
    // Empty is a requester's answer only where the list offers "-- None --" (or it is empty already).
    if (v && ['select', 'lookup_select', 'multiple_choice', 'yes_no'].includes(v.type) && value === '' && s.value !== '' &&
        !v.includeNone && !s.options.some((o) => o.value === '')) return false;
    setValue(name, value, true);
    return true;
  }

  function observe() {
    const out = {};
    for (const v of item.variables) {
      if (!INPUT_TYPES.has(v.type)) continue;
      const s = st(v.name);
      const visible = isEffectivelyVisible(v.name);
      out[v.name] = { visible, mandatory: visible && s.mandatory, readOnly: s.readOnly, value: s.value };
    }
    return out;
  }

  function submit() {
    const obs = observe();
    const missing = Object.entries(obs).filter(([, o]) => o.mandatory && o.value === '').map(([n]) => n);
    let blocked = false;
    for (const cs of scripts.filter((s) => s.type === 'onSubmit')) {
      if (runCs(cs, 'onSubmit', []) === false) blocked = true;
    }
    return { ok: !missing.length && !blocked, missing, blockedByScript: blocked, values: Object.fromEntries(Object.entries(observe()).map(([n, o]) => [n, o.value])) };
  }

  load();
  return { item, log, fill, observe, submit, isVisible: isEffectivelyVisible, state };
}
