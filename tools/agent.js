// Run the Twinform agent on exported catalogs, outside Forge, through the Anthropic API.
//   node tools/agent.js <folder> [...] [--item "Name"] [--model claude-opus-5-5] [--effort medium] [--out results/agent-x.json]
// Writes, per item: the final plan, the parity result, the agent's decisions and tool trace
// (tool names and timing, never the transcript), token usage and cost.

import fs from 'node:fs';
import path from 'node:path';
import { loadFolder } from './load.js';
import { rebuildItem } from '../src/agent/rebuild.js';
import { anthropicTransport, costOf, DEFAULT_MODEL } from '../src/agent/model.js';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const model = opt('--model', DEFAULT_MODEL);
const effort = opt('--effort', 'medium');
const only = opt('--item', null);
const out = opt('--out', null);
const budget = Number(opt('--max-dollars', '5'));
const folders = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));

const transport = anthropicTransport(model, { effort });
const results = [];
let spent = 0;
for (const f of folders) {
  for (const item of loadFolder(f).items) {
    if (!item.variables.length || (only && item.name !== only)) continue;
    if (spent >= budget) { console.log(`budget of $${budget} reached; stopping before ${item.name}`); break; }
    console.log(`== ${path.basename(f)} :: ${item.name}`);
    const r = await rebuildItem(item, transport, { log: (s) => console.log(s) });
    const cost = costOf(model, r.usage) ?? 0;
    spent += cost;
    const c = r.parity.counts;
    console.log(`   ${r.outcome} -> ${r.parity.status}  same ${c.same} / submit-only ${c.same_on_submit} / differs ${c.differs} / unproven ${c.unproven}  tools ${r.trace.length}  $${cost.toFixed(3)}  ${(r.ms / 1000).toFixed(0)}s`);
    if (r.outcome === 'model_error') { console.log(`   the model could not be reached: ${r.trace.at(-1)?.error}`); process.exitCode = 1; }
    if (r.parity.unexplained.length) console.log(`   unexplained: ${r.parity.unexplained.slice(0, 6).join('; ')}`);
    console.log(`   ${r.summary.replace(/\s+/g, ' ').slice(0, 400)}`);
    results.push({ source: path.basename(f), item: r.parity.item, outcome: r.outcome, status: r.parity.status, parity: r.parity, plan: r.plan, decisions: r.decisions, trace: r.trace, summary: r.summary, usage: r.usage, cost, model: r.model, effort, ms: r.ms });
  }
}
const summary = results.reduce((a, r) => { a[r.status] = (a[r.status] || 0) + 1; return a; }, {});
console.log('\nitems', results.length, summary, `spent $${spent.toFixed(3)}`);
if (out) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ by: 'agent', model, effort, generatedAt: new Date().toISOString(), summary, spent, results }, null, 2));
  console.log('wrote', out);
}
