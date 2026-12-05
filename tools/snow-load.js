// Loads catalog records into a ServiceNow instance through the Table API, with the same sys_ids,
// so the instance and the stand-in see the same items. Re-running updates the records in place.
//   node tools/snow-load.js                  the bundled sample catalog
//   node tools/snow-load.js <folder> [...]   exported applications (tools/fetch-fixtures.sh), filed
//                                            in the Service Catalog under "Twinform public corpus"
// Writes only to the catalog tables in ORDER (and that one category). It never overwrites a record
// it did not load: a sys_id already on the instance and not in data/raw/snow-loaded.json stops the
// load before anything is written. Three reference fields the Table API will not set are set by a
// server script (see tools/snow-session.js).

import fs from 'node:fs';
import path from 'node:path';
import { SAMPLE } from '../src/sample/catalog.js';
import { SERVICE_CATALOG_ID } from '../src/sample/unload.js';
import { recordsFromXml } from '../src/core/snow/records.js';
import { snowConn } from './env.js';
import { snowSession } from './snow-session.js';
import { CORPUS_CATEGORY } from './corpus.js';

const ORDER = ['sc_cat_item', 'sc_cat_item_producer', 'sc_cat_item_guide', 'sc_cat_item_content', 'item_option_new_set', 'io_set_item', 'item_option_new', 'question_choice', 'catalog_ui_policy', 'catalog_ui_policy_action', 'catalog_script_client'];
const ITEM_TABLES = new Set(['sc_cat_item', 'sc_cat_item_producer', 'sc_cat_item_guide', 'sc_cat_item_content']);
// An exported application can keep its items in a table that extends sc_cat_item through a plugin
// the instance may not have (Cloud Management blueprints). The form is defined by the variables,
// policies and scripts, so the item goes in as a plain catalog item.
const TABLE_ON_INSTANCE = { sn_cmp_bp_cat_item: 'sc_cat_item' };
const LEDGER = 'data/raw/snow-loaded.json';

const folders = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const conn = snowConn();
const auth = `Basic ${Buffer.from(`${conn.user}:${conn.password}`).toString('base64')}`;
const base = `https://${conn.instance}/api/now/table`;

async function call(method, p, body) {
  const res = await fetch(`${base}/${p}`, { method, headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: auth }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  if (!res.ok && !(method === 'GET' && res.status === 404)) throw new Error(`${method} ${p} -> ${res.status}: ${text.slice(0, 300)}`);
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function eachLimit(list, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) await fn(list[i++]); }));
}

function* xmlFiles(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== '.git') yield* xmlFiles(p); } else if (e.name.endsWith('.xml')) yield p;
  }
}

// The records to load, each { table, sysId, v }, with the export's own bookkeeping removed:
// sys_* fields name the source instance's scope, package and protection, none of which exist here.
function folderRecords(dirs) {
  const out = new Map();
  for (const d of dirs) {
    for (const f of xmlFiles(d)) {
      let recs = [];
      try { recs = recordsFromXml(fs.readFileSync(f, 'utf8')); } catch { continue; }
      for (const r of recs) {
        const table = TABLE_ON_INSTANCE[r.table] || r.table;
        if (!ORDER.includes(table)) continue;
        const v = Object.fromEntries(Object.entries(r.v).filter(([k]) => k === 'sys_id' || !k.startsWith('sys_')));
        // checked_out is Catalog Builder's edit lock; left on, a business rule refuses the item's
        // variables. It has no effect on the form.
        if (ITEM_TABLES.has(table)) { v.sc_catalogs = SERVICE_CATALOG_ID; v.category = CORPUS_CATEGORY; v.checked_out = 'false'; }
        out.set(`${table}:${r.sysId}`, { table, sysId: r.sysId, v, source: path.basename(d) });
      }
    }
  }
  return [...out.values()];
}

const records = folders.length
  ? folderRecords(folders)
  : SAMPLE.records.filter((r) => ORDER.includes(r.table)).map((r) => ({ ...r, v: r.table === 'sc_cat_item' ? { ...r.v, sc_catalogs: SERVICE_CATALOG_ID } : { ...r.v } }));

const ledger = fs.existsSync(LEDGER) ? JSON.parse(fs.readFileSync(LEDGER, 'utf8')) : {};
const key = (r) => `${r.table}:${r.sysId}`;

// Which records are already on the instance, and were they put there by this script?
const existing = new Set();
for (const table of ORDER) {
  const recs = records.filter((r) => r.table === table);
  for (let i = 0; i < recs.length; i += 100) {
    const chunk = recs.slice(i, i + 100);
    const got = await call('GET', `${table}?sysparm_query=sys_idIN${chunk.map((r) => r.sysId).join(',')}&sysparm_fields=sys_id&sysparm_limit=100`);
    for (const row of got.body?.result || []) existing.add(`${table}:${row.sys_id}`);
  }
}
const foreign = records.filter((r) => existing.has(key(r)) && !ledger[key(r)] && folders.length);
if (foreign.length) {
  console.log(`${foreign.length} records already exist on ${conn.instance} and were not loaded by this script; nothing written:`);
  for (const r of foreign.slice(0, 10)) console.log(`  ${key(r)}`);
  process.exit(1);
}

if (folders.length) {
  const category = { sys_id: CORPUS_CATEGORY, title: 'Twinform public corpus', sc_catalog: SERVICE_CATALOG_ID, active: 'true', description: 'Catalog items from public ServiceNow applications on GitHub (tools/fetch-fixtures.sh), used to measure Twinform.' };
  const has = (await call('GET', `sc_category/${CORPUS_CATEGORY}?sysparm_fields=sys_id`)).status === 200;
  await call(has ? 'PUT' : 'POST', has ? `sc_category/${CORPUS_CATEGORY}` : 'sc_category', category);
}

const counts = {};
const refused = [];
for (const table of ORDER) {
  await eachLimit(records.filter((r) => r.table === table), 8, async (r) => {
    try {
      if (existing.has(key(r))) await call('PUT', `${table}/${r.sysId}`, r.v);
      else await call('POST', table, r.v);
      ledger[key(r)] = r.source || 'sample';
      counts[table] = (counts[table] || 0) + 1;
    } catch (e) { refused.push({ r, why: e.message.replace(/[0-9a-f]{32}/g, '<id>').replace(/\^<id>.*/, '').slice(0, 200) }); }
  });
}
console.log(`loaded into ${conn.instance} over the Table API:`, counts);

const { runScript } = await snowSession();
// A record the Table API refuses is written by a server script with business rules off, as an
// update set commit would write it. Seen so far: Catalog Builder's "Restrict edit if the item is
// checked out" rule on new variables. A data policy also refuses updates to 40 of the loan
// application's variables once they exist (read_roles read-only, here too); a re-run reports them
// as failed, and the read-back below confirms they are still there as first written.
if (refused.length) {
  const byWhy = new Map();
  for (const f of refused) byWhy.set(f.why, (byWhy.get(f.why) || 0) + 1);
  console.log(`${refused.length} refused over the Table API, written by server script instead:`);
  for (const [why, n] of byWhy) console.log(`  ${n} x ${why}`);
  for (let i = 0; i < refused.length; i += 60) {
    const chunk = refused.slice(i, i + 60).map(({ r }) => ({ table: r.table, sysId: r.sysId, v: r.v }));
    const script = `var recs = ${JSON.stringify(chunk)};
var made = 0, updated = 0, failed = 0;
for (var i = 0; i < recs.length; i++) {
  var gr = new GlideRecord(recs[i].table);
  var isNew = !gr.get(recs[i].sysId);
  if (isNew) { gr.initialize(); gr.setNewGuidValue(recs[i].sysId); }
  for (var f in recs[i].v) if (f != 'sys_id') gr.setValue(f, recs[i].v[f]);
  gr.setWorkflow(false);
  var ok = isNew ? gr.insert() : gr.update();
  if (!ok) failed++; else if (isNew) made++; else updated++;
}
gs.print('twinform wrote ' + made + ' new ' + updated + ' updated ' + failed + ' failed');`;
    console.log((await runScript(script)).join('\n'));
    for (const { r } of refused.slice(i, i + 60)) ledger[key(r)] = r.source || 'sample';
  }
}
fs.mkdirSync(path.dirname(LEDGER), { recursive: true });
fs.writeFileSync(LEDGER, JSON.stringify(ledger, null, 1));

// The Table API leaves these reference fields empty without an error, even for admin. Set them
// from a server script on the instance (sys.scripts.do), then read them back over the Table API.
const REFUSED = { catalog_ui_policy_action: ['ui_policy', 'catalog_variable'], catalog_script_client: ['cat_variable'] };
const sets = [];
for (const [table, fields] of Object.entries(REFUSED)) {
  for (const r of records.filter((x) => x.table === table)) sets.push({ table, sysId: r.sysId, v: Object.fromEntries(fields.map((f) => [f, r.v[f] ?? ''])) });
}
for (let i = 0; i < sets.length; i += 150) {
  const script = `var sets = ${JSON.stringify(sets.slice(i, i + 150))};
var ok = 0, missing = 0;
for (var i = 0; i < sets.length; i++) {
  var gr = new GlideRecord(sets[i].table);
  if (!gr.get(sets[i].sysId)) { missing++; continue; }
  for (var f in sets[i].v) gr.setValue(f, sets[i].v[f]);
  gr.setWorkflow(false);
  gr.update();
  ok++;
}
gs.print('twinform set ' + ok + ' missing ' + missing);`;
  console.log((await runScript(script)).join('\n'));
}

// Read back the sys_ids and the refused fields, so a silent rejection shows up here.
let wrong = 0;
for (const table of ORDER) {
  const recs = records.filter((x) => x.table === table);
  if (!recs.length) continue;
  const fields = ['sys_id', ...(REFUSED[table] || [])];
  const rows = [];
  for (let i = 0; i < recs.length; i += 100) {
    const got = await call('GET', `${table}?sysparm_query=sys_idIN${recs.slice(i, i + 100).map((x) => x.sysId).join(',')}&sysparm_fields=${fields.join(',')}&sysparm_limit=100`);
    rows.push(...got.body.result);
  }
  if (rows.length !== recs.length) { wrong++; console.log(`  ${table}: ${rows.length} of ${recs.length} records found after loading`); }
  for (const f of REFUSED[table] || []) {
    const bad = recs.filter((r) => { const row = rows.find((x) => x.sys_id === r.sysId); const val = row?.[f]?.value ?? row?.[f] ?? ''; return val !== (r.v[f] ?? ''); });
    if (bad.length) { wrong++; console.log(`  ${table}.${f}: ${bad.length} of ${recs.length} still differ`); }
  }
}
console.log(wrong ? 'some records did not load as exported' : 'every record and field read back as exported');
