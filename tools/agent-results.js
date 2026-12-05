// The agent's row of the comparison, read from the app itself: the Catalog tab of the Twinform
// admin page in Jira, as the browser driven by tools/browser.js shows it (signed in already).
// Writes results/agent-catalog.json and, when results/ablation-no-llm.json exists, prints the
// three rows side by side on the same items.
//   node tools/agent-results.js [admin page url]

import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const PAGE = process.argv[2] || 'https://one-atlas-jnew.atlassian.net/jira/settings/apps/b91f5e41-25d9-40b0-8b90-a57824ddb999/9810222f-16e9-452e-b7c8-958ed6ba68a0';
const LABEL = { Same: 'same', 'Same on submit': 'same_on_submit', 'Accepted by a person': 'accepted', 'Waits for a person': 'same_except_flagged', 'Held for a person': 'held_for_person', Differs: 'differs', Unproven: 'unproven' };
const PUBLISHABLE = new Set(['same', 'same_on_submit', 'accepted']);

const browser = await chromium.connectOverCDP('http://127.0.0.1:9333', { timeout: 8000 });
const p = browser.contexts()[0].pages().filter((x) => !x.url().startsWith('devtools:')).pop();
// Always load the page afresh: an item's detail view shares the list's URL.
await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
await p.getByText('items can go on the portal now').first().waitFor({ timeout: 60000 });
const header = (await p.getByText('Agent runs today').first().innerText()).trim();
const rows = await p.locator('table tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.innerText.trim())));
const items = rows.filter((c) => c.length >= 6).map(([name, status, scenarios, differences, waiting, by, portal]) => ({
  name, status: LABEL[status] || status, scenarios: Number(scenarios), differences: Number(differences), waitingForAPerson: Number(waiting), checkedBy: by, published: portal === 'Published',
}));
const out = { readAt: new Date().toISOString(), page: PAGE.replace(/\/\/[^/]+/, '//<site>'), header, items: items.length, agentRuns: items.filter((i) => i.checkedBy === 'Agent').length, publishable: items.filter((i) => PUBLISHABLE.has(i.status)).length, rows: items };
mkdirSync('results', { recursive: true });
writeFileSync('results/agent-catalog.json', JSON.stringify(out, null, 2));
console.log(`${out.items} items, ${out.agentRuns} rebuilt by the agent, ${out.publishable} publishable. ${header}`);

if (existsSync('results/ablation-no-llm.json')) {
  const abl = JSON.parse(readFileSync('results/ablation-no-llm.json', 'utf8'));
  const byName = new Map(items.map((i) => [i.name, i]));
  const rank = ['same', 'same_on_submit', 'accepted', 'same_except_flagged', 'held_for_person', 'unproven', 'differs'];
  let better = 0; let worse = 0;
  for (const r of abl.rows) {
    const a = byName.get(r.name);
    if (!a || a.checkedBy !== 'Agent') continue;
    const d = rank.indexOf(a.status) - rank.indexOf(r.rules.status);
    if (d < 0) better++; if (d > 0) worse++;
    console.log(`${r.literal.status.padEnd(20)} rules ${r.rules.status.padEnd(20)} agent ${a.status.padEnd(20)} ${d < 0 ? 'agent better' : d > 0 ? 'RULES BETTER' : ''}  ${r.name}`);
  }
  console.log(`agent-rebuilt items: agent better on ${better}, rules better on ${worse}. Publishable: literal ${abl.literal.publishable}, rules ${abl.rules.publishable}, agent ${out.publishable} (of ${abl.items}).`);
}
process.exit(0);
