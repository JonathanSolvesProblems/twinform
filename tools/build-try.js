// The public "try both forms" page (try.html on the docs site): the app's own simulators, comparison
// and publish verdict, running in the visitor's browser on the seven sample items. Nothing is sent
// anywhere and no model is called: the agent's part is its recorded runs on these forms, played again
// one tool call at a time (tools/sample-runs.js), and the page says so.
//   node tools/build-try.js [--out <dir>]     (tools/build-site.js runs it too)
// Writes try.html, and try/ with the page's script, the items and a copy of the engine modules.

import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, relative, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SAMPLE_CATALOG } from '../src/sample/catalog.js';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { FILE as RUNS, replay } from './sample-runs.js';

// In the order the page lists them, with what to look for in each.
const ABOUT = {
  'Developer Laptop': 'A client script hides the docking station for Linux. The copy carries the fields and the simple policies, not the script, so it still asks.',
  'Building Access Badge': 'Policies read a hidden field that a script fills in. On the copy that field is in plain view, and the lab questions never appear by themselves.',
  'Software Purchase': 'A script works out the price and the total while the requester types. A JSM form cannot calculate, so a person has to decide what the form should do instead.',
  'Vendor Account': 'A script asks ServiceNow\'s server whether the supplier already exists. Nothing outside ServiceNow can run that, and Twinform says so instead of guessing.',
  'New Starter Kit': 'A table with several rows becomes one text question. The copy matches in every scenario, and publishing still waits for a person to accept the change.',
  'Shared Mailbox': 'Plain UI policies on one select box. The copy already behaves the same.',
  'VPN Access': 'A checkbox that makes an end date required. The copy already behaves the same.',
};

const CSS = `:root{--ink:#16181D;--soft:#5A5F68;--paper:#F5F3EE;--card:#fff;--line:#E3E0D8;--green:#0B6E4C;--red:#B3261E;--redbg:#FCEEEC;--amber:#7A5200;--amberbg:#FDF5E2}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.5 'Segoe UI',system-ui,sans-serif}
main{max-width:1080px;margin:0 auto;padding:20px 24px 64px}nav{display:flex;flex-wrap:wrap;gap:8px 20px;font-size:14px;margin-bottom:16px}a{color:var(--green)}
h1{font-size:clamp(26px,3.4vw,34px);line-height:1.15;margin:0 0 8px;text-wrap:balance}.lead,#about{max-width:none;margin:0 0 8px}h2{font-size:22px;margin:40px 0 8px}h3{font-size:15px;margin:0;color:var(--soft)}
p{margin:0 0 12px;max-width:72ch}button{font:inherit;cursor:pointer}button:focus-visible,select:focus-visible,input:focus-visible,textarea:focus-visible,a:focus-visible{outline:3px solid #7FC8AC;outline-offset:2px}
.pick{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}.pick button{background:var(--card);border:1px solid var(--line);border-radius:6px;padding:6px 11px;font-size:15px;color:var(--ink)}
.pick button:hover{border-color:var(--soft)}.pick button[aria-pressed=true]{background:var(--ink);border-color:var(--ink);color:#fff}
.bar{display:flex;flex-wrap:wrap;align-items:center;gap:4px 20px;justify-content:space-between}.bar .pick{margin:4px 0}
#verdict,#gate{font-weight:600;margin:10px 0}#gate:focus{outline:none}.bad{color:var(--red)}.waits{color:var(--amber)}.good{color:var(--green)}.bad::before{content:'\\2715\\00a0\\00a0'}.waits::before{content:'\\25CB\\00a0\\00a0'}.good::before{content:'\\2713\\00a0\\00a0'}
#twin{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px 16px;align-items:stretch}
.q{background:var(--card);border:1px solid var(--line);border-radius:6px;padding:10px 14px}.q p{margin:0}.q .name{display:block;font-weight:600;font-size:15px;margin-bottom:6px}
.gone{background:none;border-style:dashed;color:var(--soft);font-size:15px}.wrong{border:2px solid var(--red);background:var(--redbg)}.named{border:2px solid #C98A00;background:var(--amberbg)}.named .why{color:var(--amber)!important}.q .why{color:var(--red);font-size:14px;margin-top:6px}
.star{color:var(--red)}.note{font-weight:400;color:var(--soft);font-size:13px}.table{color:var(--soft)}
select,input[type=text],input[type=date],textarea{font:inherit;color:inherit;width:100%;min-width:0;border:1px solid #B9B5AB;border-radius:4px;padding:6px 8px;background:#fff}select:disabled,input:disabled,textarea:disabled{background:#EFEDE7}
.tick{display:inline-flex;align-items:center;gap:6px}.tick input{width:18px;height:18px}
.link{background:none;border:0;padding:0;color:var(--green);text-decoration:underline}li{margin-bottom:6px;max-width:80ch}.small{font-size:14px;color:var(--soft)}
#run{border-top:1px solid var(--line);margin-top:16px;padding-top:16px}#run h2{margin:0 0 6px}#ask{font-size:18px;margin:4px 0 12px}#steps{list-style:none;margin:0;padding:0;display:grid;gap:8px}#steps li{max-width:none;margin:0}
#steps button{display:grid;grid-template-columns:64px 1fr;gap:4px 14px;width:100%;text-align:left;background:var(--card);border:1px solid var(--line);border-radius:6px;padding:10px 14px;color:var(--ink)}#steps button:hover{border-color:var(--soft)}#steps button[aria-current=step]{border:2px solid var(--ink);padding:9px 13px}
#steps .at{color:var(--soft);font-variant-numeric:tabular-nums}#steps .what{font-weight:600}#steps .because,#steps .then{grid-column:2;font-size:15px}#steps .because{color:var(--soft)}#steps .then{font-weight:600}#steps .then.bad{color:var(--red)}#steps .then.waits{color:var(--amber)}#steps .then.good{color:var(--green)}#steps .busy{color:var(--soft);padding:10px 14px}
.act{background:var(--green);border:1px solid var(--green);color:#fff;border-radius:6px;padding:8px 14px}.act:hover{background:#09593E}.accept{margin-left:8px;padding:3px 10px;font-size:14px}.pick button:disabled{color:var(--soft);background:none;cursor:default}
footer{margin-top:48px;font-size:14px;color:var(--soft)}
@media(max-width:640px){main{padding:24px 14px 48px}#twin{gap:8px}.q{padding:8px 10px}.q .name{font-size:14px}}`;

// The app's icon, in the page itself so a tab shows it and nothing else is fetched.
export const ICON = `<link rel="icon" type="image/png" href="data:image/png;base64,${readFileSync('marketplace/icon-32.png').toString('base64')}">`;

export const NAV = '<nav><a href="index.html">User guide</a><a href="try.html">Try both forms</a><a href="judges.html">Testing guide</a><a href="privacy.html">Privacy policy</a><a href="terms.html">Terms of use</a></nav>';

const HTML = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Twinform: try both forms</title>${ICON}
<meta name="description" content="A ServiceNow request form beside its copy in Jira Service Management. Answer either one and see what changed.">
<style>${CSS}</style></head>
<body><main>${NAV}
<h1>Answer one form, and watch what its copy does</h1>
<p class="lead">On the left, a ServiceNow request form. On the right, the same form moved to Jira Service Management (JSM). Answer either one: both react, and whatever a requester would notice turns red. That is the check Twinform runs on a whole catalog before anything goes live.</p>
<div class="pick" id="items" role="group" aria-label="Which form"></div>
<p id="about"></p>
<div class="bar"><div class="pick" id="copies" role="group" aria-label="Which JSM form"><button type="button" data-copy="literal">Copied field for field</button><button type="button" data-copy="rebuilt">Rebuilt by the agent</button></div>
<button type="button" class="link" id="again">Clear my answers</button></div>
<section id="run" hidden aria-labelledby="runtitle">
<h2 id="runtitle">What the agent did</h2>
<p id="ask" hidden></p>
<p id="record"></p>
<p><button type="button" class="act" id="play">Play the run</button></p>
<ol id="steps" aria-live="polite"></ol>
</section>
<p id="verdict" aria-live="polite"></p>
<div id="twin"></div>
<p id="unproven" class="small"></p>
<h2>What the check finds</h2>
<p id="played"></p>
<ul id="diffs"></ul>
<p id="gate" aria-live="polite" tabindex="-1"></p>
<ul id="waits"></ul>
<h2>What is real here</h2>
<p>This page runs the app's own code: the two form simulators, the comparison and the rule that decides whether a form can be published (<a href="https://github.com/JonathanSolvesProblems/twinform/tree/master/src/core">src/core</a>). The seven forms are samples I wrote. Nothing you type is sent anywhere.</p>
<p>No model runs on this page. The agent's part is recorded: Claude worked on these forms on Forge LLM, inside the app, and the page plays its tool calls again, one by one, checking the form after each. A run is only shown here if that gives exactly the form the app stored (<a href="https://github.com/JonathanSolvesProblems/twinform/blob/master/results/sample-runs.json">the recorded runs</a>). Accepting works as in the app, except that nothing is published. To run the real thing on your own Jira site, follow the <a href="judges.html">testing guide</a>, or <a href="https://www.youtube.com/watch?v=68T05pryU50">watch the demo</a> (3:57).</p>
<noscript><p>This page needs JavaScript: the check runs in your browser.</p></noscript>
<footer>Twinform, a Forge app for Jira Service Management, by JonathanSolvesProblems.</footer></main>
<script type="module" src="try/try.js"></script></body></html>
`;

// The engine: the modules the page imports and everything they import, from src/, as they are in the app.
// Only Node's vm is replaced (web/vm.js).
export function buildTry(OUT) {
  const files = new Map();
  const add = (file) => {
    const key = file.split('\\').join('/');
    if (files.has(key)) return;
    const text = readFileSync(key, 'utf8').replace(/\r\n/g, '\n');
    const to = `engine/${posix.relative('src', key)}`;
    files.set(key, { to, text: text.replace(/from 'node:vm'/, () => `from '${posix.relative(posix.dirname(to), 'vm.js')}'`) });
    for (const m of text.matchAll(/^(?:import|export)\b[^;]*?\bfrom '([^']+)'/gm)) {
      if (m[1].startsWith('.')) add(join(dirname(key), m[1]));
      else if (m[1] !== 'node:vm') throw new Error(`${key} imports ${m[1]}, which a browser does not have`);
    }
  };
  add('src/core/parity/twin.js');
  add('src/core/parity/run.js');
  const all = SAMPLE_CATALOG.items || SAMPLE_CATALOG;
  const recorded = JSON.parse(readFileSync(RUNS, 'utf8')).runs;
  const items = Object.entries(ABOUT).map(([name, about]) => {
    const item = all.find((i) => i.name === name);
    const run = recorded.find((r) => r.item === name) || null;
    // plans: the form before the run's first step, and after each one.
    return { about, item, literal: baselinePlan(item), run, plans: run ? replay(item, run).map((s) => s.plan) : [] };
  });
  if (items.length !== all.length) throw new Error('a sample item has no description for the page');
  rmSync(join(OUT, 'try'), { recursive: true, force: true });
  const write = (to, text) => { const p = join(OUT, 'try', to); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
  for (const { to, text } of files.values()) write(to, text);
  write('vm.js', readFileSync('web/vm.js', 'utf8').replace(/\r\n/g, '\n'));
  write('try.js', readFileSync('web/try.js', 'utf8').replace(/\r\n/g, '\n'));
  write('items.js', `// Written by tools/build-try.js from src/sample/catalog.js.\nexport const ITEMS = ${JSON.stringify(items)};\n`);
  writeFileSync(join(OUT, 'try.html'), HTML);
  return files.size;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const i = process.argv.indexOf('--out');
  const OUT = i > 0 ? process.argv[i + 1] : 'marketplace/site';
  mkdirSync(OUT, { recursive: true });
  console.log(`wrote ${relative('.', join(OUT, 'try.html'))}, with ${buildTry(OUT)} engine modules`);
}
