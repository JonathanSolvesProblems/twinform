// Reads catalog items from a real ServiceNow instance with the reader the Forge app uses,
// then runs the parity check on what came back.
//   node tools/snow-read.js --sample        the sample items loaded by tools/snow-load.js,
//                                           (run that first; it also sets three fields the
//                                           Table API refuses, through a server script)
//                                           compared field by field with the bundled copy
//   node tools/snow-read.js --corpus <folder> [...]
//                                           the public corpus loaded by tools/snow-load.js
//                                           <folder> [...], compared field by field with the export
//   node tools/snow-read.js "<encoded query on sc_cat_item>"
// Writes results/live-read.json for --sample, results/live-read-corpus.json for --corpus,
// results/live-read-catalog.json otherwise (no credentials in any).

import { mkdirSync, writeFileSync } from 'node:fs';
import { readCatalog } from '../src/forge/servicenow.js';
import { SAMPLE, SAMPLE_CATALOG } from '../src/sample/catalog.js';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { parityForItem } from '../src/core/parity/run.js';
import { snowConn } from './env.js';
import { CORPUS_CATEGORY } from './corpus.js';
import { loadFolder } from './load.js';

const arg = process.argv[2] || '--sample';
const sampleIds = SAMPLE.items.map((i) => i.id);
const itemQuery = arg === '--sample' ? `sys_idIN${sampleIds.join(',')}` : arg === '--corpus' ? `category=${CORPUS_CATEGORY}` : arg;
// The reader takes items that have a form: catalog items (and tables extending them that the
// loader files as such) and record producers. Content items and order guides have none.
const FORM_TABLES = new Set(['sc_cat_item', 'sc_cat_item_producer', 'sn_cmp_bp_cat_item']);
const expected = arg === '--sample' ? SAMPLE_CATALOG.items : arg === '--corpus' ? process.argv.slice(3).flatMap((d) => loadFolder(d).items).filter((i) => FORM_TABLES.has(i.table)) : null;
const conn = snowConn();
const t0 = Date.now();
const live = await readCatalog({ itemQuery, conn, fetchFn: fetch });
console.log(`read ${live.items.length} item(s) from ${conn.instance} in ${Date.now() - t0} ms`);

// Choices a lookup or choice table supplies exist only on an instance: the export has none, the
// reader copies them (or says why it could not). They are counted, not compared.
// ServiceNow also renames two things on insert: a second variable with a name the item already
// has gets a number (Requestor, Requestor1), and a variable set exported without an internal name
// gets one made from its title. Both are compared without the instance's addition.
const fromTable = (v) => v.choicesCopiedFrom || v.choicesUnavailable;
const baseName = (v, item) => (item.variables.some((x) => x !== v && x.name === v.name.replace(/\d+$/, '')) ? v.name.replace(/\d+$/, '') : v.name);
const setName = (s) => (/^u_/.test(s.name) || !s.name ? s.title || s.name : s.name);
const shape = (i, other) => ({
  name: i.name,
  variables: i.variables.map((v) => {
    const o = other?.variables.find((x) => x.sysId === v.sysId);
    const filled = (fromTable(v) || (o && fromTable(o))) && !(fromTable(v) ? o : v)?.choices.length;
    return { name: baseName(v, i), type: v.type, columnType: v.columnType, mandatory: v.mandatory, readOnly: v.readOnly, defaultValue: v.defaultValue, includeNone: v.includeNone, choices: filled ? 'from a table on the instance' : v.choices.map((c) => `${c.value}=${c.label}`) };
  }),
  policies: i.policies.map((p) => ({ name: p.name, onLoad: p.onLoad, reverse: p.reverseIfFalse, condition: p.rawCondition, actions: p.actions.map((a) => `${a.variable}:${a.visible}/${a.mandatory}/${a.readOnly}/${a.cleared}`) })),
  // Two scripts with the same order number come back in the instance's own order: compare by name.
  scripts: [...i.clientScripts].sort((x, y) => x.name.localeCompare(y.name)).map((s) => ({ name: s.name, type: s.type, variable: s.variable, uiType: s.uiType, script: s.script.replace(/\r\n/g, '\n') })),
  sets: i.sets.map((s) => `${setName(s)}:${s.type}`),
});

let mismatches = 0;
if (expected) {
  for (const want of expected) {
    const got = live.items.find((i) => i.sysId === want.sysId);
    if (!got) { console.log(`  missing on the instance: ${want.name}`); mismatches++; continue; }
    const a = JSON.stringify(shape(want, got));
    const b = JSON.stringify(shape(got, want));
    if (a !== b) {
      mismatches++;
      const sa = shape(want, got); const sb = shape(got, want);
      for (const k of Object.keys(sa)) if (JSON.stringify(sa[k]) !== JSON.stringify(sb[k])) console.log(`  ${want.name}: ${k} differs\n    bundled: ${JSON.stringify(sa[k]).slice(0, 400)}\n    live:    ${JSON.stringify(sb[k]).slice(0, 400)}`);
    }
  }
  const filled = live.items.flatMap((i) => i.variables.filter((v) => v.choicesCopiedFrom && v.choices.length)).length;
  const missingTables = live.items.flatMap((i) => i.variables.filter((v) => v.choicesUnavailable)).length;
  if (filled || missingTables) console.log(`  ${filled} variable(s) took their choices from the instance's tables; ${missingTables} name a table the instance does not have`);
  const extra = live.items.filter((i) => !expected.some((w) => w.sysId === i.sysId));
  for (const i of extra) { console.log(`  on the instance but not expected: ${i.name}`); mismatches++; }
  console.log(mismatches ? `${mismatches} item(s) read back differently` : `every one of ${expected.length} items reads back from the instance exactly as ${arg === '--sample' ? 'bundled' : 'exported'}`);
}

const results = live.items.filter((i) => i.variables.length).map((item) => {
  const r = parityForItem(item, baselinePlan(item));
  return { name: item.name, sysId: item.sysId, status: r.status, scenarios: r.scenarios, counts: r.counts, differences: r.diffs.length };
});
for (const r of results) console.log(`  ${r.status.padEnd(20)} ${String(r.scenarios).padStart(4)} scenarios  ${r.name}`);
mkdirSync('results', { recursive: true });
const out = arg === '--sample' ? 'results/live-read.json' : arg === '--corpus' ? 'results/live-read-corpus.json' : 'results/live-read-catalog.json';
writeFileSync(out, JSON.stringify({ instance: '<personal developer instance>', readAt: new Date().toISOString(), readMs: Date.now() - t0, itemQuery, items: live.items.length, matchesBundled: expected ? mismatches === 0 : null, results }, null, 2));
console.log(`wrote ${out}`);
