// The agent's row of the comparison, read from the app itself: the Twinform admin page's
// "Show the results as JSON" export (every item's stored result, by ServiceNow sys_id), through
// the browser driven by tools/browser.js (signed in already). Writes results/agent-catalog.json
// and, when results/ablation-no-llm.json exists, prints the three rows per group on the same items.
//   node tools/agent-results.js [admin page url]
//
// "Publishable with no person" is same or same_on_submit. An item a person accepted is counted
// apart: a person's decision is not something the agent or the rules did.

import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const PAGE = process.argv[2] || 'https://one-atlas-jnew.atlassian.net/jira/settings/apps/b91f5e41-25d9-40b0-8b90-a57824ddb999/9810222f-16e9-452e-b7c8-958ed6ba68a0';
const ALONE = new Set(['same', 'same_on_submit']);
const RANK = ['same', 'same_on_submit', 'accepted', 'same_except_flagged', 'held_for_person', 'unproven', 'differs'];

const browser = await chromium.connectOverCDP('http://127.0.0.1:9333', { timeout: 8000 });
const p = browser.contexts()[0].pages().filter((x) => !x.url().startsWith('devtools:')).pop();
await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
await p.getByText('items can go on the portal now').first().waitFor({ timeout: 60000 });
const header = (await p.getByText('Agent runs on this site').first().innerText()).trim().replace(/[a-z0-9-]+\.service-now\.com/gi, '<personal developer instance>');
await p.getByRole('tab', { name: 'Settings' }).click();
await p.getByRole('button', { name: 'Show the results as JSON' }).click();
const code = p.locator('code').filter({ hasText: '"sysId"' }).last();
await code.waitFor({ timeout: 60000 });
const exported = JSON.parse(await code.innerText());
const items = exported.items;

const out = { readAt: new Date().toISOString(), page: PAGE.replace(/\/\/[^/]+/, '//<site>'), header, source: exported.source === 'sample' ? 'sample' : '<personal developer instance>', engine: exported.engine ?? null, items: items.length, agentRuns: items.filter((i) => i.by === 'agent').length, rows: items };
mkdirSync('results', { recursive: true });
writeFileSync('results/agent-catalog.json', JSON.stringify(out, null, 2));
console.log(`${out.items} items, ${out.agentRuns} rebuilt by the agent. ${header}`);

if (existsSync('results/ablation-no-llm.json')) {
  const abl = JSON.parse(readFileSync('results/ablation-no-llm.json', 'utf8'));
  const bySys = new Map(items.map((i) => [i.sysId, i]));
  for (const group of [...new Set(abl.rows.map((r) => r.group))]) {
    const rows = abl.rows.filter((r) => r.group === group);
    const t = { literal: 0, rules: 0, agent: 0, accepted: 0, agentRuns: 0, better: 0, worse: 0, missing: 0 };
    console.log(`\n== ${group}`);
    for (const r of rows) {
      const a = bySys.get(r.sysId);
      if (!a) { t.missing++; continue; }
      if (ALONE.has(r.literal.status)) t.literal++;
      if (ALONE.has(r.rules.status)) t.rules++;
      if (ALONE.has(a.status)) t.agent++;
      if (a.status === 'accepted') t.accepted++;
      if (a.by !== 'agent') continue;
      t.agentRuns++;
      const d = RANK.indexOf(a.status) - RANK.indexOf(r.rules.status);
      if (d < 0) t.better++;
      if (d > 0) t.worse++;
      console.log(`${r.literal.status.padEnd(20)} rules ${r.rules.status.padEnd(20)} agent ${a.status.padEnd(20)} ${d < 0 ? 'agent better' : d > 0 ? 'RULES BETTER' : ''}  ${r.name}`);
    }
    console.log(`${group}, ${rows.length} items, publishable with no person: literal ${t.literal}, rules ${t.rules}, agent ${t.agent}${t.accepted ? ` (${t.accepted} more accepted by a person)` : ''}. Agent ran on ${t.agentRuns}: better than the rules on ${t.better}, worse on ${t.worse}.${t.missing ? ` ${t.missing} not in the app.` : ''}`);
  }
}
process.exit(0);
