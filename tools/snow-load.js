// Loads the bundled sample catalog into a ServiceNow instance through the Table API, with
// the same sys_ids, so the instance and the stand-in see the same items. Re-running updates
// the records in place. Writes only to the catalog tables listed below. Three reference fields
// the Table API will not set are set by a server script (see tools/snow-session.js).
//   node tools/snow-load.js            (instance and login from .env)

import { SAMPLE } from '../src/sample/catalog.js';
import { SERVICE_CATALOG_ID } from '../src/sample/unload.js';
import { snowConn } from './env.js';
import { snowSession } from './snow-session.js';

const ORDER = ['sc_cat_item', 'item_option_new_set', 'io_set_item', 'item_option_new', 'question_choice', 'catalog_ui_policy', 'catalog_ui_policy_action', 'catalog_script_client'];
const conn = snowConn();
const auth = `Basic ${Buffer.from(`${conn.user}:${conn.password}`).toString('base64')}`;
const base = `https://${conn.instance}/api/now/table`;

async function call(method, path, body) {
  const res = await fetch(`${base}/${path}`, { method, headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: auth }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  if (!res.ok && !(method === 'GET' && res.status === 404)) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const counts = {};
for (const table of ORDER) {
  for (const r of SAMPLE.records.filter((x) => x.table === table)) {
    const v = { ...r.v };
    if (table === 'sc_cat_item') v.sc_catalogs = SERVICE_CATALOG_ID;
    const existing = await call('GET', `${table}/${r.sysId}?sysparm_fields=sys_id`);
    if (existing.status === 200) await call('PUT', `${table}/${r.sysId}`, v);
    else await call('POST', table, v);
    counts[table] = (counts[table] || 0) + 1;
  }
}
console.log(`loaded into ${conn.instance}:`, counts);

// The Table API leaves these reference fields empty without an error, even for admin. Set them
// from a server script on the instance (sys.scripts.do), then read them back over the Table API.
const REFUSED = { catalog_ui_policy_action: ['ui_policy', 'catalog_variable'], catalog_script_client: ['cat_variable'] };
const sets = [];
for (const [table, fields] of Object.entries(REFUSED)) {
  for (const r of SAMPLE.records.filter((x) => x.table === table)) {
    const v = Object.fromEntries(fields.map((f) => [f, r.v[f] ?? '']));
    sets.push({ table, sysId: r.sysId, v });
  }
}
const script = `var sets = ${JSON.stringify(sets)};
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
const { runScript } = await snowSession();
console.log((await runScript(script)).join('\n'));

// Read back the sys_ids and the refused fields, so a silent rejection shows up here.
let wrong = 0;
for (const table of ORDER) {
  const recs = SAMPLE.records.filter((x) => x.table === table);
  const fields = ['sys_id', ...(REFUSED[table] || [])];
  const got = await call('GET', `${table}?sysparm_query=sys_idIN${recs.map((x) => x.sysId).join(',')}&sysparm_fields=${fields.join(',')}&sysparm_limit=500`);
  const rows = got.body.result;
  if (rows.length !== recs.length) { wrong++; console.log(`  ${table}: ${rows.length} of ${recs.length} records found after loading`); }
  for (const f of REFUSED[table] || []) {
    const bad = recs.filter((r) => { const row = rows.find((x) => x.sys_id === r.sysId); const val = row?.[f]?.value ?? row?.[f] ?? ''; return val !== (r.v[f] ?? ''); });
    if (bad.length) { wrong++; console.log(`  ${table}.${f}: ${bad.length} of ${recs.length} still differ`); }
  }
}
console.log(wrong ? 'some records did not load as bundled' : 'every record and field read back as bundled');
