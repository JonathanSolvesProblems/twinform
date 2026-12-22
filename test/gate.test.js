// Ways a form could reach the portal with a difference nobody accepted, each closed, and two ways a
// form was held although a person had accepted everything on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kvs } from '@forge/kvs';
import { SAMPLE_CATALOG } from '../src/sample/catalog.js';
import { agentStartPlan } from '../src/agent/rebuild.js';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { createSession, runTool } from '../src/agent/tools.js';
import { parityForItem, afterAccepting, acceptLossInPlan, carryAcceptances, reopenChanged, lossesOf, flagId, shownId, PUBLISHABLE } from '../src/core/parity/run.js';
import { scenariosFor, triggerVariables } from '../src/core/parity/scenarios.js';
import { parseQuery, termsOf } from '../src/core/snow/query.js';
import { registerHooks } from 'node:module';
import { createHash } from 'node:crypto';
import { acceptLoss, undoDecision, itemDetail, listItems, publishItem, recheckStale, requestRebuild, runRebuild } from '../src/forge/app.js';
import { rovoItemStatus, rovoRebuildItem, rovoAcceptDifference } from '../src/index.js';
import { runDecisionTool } from '../src/agent/decision.js';
import { ENGINE } from '../src/core/version.js';

const item = (n) => structuredClone(SAMPLE_CATALOG.items.find((i) => i.name === n));
const me = { accountId: 'a', at: '2026-12-21T12:00:00.000Z' };
const acceptAll = (it, plan) => { for (const f of lossesOf(it, plan).filter((x) => !x.acceptedBy)) assert.ok(acceptLossInPlan(it, plan, flagId(f), me)); };
const agentFlag = (variables, detail, extra = {}) => ({ kind: 'other', by: 'agent', variables, detail, proposal: '', ...extra });
const status = (it, plan) => parityForItem(it, plan).status;

const linked = (raw) => { const q = parseQuery(raw); for (const t of termsOf(q)) t.variable = t.field; return q; };
const v = (name, type, extra = {}) => ({
  sysId: `id_${name}`, name, label: name, type, order: 0, active: true, mandatory: false, readOnly: false, hidden: false,
  defaultValue: '', includeNone: false, doNotSelectFirst: false, choices: [], variableSet: '', helpText: '', tooltip: '', ...extra,
});
const policy = (name, raw, actions) => ({ name, order: 100, rawCondition: raw, condition: linked(raw), reverseIfFalse: true, onLoad: true, runScripts: false, scriptTrue: '', scriptFalse: '', actions: actions.map((a) => ({ visible: 'ignore', mandatory: 'ignore', readOnly: 'ignore', cleared: false, ...a })) });
const made = (variables, policies = [], clientScripts = []) => ({ sysId: 'made', name: 'Made', table: 'sc_cat_item', sets: [], shortDescription: '', variables, policies, clientScripts });

test('a difference still waiting for a person is not accepted by withdrawing its flag', () => {
  const it = item('Vendor Account');
  const plan = agentStartPlan(it);
  const vars = [...new Set(parityForItem(it, plan).diffs.map((d) => d.var))].filter((x) => x !== '(form)');
  assert.ok(vars.length);
  plan.flags.push(agentFlag(vars, 'These can be edited now.'), agentFlag(vars, 'These are filled in after submitting.'));
  for (const f of lossesOf(it, plan).filter((x) => x.detail !== 'These are filled in after submitting.')) acceptLossInPlan(it, plan, flagId(f), me);
  const before = { plan: structuredClone(plan), diffs: parityForItem(it, plan).diffs };
  assert.ok(!PUBLISHABLE.has(status(it, plan)), 'one still waits');
  plan.flags = plan.flags.filter((f) => f.detail !== 'These are filled in after submitting.');
  assert.ok(PUBLISHABLE.has(status(it, plan)), 'the accepted flag would cover it');
  const reopened = carryAcceptances(it, plan, before);
  assert.ok(reopened.some((f) => f.detail === 'These can be edited now.' && /nobody had accepted yet/.test(f.reopened)));
  assert.ok(!PUBLISHABLE.has(status(it, plan)));
});

test('a question only JSM asks, accepted as optional and empty, is asked again when it becomes required or pre-filled', () => {
  const it = made([v('name', 'single_line'), v('has_co', 'checkbox'), v('case', 'single_line')], [policy('hide', '', [{ variable: 'has_co', visible: 'false' }, { variable: 'case', visible: 'false' }])]);
  const plan = agentStartPlan(it);
  for (const [name, type] of [['has_co', 'cm'], ['case', 'ts']]) if (!plan.questions.some((q) => q.var === name)) {
    const with_ = agentStartPlan(made([v(name, type === 'cm' ? 'checkbox' : 'single_line')]));
    plan.questions.push(with_.questions[0]);
  }
  plan.flags.push(agentFlag(['has_co', 'case'], 'JSM asks both.'));
  acceptAll(it, plan);
  assert.ok(PUBLISHABLE.has(status(it, plan)), JSON.stringify(parityForItem(it, plan).unexplained));
  const before = { plan: structuredClone(plan), diffs: parityForItem(it, plan).diffs };
  for (const [name, change] of [['case', { required: true }], ['case', { defaultValue: 'CASE-1' }], ['has_co', { defaultValue: 'true' }]]) {
    const next = structuredClone(before.plan);
    Object.assign(next.questions.find((q) => q.var === name), change);
    assert.ok(reopenChanged(it, next, before).length, `${name} ${JSON.stringify(change)}`);
    assert.ok(!PUBLISHABLE.has(status(it, next)));
  }
});

test('a rule that writes where ServiceNow asks nothing is a difference', () => {
  const it = item('Shared Mailbox');
  const plan = agentStartPlan(it);
  acceptAll(it, plan);
  assert.ok(PUBLISHABLE.has(status(it, plan)));
  plan.rules = [{ id: 'r1', name: 'x', source: 'x', when: [[{ var: 'mailbox_type', op: 'notin', values: ['team'] }]], set: [{ var: 'team_name', expr: "'Finance'" }] }];
  const r = parityForItem(it, plan);
  assert.ok(r.diffs.some((d) => d.var === 'team_name' && d.dim === 'value_submitted'), JSON.stringify(r.diffs));
  assert.ok(!PUBLISHABLE.has(r.status));
});

test('a rule that writes into a table is a difference that "asked as text" does not explain', () => {
  const it = item('New Starter Kit');
  const plan = agentStartPlan(it);
  acceptAll(it, plan);
  assert.ok(PUBLISHABLE.has(status(it, plan)));
  plan.rules = [{ id: 'r1', name: 'x', source: 'x', when: null, set: [{ var: 'kit_items', expr: "'Laptop | 1'" }] }];
  assert.ok(!PUBLISHABLE.has(status(it, plan)));
});

test('a table taken off the form after it was accepted is asked again', () => {
  const it = item('New Starter Kit');
  it.policies.push(policy('no kit', '', [{ variable: 'kit_items', visible: 'false' }]));
  // A form that asks the table although ServiceNow always hides it, as an owner may have decided.
  const plan = baselinePlan(item('New Starter Kit'));
  assert.ok(plan.questions.some((q) => q.var === 'kit_items'));
  acceptAll(it, plan);
  const before = { plan: structuredClone(plan), diffs: parityForItem(it, plan).diffs };
  plan.questions = plan.questions.filter((q) => q.var !== 'kit_items');
  assert.ok(reopenChanged(it, plan, before).some((f) => f.variables.includes('kit_items')));
});

test('a policy script carried over is held when it also asks for a role', () => {
  const it = item('VPN Access');
  Object.assign(it.policies[0], { runScripts: true, scriptTrue: "function onCondition() { if (g_user.hasRole('admin')) { g_form.addInfoMessage('x'); } }" });
  const plan = baselinePlan(it);
  plan.flags = (plan.flags || []).filter((f) => f.script !== `policy:${it.policies[0].name}`);
  plan.carried = [...(plan.carried || []), { source: `policy:${it.policies[0].name}`, variable: '', via: 'question' }];
  assert.ok(lossesOf(it, plan).some((f) => f.kind === 'script_unseen' && f.script === `policy:${it.policies[0].name}`), JSON.stringify(lossesOf(it, plan)));
  assert.ok(!PUBLISHABLE.has(status(it, plan)));
});

test('a value a rule compares with is one of the answers tried', () => {
  const it = item('Shared Mailbox');
  const plan = agentStartPlan(it);
  acceptAll(it, plan);
  plan.rules = [{ id: 'r1', name: 'x', source: 'x', when: null, set: [{ var: 'mailbox_address', expr: "if(lower(mailbox_address) == 'sales', 'support', mailbox_address)" }] }];
  assert.ok(scenariosFor(it, { plan }).scenarios.some((s) => s.values.mailbox_address === 'sales'));
  assert.ok(parityForItem(it, plan).diffs.some((d) => d.var === 'mailbox_address' && d.dim === 'value_submitted'));
});

test('a question that only a policy script reads is varied, however the script names it', () => {
  const list = (...values) => values.map((value, order) => ({ value, label: value, order }));
  for (const read of ["g_form.getValue('region')", "g_form.getValue('variables.region')", 'g_form.getValue(f)']) {
    const it = made([v('region', 'select', { choices: list('CA', 'US') }), v('kind', 'select', { choices: list('Standard', 'Rush') }), v('approver', 'single_line')], [
      { ...policy('approver for a rush', 'kind=Rush', []), runScripts: true, scriptTrue: `function onCondition() { var f = 'region'; g_form.setValue('approver', ${read} == 'US' ? 'us-team' : 'ca-team'); }` },
    ]);
    assert.ok(['kind', 'region'].every((n) => triggerVariables(it).some((x) => x.name === n)), read);
    // A rule that forgets the region is caught, so the form cannot be published.
    const session = createSession(it, agentStartPlan(it));
    runTool(session, 'add_rule', { name: 'r', source: 'policy:approver for a rush', when: [[{ variable: 'kind', op: 'in', values: ['Rush'] }]], set: [{ variable: 'approver', expression: "'ca-team'" }], reason: 'x' });
    assert.equal(session.plan.rules.length, 1, read);
    const r = parityForItem(it, session.plan);
    assert.ok(r.diffs.some((d) => d.var === 'approver'), `${read}: ${r.status}`);
    assert.ok(!PUBLISHABLE.has(r.status), read);
  }
});

test('a form deleted in Jira is made again on the next publish, and any other refusal is passed on', async () => {
  const { saveFormTemplate } = await import('../src/forge/jsm.js');
  const before = global.__forge_fetch__;
  const calls = [];
  const reply = (status, body) => ({ ok: status < 400, status, headers: new Map(), text: async () => JSON.stringify(body), json: async () => body });
  let put = 404;
  global.__forge_fetch__ = async (what, path, init) => { calls.push(init.method); return init.method === 'PUT' ? reply(put, { errorMessages: ['no'] }) : reply(200, { id: 'form-2' }); };
  try {
    assert.equal((await saveFormTemplate('ITS', {}, '7', 'form-1')).id, 'form-2');
    assert.deepEqual(calls, ['PUT', 'POST']);
    put = 400;
    await assert.rejects(saveFormTemplate('ITS', {}, '7', 'form-1'), /400/);
    assert.deepEqual(calls, ['PUT', 'POST', 'PUT']);
  } finally { global.__forge_fetch__ = before; }
});

test('a submit blocked by different questions in different scenarios is explained when each is named, and only then', () => {
  const choices = ['a', 'b'].map((value, order) => ({ value, label: value, order }));
  const it = made([v('kind', 'select', { choices }), v('one', 'single_line'), v('two', 'single_line')], [
    policy('one for a', 'kind=a', [{ variable: 'one', mandatory: 'true' }]), policy('two for b', 'kind=b', [{ variable: 'two', mandatory: 'true' }]),
  ]);
  // The JSM form asks both and requires both, always; the requester answers neither.
  const plan = agentStartPlan(it);
  for (const q of plan.questions) { delete q.cond; q.required = false; }
  const r0 = parityForItem(it, plan);
  assert.ok(['one', 'two'].every((n) => r0.diffs.some((d) => d.var === n && d.dim === 'mandatory')));
  const all = structuredClone(plan);
  all.flags.push(agentFlag(['one', 'two'], 'Not required in JSM.'));
  assert.equal(status(it, all), 'held_for_person', JSON.stringify(parityForItem(it, all).unexplained));
  acceptAll(it, all);
  assert.equal(status(it, all), 'accepted');
  const half = structuredClone(plan);
  half.flags.push(agentFlag(['one'], 'Not required in JSM.'));
  acceptAll(it, half);
  assert.equal(status(it, half), 'differs');
});

test('a question the owner asked for may be required: what depends on it is compared with the same answer', () => {
  const it = made([v('has_co', 'checkbox'), v('co_name', 'single_line')], [policy('hide self', '', [{ variable: 'has_co', visible: 'false' }]), policy('co', 'has_co=true', [{ variable: 'co_name', visible: 'true' }])]);
  const plan = agentStartPlan(it);
  if (!plan.questions.some((q) => q.var === 'has_co')) plan.questions.unshift(agentStartPlan(made([v('has_co', 'checkbox')])).questions[0]);
  plan.questions.find((q) => q.var === 'has_co').required = true;
  plan.flags = [{ ...agentFlag(['has_co'], 'The owner decided to ask it.'), kind: 'person_decision' }];
  const r = parityForItem(it, plan);
  assert.ok(!r.diffs.some((d) => d.var === 'co_name'), JSON.stringify(r.diffs));
  acceptAll(it, plan);
  assert.equal(status(it, plan), 'accepted', JSON.stringify(parityForItem(it, plan).unexplained));
});

// The app's own functions, on a storage kept in memory.
function storage(entries) {
  const db = new Map();
  let writes = 0;
  const put = (k, o) => { db.set(k, { chunks: 1, at: `write ${++writes}` }); db.set(`${k}#0`, JSON.stringify(o)); };
  for (const [k, o] of Object.entries(entries)) if (k === 'settings' || k.startsWith('job:') || k.startsWith('sum:')) db.set(k, o); else put(k, o);
  Object.assign(kvs, { get: async (k) => structuredClone(db.get(k)), set: async (k, o) => { db.set(k, structuredClone(o)); }, delete: async (k) => { db.delete(k); } });
  return { read: (k) => JSON.parse(db.get(`${k}#0`)), put, set: (k, o) => db.set(k, o), get: (k) => db.get(k), keys: (p) => [...db.keys()].filter((k) => k.startsWith(p) && !k.includes('#')) };
}
// The item's fingerprint, as the app keeps it.
const formOf = (it) => createHash('sha256').update(JSON.stringify({ v: it.variables, p: it.policies, s: it.clientScripts, sets: it.sets }, (k, x) => (x === '' || x === false || x == null ? undefined : x))).digest('hex').slice(0, 16);

test('an acceptance given on a page opened before the form changed is refused', async () => {
  const it = item('Vendor Account');
  const plan = agentStartPlan(it);
  const vars = [...new Set(parityForItem(it, plan).diffs.map((d) => d.var))].filter((x) => x !== '(form)');
  plan.flags.push(agentFlag(vars, 'Filled in by hand in JSM.'));
  const db = storage({ 'item:x': it, 'result:x': { plan, ...parityForItem(it, plan), } });
  const flag = lossesOf(it, plan).find((f) => f.detail === 'Filled in by hand in JSM.');
  const id = shownId(it, plan, flag);
  const other = plan.questions.find((q) => !vars.includes(q.var));
  const changed = structuredClone(plan);
  changed.questions.find((q) => q.var === (other || plan.questions[0]).var).required = !(other || plan.questions[0]).required;
  db.put('result:x', { plan: changed });
  await assert.rejects(acceptLoss('x', id, 'me'), /form changed since you were shown/);
  assert.ok(!db.read('result:x').plan.flags.some((f) => f.acceptedBy));
  db.put('result:x', { plan });
  const r = await acceptLoss('x', id, 'me');
  assert.equal(r.openLosses, lossesOf(it, plan).filter((f) => !f.acceptedBy).length - 1);
  // The next one on the same page still goes through: accepting does not change the form.
  const next = lossesOf(it, db.read('result:x').plan).find((f) => !f.acceptedBy);
  if (next) await acceptLoss('x', shownId(it, db.read('result:x').plan, next), 'me');
});

test('a run that is going on is noticed before the form is read', async () => {
  const it = item('Vendor Account');
  const plan = agentStartPlan(it);
  storage({ 'item:x': it, 'result:x': { plan }, 'before:x': { plan }, 'job:x': { state: 'running', at: new Date().toISOString() } });
  const reads = [];
  const get = kvs.get;
  kvs.get = async (k) => { reads.push(k); return get(k); };
  await assert.rejects(acceptLoss('x', 0, 'me'), /agent is working/);
  await assert.rejects(undoDecision('x'), /agent is working/);
  assert.deepEqual(reads, ['job:x', 'job:x']);
});

test('undo asks again about a difference the check did not know when it was accepted', async () => {
  const it = item('Vendor Account');
  const plan = agentStartPlan(it);
  const d = parityForItem(it, plan).diffs.find((x) => x.var !== '(form)');
  plan.flags.push(agentFlag([...new Set(parityForItem(it, plan).diffs.map((x) => x.var))].filter((x) => x !== '(form)'), 'All of it.'));
  acceptAll(it, plan);
  const now = parityForItem(it, plan);
  assert.ok(PUBLISHABLE.has(now.status));
  const db = storage({ 'item:x': it, 'result:x': { plan }, 'before:x': { plan, diffs: now.diffs.filter((x) => x.var !== d.var) } });
  const r = await undoDecision('x');
  assert.ok(!PUBLISHABLE.has(r.status), r.status);
  assert.ok(db.read('result:x').plan.flags.some((f) => f.reopened));
});

const script = (name, type, variable, code, extra = {}) => ({ sysId: `s_${name}_${code.length}`, name, type, variable, uiType: '10', order: 1, appliesTo: 'item', script: code, ...extra });

test('a form whose required question has an empty list can be neither accepted nor published, and says what to do', async () => {
  const it = { ...made([v('region', 'select', { label: 'Region', mandatory: true }), v('why', 'single_line')]), sysId: 'x' };
  const plan = agentStartPlan(it);
  assert.equal(plan.questions.find((q) => q.var === 'region').choices.length, 0);
  const stuck = lossesOf(it, plan).find((f) => f.kind === 'cannot_answer');
  assert.match(stuck.detail, /Nobody could send this form: "Region" must be answered/);
  assert.equal(acceptLossInPlan(it, plan, flagId(stuck), me), null);
  for (const f of lossesOf(it, plan).filter((x) => x !== stuck && x.kind !== 'cannot_answer')) acceptLossInPlan(it, plan, flagId(f), me);
  assert.ok(!PUBLISHABLE.has(status(it, plan)), status(it, plan));
  storage({ settings: { projectKey: 'ITS' }, index: { items: [{ sysId: 'x', name: it.name }] }, 'item:x': it, 'result:x': { ...parityForItem(it, plan), plan } });
  const shown = (await itemDetail('x')).result.losses.find((l) => l.kind === 'cannot_answer');
  assert.equal(shown.canAccept, false);
  await assert.rejects(acceptLoss('x', shown.id, 'me'), /Do not require "Region"/);
  await assert.rejects(publishItem('x'), /Held back/);
  const told = (await rovoItemStatus({ item: it.name })).flagsWaitingForAPerson.find((f) => f.kind === 'cannot_answer');
  assert.match(told.cannotBeAccepted, /form has to change first/);
  // Not required any more: the form can be sent, and the difference from ServiceNow is what waits.
  const s = createSession(it, plan);
  runDecisionTool(s, 'set_question', { variable: 'region', required: false, reason: 'the list is empty' });
  assert.ok(!lossesOf(it, s.plan).some((f) => f.kind === 'cannot_answer'));
});

test('a result an older version checked is checked again when it is read, and the difference it missed is open', async () => {
  const it = { ...made([v('name', 'single_line'), v('case_no', 'single_line')], [policy('hide', '', [{ variable: 'case_no', visible: 'false' }])], [script('Tidy', 'onLoad', '', 'function onLoad() { }')]), sysId: 'x' };
  const plan = agentStartPlan(it);
  const s = createSession(it, plan);
  runDecisionTool(s, 'ask_hidden_question', { variable: 'case_no', reason: 'owner' });
  runDecisionTool(s, 'add_rule', { name: 'case', source: 'Tidy', set: [{ variable: 'case_no', expression: "'CASE-0'" }], reason: 'r' });
  runDecisionTool(s, 'flag_difference', { variables: ['case_no'], kind: 'person_decision', what_differs: 'The requester types the case number.', proposal: 'keep' });
  acceptAll(it, plan);
  const now = parityForItem(it, plan);
  assert.ok(now.diffs.some((d) => d.var === 'case_no' && d.dim === 'value_submitted' && d.example.jsm === 'CASE-0'), 'a rule that replaces what the requester typed is a difference');
  const old = { ...now, plan, status: 'accepted', diffs: now.diffs.filter((d) => d.dim !== 'value_submitted') };
  const entries = { settings: { projectKey: 'ITS' }, index: { items: [{ sysId: 'x', name: it.name }] }, 'item:x': it, 'result:x': old };
  let db = storage(entries);
  await assert.rejects(publishItem('x'), /Held back/, 'publish');
  db = storage(entries);
  const r = (await itemDetail('x')).result;
  assert.ok(r.losses.some((l) => /open again because the form changed since/.test(l.words)), JSON.stringify(r.losses));
  assert.equal(db.read('result:x').checkedOn, ENGINE);
  storage(entries);
  assert.deepEqual(await recheckStale(), { checked: 1, left: 0 });
  assert.deepEqual(await recheckStale(), { checked: 0, left: 0 });
});

test('a policy script that calls the server can be published once a person accepted the flag that names it', () => {
  const p = { ...policy('Lookup cost', 'kind=a', [{ variable: 'cost', visible: 'true' }]), runScripts: true, uiType: '10', scriptTrue: "function onCondition(){ var g = new GlideAjax('X'); g.getXMLAnswer(function(r){ g_form.setValue('cost', r); }); }" };
  const it = made([v('kind', 'single_line'), v('cost', 'single_line')], [p]);
  const plan = agentStartPlan(it);
  const s = createSession(it, plan);
  assert.ok(!PUBLISHABLE.has(status(it, plan)));
  runTool(s, 'flag_difference', { variables: ['kind', 'cost'], script: 'policy:Lookup cost', kind: 'server_lookup', what_differs: 'ServiceNow looks the cost up on its server.', proposal: 'Fill it by hand.' });
  assert.ok(!PUBLISHABLE.has(status(it, plan)));
  acceptAll(it, plan);
  assert.equal(status(it, plan), 'accepted', JSON.stringify(parityForItem(it, plan).unexplained));
});

test('an acceptance is tied to the ServiceNow form too', () => {
  const it = made([v('name', 'single_line'), v('case_no', 'single_line')]);
  const plan = agentStartPlan(it);
  const f = agentFlag(['name'], 'x');
  const changed = structuredClone(it);
  changed.variables[1].mandatory = true;
  assert.equal(shownId(it, plan, f), shownId(structuredClone(it), plan, f));
  assert.notEqual(shownId(it, plan, f), shownId(changed, plan, f));
});

test('a default ServiceNow works out on its server is named for a person, on a question asked as text too', () => {
  const it = made([v('company', 'reference', { label: 'Company', reference: 'core_company', defaultValue: 'javascript:gs.getUser().getCompanyID();' }), v('who', 'reference', { reference: 'sys_user', defaultValue: 'javascript:gs.getUserID()' })]);
  const plan = agentStartPlan(it);
  const named = lossesOf(it, plan).filter((f) => f.kind === 'server_default');
  assert.deepEqual(named.map((f) => f.variables), [['company']]);
  assert.match(named[0].detail, /fills in "Company" when the form opens.*getCompanyID/);
  acceptAll(it, plan);
  assert.ok(!lossesOf(it, plan).some((f) => !f.acceptedBy), 'accepted once, not asked again');
  assert.equal(status(it, plan), 'accepted', JSON.stringify(parityForItem(it, plan).unexplained));
});

test('two different scripts with one name are not settled by one flag', () => {
  const twice = [script('Check', 'onSubmit', '', 'function onSubmit(){ return g_form.getValue("a") != "1"; }'), script('Check', 'onSubmit', '', 'function onSubmit(){ return g_form.getValue("b") != "2"; }')];
  const it = made([v('a', 'single_line'), v('b', 'single_line')], [], twice);
  const plan = agentStartPlan(it);
  plan.flags.push({ ...agentFlag([], 'The check on A is not carried over.'), script: 'Check' });
  const open = lossesOf(it, plan).filter((f) => f.kind === 'client_script');
  assert.match(open[0]?.detail || '', /2 different client scripts on this form are called "Check", and only 1 of them is accounted for/);
  acceptAll(it, plan);
  assert.equal(lossesOf(it, plan).filter((f) => !f.acceptedBy).length, 0);
  // The same code listed twice is one script.
  assert.ok(!lossesOf(made([v('a', 'single_line')], [], [twice[0], { ...twice[0] }]), { questions: [], flags: [{ ...agentFlag([], 'x'), script: 'Check' }] }).some((f) => f.kind === 'client_script'));
});

test('Rovo says how many differences it did not list, and which tables only one form shows', async () => {
  const set = { sysId: 't1', name: 'laptops', title: 'Laptops', type: 'one_to_many', linkOrder: 5 };
  const many = Array.from({ length: 10 }, (_, k) => v(`q${k}`, 'single_line'));
  const it = { ...made([v('kind', 'single_line'), ...many, v('row', 'mrvs_column', { variableSet: 't1', columnType: 'single_line' })]), sets: [set], sysId: 'x' };
  const plan = agentStartPlan(it);
  for (const q of plan.questions.filter((x) => /^q\d/.test(x.var))) q.required = true;
  plan.questions = plan.questions.filter((q) => q.var !== 'laptops');
  storage({ index: { items: [{ sysId: 'x', name: it.name }] }, 'item:x': it, 'result:x': { ...parityForItem(it, plan), plan } });
  const r = await rovoItemStatus({ item: it.name });
  assert.equal(r.differences.length, 8);
  assert.ok(r.differencesNotListed >= 2);
  assert.deepEqual(r.tablesShownDifferently?.map((t) => t.table), ['Laptops']);
  assert.ok(r.flagsWaitingForAPerson.some((f) => /table "Laptops" is not on the JSM form/.test(f.what)), JSON.stringify(r.flagsWaitingForAPerson));
});

test('what is worked out after an acceptance is what playing every scenario again gives', () => {
  for (const it of SAMPLE_CATALOG.items.map((i) => structuredClone(i))) for (const make of [baselinePlan, agentStartPlan]) {
    const plan = make(it);
    let result = { ...parityForItem(it, plan), plan };
    for (;;) {
      const next = lossesOf(it, plan).find((f) => !f.acceptedBy);
      if (!next) break;
      assert.ok(acceptLossInPlan(it, plan, flagId(next), me));
      result = afterAccepting(it, result);
      assert.deepEqual(JSON.parse(JSON.stringify(result)), JSON.parse(JSON.stringify({ ...parityForItem(it, plan), plan })), it.name);
    }
  }
});

// An import that stopped after storing ServiceNow's new form and before storing its result. The person
// had accepted "Budget is required"; ServiceNow now hides Budget.
function stoppedImport() {
  const vars = () => [v('reason', 'single_line'), v('budget', 'single_line', { label: 'Budget' }), v('note', 'single_line')];
  const older = { ...made(vars()), sysId: 'x' };
  const newer = { ...made(vars(), [policy('hide', '', [{ variable: 'budget', visible: 'false' }])]), sysId: 'x' };
  const plan = agentStartPlan(older);
  plan.questions.find((q) => q.var === 'budget').required = true;
  plan.flags.push(agentFlag(['budget'], 'Budget is required on JSM.'));
  acceptAll(older, plan);
  const result = { ...parityForItem(older, plan), plan };
  assert.equal(result.status, 'accepted');
  return { older, newer, result, entries: { settings: { projectKey: 'ITS' }, index: { items: [{ sysId: 'x', name: 'Made' }] }, 'item:x': older, 'result:x': result, 'sum:x': { sysId: 'x', name: 'Made', status: 'accepted', fingerprint: formOf(older) } } };
}

test('a result from before results kept their form is still tied to the form it was made for', async () => {
  for (const nightly of [false, true]) {
    const { older, newer, entries } = stoppedImport();
    const db = storage(entries);
    if (nightly) assert.deepEqual(await recheckStale(), { checked: 1, left: 0 });
    db.put('item:x', newer);
    await assert.rejects(publishItem('x'), /Held back/, `nightly check first: ${nightly}`);
    assert.equal(db.read('result:x').form, formOf(older), 'the next import still sees that the form changed');
    assert.match((await itemDetail('x')).result.losses[0].words, /open again because the form changed since \("Budget": whether it is asked\)/);
  }
});

test('a decision carried out after an import stopped halfway does not bring an acceptance back', async () => {
  const { older, newer, entries } = stoppedImport();
  const model = `export const list = async () => ({ models: [{ model: 'claude-opus-5-5', status: 'active' }] });
    let turn = 0; const call = (name, args, i) => ({ id: 't' + i, type: 'function', function: { name, arguments: args } });
    export const chat = async () => (turn++ ? { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Done.' } }], usage: { input_tokens: 5, output_tokens: 5 } }
      : { choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '', tool_calls: [
        call('set_question', { variable: 'note', required: true, reason: 'owner' }, 1),
        call('flag_difference', { variables: ['note'], kind: 'person_decision', what_differs: 'Note is required.', proposal: 'keep' }, 2)] } }], usage: { input_tokens: 5, output_tokens: 5 } });`;
  const hooks = registerHooks({ resolve: (s, c, next) => (s === '@forge/llm' ? { url: `data:text/javascript,${encodeURIComponent(model)}`, shortCircuit: true } : next(s, c)) });
  try {
    const db = storage({ ...entries, 'item:x': newer, 'result:x': { ...entries['result:x'], checkedOn: ENGINE, form: formOf(older) } });
    db.set('job:x', { state: 'queued', at: new Date().toISOString(), token: '1', ask: 'Require the note' });
    const record = await runRebuild('x', '1');
    assert.equal(record.outcome, 'end_turn');
    assert.ok(record.plan.questions.find((q) => q.var === 'note').required);
    assert.ok(record.losses.some((f) => f.variables.includes('budget') && f.reopened), JSON.stringify(record.losses));
    const note = (await itemDetail('x')).result.losses.find((l) => /Note is required/.test(l.words));
    await acceptLoss('x', note.id, 'me');
    await assert.rejects(publishItem('x'), /Held back.*Budget/);
  } finally { hooks.deregister(); }
});

test('a rebuild that would drop what the owner decided has to be asked for, and can be undone', async () => {
  const it = { ...made([v('kind', 'single_line'), v('note', 'single_line')]), sysId: 'x' };
  const plan = agentStartPlan(it);
  runDecisionTool(createSession(it, plan), 'set_question', { variable: 'note', required: true, reason: 'owner' });
  const asks = [{ text: 'Always require the note', at: '2026-12-20T10:00:00.000Z' }];
  const db = storage({ index: { items: [{ sysId: 'x', name: it.name }] }, 'item:x': it, 'result:x': { ...parityForItem(it, plan), plan, asks, checkedOn: ENGINE, form: formOf(it) } });
  await assert.rejects(requestRebuild('x'), /already does what its owner decided: "Always require the note".*nothing was started/);
  assert.match(await rovoRebuildItem({ item: it.name }), /administrator|already does what its owner decided/);
  assert.ok(!db.get('job:x'), 'nothing queued, nothing spent');
  const model = `export const list = async () => ({ models: [{ model: 'claude-opus-5-5', status: 'active' }] });
    export const chat = async () => ({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Done.' } }], usage: { input_tokens: 5, output_tokens: 5 } });`;
  const hooks = registerHooks({ resolve: (s, c, next) => (s === '@forge/llm' ? { url: `data:text/javascript,${encodeURIComponent(model)}`, shortCircuit: true } : next(s, c)) });
  try {
    db.set('job:x', { state: 'queued', at: new Date().toISOString(), token: '1' });
    await runRebuild('x', '1');
  } finally { hooks.deregister(); }
  const again = await itemDetail('x');
  assert.ok(!again.result.plan.questions.find((q) => q.var === 'note').required);
  assert.deepEqual([again.result.asks, again.result.dropped, again.canUndo], [undefined, asks, true], 'the page still lists the decision, and the form can come back');
  await undoDecision('x');
  const back = await itemDetail('x');
  assert.ok(back.result.plan.questions.find((q) => q.var === 'note').required);
  assert.deepEqual([back.result.asks, back.canUndo], [asks, false]);
});

test('reading an item, or accepting on it, never writes over a run that ended meanwhile', async () => {
  const it = { ...item('Developer Laptop'), sysId: 'x' };
  const copy = baselinePlan(it);
  const rebuilt = agentStartPlan(it);
  const run = { ...parityForItem(it, rebuilt), plan: rebuilt, summary: 'The agent rebuilt this form.', checkedOn: ENGINE, form: formOf(it) };
  // The run ends when the app looks at the job, after it read the older result.
  const endsWhenRead = (db, key) => { const get = kvs.get; let ended = false; kvs.get = async (k) => { if (k === key && !ended) { ended = true; db.put('result:x', run); db.set('job:x', { state: 'done', at: new Date().toISOString() }); } return get(k); }; };
  let db = storage({ 'item:x': it, 'result:x': { ...parityForItem(it, copy), plan: copy } });
  endsWhenRead(db, 'job:x');
  assert.equal((await itemDetail('x')).result.summary, run.summary);
  assert.equal(db.read('result:x').summary, run.summary);
  const kit = { ...item('New Starter Kit'), sysId: 'x' };
  const plan = baselinePlan(kit);
  db = storage({ 'item:x': kit, 'result:x': { ...parityForItem(kit, plan), plan, checkedOn: ENGINE, form: formOf(kit) } });
  const { id } = (await itemDetail('x')).result.losses[0];
  const get = kvs.get;
  let read = 0;
  kvs.get = async (k) => { const r = await get(k); if (k === 'result:x#0' && !read++) db.put('result:x', { ...run, summary: 'newer' }); return r; };
  await assert.rejects(acceptLoss('x', id, 'me'), /changed while you were accepting/);
  assert.equal(db.read('result:x').summary, 'newer');
});

test('one item that cannot be read does not stop the nightly check of the others', async () => {
  const it = { ...item('Developer Laptop'), sysId: 'b' };
  const plan = baselinePlan(it);
  const r = { ...parityForItem(it, plan), plan };
  storage({ index: { items: [{ sysId: 'a', name: 'A' }, { sysId: 'b', name: 'B' }] }, 'result:a': r, 'item:b': it, 'result:b': r });
  const { error } = console;
  console.error = () => {};
  try { assert.deepEqual(await recheckStale(), { checked: 1, left: 0, failed: ['A'] }); } finally { console.error = error; }
});

test('only words about the default settle a default ServiceNow works out on its server', () => {
  const it = made([v('company', 'reference', { label: 'Company', reference: 'core_company', defaultValue: 'javascript:gs.getUser().getCompanyID();' })], [], [script('Greet', 'onLoad', '', 'function onLoad(){ g_form.addInfoMessage("Hi"); }')]);
  const told = (input) => {
    const plan = agentStartPlan(it);
    assert.ok(!runTool(createSession(it, plan), 'flag_difference', { variables: ['company'], kind: 'server_lookup', proposal: 'Keep it.', ...input }).isError);
    return !lossesOf(it, plan).some((f) => f.kind === 'server_default');
  };
  assert.equal(told({ script: 'Greet', what_differs: 'The script shows a message by default, and JSM forms show none.' }), false);
  assert.equal(told({ what_differs: 'Asked as text.' }), false);
  assert.equal(told({ what_differs: 'ServiceNow pre-fills Company with the requester\'s own; on JSM the requester types it.' }), true);
});

test('what a person is told about a question follows the form as it is now', () => {
  const set = { sysId: 't1', name: 'laptops', title: 'Laptops', type: 'one_to_many', linkOrder: 5 };
  const it = { ...made([v('company', 'reference', { label: 'Company', reference: 'core_company', defaultValue: 'javascript:gs.getUser().getCompanyID();' }), v('kind', 'single_line'), v('row', 'mrvs_column', { variableSet: 't1', columnType: 'single_line' })]), sets: [set] };
  const before = { plan: agentStartPlan(it) };
  acceptAll(it, before.plan);
  before.diffs = parityForItem(it, before.plan).diffs;
  const after = (steps) => { const plan = structuredClone(before.plan); const s = createSession(it, plan); for (const x of steps) assert.ok(!runTool(s, 'set_question', { reason: 'r', ...x }).isError); carryAcceptances(it, plan, before); return lossesOf(it, plan).filter((f) => !f.acceptedBy); };
  const starts = after([{ variable: 'company', default_value: 'ACME' }]).find((f) => f.kind === 'server_default');
  assert.match(starts.detail, /On JSM it starts on "ACME" for everyone\.$/);
  assert.match(starts.reopened, /open again because the form changed since/);
  const off = after([{ variable: 'company', remove: true }, { variable: 'laptops', remove: true }]);
  assert.match(off.find((f) => f.kind === 'server_default').detail, /It is not on the JSM form, so the request does not hold it\.$/);
  assert.ok(!off.some((f) => /asked as/.test(f.detail)), JSON.stringify(off));
  assert.match(off.find((f) => f.variables.includes('laptops')).detail, /The table "Laptops" is not on the JSM form/);
  assert.ok(off.filter((f) => f.kind === 'always_hidden').every((f) => f.reopened));
});

test('an empty list says why Twinform has no choices for it', () => {
  const why = (extra) => { const it = made([v('pick', 'list_collector', { label: 'Pick', mandatory: true, ...extra })]); return lossesOf(it, agentStartPlan(it)).find((f) => f.kind === 'cannot_answer')?.detail; };
  assert.match(why({ listTable: 'sys_user_group' }), /the requester picks from the table "sys_user_group", and Twinform does not copy that table/);
  assert.match(why({ type: 'lookup_select', choicesUnavailable: { table: 'gone', status: 400, reason: 'the instance has no such table' } }), /filled from the table "gone", and the instance has no such table/);
  assert.match(why({ type: 'select' }), /Twinform found none in ServiceNow/);
  // ServiceNow takes this form and JSM never could. That is said, so it waits, and nobody can accept it.
  const it = made([v('pick', 'lookup_select', { label: 'Pick', mandatory: true, lookupTable: 'gone', choicesUnavailable: { table: 'gone', status: 400, reason: 'the instance has no such table' } })]);
  const plan = agentStartPlan(it);
  const before = parityForItem(it, plan);
  assert.ok(before.diffs.some((d) => d.dim === 'submit'), JSON.stringify(before.diffs));
  assert.equal(before.status, 'held_for_person', JSON.stringify(before.unexplained));
  for (const f of lossesOf(it, plan)) acceptLossInPlan(it, plan, flagId(f), me);
  assert.equal(status(it, plan), 'held_for_person');
});

test('a script not carried over explains the answer of its question, not why only one form shows it', () => {
  const it = made([v('home', 'single_line', { label: 'Home' }), v('other', 'single_line')], [policy('hide', 'other=a', [{ variable: 'home', visible: 'false' }])], [script('Fill home', 'onChange', 'home', 'function onChange(c,o,n,l){ if (l) return; g_form.addInfoMessage(n); }')]);
  const plan = agentStartPlan(it);
  delete plan.questions.find((q) => q.var === 'home').cond;
  assert.ok(lossesOf(it, plan).some((f) => f.kind === 'client_script' && f.variables.includes('home')));
  const r = parityForItem(it, plan);
  assert.equal(r.status, 'differs');
  assert.deepEqual(r.unexplained, ['home (visible)']);
});

test('one of two scripts with one name, carried over and flagged as well, still leaves the other to check', () => {
  const twice = [script('Lookup', 'onChange', 'kind', "function onChange(c,o,n,l){ if(l) return; g_form.setDisplay('cost', n=='a'); g_form.showFieldMsg('kind','hi'); }"), script('Lookup', 'onLoad', '', "function onLoad(){ var ga=new GlideAjax('Budget'); ga.getXMLAnswer(function(a){ g_form.setValue('note', a); }); }")];
  const it = made([v('kind', 'single_line'), v('cost', 'single_line'), v('note', 'single_line')], [], twice);
  const plan = agentStartPlan(it);
  const s = createSession(it, plan);
  assert.ok(!runTool(s, 'set_visibility', { variable: 'cost', mode: 'show_when', when: [[{ variable: 'kind', op: 'eq', values: ['a'] }]], source: 'Lookup', reason: 'r' }).isError);
  runTool(s, 'flag_difference', { variables: ['kind'], script: 'Lookup', kind: 'platform_gap', what_differs: 'The message beside Kind is not shown.', proposal: 'k' });
  const other = () => lossesOf(it, plan).filter((f) => f.shared && !f.acceptedBy);
  assert.match(other()[0]?.detail || '', /2 different client scripts on this form are called "Lookup", and only 1 of them is accounted for/);
  acceptAll(it, plan);
  assert.equal(other().length, 0, 'asked once');
});

test('a form that changed after it was published says the portal has the older one, until it is published again', async () => {
  const it = { ...made([v('name', 'single_line', { mandatory: true }), v('case_no', 'single_line')], [policy('hide', '', [{ variable: 'case_no', visible: 'false' }])]), sysId: 'x' };
  const plan = agentStartPlan(it);
  acceptAll(it, plan);
  assert.ok(PUBLISHABLE.has(status(it, plan)), status(it, plan));
  const db = storage({ settings: { projectKey: 'ITS' }, index: { items: [{ sysId: 'x', name: it.name }] }, 'item:x': it, 'result:x': { ...parityForItem(it, plan), plan, checkedOn: ENGINE, form: formOf(it) } });
  const query = kvs.query;
  // Lists what is stored under a prefix, as the storage API does.
  kvs.query = () => { let p = ''; const q = { where: (f, c) => { p = c?.values?.[0] ?? c?.value ?? ''; return q; }, limit: () => q, cursor: () => q, getMany: async () => ({ results: db.keys(p).map((key) => ({ key, value: db.get(key) })), nextCursor: undefined }) }; return q; };
  const fetchBefore = global.__forge_fetch__;
  const sent = [];
  const answer = (o) => ({ ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify(o), json: async () => o });
  global.__forge_fetch__ = async (what, path, init) => {
    const url = String(path);
    if (init?.method === 'POST' || init?.method === 'PUT') sent.push(`${init.method} ${url}`);
    if (/requesttype/.test(url)) return answer(init?.method === 'POST' ? { id: 7 } : { values: sent.length ? [{ id: 7, name: it.name, issueTypeId: '1' }] : [{ id: 1, name: 'Other', issueTypeId: '1' }] });
    if (/servicedesk\?/.test(url)) return answer({ values: [{ id: 3, projectKey: 'ITS' }] });
    return answer({ id: 'form-1' });
  };
  try {
    await publishItem('x');
    const shownNow = async () => [(await itemDetail('x')).published.older, (await listItems()).items[0].olderOnPortal];
    assert.deepEqual(await shownNow(), [false, false]);
    // The owner decided something else: the stored form is another one now, the portal's is not.
    const s = createSession(it, structuredClone(plan));
    runDecisionTool(s, 'set_question', { variable: 'name', required: false, reason: 'owner' });
    runDecisionTool(s, 'flag_difference', { variables: ['name'], kind: 'person_decision', what_differs: 'The name is optional.', proposal: 'keep' });
    db.put('result:x', { ...parityForItem(it, s.plan), plan: s.plan, form: formOf(it) });
    db.put('before:x', { ...parityForItem(it, plan), plan, form: formOf(it) });
    assert.deepEqual(await shownNow(), [true, true]);
    await assert.rejects(publishItem('x'), /Held back/);
    assert.match((await rovoItemStatus({ item: it.name })).published.changedSincePublished, /portal keeps the one published then/);
    // Accepting changes neither form, so the portal still has the older one.
    for (const l of (await itemDetail('x')).result.losses) await acceptLoss('x', l.id, 'me');
    assert.deepEqual(await shownNow(), [true, true]);
    await publishItem('x');
    assert.deepEqual(await shownNow(), [false, false]);
    // Taking the decision back leaves the decided form on the portal.
    await undoDecision('x');
    assert.deepEqual(await shownNow(), [true, true]);
    assert.deepEqual(sent.filter((x) => /requesttype$/.test(x)).length, 1, 'one request type, whatever is published again');
  } finally { global.__forge_fetch__ = fetchBefore; kvs.query = query; }
});

test('items that share a name are told apart: the first is described, and none is changed by name alone', async () => {
  const it = (id) => ({ ...made([v('a', 'single_line')]), sysId: id, name: 'Deprovision' });
  const res = (x) => { const plan = agentStartPlan(x); return { ...parityForItem(x, plan), plan }; };
  storage({ settings: { projectKey: 'ITS' }, index: { items: ['x', 'y'].map((id) => ({ sysId: id, name: 'Deprovision', status: 'same' })) }, 'item:x': it('x'), 'result:x': res(it('x')), 'item:y': it('y'), 'result:y': res(it('y')), 'rt:7': { sysId: 'x', rules: [] } });
  assert.match((await rovoItemStatus({ item: 'deprovision' })).othersWithThisName, /first of 2 items with this name.*x \(behaves the same\); y \(behaves the same\)/);
  assert.equal((await rovoItemStatus({ item: 'y' })).othersWithThisName, undefined);
  assert.match(await rovoRebuildItem({ item: 'Deprovision' }), /^2 catalog items are called "Deprovision"\. Say which one by its id/);
  assert.match(await rovoAcceptDifference({ item: 'Deprovision', flag: 'f1-a' }), /Say which one by its id/);
  // The second one cannot take the portal name the first one has, and is told so.
  const before = global.__forge_fetch__;
  const answer = (o) => ({ ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify(o), json: async () => o });
  global.__forge_fetch__ = async (what, path) => (/servicedesk\?/.test(String(path)) ? answer({ values: [{ id: 3, projectKey: 'ITS' }] }) : answer({ values: [{ id: 7, name: 'Deprovision', issueTypeId: '1' }] }));
  try { await assert.rejects(publishItem('y'), /already on the portal, from another ServiceNow item with the same name/); } finally { global.__forge_fetch__ = before; }
});
