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
import { previewChecks } from './preview.js';

// ---- Facts, from the results files and the code (tools/facts.js) --------------------------
const FACTS = loadFacts();

// ---- Phrasings: a pattern, and the facts its captures must equal ---------------------------
// A small number may be written as a word: "The agent leaves none", "one calls ServiceNow's server".
const num = (s) => (/^none$/i.test(s) ? 0 : /^one$/i.test(s) ? 1 : /^two$/i.test(s) ? 2 : +s);
const PHRASINGS = [
  { re: /\(A1 to A(\d+)\)/g, facts: (m) => [['assumptions on the ServiceNow side', `A1 to A${m[1]}`]] },
  // "ServiceNow's proved me wrong ten times", "after ten corrections the live portal forced".
  { re: /(?:proved me wrong|come after) (seven|eight|nine|ten|eleven|twelve) (?:times|corrections)/g, facts: (m) => [['corrections from the ServiceNow portal', 7 + ['seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'].indexOf(m[1])]] },
  { re: /on (\d+) sections of (\d+) items/g, facts: (m) => [['live portal sections', +m[1]], ['live portal section items', +m[2]]] },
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
  // "demo catalog, the 50 items whose agent result is current, left unexplained: literal 3, rules 2, agent 2"
  { re: /(demo catalog|public corpus), the (\d+) items whose agent result is current, (publishable with no person|left unexplained): literal (\d+), rules (\d+), agent (\d+)/g,
    facts: (m) => {
      const k = m[1] === 'demo catalog' ? 'demo' : 'corpus';
      const what = m[3] === 'left unexplained' ? 'unexplained' : 'publishable';
      return [[`${k} current items`, +m[2]], [`${k} current ${what} literal`, +m[4]], [`${k} current ${what} rules`, +m[5]], [`${k} current ${what} agent`, +m[6]]];
    } },
  // The same two rows in the write-up's plain words: "On those 35 items, 2 can go on the portal with
  // nobody deciding, whichever of the three does the work" and "demo catalog, whose forms are simpler,
  // fixed rules already do almost everything: of the 50 items whose agent result is current, the
  // literal translation leaves 3 unexplained, the rules 2 and the agent 2".
  { re: /[Oo]n those (\d+) items, (\d+) can go on the portal with nobody deciding, whichever of the three does the work/g,
    facts: (m) => [['corpus current items', +m[1]], ['corpus current publishable literal', +m[2]], ['corpus current publishable rules', +m[2]], ['corpus current publishable agent', +m[2]]] },
  { re: /demo catalog, whose forms are simpler, fixed rules already do almost everything: of the (\d+) items(?: whose agent result is current)?, the literal translation leaves (\d+) unexplained, the rules (\d+) and the agent (\d+)/g,
    facts: (m) => [['demo current items', +m[1]], ['demo current unexplained literal', +m[2]], ['demo current unexplained rules', +m[3]], ['demo current unexplained agent', +m[4]]] },
  { re: /they touch (\d+) items of ServiceNow's demo catalog/g, facts: (m) => [['demo items touched by the portal corrections', +m[1]]] },
  // "38 items from 10 public GitHub repositories"
  { re: /(\d+) (?:catalog )?items from (\d+) public GitHub repositories/g, facts: (m) => [['corpus items', +m[1]], ['corpus repositories', +m[2]]] },
  // The write-up's headline: "Of 35 items from real public ServiceNow catalogs, a literal translation leaves 16 behaving
  // differently with no named cause, fixed rules with the agent's own tools leave 8, and the agent leaves 1"
  { re: /Of (\d+) items from real public ServiceNow catalogs, a literal translation leaves (\d+) behaving differently with no named cause, fixed rules with the agent's own tools leave (\d+), and the agent leaves (\d+)/g,
    facts: (m) => [['corpus current items', +m[1]], ['corpus current unexplained literal', +m[2]], ['corpus current unexplained rules', +m[3]], ['corpus current unexplained agent', +m[4]]] },
  // The write-up's result: "38 forms from public ServiceNow catalogs", "Copied field for field, simple
  // policies included, 16 of them come out wrong: 9 behave differently, and 7 have a rule Jira can't build".
  { re: /(\d+) forms from public ServiceNow catalogs/g, facts: (m) => [['corpus current items', +m[1]]] },
  { re: /[Cc]opied field for field,(?: simple policies included,)? (\d+) of (?:them|the (\d+)) come out wrong: (\d+) behave differently,? and (\d+) have a rule Jira (?:can't|cannot) build/g,
    facts: (m) => [['corpus current unexplained literal', +m[1]], ...(m[2] ? [['corpus current items', +m[2]]] : []), ['corpus copies that behave differently', +m[3]], ['corpus copies Jira cannot build', +m[4]]] },
  { re: /Of the copy's (\d+), (\d+) behave differently with the same answers and (\d+) have a rule Jira cannot build/g,
    facts: (m) => [['corpus current unexplained literal', +m[1]], ['corpus copies that behave differently', +m[2]], ['corpus copies Jira cannot build', +m[3]]] },
  // "Twinform names what changed on 15 of those. The last one depends on ServiceNow's server".
  { re: /Twinform names what changed on (\d+) of those/g, facts: (m) => [['corpus wrong copies named by the agent', +m[1]]] },
  { re: /The last one depends on ServiceNow's server/g, facts: () => [['corpus wrong copies the agent cannot prove', 1]] },
  // "they only write two notes" / "The rules only have two notes": the notes with their names and lists taken out.
  { re: /(?:they only write|rules only have) (two) notes/g, facts: (m) => [['corpus kinds of note the rules write', num(m[1])]] },
  // Naming a difference needs no model: "fixed rules with the agent's own tools name them all".
  { re: /[Ff]ixed rules with the agent's own tools name them all/g, facts: () => [['corpus current unexplained rules', 0], ['corpus current unproven rules', 0]] },
  // How different the copy's 15 are from each other: "The 15 come down to 6 different cases".
  { re: /(?:The (\d+) come down to|think of it as) (\d+) different cases/g,
    facts: (m) => [...(m[1] ? [['corpus current unexplained literal', +m[1]]] : []), ['corpus wrong copies that are different cases', +m[2]]] },
  // Every difference, one by one: "113 differences are left after the copy, 66 after the rules and 83 after the agent".
  { re: /(\d+) differences are left after the copy, (\d+) after the rules and (\d+) after the agent/g,
    facts: (m) => [['corpus differences left literal', +m[1]], ['corpus differences left rules', +m[2]], ['corpus differences left agent', +m[3]]] },
  // The forms nobody can accept as they are: "On 9 of those, accepting is not enough", "On 9 of the 35 nobody can just accept".
  { re: /On (\d+) of (?:those, accepting is not enough|the (\d+) nobody can just accept)/g,
    facts: (m) => [['corpus forms nobody can accept as they are', +m[1]], ...(m[2] ? [['corpus current named agent', +m[2]]] : [])] },
  // What the live grading of the public forms rests on.
  { re: /On (\d+) of the (\d+), (\d+) questions were left out for that same reason/g,
    facts: (m) => [['live portal corpus settled forms missing questions', +m[1]], ['live portal corpus settled forms', +m[2]], ['live portal corpus questions left out of settled forms', +m[3]]] },
  { re: /Most of the (\d+) are forms whose scripts and policies change nothing for the answers given: the (\d+) that do change are on (\d+) forms/g,
    facts: (m) => [['live portal corpus scenarios', +m[1]], ['live portal corpus scenarios changed by scripts', +m[2]], ['live portal corpus forms changed by scripts', +m[3]]] },
  { re: /on (\d+) of the (\d+) forms no question then differs, against (\d+) for the agent/g,
    facts: (m) => [['corpus no question differs rules', +m[1]], ['corpus items', +m[2]], ['corpus no question differs agent', +m[3]]] },
  { re: /up to ([\d,]+) on one form/g, facts: (m) => [['corpus most changes tried by the rules', +m[1].replace(/,/g, '')]] },
  { re: /(\d+) need a person's decision, each with the change named, and (\d+|one) calls? ServiceNow's server and stays? unproven/g,
    facts: (m) => [['corpus current named agent', +m[1]], ['corpus current unproven agent', num(m[2])]] },
  { re: /(\d+) of the agent's (\d+) need a person's decision/g, facts: (m) => [['corpus current named agent', +m[1]], ['corpus current items', +m[2]]] },
  { re: /The copy's (\d+) name themselves/g, facts: (m) => [['corpus current named literal', +m[1]]] },
  // The testing notes, on what moved since the video: "it is now 16, none and none".
  { re: /both are fixed, and it is now (\d+), (\d+|none) and (\d+|none)\./g,
    facts: (m) => [['corpus current unexplained literal', +m[1]], ['corpus current unexplained rules', num(m[2])], ['corpus current unexplained agent', num(m[3])]] },
  { re: /Of the (\d+), (\d+) need one, each with the change named, and only (\d+) can go live without anyone deciding, whether I copy the forms, use fixed rules or use the agent/g,
    facts: (m) => [['corpus current items', +m[1]], ['corpus current named agent', +m[2]], ['corpus current publishable literal', +m[3]], ['corpus current publishable rules', +m[3]], ['corpus current publishable agent', +m[3]]] },
  { re: /My test site holds (\d+) forms/g, facts: (m) => [['site items', +m[1]]] },
  { re: /The other (\d+) are held back/g, facts: (m) => [['site held back', +m[1]]] },
  { re: /(\d+) of the (\d+) come from one of them/g, facts: (m) => [['item Developer Laptop jsm portal scenarios', +m[1]], ['jsm portal scenarios', +m[2]]] },
  // The testing notes: "more forms are published now, 38 in all, and it is 96 of 96".
  { re: /(\d+) in all, and it is (\d+) of (\d+)\./g, facts: (m) => [['jsm portal forms', +m[1]], ['jsm portal agreed', +m[2]], ['jsm portal scenarios', +m[3]]] },
  // The Best Agents write-up: "On 38 public forms it leaves none that differ with nothing said."
  { re: /On (\d+) public forms it leaves (\d+|none) that differ with nothing said/g,
    facts: (m) => [['corpus current items', +m[1]], ['corpus current unexplained agent', num(m[2])]] },
  // The README's result table: a row per tier, the public forms split four ways, which add up to all of them.
  { re: /\| (Copied field for field|Fixed rules, the agent's tools|The agent) \| (\d+) \| (\d+) \| (\d+) \| (\d+) \|/g,
    facts: (m) => {
      const t = m[1].startsWith('Copied') ? 'literal' : m[1].startsWith('Fixed') ? 'rules' : 'agent';
      return [[`corpus current unexplained ${t}`, +m[2]], [`corpus current named ${t}`, +m[3]], [`corpus current unproven ${t}`, +m[4]], [`corpus current publishable ${t}`, +m[5]],
        ['corpus current items', +m[2] + +m[3] + +m[4] + +m[5]]];
    } },
  // The live grade in plain words: "102 of 102 scenarios agree on its demo catalog and 58 of 58 on 24 of the
  // public forms. Another 49 and 145 use code only ServiceNow can run"; "On the JSM portal, 48 of 48 agree".
  { re: /JSM portal, (\d+) of (\d+) agree/g, facts: (m) => [['jsm portal agreed', +m[1]], ['jsm portal scenarios', +m[2]]] },
  { re: /(\d+) of (\d+) scenarios agree on its demo catalog and (\d+) of (\d+) on (\d+) of the public forms\. Another (\d+) and (\d+) use code only ServiceNow can run/g,
    facts: (m) => [['live portal demo agreed', +m[1]], ['live portal demo scenarios', +m[2]], ['live portal corpus agreed', +m[3]], ['live portal corpus scenarios', +m[4]],
      ['live portal corpus settled forms', +m[5]], ['live portal demo unproven', +m[6]], ['live portal corpus unproven', +m[7]]] },
  // "all 290 graded scenarios agree on both, and Submit is stopped in 77 of them"
  { re: /all (\d+) graded scenarios agree on both, and Submit is stopped in (\d+) of them/g,
    facts: (m) => [['live portal all graded', +m[1]], ['live portal all agreed', +m[1]], ['live portal all stopped at submit', +m[2]]] },
  { re: /Those scenarios are on (\d+) of the public forms/g, facts: (m) => [['live portal corpus settled forms', +m[1]]] },
  // "agent results that predate the portal corrections: demo catalog 15, public corpus 2"
  { re: /agent results that predate the portal corrections: demo catalog (\d+), public corpus (\d+)/g,
    facts: (m) => [['demo agent results to redo', +m[1]], ['corpus agent results to redo', +m[2]]] },
  // "on ServiceNow's own portal, 114 of 114 scenarios agree (649 variable observations; 48 changed by a script or UI policy, 48 of them agree)"
  // With a label for the other two runs: "on ServiceNow's own portal, its demo catalog: 812 of 820 scenarios agree (...)".
  { re: /on ServiceNow's own portal, (?:(its demo catalog|the public corpus): )?(\d+) of (\d+) scenarios agree \((\d+) variable observations; (\d+) changed by a script or UI policy, (\d+) of them agree\)/g,
    facts: (m) => {
      const k = m[1] === 'its demo catalog' ? 'live portal demo ' : m[1] === 'the public corpus' ? 'live portal corpus ' : 'live portal ';
      return [[`${k}agreed`, +m[2]], [`${k}scenarios`, +m[3]], [`${k}observations`, +m[4]],
        [`${k}scenarios changed by scripts`, +m[5]], [`${k}changed and agreed`, +m[6]]];
    } },
  // The same two runs once the portal is named: "for its demo catalog, 102 of 102 scenarios agree (...)".
  { re: /for (its demo catalog|the public corpus), (\d+) of (\d+) scenarios agree \((\d+) variable observations; (\d+) changed by a script or UI policy, (\d+) of them agree\)/g,
    facts: (m) => {
      const k = m[1] === 'its demo catalog' ? 'live portal demo ' : 'live portal corpus ';
      return [[`${k}agreed`, +m[2]], [`${k}scenarios`, +m[3]], [`${k}observations`, +m[4]],
        [`${k}scenarios changed by scripts`, +m[5]], [`${k}changed and agreed`, +m[6]]];
    } },
  // "on the JSM customer portal, the 2 forms Twinform published: 8 of 8 scenarios agree (40 question observations; 4 changed by a section condition, 4 of them agree)"
  { re: /on the JSM customer portal, the (\d+) forms? Twinform published: (\d+) of (\d+) scenarios agree \((\d+) question observations; (\d+) changed by a section condition, (\d+) of them agree\)/g,
    facts: (m) => [['jsm portal forms', +m[1]], ['jsm portal agreed', +m[2]], ['jsm portal scenarios', +m[3]], ['jsm portal observations', +m[4]],
      ['jsm portal scenarios changed by conditions', +m[5]], ['jsm portal changed and agreed', +m[6]]] },
  // "the published forms have 0 "hide" conditions and 2 conditions with field checks"
  { re: /the published forms have (\d+) "hide" conditions? and (\d+) conditions? with field checks/g,
    facts: (m) => [['jsm portal hide conditions', +m[1]], ['jsm portal field-check conditions', +m[2]]] },
  // "One click published 34 of them in 60 seconds"
  { re: /One click published (\d+) (?:of them|forms) in (\d+) seconds/g, facts: (m) => [['batch published', +m[1]], ['batch seconds', +m[2]]] },
  // "3 scenarios it calls unproven are not counted", or "... unproven on its demo catalog are not counted"
  { re: /(\d+) scenarios? it calls unproven (?:on (its demo catalog|the public corpus) )?(?:are|is) not counted/g,
    facts: (m) => [[m[2] === 'its demo catalog' ? 'live portal demo unproven' : m[2] === 'the public corpus' ? 'live portal corpus unproven' : 'live portal unproven', +m[1]]] },
];

// Claims retired because they were not true, with the reason. A doc that says one again fails.
const RETIRED = [
  { re: /client scripts included/i, why: 'many client scripts are named for a person, not carried over' },
  { re: /approvals included/i, why: 'approval mapping is not built' },
  // Found on 22 December 2026: the rules version was missing two steps the agent's tools allow (a section Jira
  // cannot build, and naming what blocks a submit), and 7 forms were counted against it for that.
  // Found on 22 December 2026 on ServiceNow's own portal (A17 and A18 in src/core/sim/snow.js).
  { re: /can never be sent/i, why: 'making a locked empty question mandatory unlocks it on ServiceNow\'s portal, so the plant form can be sent' },
  { re: /accepts? (?:it|the box|a tick box)?\s*(?:left )?unticked/i, why: 'ServiceNow\'s portal does not send a form whose required tick box is unticked' },
  { re: /(?:note is always the same|write the same note every time)/, why: 'the fixed rules write two kinds of note' },
  { re: /[Ff]ixed rules[^.|]{0,60} leave (?:7|9)\b/, why: 'the fixed rules were missing two steps the agent had; with them they leave none unnamed' },
  { re: /names? every one of (?:those|them|the) differences\.(?! Except)/, why: 'one public form depends on ServiceNow\'s server, so it stays unproven' },
  { re: /(?:55|151|and \d+) call ServiceNow's server/, why: 'most of those scenarios use one of ServiceNow\'s script libraries, not a server call' },
  { re: /[Aa]pprovals and workflows are named/, why: 'approval rules are not read at all' },
  { re: /only (?:the one deciding|who decides) changes/i, why: 'the rules had fewer steps than the agent when this was written' },
  { re: /fully automatic|no human (?:needed|involved)/i, why: 'every difference Twinform cannot remove waits for a person by design' },
];

// The docs a reader sees: the README, the skill, the agent prompt and every write-up file in devpost/.
const DOCS = ['README.md', 'skills/catalog-cutover/SKILL.md', 'prompts/agent-prompt.md',
  // The demo script is not one of them: it is what the video says, and the video keeps what it said the
  // day it was recorded (the testing notes in submission.md say what moved since).
  ...(existsSync('devpost') ? readdirSync('devpost').filter((f) => f.endsWith('.md') && f !== 'demo-script.md').map((f) => join('devpost', f)) : [])];

const checks = [];
// What the agent wrote is not mine to reword, but a note its own portal disproved is not left in the results.
if (existsSync('results/agent-notes.json')) {
  const notes = readFileSync('results/agent-notes.json', 'utf8');
  for (const r of RETIRED.filter((x) => /unticked|never be sent/.test(x.re.source))) {
    const m = notes.match(new RegExp(r.re.source, 'i'));
    checks.push({ doc: 'results/agent-notes.json', line: 'notes', fact: `no note says "${r.re.source.slice(0, 40)}"`, said: m ? m[0] : 'none', is: r.why, ok: !m });
  }
}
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

// The gallery: every figure a slide was rendered with (tools/render_gallery.js records them).
const FIGURES = 'devpost/gallery/figures.json';
if (existsSync(FIGURES)) {
  for (const [slide, figs] of Object.entries(JSON.parse(readFileSync(FIGURES, 'utf8')))) {
    for (const [fact, said] of Object.entries(figs)) {
      const is = FACTS[fact] ?? null;
      const ok = is !== null && String(said) === String(is);
      checks.push({ doc: `devpost/gallery/${slide}`, line: 'slide', fact, said, is: ok ? is : `${is} (re-run node tools/render_gallery.js)`, ok });
    }
  }
}

// The README's preview images: each must still be its gallery slide (tools/preview.js).
checks.push(...previewChecks());

const failed = checks.filter((c) => !c.ok);
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ ok: !failed.length, facts: FACTS, checks }, null, 2));
} else {
  for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.doc}:${c.line} ${c.fact}: says ${c.said}${c.ok ? '' : `, results say ${c.is}`}`);
  console.log(failed.length ? `${failed.length} of ${checks.length} checks failed` : `all ${checks.length} checks pass`);
}
process.exit(failed.length ? 1 : 0);
