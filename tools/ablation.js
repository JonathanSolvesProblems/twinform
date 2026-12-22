// The sponsor-off row. Reads the catalog from the ServiceNow instance in .env (or the bundled
// sample), then for every item with variables runs:
//   literal   the field-for-field translation (no repair at all)
//   rules     the agent's tools and start plan, driven by fixed rules (src/core/convert/repair.js)
// and writes results/ablation-no-llm.json. The agent's row comes from the app itself
// (tools/agent-results.js reads it from the Jira site), on the same items.
//   node tools/ablation.js                 the instance's active catalog
//   node tools/ablation.js --sample        the bundled sample
// The catalog read is kept in data/raw/ (gitignored: it is ServiceNow's demo content).

import { mkdirSync, writeFileSync } from 'node:fs';
import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { readCatalog } from '../src/forge/servicenow.js';
import { SAMPLE_CATALOG } from '../src/sample/catalog.js';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { parityForItem, PUBLISHABLE } from '../src/core/parity/run.js';
import { repairItem } from '../src/core/convert/repair.js';
import { changesSince } from '../src/core/version.js';
import { snowConn } from './env.js';

// One item, both rows. Runs in a child process, so the catalog is spread over the machine's cores.
function rowOf(item) {
  const lit = parityForItem(item, baselinePlan(item));
  const rep = PUBLISHABLE.has(lit.status) ? null : repairItem(item);
  const r = rep ? rep.parity : lit;
  return {
    sysId: item.sysId, name: item.name, scenarios: lit.scenarios,
    literal: { status: lit.status, differences: lit.diffs.length, clean: CLEAN(lit),
      // Rules on the copied form that JSM refuses, so the form could not be made as it is.
      cannotBuild: lit.publishProblems.length },
    rules: { status: r.status, differences: r.diffs.length, clean: CLEAN(r), tried: rep?.tried || 0, kept: rep?.kept || 0, changes: rep ? rep.decisions.filter((d) => d.tool !== 'flag_difference').length : 0, ms: rep?.ms || 0,
      // What the rules tell a person, to read beside the agent's (results/agent-notes.json).
      notes: (rep?.plan.flags || []).filter((f) => f.by === 'agent').map((f) => ({ kind: f.kind, detail: f.detail, proposal: f.proposal })) },
    // The engine changes that touch this item (src/core/version.js): an agent result recorded on
    // an older engine is redone by the app, and tools/facts.js does not count it meanwhile.
    engineChanges: changesSince(item, 1).map((c) => c.version),
  };
}
const CLEAN = (r) => r.counts.differs === 0 && r.counts.unproven === 0;
if (process.argv.includes('--one-by-one')) {
  process.on('message', (item) => (item ? process.send(rowOf(item)) : process.exit(0)));
  process.send(null);
  await new Promise(() => {});
}

const sample = process.argv.includes('--sample');
// Exported ServiceNow XML folders (e.g. the public fixtures from tools/fetch-fixtures.sh).
const folders = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const itemQuery = 'active=true';
let catalog;
if (folders.length) {
  const { loadFolder } = await import('./load.js');
  catalog = { items: folders.flatMap((d) => loadFolder(d, { folder: d }).items.map((i) => ({ ...i, name: `${d.split(/[\\/]/).pop()} :: ${i.name}` }))) };
} else catalog = sample ? SAMPLE_CATALOG : await readCatalog({ itemQuery, conn: snowConn(), fetchFn: fetch });
if (!sample && !folders.length) {
  mkdirSync('data/raw', { recursive: true });
  writeFileSync('data/raw/live-catalog.json', JSON.stringify(catalog));
}
const items = catalog.items.filter((i) => i.variables.length);
// The instance holds two sets, reported apart: ServiceNow's own demo catalog, and the public
// corpus tools/snow-load.js files under its own category (exported folders are the corpus too).
// The seven sample items written for this project are on the instance too (tools/snow-load.js):
// they are reported as their own group, never as ServiceNow's demo catalog.
const SAMPLE_IDS = new Set((SAMPLE_CATALOG.items || SAMPLE_CATALOG).map((i) => i.sysId));
const groupOf = (item) => (folders.length || item.category === 'Twinform public corpus' ? 'public corpus' : sample || SAMPLE_IDS.has(item.sysId) ? 'sample' : 'ServiceNow demo catalog');

const rows = new Array(items.length);
// The items with the most rules first, so the last process is not left alone with a slow one.
const order = items.map((_, i) => i).sort((a, b) => (items[b].policies.length + items[b].clientScripts.length) - (items[a].policies.length + items[a].clientScripts.length));
await Promise.all(Array.from({ length: Math.min(items.length, Math.max(1, availableParallelism() - 2)) }, () => new Promise((done, fail) => {
  const child = fork(fileURLToPath(import.meta.url), ['--one-by-one']);
  let at = null;
  child.on('message', (row) => {
    if (row) {
      const { sysId, name, ...rest } = row;
      rows[at] = { sysId, name, group: groupOf(items[at]), ...rest };
      if (row.rules.tried) console.log(`${row.literal.status.padEnd(20)} -> ${row.rules.status.padEnd(20)} ${String(row.rules.tried).padStart(6)} tried ${String(row.rules.kept).padStart(3)} kept  ${name}`);
    }
    at = order.length ? order.shift() : null;
    child.send(at === null ? 0 : items[at]);
  });
  child.on('exit', (code) => (code === 0 ? done() : fail(new Error(`${at === null ? 'a process' : items[at].name} failed with exit code ${code}`))));
})));

const tally = (k, group) => {
  const t = { items: 0, publishable: 0, clean: 0, byStatus: {} };
  for (const row of rows.filter((x) => !group || x.group === group)) {
    t.items++;
    const s = row[k].status;
    t.byStatus[s] = (t.byStatus[s] || 0) + 1;
    if (PUBLISHABLE.has(s)) t.publishable++;
    if (row[k].clean) t.clean++;
  }
  return t;
};
const out = {
  what: 'Sponsor switched off: the literal translation, and the agent\'s own tools driven by fixed rules instead of Forge LLM, on the same items.',
  source: folders.length ? folders.map((d) => d.split(/[\\/]/).pop()).join(', ') : sample ? 'bundled sample' : `<personal developer instance> (${itemQuery})`,
  readAt: catalog.readAt || null,
  items: rows.length,
  definitions: {
    publishable: 'status same, same_on_submit or accepted: goes on the portal with no person involved (no item is accepted here)',
    clean: 'no scenario differs and none is unproven: every scenario behaves the same, whatever waits for a person',
  },
  literal: tally('literal'),
  rules: tally('rules'),
  groups: Object.fromEntries([...new Set(rows.map((x) => x.group))].map((g) => [g, { literal: tally('literal', g), rules: tally('rules', g) }])),
  rows,
};
mkdirSync('results', { recursive: true });
const file = folders.length ? 'results/ablation-no-llm-fixtures.json' : sample ? 'results/ablation-no-llm-sample.json' : 'results/ablation-no-llm.json';
writeFileSync(file, JSON.stringify(out, null, 2));
for (const [g, t] of Object.entries(out.groups)) console.log(`${g}, ${t.literal.items} items. literal: ${t.literal.publishable} publishable, ${t.literal.clean} clean. rules: ${t.rules.publishable} publishable, ${t.rules.clean} clean.`);
console.log(`wrote ${file}`);
