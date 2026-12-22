// What the app keeps, says and refuses when a run stops halfway, an owner's decision changes nothing, an
// item is imported twice, moves between service spaces, or is named by part of its name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createHash } from 'node:crypto';
import { kvs } from '@forge/kvs';
import { SAMPLE_CATALOG } from '../src/sample/catalog.js';
import { agentStartPlan } from '../src/agent/rebuild.js';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { parityForItem, lossesOf, flagId, acceptLossInPlan, acceptedOf } from '../src/core/parity/run.js';
import { ENGINE } from '../src/core/version.js';
import { findItem, importCatalog, itemDetail, publishItem, reportPersonalData, runRebuild, takeBack, undoDecision, whatIsLeftNow } from '../src/forge/app.js';
import { readCatalog, MAX_ITEMS } from '../src/forge/servicenow.js';
import { rovoItemStatus, rovoRebuildItem, rovoAcceptDifference } from '../src/index.js';

const me = { accountId: 'a', at: '2026-12-21T12:00:00.000Z' };
const v = (name, type = 'single_line', extra = {}) => ({
  sysId: `id_${name}`, name, label: name, type, order: 0, active: true, mandatory: false, readOnly: false, hidden: false,
  defaultValue: '', includeNone: false, doNotSelectFirst: false, choices: [], variableSet: '', helpText: '', tooltip: '', ...extra,
});
const made = (variables) => ({ sysId: 'x', name: 'Made', table: 'sc_cat_item', sets: [], shortDescription: '', variables, policies: [], clientScripts: [] });
const formOf = (it) => createHash('sha256').update(JSON.stringify({ v: it.variables, p: it.policies, s: it.clientScripts, sets: it.sets }, (k, x) => (x === '' || x === false || x == null ? undefined : x))).digest('hex').slice(0, 16);
const resultOf = (it, plan, extra = {}) => ({ ...parityForItem(it, plan), plan, checkedOn: ENGINE, engine: ENGINE, form: formOf(it), ...extra });

// Forge storage, in memory, with the prefix query the app uses.
function storage(entries) {
  const db = new Map();
  let writes = 0;
  const put = (k, o) => { db.set(k, { chunks: 1, at: `write ${++writes}` }); db.set(`${k}#0`, JSON.stringify(o)); };
  for (const [k, o] of Object.entries(entries)) if (k === 'settings' || /^(job|sum|privacy):/.test(k)) db.set(k, o); else put(k, o);
  Object.assign(kvs, {
    get: async (k) => structuredClone(db.get(k)), set: async (k, o) => { db.set(k, structuredClone(o)); }, delete: async (k) => { db.delete(k); },
    query: () => { let p = ''; const q = { where: (f, c) => { p = c?.values?.[0] ?? c?.value ?? ''; return q; }, limit: () => q, cursor: () => q, getMany: async () => ({ results: [...db.keys()].filter((k) => k.startsWith(p)).map((key) => ({ key, value: db.get(key) })), nextCursor: undefined }) }; return q; },
  });
  return { read: (k) => (db.has(k) ? JSON.parse(db.get(`${k}#0`)) : null), put, set: (k, o) => db.set(k, o) };
}
// One agent run on item x, with a model that answers every turn as told.
async function run(db, reply, ask) {
  const model = `export const list = async () => ({ models: [{ model: 'claude-opus-5-5', status: 'active' }] });
    export const chat = async () => (${JSON.stringify(reply)});`;
  const hooks = registerHooks({ resolve: (s, c, next) => (s === '@forge/llm' ? { url: `data:text/javascript,${encodeURIComponent(model)}`, shortCircuit: true } : next(s, c)) });
  try {
    db.set('job:x', { state: 'queued', at: new Date().toISOString(), token: '1', ...(ask ? { ask: { text: ask, at: '2026-12-22T10:00:00.000Z' } } : {}) });
    return await runRebuild('x', '1');
  } finally { hooks.deregister(); }
}
const says = (content, finish_reason = 'stop') => ({ choices: [{ finish_reason, message: { role: 'assistant', content } }], usage: { input_tokens: 5, output_tokens: 5 } });
const answer = (o) => ({ ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify(o), json: async () => o });

test('a rebuild that stops halfway replaces neither the agent\'s finished form nor one somebody accepted', async () => {
  const it = made([v('a'), v('b')]);
  const done = { ...agentStartPlan(it), by: 'agent' };
  let db = storage({ index: { items: [{ sysId: 'x', name: 'Made' }] }, 'item:x': it, 'result:x': resultOf(it, done, { summary: 'finished' }) });
  await assert.rejects(run(db, says('Half of it', 'length')), /stopped before it finished.*stays as it was/);
  assert.equal(db.read('result:x').summary, 'finished');
  // On a form nobody worked on yet, what was done and checked is kept.
  db = storage({ index: { items: [{ sysId: 'x', name: 'Made' }] }, 'item:x': it, 'result:x': resultOf(it, baselinePlan(it)) });
  await run(db, says('Half of it', 'length'));
  assert.equal(db.read('result:x').plan.by, 'agent');
});

test('a decision that changed nothing is said, and not listed as one the form follows', async () => {
  const it = made([v('a'), v('b')]);
  const plan = { ...agentStartPlan(it), by: 'agent' };
  const db = storage({ index: { items: [{ sysId: 'x', name: 'Made' }] }, 'item:x': it, 'result:x': resultOf(it, plan) });
  await assert.rejects(run(db, says('This form has no shipping address to ask for.'), 'Ship it to Mars'), /did not change this form\. It said: This form has no shipping address/);
  const seen = await itemDetail('x');
  assert.deepEqual([seen.result.asks, seen.canUndo], [undefined, false]);
});

test('an acceptance taken back does not return when a decision is undone', async () => {
  const it = made([v('t', 'reference', { reference: 'cmdb_ci' }), v('b')]);
  const plan = { ...agentStartPlan(it), by: 'agent' };
  for (const f of lossesOf(it, plan)) acceptLossInPlan(it, plan, flagId(f), me);
  const [first] = acceptedOf(plan);
  assert.ok(first);
  const db = storage({ index: { items: [{ sysId: 'x', name: 'Made' }] }, 'item:x': it, 'result:x': resultOf(it, structuredClone(plan), { asks: [{ text: 'x', at: me.at }] }), 'before:x': resultOf(it, plan) });
  const { id } = (await itemDetail('x')).result.accepted[0];
  await takeBack('x', id);
  assert.equal(acceptedOf(db.read('before:x').plan).length, acceptedOf(plan).length - 1);
  await undoDecision('x');
  assert.equal((await itemDetail('x')).result.accepted.length, acceptedOf(plan).length - 1);
});

test('the decisions a form no longer follows are still listed after more imports, and after one more rebuild', async () => {
  const sample = SAMPLE_CATALOG.items.find((i) => i.name === 'Vendor Account');
  const dropped = [{ text: 'Always ask for the tax number', at: me.at }];
  const plan = baselinePlan(sample);
  const id = sample.sysId;
  const db = storage({ index: { items: [{ sysId: id, name: sample.name }] }, [`item:${id}`]: sample, [`sum:${id}`]: { sysId: id, name: sample.name, status: 'differs', by: 'baseline' }, [`result:${id}`]: resultOf(sample, plan, { dropped }) });
  await importCatalog({ source: 'sample' });
  await importCatalog({ source: 'sample' });
  assert.deepEqual(db.read(`result:${id}`).dropped, dropped);
  // "Undo" goes back to the form that followed them, also when the agent ran once more in between.
  const it = made([v('a'), v('b')]);
  const mine = { ...agentStartPlan(it), by: 'agent' };
  const two = storage({ index: { items: [{ sysId: 'x', name: 'Made' }] }, 'item:x': it, 'result:x': resultOf(it, mine, { dropped }), 'before:x': resultOf(it, mine, { asks: dropped }) });
  await run(two, says('Done.'));
  assert.deepEqual([two.read('result:x').dropped, two.read('before:x')?.asks], [dropped, dropped]);
});

test('an import that reads part of the catalog says so', async () => {
  const rows = Array.from({ length: MAX_ITEMS + 30 }, (_, k) => ({ sys_id: { value: `i${k}` }, name: { value: `Item ${k}` }, active: { value: 'true' }, sys_class_name: { value: 'sc_cat_item' } }));
  const from = (list) => async (url) => {
    const q = new URL(url).searchParams;
    const at = Number(q.get('sysparm_offset'));
    return answer({ result: /\/sc_cat_item\?/.test(url) ? list.slice(at, at + Number(q.get('sysparm_limit'))) : [] });
  };
  const conn = { instance: 'example.service-now.com', user: 'u', password: 'p' };
  const all = await readCatalog({ conn, fetchFn: from(rows) });
  assert.deepEqual([all.items.length, all.truncated], [MAX_ITEMS, MAX_ITEMS]);
  assert.equal((await readCatalog({ conn, fetchFn: from(rows.slice(0, MAX_ITEMS)) })).truncated, undefined);
  const one = made([v('a')]);
  const stored = { 'item:x': one, 'result:x': resultOf(one, baselinePlan(one)) };
  const items = [{ sysId: 'x', name: 'Made', status: 'same' }];
  storage({ ...stored, index: { items, truncated: MAX_ITEMS } });
  assert.match((await whatIsLeftNow()).notAllRead, new RegExp(`more items than the ${MAX_ITEMS} one import reads`));
  storage({ ...stored, index: { items } });
  assert.equal((await whatIsLeftNow()).notAllRead, undefined);
});

test('an item published here before it went to another space gets its own request type back', async () => {
  const it = made([v('a'), v('b')]);
  const plan = baselinePlan(it);
  storage({ settings: { projectKey: 'ITS' }, index: { items: [{ sysId: 'x', name: 'Made' }] }, 'item:x': it, 'result:x': resultOf(it, plan), 'published:x': { projectKey: 'OPS', requestTypeId: '9', formId: 'f9' }, 'rt:7': { sysId: 'x', formTemplateId: 'f7', rules: [] } });
  const before = global.__forge_fetch__;
  const sent = [];
  global.__forge_fetch__ = async (what, path, init) => {
    const url = String(path);
    if (['POST', 'PUT'].includes(init?.method)) sent.push(`${init.method} ${url}`);
    if (/requesttype/.test(url)) return answer({ values: [{ id: 7, name: 'Made', issueTypeId: '1' }] });
    if (/servicedesk\?/.test(url)) return answer({ values: [{ id: 3, projectKey: 'ITS' }] });
    return answer({ id: 'f7' });
  };
  try { await publishItem('x'); } finally { global.__forge_fetch__ = before; }
  assert.ok(sent.some((s) => /^PUT .*form\/f7$/.test(s)), sent.join('; '));
  assert.ok(!sent.some((s) => /^POST .*requesttype$/.test(s)), 'no second request type');
});

test('a closed account is erased from an item that left the catalog, and from what "Undo" goes back to', async () => {
  const it = made([v('t', 'reference', { reference: 'cmdb_ci' })]);
  const plan = agentStartPlan(it);
  for (const f of lossesOf(it, plan)) acceptLossInPlan(it, plan, flagId(f), me);
  assert.ok(acceptedOf(plan).length);
  const db = storage({ index: { items: [] }, 'result:gone': resultOf(it, plan), 'before:gone': resultOf(it, plan) });
  const before = global.__forge_fetch__;
  global.__forge_fetch__ = async () => answer({ accounts: [{ accountId: 'a', status: 'closed' }] });
  let r;
  try { r = await reportPersonalData({ now: Date.parse('2027-01-20T00:00:00Z') }); } finally { global.__forge_fetch__ = before; }
  assert.equal(r.closed, 1, JSON.stringify(r));
  for (const k of ['result:gone', 'before:gone']) assert.ok(!JSON.stringify(db.read(k)).includes('"accountId":"a"'), k);
});

test('part of a name that fits several items names them all, and nothing is described or changed', async () => {
  const it = made([v('a')]);
  const names = ['New laptop', 'Laptop repair', 'Phone'];
  storage({ index: { items: names.map((name, k) => ({ sysId: `i${k}`, name, status: 'same' })) }, 'item:i2': { ...it, sysId: 'i2', name: 'Phone' }, 'result:i2': resultOf(it, baselinePlan(it)) });
  assert.equal((await findItem('phon')).sysId, 'i2');
  assert.equal((await findItem('laptop repair')).couldBe, undefined);
  for (const act of [rovoItemStatus, rovoRebuildItem, rovoAcceptDifference]) assert.match(await act({ item: 'laptop', flag: 'f1-a' }), /^2 catalog items have "laptop" in their name: "New laptop", "Laptop repair"\. Say which one by its full name/);
});
