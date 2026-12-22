// Run parity for every item of one or more exported ServiceNow catalogs.
//   node tools/parity.js <folder> [<folder> ...] [--by baseline] [--out results/x.json] [--item "Name"]

import fs from 'node:fs';
import path from 'node:path';
import { loadFolder } from './load.js';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { parityForItem } from '../src/core/parity/run.js';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const by = opt('--by', 'baseline');
const out = opt('--out', null);
const only = opt('--item', null);
const folders = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));

const planners = { baseline: baselinePlan };
if (!planners[by]) throw new Error(`unknown planner ${by}`);

const results = [];
for (const f of folders) {
  const cat = loadFolder(f);
  for (const item of cat.items) {
    if (!item.variables.length) continue;
    if (only && item.name !== only) continue;
    const t0 = Date.now();
    const r = parityForItem(item, planners[by](item));
    r.source = path.basename(f);
    r.ms = Date.now() - t0;
    results.push(r);
    const c = r.counts;
    console.log(`${r.status.padEnd(15)} ${String(r.scenarios).padStart(5)} sc  same ${c.same} / submit-only ${c.same_on_submit} / differs ${c.differs} / unproven ${c.unproven}  ${r.source} :: ${item.name}`);
    for (const d of r.diffs.slice(0, 6)) console.log(`      ${d.dim.padEnd(15)} ${d.var}  (${d.scenarios} sc)  snow=${JSON.stringify(d.example.snow)} jsm=${JSON.stringify(d.example.jsm)}  when ${Object.entries(d.example.scenario).filter(([, x]) => x !== '').slice(0, 6).map(([k, x]) => `${k}=${x}`).join(', ') || 'nothing is filled in'}`);
    for (const p of r.publishProblems.slice(0, 3)) console.log(`      cannot be built on JSM: ${p.error}`);
    for (const u of r.unproven.slice(0, 3)) console.log(`      unproven: ${u.what} in ${u.in} ${u.detail}`);
  }
}
const summary = results.reduce((a, r) => { a[r.status] = (a[r.status] || 0) + 1; return a; }, {});
console.log('\nitems', results.length, summary);
if (out) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ by, generatedAt: new Date().toISOString(), summary, results }, null, 2));
  console.log('wrote', out);
}
