// Reads catalog items from a real ServiceNow instance with the reader the Forge app uses,
// then runs the parity check on what came back.
//   node tools/snow-read.js --sample        the sample items loaded by tools/snow-load.js,
//                                           (run that first; it also sets three fields the
//                                           Table API refuses, through a server script)
//                                           compared field by field with the bundled copy
//   node tools/snow-read.js "<encoded query on sc_cat_item>"
// Writes results/live-read.json for --sample, results/live-read-catalog.json otherwise
// (no credentials in either).

import { mkdirSync, writeFileSync } from 'node:fs';
import { readCatalog } from '../src/forge/servicenow.js';
import { SAMPLE, SAMPLE_CATALOG } from '../src/sample/catalog.js';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { parityForItem } from '../src/core/parity/run.js';
import { snowConn } from './env.js';

const arg = process.argv[2] || '--sample';
const sampleIds = SAMPLE.items.map((i) => i.id);
const itemQuery = arg === '--sample' ? `sys_idIN${sampleIds.join(',')}` : arg;
const conn = snowConn();
const t0 = Date.now();
const live = await readCatalog({ itemQuery, conn, fetchFn: fetch });
console.log(`read ${live.items.length} item(s) from ${conn.instance} in ${Date.now() - t0} ms`);

const shape = (i) => ({
  name: i.name,
  variables: i.variables.map((v) => ({ name: v.name, type: v.type, columnType: v.columnType, mandatory: v.mandatory, readOnly: v.readOnly, defaultValue: v.defaultValue, includeNone: v.includeNone, choices: v.choices.map((c) => `${c.value}=${c.label}`) })),
  policies: i.policies.map((p) => ({ name: p.name, onLoad: p.onLoad, reverse: p.reverseIfFalse, condition: p.rawCondition, actions: p.actions.map((a) => `${a.variable}:${a.visible}/${a.mandatory}/${a.readOnly}/${a.cleared}`) })),
  // Two scripts with the same order number come back in the instance's own order: compare by name.
  scripts: [...i.clientScripts].sort((x, y) => x.name.localeCompare(y.name)).map((s) => ({ name: s.name, type: s.type, variable: s.variable, uiType: s.uiType, script: s.script.replace(/\r\n/g, '\n') })),
  sets: i.sets.map((s) => `${s.name}:${s.type}`),
});

let mismatches = 0;
if (arg === '--sample') {
  for (const want of SAMPLE_CATALOG.items) {
    const got = live.items.find((i) => i.sysId === want.sysId);
    if (!got) { console.log(`  missing on the instance: ${want.name}`); mismatches++; continue; }
    const a = JSON.stringify(shape(want));
    const b = JSON.stringify(shape(got));
    if (a !== b) {
      mismatches++;
      const sa = shape(want); const sb = shape(got);
      for (const k of Object.keys(sa)) if (JSON.stringify(sa[k]) !== JSON.stringify(sb[k])) console.log(`  ${want.name}: ${k} differs\n    bundled: ${JSON.stringify(sa[k]).slice(0, 400)}\n    live:    ${JSON.stringify(sb[k]).slice(0, 400)}`);
    }
  }
  console.log(mismatches ? `${mismatches} item(s) read back differently` : 'every sample item reads back from the instance exactly as bundled');
}

const results = live.items.filter((i) => i.variables.length).map((item) => {
  const r = parityForItem(item, baselinePlan(item));
  return { name: item.name, sysId: item.sysId, status: r.status, scenarios: r.scenarios, counts: r.counts, differences: r.diffs.length };
});
for (const r of results) console.log(`  ${r.status.padEnd(20)} ${String(r.scenarios).padStart(4)} scenarios  ${r.name}`);
mkdirSync('results', { recursive: true });
const out = arg === '--sample' ? 'results/live-read.json' : 'results/live-read-catalog.json';
writeFileSync(out, JSON.stringify({ instance: conn.instance, readAt: new Date().toISOString(), readMs: Date.now() - t0, itemQuery, items: live.items.length, matchesBundled: arg === '--sample' ? mismatches === 0 : null, results }, null, 2));
console.log(`wrote ${out}`);
