// Every figure the docs, the write-up and the gallery state, computed from the committed results
// files and the code. tools/check-claims.js checks the docs against these; tools/render_gallery.js
// draws the slides from them, so a slide cannot say a number the files do not.

import { readFileSync, existsSync } from 'node:fs';
import { ASSUMPTIONS as SNOW } from '../src/core/sim/snow.js';
import { ASSUMPTIONS as JSM } from '../src/core/sim/jsm.js';
import { SAMPLE_CATALOG } from '../src/sample/catalog.js';

const SAMPLE_IDS = new Set((SAMPLE_CATALOG.items || SAMPLE_CATALOG).map((i) => i.sysId));

const read = (f) => JSON.parse(readFileSync(f, 'utf8'));

// The public forms the copy gets wrong that are one form published several times, or share the section
// it gets wrong. Read from the forms' questions, policies and scripts, not computed.
const SAME_CASE = {
  Cleanup: 'cloud operation', Deprovision: 'cloud operation', Start: 'cloud operation', Stop: 'cloud operation',
  'Enduring Enclave': 'enclave', 'Episodic Enclave': 'enclave',
  Assets: 'co-borrower section', Expenses: 'co-borrower section', Income: 'co-borrower section', Liabilities: 'co-borrower section',
};
// Questions the live grader left out of the forms it could settle.
const leftOutOf = (j) => j.leftOut.filter((l) => j.items.some((i) => i.sysId === l.sysId && i.decided > 0));

export const ALONE = new Set(['same', 'same_on_submit']); // publishable with no person

export function loadFacts() {
  const ablation = read('results/ablation-no-llm.json');
  const live = read('results/live-read-catalog.json');
  const agent = existsSync('results/agent-catalog.json') ? read('results/agent-catalog.json') : null;
  const liveSnow = existsSync('results/live-snow-sample.json') ? read('results/live-snow-sample.json') : null;
  // The same grader on ServiceNow's demo catalog and on the public corpus, when they have been run.
  const liveOf = (k) => (existsSync(`results/live-snow-${k}.json`) ? read(`results/live-snow-${k}.json`) : null);
  const liveTotal = (of) => ['sample', 'demo', 'corpus'].reduce((n, k) => { const j = liveOf(k); return n === null || of(j ?? {}) == null ? null : n + of(j); }, 0);
  const liveFacts = (label, j) => ({
    [`live portal ${label} scenarios`]: j?.scenarios ?? null,
    [`live portal ${label} agreed`]: j?.agreed ?? null,
    [`live portal ${label} observations`]: j?.fieldChecks ?? null,
    [`live portal ${label} scenarios changed by scripts`]: j?.changedByScripts ?? null,
    [`live portal ${label} changed and agreed`]: j?.changedAgreed ?? null,
    [`live portal ${label} unproven`]: j?.unproven ?? null,
    // The forms with at least one scenario the grader could settle: on the others every scenario calls the server.
    [`live portal ${label} settled forms`]: j ? j.items.filter((i) => i.decided > 0).length : null,
    [`live portal ${label} forms changed by scripts`]: j ? j.items.filter((i) => i.rows.some((r) => r.changedFromLoad && !r.standInUnproven)).length : null,
    // Questions on those forms that the instance could not show, because it lacks their table.
    [`live portal ${label} questions left out of settled forms`]: j ? leftOutOf(j).length : null,
    [`live portal ${label} settled forms missing questions`]: j ? new Set(leftOutOf(j).map((l) => l.sysId)).size : null,
  });
  const groupOf = new Map(ablation.rows.map((r) => [r.sysId, r.group]));
  // An agent result recorded on an engine older than a change that touches its item is redone by
  // the app (src/core/version.js); until then it is not counted as publishable with no person.
  // results/agent-catalog.json predates the engine field: it was read on 7 Dec 2026, on engine 2.
  const agentEngine = agent?.engine ?? 2;
  const changesOf = new Map(ablation.rows.map((r) => [r.sysId, r.engineChanges || []]));
  // A read that records the engine (since 7 Dec 2026) says, per agent result, the engine it is
  // current on. There, an item the agent has not worked on since its old result was dropped (not
  // on the portal, and checked by the literal translation) is waiting for the agent: it is not the
  // agent's result, so it counts as out of date. An item the literal translation already
  // publishes is never sent to the agent, so its row is current as read.
  const rowOf = new Map((agent?.rows || []).map((r) => [r.sysId, r]));
  const stale = (sysId) => {
    const changes = changesOf.get(sysId) || [];
    const row = rowOf.get(sysId);
    if (agent?.engine == null || !row) return changes.some((v) => v > agentEngine);
    if (row.by === 'agent') return changes.some((v) => v > (row.currentOn ?? 1));
    return changes.length > 0 && !ALONE.has(row.status) && row.status !== 'accepted';
  };
  const agentAlone = {};
  const agentStale = {};
  for (const r of agent?.rows || []) {
    const g = groupOf.get(r.sysId);
    if (!g) continue;
    if (stale(r.sysId)) agentStale[g] = (agentStale[g] || 0) + 1;
    else if (ALONE.has(r.status)) agentAlone[g] = (agentAlone[g] || 0) + 1;
  }
  // Left "differs": the item behaves differently and nothing names why. On the same items, per row.
  // A stale agent result still counts here as recorded, so being stale never helps the agent's row.
  const agentStatus = new Map((agent?.rows || []).map((r) => [r.sysId, r.status]));
  const unexplained = (group, row) => ablation.rows.filter((r) => r.group === group
    && (row === 'agent' ? agentStatus.get(r.sysId) : r[row]?.status ?? r[row]) === 'differs').length;
  // The three rows compared on the same items: those whose agent result is current. Until the app
  // redoes the stale ones, this is the only fair comparison (the literal and rules rows are
  // recomputed on the current engine, a stale agent result is not).
  const statusOf = (r, row) => (row === 'agent' ? agentStatus.get(r.sysId) : r[row]?.status ?? r[row]);
  const currentRows = (group) => ablation.rows.filter((r) => r.group === group && agentStatus.has(r.sysId) && !stale(r.sysId));
  const onCurrent = (k, group) => {
    const rows = currentRows(group);
    const out = { [`${k} current items`]: agent ? rows.length : null };
    for (const row of ['literal', 'rules', 'agent']) {
      out[`${k} current publishable ${row}`] = agent ? rows.filter((r) => ALONE.has(statusOf(r, row))).length : null;
      out[`${k} current unexplained ${row}`] = agent ? rows.filter((r) => statusOf(r, row) === 'differs').length : null;
      out[`${k} current unproven ${row}`] = agent ? rows.filter((r) => statusOf(r, row) === 'unproven').length : null;
      // What the app's page counts as "not explained yet": it differs, or nobody can say it does not.
      // Named: someone wrote down what changed, and it waits for a person (or a person accepted it).
      out[`${k} current named ${row}`] = agent ? rows.filter((r) => !ALONE.has(statusOf(r, row)) && !['differs', 'unproven'].includes(statusOf(r, row))).length : null;
      out[`${k} current open ${row}`] = agent ? rows.filter((r) => ['differs', 'unproven'].includes(statusOf(r, row))).length : null;
    }
    return out;
  };
  const G = ablation.groups;
  // The copy's "differs" is two things: the forms were played and behaved differently, or a section of
  // the form cannot be built in Jira as it was copied (nothing was found different, and it still fails).
  const copied = ablation.rows.filter((r) => r.group === 'public corpus' && r.literal.status === 'differs');
  // The forms where no question differs in any scenario, whatever waits for a person.
  const noneDiffer = (of) => ablation.rows.filter((r) => r.group === 'public corpus' && of(r)?.differences === 0).length;
  const left = (of) => ablation.rows.filter((r) => r.group === 'public corpus').reduce((n, r) => n + (of(r)?.differences ?? 0), 0);
  const sections = existsSync('results/live-sections.json') ? read('results/live-sections.json') : null;
  const notes = existsSync('results/agent-notes.json') ? read('results/agent-notes.json') : null;
  return {
    'assumptions on the ServiceNow side': `A1 to A${Object.keys(SNOW).length}`,
    'assumptions on the JSM side': `J1 to J${Object.keys(JSM).length}`,
    // A1 to A11 were written before the first live grading; every later one is a correction the live portal forced.
    'corrections from the ServiceNow portal': Object.keys(SNOW).length - 11,
    'live portal sections': sections?.sections ?? null,
    'live portal section items': sections?.items?.length ?? null,
    // The read covers every active item; the seven sample items written for this project are on
    // the instance too and are not ServiceNow's (all seven have variables).
    'active items in the demo catalog': live.items - live.results.filter((r) => SAMPLE_IDS.has(r.sysId)).length,
    'demo items with variables': live.results.filter((r) => !SAMPLE_IDS.has(r.sysId)).length,
    'sample items on the instance': live.results.filter((r) => SAMPLE_IDS.has(r.sysId)).length,
    'demo literal': G['ServiceNow demo catalog'].literal.publishable,
    'demo rules': G['ServiceNow demo catalog'].rules.publishable,
    'demo agent': agentAlone['ServiceNow demo catalog'] ?? null,
    'corpus items': G['public corpus'].literal.items,
    // The repositories the corpus is fetched from, pinned by commit.
    'corpus repositories': readFileSync('tools/fetch-fixtures.sh', 'utf8').split('\n').filter((l) => /^fetch \S+ [0-9a-f]{40}$/.test(l.trim())).length,
    'corpus literal': G['public corpus'].literal.publishable,
    'corpus rules': G['public corpus'].rules.publishable,
    'corpus agent': agentAlone['public corpus'] ?? null,
    'demo items touched by the portal corrections': ablation.rows.filter((r) => r.group === 'ServiceNow demo catalog' && (r.engineChanges || []).includes(3)).length,
    'demo agent results to redo': agent ? agentStale['ServiceNow demo catalog'] || 0 : null,
    'corpus agent results to redo': agent ? agentStale['public corpus'] || 0 : null,
    'demo unexplained literal': unexplained('ServiceNow demo catalog', 'literal'),
    'demo unexplained rules': unexplained('ServiceNow demo catalog', 'rules'),
    'demo unexplained agent': agent ? unexplained('ServiceNow demo catalog', 'agent') : null,
    'corpus copies that behave differently': copied.filter((r) => !r.literal.cannotBuild).length,
    'corpus copies Jira cannot build': copied.filter((r) => r.literal.cannotBuild > 0).length,
    'corpus wrong copies named by the agent': agent ? copied.filter((r) => !['differs', 'unproven'].includes(rowOf.get(r.sysId).status)).length : null,
    'corpus wrong copies the agent cannot prove': agent ? copied.filter((r) => rowOf.get(r.sysId).status === 'unproven').length : null,
    'corpus wrong copies that are different cases': new Set(copied.map((r) => SAME_CASE[r.name] ?? r.name)).size,
    // Every single difference left on the public forms, one by one.
    'corpus differences left literal': left((r) => r.literal),
    'corpus differences left rules': left((r) => r.rules),
    'corpus differences left agent': agent ? left((r) => rowOf.get(r.sysId)) : null,
    // A required question with an empty list: nobody could send the form, so nobody can accept it.
    'corpus forms nobody can accept as they are': notes ? notes.forms.filter((f) => f.notes.some((n) => n.kind === 'cannot be answered')).length : null,
    'corpus kinds of note the rules write': new Set(ablation.rows.filter((r) => r.group === 'public corpus').flatMap((r) => r.rules.notes ?? []).map((n) => n.detail.replace(/"[^"]*"/g, '').replace(/: .*/, ''))).size,
    'corpus no question differs rules': noneDiffer((r) => r.rules),
    'corpus no question differs agent': agent ? noneDiffer((r) => rowOf.get(r.sysId)) : null,
    'corpus most changes tried by the rules': Math.max(...ablation.rows.filter((r) => r.group === 'public corpus').map((r) => r.rules.tried)),
    'corpus unexplained literal': unexplained('public corpus', 'literal'),
    'corpus unexplained rules': unexplained('public corpus', 'rules'),
    'corpus unexplained agent': agent ? unexplained('public corpus', 'agent') : null,
    ...onCurrent('demo', 'ServiceNow demo catalog'),
    ...onCurrent('corpus', 'public corpus'),
    // The stand-in graded against ServiceNow's own portal (tools/live-snow.js).
    'live portal scenarios': liveSnow?.scenarios ?? null,
    'live portal agreed': liveSnow?.agreed ?? null,
    'live portal observations': liveSnow?.fieldChecks ?? null,
    'live portal scenarios changed by scripts': liveSnow?.changedByScripts ?? null,
    'live portal changed and agreed': liveSnow?.changedAgreed ?? null,
    'live portal unproven': liveSnow?.unproven ?? null,
    // The three runs together: the grader also compares which unanswered questions stop Submit.
    'live portal all graded': liveTotal((j) => j.submitCompared),
    'live portal all agreed': liveTotal((j) => j.agreed),
    'live portal all stopped at submit': liveTotal((j) => j.submitStopped),
    ...liveFacts('demo', liveOf('demo')),
    ...liveFacts('corpus', liveOf('corpus')),
    // The items the gallery shows by name: their three rows and how many scenarios were played.
    ...Object.fromEntries(['Developer Laptop', 'Order Your Plants', 'New Starter Kit', 'Income'].flatMap((name) => {
      const r = ablation.rows.find((x) => x.name === name);
      const a = agent?.rows.find((x) => x.name === name);
      return [[`item ${name} literal`, r?.literal.status ?? null], [`item ${name} rules`, r?.rules.status ?? null],
        [`item ${name} agent`, a?.by === 'agent' ? a.status : null], [`item ${name} scenarios`, a?.scenarios ?? null]];
    })),
    // The hero slide's item (one written for this project, so the slide shows no third party's
    // product): its parity row, and what each live grader saw of it.
    ...(() => {
      const name = 'Developer Laptop';
      const r = ablation.rows.find((x) => x.name === name);
      const sn = liveOf('sample')?.items?.find((x) => x.name === name);
      const jm = existsSync('results/live-jsm.json') ? read('results/live-jsm.json').items?.find((x) => x.name === name) : null;
      return {
        [`item ${name} literal`]: r?.literal.status ?? null,
        [`item ${name} servicenow portal agreed`]: sn?.agree ?? null,
        [`item ${name} servicenow portal scenarios`]: sn?.scenarios ?? null,
        [`item ${name} jsm portal agreed`]: jm?.agree ?? null,
        [`item ${name} jsm portal scenarios`]: jm?.scenarios ?? null,
      };
    })(),
    // Everything on the test site, as the app exported it: what is held back is what is neither the
    // same on its own nor accepted by a person.
    'site items': agent ? agent.rows.length : null,
    'site held back': agent ? agent.rows.filter((r) => !ALONE.has(r.status) && r.status !== 'accepted').length : null,
    // One press of the publish button on the whole catalog, as the page reported it.
    ...(() => {
      const b = existsSync('results/publish-batch.json') ? read('results/publish-batch.json') : null;
      return { 'batch published': b?.published ?? null, 'batch refused': b?.refused ?? null, 'batch seconds': b?.seconds ?? null };
    })(),
    // The JSM stand-in graded against the customer portal (tools/live-jsm.js).
    ...(() => {
      const j = existsSync('results/live-jsm.json') ? read('results/live-jsm.json') : null;
      return {
        'jsm portal forms': j?.graded ?? null,
        'jsm portal scenarios': j?.scenarios ?? null,
        'jsm portal agreed': j?.agreed ?? null,
        'jsm portal observations': j?.fieldChecks ?? null,
        'jsm portal scenarios changed by conditions': j?.changedByConditions ?? null,
        'jsm portal changed and agreed': j?.changedAgreed ?? null,
        'jsm portal hide conditions': j?.conditionsCovered?.hide ?? null,
        'jsm portal field-check conditions': j?.conditionsCovered?.fieldChecks ?? null,
      };
    })(),
  };
}
