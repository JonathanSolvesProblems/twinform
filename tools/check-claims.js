// The honesty check. Every figure the docs state is computed again from the committed results
// files and the code, and the check fails when a doc no longer matches them, or when a claim
// that was retired (because it was not true) comes back.
//
//   node tools/check-claims.js          a line per check, exit 1 on any failure
//   node tools/check-claims.js --json   the same as JSON, for CI
//
// Docs say a figure in one of the fixed phrasings below, so it can be checked. A figure written
// another way is not checked: add a phrasing here before the doc uses it.

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadFacts } from './facts.js';

// ---- Facts, from the results files and the code (tools/facts.js) --------------------------
const FACTS = loadFacts();

// ---- Phrasings: a pattern, and the facts its captures must equal ---------------------------
const PHRASINGS = [
  { re: /\(A1 to A(\d+)\)/g, facts: (m) => [['assumptions on the ServiceNow side', `A1 to A${m[1]}`]] },
  { re: /\(J1 to J(\d+)\)/g, facts: (m) => [['assumptions on the JSM side', `J1 to J${m[1]}`]] },
  { re: /(\d+) active items, (\d+) with variables/g, facts: (m) => [['active items in the demo catalog', +m[1]], ['demo items with variables', +m[2]]] },
  // "demo catalog (83 items), publishable with no person: literal 48, rules 49, agent 49"
  { re: /demo catalog \((\d+) items\), publishable with no person: literal (\d+), rules (\d+)(?:, agent (\d+))?/g,
    facts: (m) => [['demo items with variables', +m[1]], ['demo literal', +m[2]], ['demo rules', +m[3]], ...(m[4] ? [['demo agent', +m[4]]] : [])] },
  { re: /public corpus \((\d+) items\), publishable with no person: literal (\d+), rules (\d+)(?:, agent (\d+))?/g,
    facts: (m) => [['corpus items', +m[1]], ['corpus literal', +m[2]], ['corpus rules', +m[3]], ...(m[4] ? [['corpus agent', +m[4]]] : [])] },
  // "public corpus (38 items), left unexplained: literal 18, rules 9, agent 2"
  { re: /(demo catalog|public corpus) \((\d+) items\), left unexplained: literal (\d+), rules (\d+), agent (\d+)/g,
    facts: (m) => {
      const k = m[1] === 'demo catalog' ? 'demo' : 'corpus';
      return [[k === 'demo' ? 'demo items with variables' : 'corpus items', +m[2]],
        [`${k} unexplained literal`, +m[3]], [`${k} unexplained rules`, +m[4]], [`${k} unexplained agent`, +m[5]]];
    } },
  // "on ServiceNow's own portal, 114 of 114 scenarios agree (649 variable observations; 48 changed by a script or UI policy, 48 of them agree)"
  { re: /on ServiceNow's own portal, (\d+) of (\d+) scenarios agree \((\d+) variable observations; (\d+) changed by a script or UI policy, (\d+) of them agree\)/g,
    facts: (m) => [['live portal agreed', +m[1]], ['live portal scenarios', +m[2]], ['live portal observations', +m[3]],
      ['live portal scenarios changed by scripts', +m[4]], ['live portal changed and agreed', +m[5]]] },
];

// Claims retired because they were not true, with the reason. A doc that says one again fails.
const RETIRED = [
  { re: /client scripts included/i, why: 'many client scripts are named for a person, not carried over' },
  { re: /approvals included/i, why: 'approval mapping is not built' },
  { re: /fully automatic|no human (?:needed|involved)/i, why: 'every difference Twinform cannot remove waits for a person by design' },
];

// The docs a reader sees. PHASE0.md is the plan as written on day one, kept as a record.
const DOCS = ['README.md', 'skills/catalog-cutover/SKILL.md', 'prompts/agent-prompt.md',
  ...(existsSync('devpost') ? readdirSync('devpost').filter((f) => f.endsWith('.md')).map((f) => join('devpost', f)) : [])];

const checks = [];
for (const doc of DOCS.filter(existsSync)) {
  const text = readFileSync(doc, 'utf8');
  const lineOf = (i) => text.slice(0, i).split('\n').length;
  for (const p of PHRASINGS) {
    for (const m of text.matchAll(p.re)) {
      for (const [fact, said] of p.facts(m)) {
        const is = FACTS[fact];
        checks.push({ doc, line: lineOf(m.index), fact, said, is, ok: is !== null && String(said) === String(is) });
      }
    }
  }
  for (const r of RETIRED) {
    const m = text.match(r.re);
    if (m) checks.push({ doc, line: lineOf(m.index), fact: 'retired claim', said: m[0], is: r.why, ok: false });
  }
}

const failed = checks.filter((c) => !c.ok);
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ ok: !failed.length, facts: FACTS, checks }, null, 2));
} else {
  for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.doc}:${c.line} ${c.fact}: says ${c.said}${c.ok ? '' : `, results say ${c.is}`}`);
  console.log(failed.length ? `${failed.length} of ${checks.length} checks failed` : `all ${checks.length} checks pass`);
}
process.exit(failed.length ? 1 : 0);
