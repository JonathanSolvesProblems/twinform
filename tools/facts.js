// Every figure the docs, the write-up and the gallery state, computed from the committed results
// files and the code. tools/check-claims.js checks the docs against these; tools/render_gallery.js
// draws the slides from them, so a slide cannot say a number the files do not.

import { readFileSync, existsSync } from 'node:fs';
import { ASSUMPTIONS as SNOW } from '../src/core/sim/snow.js';
import { ASSUMPTIONS as JSM } from '../src/core/sim/jsm.js';

const read = (f) => JSON.parse(readFileSync(f, 'utf8'));

export const ALONE = new Set(['same', 'same_on_submit']); // publishable with no person

export function loadFacts() {
  const ablation = read('results/ablation-no-llm.json');
  const live = read('results/live-read-catalog.json');
  const agent = existsSync('results/agent-catalog.json') ? read('results/agent-catalog.json') : null;
  const liveSnow = existsSync('results/live-snow-sample.json') ? read('results/live-snow-sample.json') : null;
  const groupOf = new Map(ablation.rows.map((r) => [r.sysId, r.group]));
  const agentAlone = {};
  for (const r of agent?.rows || []) {
    const g = groupOf.get(r.sysId);
    if (g && ALONE.has(r.status)) agentAlone[g] = (agentAlone[g] || 0) + 1;
  }
  // Left "differs": the item behaves differently and nothing names why. On the same items, per row.
  const agentStatus = new Map((agent?.rows || []).map((r) => [r.sysId, r.status]));
  const unexplained = (group, row) => ablation.rows.filter((r) => r.group === group
    && (row === 'agent' ? agentStatus.get(r.sysId) : r[row]?.status ?? r[row]) === 'differs').length;
  const G = ablation.groups;
  return {
    'assumptions on the ServiceNow side': `A1 to A${Object.keys(SNOW).length}`,
    'assumptions on the JSM side': `J1 to J${Object.keys(JSM).length}`,
    'active items in the demo catalog': live.items,
    'demo items with variables': live.results.length,
    'demo literal': G['ServiceNow demo catalog'].literal.publishable,
    'demo rules': G['ServiceNow demo catalog'].rules.publishable,
    'demo agent': agentAlone['ServiceNow demo catalog'] ?? null,
    'corpus items': G['public corpus'].literal.items,
    'corpus literal': G['public corpus'].literal.publishable,
    'corpus rules': G['public corpus'].rules.publishable,
    'corpus agent': agentAlone['public corpus'] ?? null,
    'demo unexplained literal': unexplained('ServiceNow demo catalog', 'literal'),
    'demo unexplained rules': unexplained('ServiceNow demo catalog', 'rules'),
    'demo unexplained agent': agent ? unexplained('ServiceNow demo catalog', 'agent') : null,
    'corpus unexplained literal': unexplained('public corpus', 'literal'),
    'corpus unexplained rules': unexplained('public corpus', 'rules'),
    'corpus unexplained agent': agent ? unexplained('public corpus', 'agent') : null,
    // The stand-in graded against ServiceNow's own portal (tools/live-snow.js).
    'live portal scenarios': liveSnow?.scenarios ?? null,
    'live portal agreed': liveSnow?.agreed ?? null,
    'live portal observations': liveSnow?.fieldChecks ?? null,
    'live portal scenarios changed by scripts': liveSnow?.changedByScripts ?? null,
    'live portal changed and agreed': liveSnow?.changedAgreed ?? null,
  };
}
