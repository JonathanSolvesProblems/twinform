// What the agent wrote on each public form, read from the app's item pages through the browser driven by
// tools/browser.js (signed in already): its summary, every line that waits for a person, and why it made
// each change. Writes results/agent-notes.json. The fixed rules' notes on the same forms are beside their
// results in results/ablation-no-llm.json (rules.notes), so the two can be read next to each other.
//   node tools/agent-notes.js [admin page url]
//
// Two tabs share the forms, so all of them take about three minutes.

import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const PAGE = process.argv[2] || 'https://one-atlas-jnew.atlassian.net/jira/settings/apps/b91f5e41-25d9-40b0-8b90-a57824ddb999/9810222f-16e9-452e-b7c8-958ed6ba68a0';
const GROUP = 'public corpus';
const names = [...new Set(JSON.parse(readFileSync('results/ablation-no-llm.json', 'utf8')).rows.filter((r) => r.group === GROUP).map((r) => r.name))];
const said = (s) => s.replace(/[a-z0-9-]+\.service-now\.com/gi, '<personal developer instance>').replace(/\s+/g, ' ').trim();

// The rows of the table whose heading row has this column.
const rowsUnder = (p, column) => p.evaluate((col) => {
  const t = [...document.querySelectorAll('table')].find((x) => [...x.querySelectorAll('th')].some((h) => h.innerText.trim() === col));
  return t ? [...t.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((c) => c.innerText.trim())) : [];
}, column);

async function read(p, queue, out) {
  await p.goto(PAGE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await p.getByText('forms can go on the portal now').first().waitFor({ timeout: 90000 });
  for (let name = queue.shift(); name; name = queue.shift()) {
    // Several public forms share a name: each is opened in turn.
    for (let nth = 0, all = 1; nth < all; nth++) {
      const back = p.getByRole('button', { name: 'All items', exact: true });
      if (await back.count()) await back.first().click();
      const find = p.getByPlaceholder('Find an item');
      await find.waitFor({ timeout: 60000 });
      await find.fill(name);
      const hits = p.getByRole('button', { name, exact: true });
      await hits.first().waitFor({ timeout: 30000 });
      await p.waitForTimeout(1200);
      all = await hits.count();
      await hits.nth(nth).click();
      await p.getByText('Fill in both forms').first().waitFor({ timeout: 60000 });
      await p.waitForTimeout(1500);
      const main = await p.evaluate(() => (document.querySelector('main') || document.body).innerText);
      const summary = main.match(/What the agent says\s+([\s\S]*?)\s+(?:Differences a requester would notice|Waiting for a person|What people decided|Decide something else|Accepted \()/);
      out.push({
        name, summary: summary ? said(summary[1]) : '',
        notes: (await rowsUnder(p, 'What changes')).map(([kind, detail, proposal]) => ({ kind: said(kind), detail: said(detail), ...(proposal ? { proposal: said(proposal) } : {}) })),
        changes: (await rowsUnder(p, 'Why')).filter(([tool]) => tool !== 'flag_difference').map(([tool, questions, why]) => ({ tool, questions: said(questions), why: said(why) })),
      });
    }
  }
}

const browser = await chromium.connectOverCDP('http://127.0.0.1:9333', { timeout: 20000 });
const pages = await Promise.all([0, 1].map(() => browser.contexts()[0].newPage()));
const queue = [...names];
const forms = [];
try { await Promise.all(pages.map((p) => read(p, queue, forms))); } finally { await Promise.all(pages.map((p) => p.close())); }
forms.sort((a, b) => a.name.localeCompare(b.name));
writeFileSync('results/agent-notes.json', JSON.stringify({ what: 'What the agent (Claude on Forge LLM, inside the app) wrote on each public form: its summary, the lines that wait for a person, and why it made each change', readAt: new Date().toISOString(), forms }, null, 2));
console.log(`${forms.length} forms, ${forms.reduce((t, f) => t + f.notes.length, 0)} lines for a person, ${forms.filter((f) => f.summary).length} with a summary`);
process.exit(0);
