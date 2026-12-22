// What the admin page, the Rovo actions and the triggers call. One place for the publish
// gate: an item reaches the JSM portal only when its parity status is publishable.

import { createHash } from 'node:crypto';
import { Queue } from '@forge/events';
import { getAppContext, privacy } from '@forge/api';
import { baselinePlan } from '../core/convert/baseline.js';
import { buildFormDesign, answerFor } from '../core/jsm/forms.js';
import { withPrices, itemPriceLine, pricesSummary } from '../core/convert/prices.js';
import { parityForItem, PUBLISHABLE, acceptLossInPlan, takeBackInPlan, acceptedOf, lapsedFrom, carryAcceptances, reopenChanged, lossesOf, flagId, shownId, wordsOf, canAccept, afterAccepting } from '../core/parity/run.js';
import { twinState, controlsOf, simplestScenario, firstDifferentAnswers, inWords } from '../core/parity/twin.js';
import { progressComment, countsOf, sameCounts, whatIsLeft, firstDifferenceOf, lastReportOn, afterSubmitText } from '../core/report.js';
import { runRules } from '../core/rules/engine.js';
import { remember, dueForReport, eraseAccountIn } from '../core/privacy.js';
import { ENGINE, changesSince } from '../core/version.js';
import { rebuildItem, agentStartPlan } from '../agent/rebuild.js';
import { applyDecision, ASK_MAX } from '../agent/decision.js';
import { forgeTransport, DEFAULT_MODEL } from '../agent/model.js';
import { readCatalog, testConnection } from './servicenow.js';
import * as jsm from './jsm.js';
import * as workitem from './workitem.js';
import { putJson, getJson, delJson, listJson, getValue, setValue, delValue, setSecret } from './store.js';
import { SAMPLE_CATALOG } from '../sample/catalog.js';

const queue = new Queue({ key: 'twinform-rebuild' });
const today = () => new Date().toISOString().slice(0, 10);

export class AppError extends Error {
  constructor(message, category = 'business', retryable = false, extra = {}) {
    super(message);
    Object.assign(this, { errorCategory: category, isRetryable: retryable, ...extra });
  }
}

// Agent runs are paid by the app's developer through Forge LLM, which has no free allowance:
// on this app's own site a batch of 40 runs cost about $4.50 on 5 Dec 2026 and $7.50 on 6 Dec
// (script-heavy items), so $0.11 to $0.19 a run. Two caps
// bound that on every site, a judge's included, and they are code, not a setting, because the
// site's admin is not the one who pays: runs per UTC day, and runs per UTC calendar month.
export const RUNS_PER_DAY = 10;
export const RUNS_PER_MONTH = 30;
const month = () => today().slice(0, 7);
// The developer, who pays, can lift the monthly cap on one Forge environment to redo work on
// their own site (forge variables set -e development TWINFORM_RUNS_PER_MONTH 60). A site's admin
// cannot; the production environment, the one others install, is left at RUNS_PER_MONTH.
export const monthCap = (env = process.env) => {
  const n = Number(env.TWINFORM_RUNS_PER_MONTH);
  return Number.isInteger(n) && n > 0 && n <= 200 ? n : RUNS_PER_MONTH;
};

// The developer's off switch for every agent run in one Forge environment, on every site, without
// a code change: forge variables set -e production TWINFORM_AGENT off, then deploy. A single run
// asked for while it is off is refused; a batch or the nightly check leaves its items waiting,
// and they start once runs are on again. Everything else keeps working.
export const agentOff = (env = process.env) => String(env.TWINFORM_AGENT || '').toLowerCase() === 'off';

export async function getSettings() {
  const s = (await getValue('settings')) || { projectKey: '', model: DEFAULT_MODEL };
  return { ...s, dailyRuns: Math.min(s.dailyRuns || RUNS_PER_DAY, RUNS_PER_DAY), monthlyRuns: monthCap(), agentOff: agentOff() };
}

// How many more agent runs this site may start now, and which cap binds.
async function runRoom(s) {
  const day = (await getValue(`runs:${today()}`)) || 0;
  const mon = (await getValue(`runs:${month()}`)) || 0;
  const leftToday = s.dailyRuns - day;
  const leftMonth = s.monthlyRuns - mon;
  if (s.agentOff) return { room: 0, day, mon, limitedBy: 'off' };
  return { room: Math.max(0, Math.min(leftToday, leftMonth)), day, mon, limitedBy: leftMonth <= leftToday ? 'month' : 'day' };
}

async function spendRuns(r, n) {
  if (!n) return;
  await setValue(`runs:${today()}`, r.day + n);
  await setValue(`runs:${month()}`, r.mon + n);
}

// A run that never reached the model is given back (see runRebuild).
async function refundRun() {
  for (const k of [`runs:${today()}`, `runs:${month()}`]) {
    const n = (await getValue(k)) || 0;
    if (n > 0) await setValue(k, n - 1);
  }
}

const capMessage = (s, r) => (r.limitedBy === 'off'
  ? 'Agent runs are paused for this app by its developer. Everything else works.'
  : r.limitedBy === 'month'
  ? `This month's limit of ${s.monthlyRuns} agent runs on this site is reached; it resets on the first of next month (UTC).`
  : `Today's limit of ${s.dailyRuns} agent runs on this site is reached; it resets at midnight UTC.`);

export async function saveSettings(patch) {
  const before = await getSettings();
  const s = { ...before, ...patch };
  // The saved migration work item gets the cutover panel (Jira says so if the key does not exist,
  // before anything is saved), saved again or not, and one it replaces loses it.
  if (patch.workItemKey !== undefined) {
    if (s.workItemKey) await workitem.markWorkItem(s.workItemKey);
    if (before.workItemKey && before.workItemKey !== s.workItemKey) await workitem.unmarkWorkItem(before.workItemKey).catch(() => {});
  }
  // Forms already published in the space before this one stay on its portal, so their creation rules
  // keep running there (publishesIn).
  if (before.projectKey && before.projectKey !== s.projectKey) s.spaces = [...new Set([...(before.spaces || []), before.projectKey])];
  await setValue('settings', s);
  return s;
}

// Whether a request raised in this space can be one of Twinform's: the space it publishes to now, or
// one it published to before.
export async function publishesIn(key) {
  const { projectKey, spaces = [] } = await getSettings();
  return !!key && (key === projectKey || spaces.includes(key));
}

// The cutover panel on the migration work item: the same state the Rovo agent and the MCP tools
// answer from. Any other work item that still carries the mark says so instead.
export async function cutoverPanel(issueKey) {
  const s = await getSettings();
  if (!s.workItemKey || issueKey !== s.workItemKey) return { isMigrationItem: false, workItemKey: s.workItemKey || null };
  const ctx = getAppContext();
  const last = lastReportOn(await getValue('report:last'), s.workItemKey);
  return {
    isMigrationItem: true,
    left: await whatIsLeftNow(),
    adminPath: `/jira/settings/apps/${ctx.appAri.appId}/${ctx.environmentAri.environmentId}`,
    commentedAt: last?.at || null,
  };
}

export async function connectServiceNow({ instance, user, password }) {
  const host = String(instance || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!/^[a-z0-9-]+\.(service-now|servicenow)\.com$/i.test(host)) throw new AppError('Give the instance host, e.g. dev12345.service-now.com.', 'validation');
  await setSecret('conn:servicenow', { instance: host, user, password });
  return testConnection();
}

// What publishing would write now: the form with its prices, and the rules that run on a new request,
// as a short print. It is kept when a form is published (onportal:) and with each item's summary, so one that
// changed after it went on the portal (a decision, an undo, a change in ServiceNow) says so.
const formToPublish = (item, plan) => buildFormDesign(withPrices(plan, item), { intro: itemPriceLine(item) });
export const printOf = (item, plan) => createHash('sha256').update(JSON.stringify([formToPublish(item, plan).design, plan.rules || []])).digest('hex').slice(0, 16);
// A form published before prints were kept says nothing either way.
const olderOnPortal = (there, print) => !!(there?.print && print && there.print !== print);

function summaryOf(item, r) {
  return {
    sysId: item.sysId, name: item.name, status: r.status, by: r.by, scenarios: r.scenarios, counts: r.counts, accepted: r.acceptedLosses || 0,
    differences: r.diffs.length, openLosses: r.losses.length, questions: r.questions, rules: (r.rules || []).length, print: printOf(item, r.plan),
    at: new Date().toISOString(),
  };
}

// What the form is made of, without the read time: two reads of an unchanged item match.
// Empty and false fields are left out, so a field this reader newly records ('' on most
// items) does not make every item look changed; compare against the stored item, not a
// stored hash, so a change to this function cannot either.
const dropEmpty = (k, v) => (v === '' || v === false || v == null ? undefined : v);
const fingerprint = (item) => createHash('sha256').update(JSON.stringify({ v: item.variables, p: item.policies, s: item.clientScripts, sets: item.sets }, dropEmpty)).digest('hex').slice(0, 16);

// Every result says which version of the check it comes from (checkedOn), and which ServiceNow form its
// plan was made for (form: the item's fingerprint). An import or a nightly check that was cut off
// between storing the form and its result is seen by the second.
const storeResult = (sysId, r) => putJson(`result:${sysId}`, { ...r, checkedOn: ENGINE });
// When the stored result was last written: whoever reads one, works on it and writes it back looks
// again first, so a run or an import that ended in between is not overwritten.
const writtenAt = async (sysId) => (await getValue(`result:${sysId}`))?.at;

// The stored form checked again with the check this app has now. What a person accepted is open again
// where the newer check sees a difference the older one missed.
function recheck(item, old) {
  reopenChanged(item, old.plan, { plan: old.plan, diffs: old.diffs });
  return { ...old, ...parityForItem(item, old.plan), plan: old.plan };
}

// A stored result as it stands for the item's form now: as stored when this check already saw this
// form, checked again otherwise. One written before results kept their form was made for the form the
// item's summary names; a result keeps naming the form its plan was made for, so the next import or
// nightly check still sees that ServiceNow's changed.
async function upToDate(sysId, item, stored) {
  const now = fingerprint(item);
  const form = stored.form || (await getValue(`sum:${sysId}`))?.fingerprint || now;
  if (stored.checkedOn === ENGINE && form === now) return { result: { ...stored, form }, checkedAgain: false };
  return { result: { ...recheck(item, stored), form }, checkedAgain: true };
}

// An item's form and its result, for anyone about to read it, accept on it or publish it. A result an
// older version of Twinform checked is checked again first, so an update of the app does not wait for
// the next import. While the agent works on the item only the reader gets the new check: the run
// writes its own result when it ends.
async function itemAndResult(sysId, again = false) {
  const at = await writtenAt(sysId);
  const item = await getJson(`item:${sysId}`);
  const stored = await getJson(`result:${sysId}`);
  if (!item || !stored?.plan) throw new AppError('Unknown item; import the catalog first.', 'validation');
  const { result, checkedAgain } = await upToDate(sysId, item, stored);
  if (!checkedAgain) return { item, result, at };
  if (isLive(await getValue(`job:${sysId}`)) || importing(await getValue('job:import'))) return { item, result, at };
  // Checking takes seconds on a large form. A run that ended meanwhile wrote a newer result: read that.
  if ((await writtenAt(sysId)) !== at) return again ? { item, result, at } : itemAndResult(sysId, true);
  await storeResult(sysId, result);
  await updateIndex(sysId, summaryOf(item, result));
  return { item, result, at: await writtenAt(sysId) };
}
const importing = (job) => !!job && ['queued', 'running'].includes(job.state) && Date.now() - Date.parse(job.at) < 16 * 60 * 1000;

// Every write that changes what an item's row shows (an import, a run, an acceptance, a
// publish, a resync that found a change) stamps this key, so the hourly report check reads
// one small value instead of the catalog. Storage reads are billed by the byte.
const touch = () => setValue('rev', new Date().toISOString());

// Run fn over list, n at a time, keeping the results in list order.
async function eachLimit(list, n, fn) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (next < list.length) { const i = next++; out[i] = await fn(list[i], i); }
  }));
  return out;
}

// Why an acceptance no longer counts, in the words the item page shows.
const STARTED_OVER = 'the form changed in ServiceNow, so it was made again';
const MADE_AGAIN = 'the agent made the form again and words this difference another way';

// Read the catalog (live instance or the bundled sample) and check the literal translation.
export async function importCatalog({ source = 'sample', itemQuery } = {}) {
  const catalog = source === 'servicenow' ? await readCatalog({ itemQuery }) : SAMPLE_CATALOG;
  let kept = 0;
  const redo = [];
  const index = await eachLimit(catalog.items.filter((i) => i.variables.length), 8, async (item) => {
    // An item the agent already rebuilt, whose form has not changed in ServiceNow, keeps the
    // agent's plan; parity is re-run on it, so a newer check still applies. Unless Twinform has
    // changed since in a way that touches this item: then the agent redoes it.
    const fp = fingerprint(item);
    const prev = await getValue(`sum:${item.sysId}`);
    // So does a literal form on which a person has accepted something.
    const prevItem = prev && (prev.by === 'agent' || prev.status === 'accepted' || prev.accepted) ? await getJson(`item:${item.sysId}`) : null;
    await putJson(`item:${item.sysId}`, item);
    // Read for every item seen before: its list of what no longer counts is kept too.
    const stored = prev ? await getJson(`result:${item.sysId}`) : null;
    if (prevItem && (stored?.form || prev.fingerprint || fingerprint(prevItem)) === fp) {
      const old = stored;
      const since = old?.plan?.by === 'agent' ? changesSince(item, old.engine) : [];
      if (since.length) redo.push({ name: item.name, why: since.map((c) => c.what).join('; ') });
      else if (old?.plan) {
        const r = recheck(item, old);
        await storeResult(item.sysId, { ...r, form: fp });
        // No change since the run touches this item, so the agent's work is current on this engine.
        const sum = { ...summaryOf(item, r), fingerprint: fp, currentOn: ENGINE };
        await setValue(`sum:${item.sysId}`, sum);
        if (old.plan.by === 'agent') kept++;
        return sum;
      }
    }
    const plan = baselinePlan(item);
    const r = parityForItem(item, plan);
    const lapsed = lapsedFrom(stored, plan, STARTED_OVER, new Date().toISOString());
    await storeResult(item.sysId, { ...r, plan, decisions: [], trace: [], summary: '', form: fp, lapsed, dropped: droppedFrom(stored) });
    await delJson(`before:${item.sysId}`); // nothing to undo on a form that starts over
    const sum = { ...summaryOf(item, { ...r, plan }), fingerprint: fingerprint(item) };
    await setValue(`sum:${item.sysId}`, sum);
    return sum;
  });
  const more = catalog.truncated ? { truncated: catalog.truncated } : {};
  await putJson('index', { source: catalog.source || { sample: true }, kind: source, itemQuery: itemQuery || '', items: index, at: new Date().toISOString(), ...more });
  await touch();
  const counts = {};
  for (const s of index) counts[s.status] = (counts[s.status] || 0) + 1;
  return { items: index.length, read: catalog.items.length, keptAgentWork: kept, agentWorkToRedo: redo, counts, source, ...more };
}

// A live catalog can be a hundred items or more: the read and the storage writes run in the
// queue consumer (up to 900 s), not in the 25 s resolver. The page follows job:import.
export async function requestImport(itemQuery) {
  await setValue('job:import', { state: 'queued', at: new Date().toISOString(), itemQuery: itemQuery || 'active=true' });
  await queue.push({ body: { kind: 'import', itemQuery } });
  return { queued: true };
}

export async function runImport(itemQuery) {
  const started = Date.now();
  await setValue('job:import', { state: 'running', at: new Date().toISOString(), itemQuery });
  const r = await importCatalog({ source: 'servicenow', itemQuery });
  await setValue('job:import', { state: 'done', at: new Date().toISOString(), itemQuery, ms: Date.now() - started, ...r });
  return r;
}

// Nightly: read ServiceNow again. An item whose form changed since the last rebuild is
// stored again and queued for the agent, so the JSM copy does not drift from the original
// while both are live. The bundled sample never changes, so there is nothing to do for it.
export async function resync() {
  const idx = await getJson('index');
  if (!idx || idx.kind !== 'servicenow') return { skipped: 'no ServiceNow catalog imported' };
  if (importing(await getValue('job:import'))) return { skipped: 'an import is reading the catalog now' };
  const catalog = await readCatalog({ itemQuery: idx.itemQuery || undefined });
  const known = new Map(idx.items.map((i) => [i.sysId, i]));
  const changed = [];
  for (const item of catalog.items) {
    if (!item.variables.length) continue;
    const fp = fingerprint(item);
    const prev = known.get(item.sysId);
    // The summary keeps the form's fingerprint, so the stored item (a large record) is read
    // only for an entry written before fingerprints were kept.
    const before = prev ? prev.fingerprint || fingerprint((await getJson(`item:${item.sysId}`)) || { variables: null }) : null;
    if (before === fp) continue;
    const old = prev ? await getJson(`result:${item.sysId}`) : null;
    await putJson(`item:${item.sysId}`, item);
    const plan = baselinePlan(item);
    const r = parityForItem(item, plan);
    const lapsed = lapsedFrom(old, plan, STARTED_OVER, new Date().toISOString());
    await storeResult(item.sysId, { ...r, plan, decisions: [], trace: [], summary: '', form: fp, lapsed, dropped: droppedFrom(old) });
    await delJson(`before:${item.sysId}`); // nothing to undo on a form that starts over
    const entry = { ...summaryOf(item, { ...r, plan }), fingerprint: fp, changedInServiceNow: new Date().toISOString() };
    await setValue(`sum:${item.sysId}`, entry);
    if (prev) Object.assign(prev, entry); else idx.items.push(entry);
    changed.push(item);
  }
  // An import a person started meanwhile writes its own list of items; this one is older.
  if ((await getJson('index'))?.at === idx.at && !importing(await getValue('job:import'))) await putJson('index', { ...idx, resyncedAt: new Date().toISOString() });
  if (changed.length) await touch();
  // Past the cap, the rest are kept as waiting (their agent work was just replaced by the new
  // form's literal result), and the hourly trigger starts them when the cap allows.
  const queued = [];
  const waiting = [];
  for (const item of changed) {
    if (waiting.length) { waiting.push(item); continue; }
    try {
      await requestRebuild(item.sysId);
      queued.push(item.name);
    } catch (e) {
      if (e instanceof AppError && e.errorCategory === 'business') waiting.push(item);
      else throw e;
    }
  }
  const at = new Date().toISOString();
  for (const item of waiting) await setValue(`job:${item.sysId}`, { state: 'waiting', at });
  if (waiting.length) await setValue('waiting:any', true);
  return { changed: changed.map((i) => i.name), queued, waiting: waiting.map((i) => i.name) };
}

// Nightly, on every site: what an older version of Twinform checked is checked again, so the counts on
// the catalog page and the cutover panel follow an update of the app too. No agent run is used.
export async function recheckStale({ budgetMs = 5 * 60 * 1000 } = {}) {
  const until = Date.now() + budgetMs;
  const { items } = (await getJson('index')) || { items: [] };
  let checked = 0;
  let left = 0;
  const failed = [];
  for (const i of items) {
    // One item that cannot be read does not keep the rest from being checked.
    try {
      const stored = await getJson(`result:${i.sysId}`);
      if (!stored?.plan || stored.checkedOn === ENGINE) continue;
      if (Date.now() > until) { left++; continue; }
      await itemAndResult(i.sysId);
      checked++;
    } catch (e) {
      console.error(`recheck of ${i.sysId}: ${String(e.message || e).slice(0, 160)}`);
      failed.push(i.name);
    }
  }
  return { checked, left, ...(failed.length ? { failed } : {}) };
}

export async function findItem(nameOrId) {
  const idx = (await getJson('index')) || { items: [] };
  const want = String(nameOrId || '').trim().toLowerCase();
  if (!want) return null; // every name contains the empty string
  const byId = idx.items.find((i) => i.sysId === nameOrId);
  if (byId) return byId;
  // ServiceNow lets several items share a name. The first is given with all their ids (sameName), so
  // nobody is told about one, or changes one, thinking it is another.
  const named = idx.items.filter((i) => i.name.toLowerCase() === want);
  if (named.length) return named.length > 1 ? { ...named[0], sameName: named.map((i) => ({ id: i.sysId, status: i.status })) } : named[0];
  // Part of a name is enough when it fits one item. When it fits several (couldBe), nobody is told about the
  // first of them as if it were the one meant.
  const partly = idx.items.filter((i) => i.name.toLowerCase().includes(want));
  return partly.length > 1 ? { ...partly[0], couldBe: partly.map((i) => i.name) } : partly[0] || null;
}

export async function jobStatus(sysId) {
  const job = (await getValue(`job:${sysId}`)) || null;
  // An import still queued or running after the consumer's 15-minute limit was stopped from
  // outside (a timeout, an app update); without this its button would stay busy for good.
  if (sysId === 'import' && job && ['queued', 'running'].includes(job.state) && Date.now() - Date.parse(job.at) > 16 * 60 * 1000) {
    return { ...job, state: 'failed', error: 'The import stopped without finishing: it ran past the 15 minutes Forge allows, or the app was updated meanwhile. Start it again.', category: 'transient', retryable: true };
  }
  // The same for an agent run, on the clock requestRebuild uses (isLive): past it, the page
  // offers the button again instead of polling a run that will never report.
  if (sysId !== 'import' && job && ['queued', 'running'].includes(job.state) && !isLive(job)) {
    return { ...job, state: 'failed', error: 'The agent run stopped without reporting (the app was updated or the run was cut off). Press Rebuild with the agent to start it again.', category: 'transient', retryable: true };
  }
  return job;
}

// Agent runs queued or running now (the import job is not one). A run "running" for over 20
// minutes is past the consumer's 15-minute limit, and a job queued 6 hours ago was lost: neither
// is counted.
export async function activeJobs() {
  const age = (j) => Date.now() - Date.parse(j.at);
  return (await listJson('job:')).filter((j) => j.key !== 'job:import' && ((j.state === 'running' && age(j) < 20 * 60 * 1000) || (j.state === 'queued' && age(j) < 90 * 60 * 1000))).length;
}

export async function usageToday() {
  const s = await getSettings();
  const runs = await listJson(`usage:${today()}:`);
  const tokens = runs.reduce((a, x) => ({ input: a.input + (x.input || 0), output: a.output + (x.output || 0), runs: a.runs + 1 }), { input: 0, output: 0, runs: 0 });
  const r = await runRoom(s);
  return { runs: r.day, cap: s.dailyRuns, month: r.mon, monthCap: s.monthlyRuns, room: r.room, limitedBy: r.limitedBy, tokens };
}

export async function listItems() {
  const idx = (await getJson('index')) || { items: [] };
  const published = await listJson('published:');
  const pub = new Map(published.map((p) => [p.key.slice(10), p]));
  // Each item's latest summary has its own key, so runs that finish together cannot
  // overwrite each other (the index is written only by import and the nightly resync).
  const sums = new Map((await listJson('sum:')).map((x) => [x.key.slice(4), x]));
  const portal = new Map((await listJson('onportal:')).map((x) => [x.key.slice(9), x]));
  const jobs = new Map((await listJson('job:')).map((x) => [x.key.slice(4), { state: x.state, at: x.at, outcome: x.outcome }]));
  return { ...idx, items: idx.items.map((i) => {
    const sum = { ...i, ...(sums.get(i.sysId) || {}) };
    return { ...sum, key: undefined, published: pub.has(i.sysId), olderOnPortal: pub.has(i.sysId) && olderOnPortal(portal.get(i.sysId), sum.print), job: jobs.get(i.sysId) || null };
  }) };
}

// Every item's last stored result, keyed by ServiceNow sys_id: the agent's row of the
// measurement is read from here (tools/agent-results.js), not from the table on screen.
export async function exportResults() {
  const { items, source } = await listItems();
  // engine: the version every literal result here was checked on (imports re-check them all);
  // currentOn: the version an agent result was recorded or last kept on (src/core/version.js).
  return {
    source: source?.instance || 'sample', at: new Date().toISOString(), engine: ENGINE,
    items: items.map((i) => ({ sysId: i.sysId, name: i.name, status: i.status, by: i.by, currentOn: i.by === 'agent' ? i.currentOn ?? null : undefined, scenarios: i.scenarios, differences: i.differences, openLosses: i.openLosses, job: i.job?.state || null })),
  };
}

export async function itemDetail(sysId) {
  const { item, result } = await itemAndResult(sysId);
  const published = await getJson(`published:${sysId}`);
  // Each difference is shown with the fewest answers that still cause it, worked out when the page
  // is opened (never stored), within two seconds; past that the scenario it was found on is shown.
  const until = Date.now() + 2000;
  const diffs = (result.diffs || []).map((d, i) => (i < 25 && Date.now() < until ? { ...d, example: simplestScenario(item, result.plan, d, { until }) } : d)).map((d) => ({ ...d, when: Object.entries(d.example.scenario || {}).map(([k, v]) => inWords(item)(k, v)).join(', ') }));
  const accepted = acceptedOf(result.plan).map((f) => ({ id: flagId(f), kind: f.kind, words: f.detail, by: f.acceptedBy.accountId, at: f.acceptedBy.at }));
  const lapsed = (result.lapsed || []).map((f) => ({ kind: f.kind, words: f.detail, by: f.acceptedBy?.accountId, at: f.acceptedBy?.at, why: f.why, since: f.at }));
  const withIds = { ...result, diffs, accepted, lapsed, losses: (result.losses || []).map((l) => ({ ...l, id: shownId(item, result.plan, l), words: wordsOf(l), canAccept: canAccept(l) })) };
  const handover = await getValue(`handover:${sysId}`);
  return { handover: handover ? { ...handover, covers: handedOver(handover, result.losses || []) } : null, canUndo: hasEarlierForm(result) && !!(await getValue(`before:${sysId}`)), item: { afterSubmit: afterSubmitText(item.afterSubmit), sysId: item.sysId, name: item.name, shortDescription: item.shortDescription, variables: item.variables.length, policies: item.policies.length, scripts: item.clientScripts.length, prices: pricesSummary(item) }, result: withIds, published: published && { ...published, older: olderOnPortal(await getValue(`onportal:${sysId}`), printOf(item, result.plan)) } };
}

// The twin view (src/core/parity/twin.js): one set of answers played into both forms, now. copy:
// 'literal' for the field-for-field translation, 'rebuilt' for the form Twinform would publish.
// With no answers given, it opens on the fewest that show what the literal copy gets wrong.
export async function twin(sysId, { answers, copy = 'rebuilt' } = {}) {
  const item = await getJson(`item:${sysId}`);
  const result = await getJson(`result:${sysId}`);
  if (!item || !result?.plan) throw new AppError('Unknown item; import the catalog first.', 'validation');
  const literal = baselinePlan(item);
  const names = new Set(item.variables.map((v) => v.name));
  const given = answers && Object.fromEntries(Object.entries(answers).filter(([k, v]) => names.has(k) && typeof v === 'string').map(([k, v]) => [k, v.slice(0, 500)]));
  const used = given || firstDifferentAnswers(item, literal);
  return {
    copy, answers: used, byAgent: result.by === 'agent', controls: given ? undefined : controlsOf(item, result.plan),
    ...twinState(item, copy === 'literal' ? literal : result.plan, used),
  };
}

async function updateIndex(sysId, summary) {
  const prev = (await getValue(`sum:${sysId}`)) || {};
  await setValue(`sum:${sysId}`, { ...prev, ...summary });
  await touch();
}

// Queue an agent run, inside the site's daily and monthly caps (see RUNS_PER_DAY).
// Who asked is not kept: an account ID is personal data, and the run does not need it.
// ask: what the item's owner decided, in their words (src/agent/decision.js). With it the agent
// changes the form as it is now; without it the item is rebuilt from ServiceNow's.
// That second kind starts again without what the owner decided, so on a form that carries a
// decision it has to be asked for in so many words (dropDecisions).
export async function requestRebuild(sysId, { ask, dropDecisions } = {}) {
  const decision = typeof ask === 'string' ? ask.replace(/\s+/g, ' ').trim() : '';
  if (ask !== undefined && decision.length < 5) throw new AppError('Say what the form should do instead, for example "Ask Has Co-Borrower as a tick box and show the section when it is ticked".', 'validation');
  if (decision.length > ASK_MAX) throw new AppError(`Keep the decision under ${ASK_MAX} characters.`, 'validation');
  const known = await findItem(sysId);
  if (!known || known.sysId !== sysId) throw new AppError('Unknown item; import the catalog first.', 'validation');
  // A second press (or a Rovo request) while a run is queued or running starts nothing and
  // spends nothing: the page already refreshes on its own.
  if (isLive(await getValue(`job:${sysId}`))) {
    if (decision) throw new AppError('The agent is already working on this item. Send the decision when it has finished.', 'business', true);
    return { queued: true, already: true };
  }
  const asked = decision || dropDecisions === true ? [] : (await getJson(`result:${sysId}`))?.asks || [];
  if (asked.length) {
    const said = asked.map((a) => `"${a.text}"`).join(' and ');
    throw new AppError(`This form already does what its owner decided: ${said}. A rebuild starts again from ServiceNow's form, without ${asked.length === 1 ? 'that decision' : 'those decisions'}, so nothing was started. To change the form as it is, say what it should do instead. To start again anyway, open the item in Twinform and press Rebuild with the agent.`, 'business');
  }
  const s = await getSettings();
  const r = await runRoom(s);
  if (!r.room) throw new AppError(capMessage(s, r), 'business');
  await spendRuns(r, 1);
  const token = `${Date.now()}`;
  await setValue(`job:${sysId}`, { state: 'queued', at: new Date().toISOString(), token, ...(decision ? { ask: decision } : {}) });
  await queue.push({ body: { sysId, token } });
  return { queued: true };
}

// A batch runs in at most LANES chains: each run, when it ends, queues the next item of its
// lane, so no more than LANES agent runs are ever in flight and none waits in a retry backoff.
// (A queue concurrency limit retries blocked events with backoff of up to 15 minutes, which
// left a 30-item batch crawling.) Every job carries a token; an event whose token is not the
// job's current one was superseded and does nothing.
const LANES = 4;
const STALE_MS = 10 * 60 * 1000;
const isLive = (job) => job && ['queued', 'running'].includes(job.state) && Date.now() - Date.parse(job.at) < (job.state === 'running' ? 20 * 60 * 1000 : STALE_MS);

const lanesOf = (ids) => Array.from({ length: Math.min(LANES, ids.length) }, (_, k) => ids.filter((_, n) => n % LANES === k));

// One click for the whole catalog: queue every item that cannot go on the portal yet and is
// not already queued or running, as far as today's cap allows. The rest are kept as waiting, in
// order, and startWaiting runs them once the cap resets (midnight UTC), so a
// catalog larger than one day's cap needs one click, not one a day.
// A job queued earlier whose event never started is queued again without counting twice.
export async function requestRebuildAll() {
  const { items } = await listItems();
  const s = await getSettings();
  const r = await runRoom(s);
  let used = 0;
  const picked = [];
  const busy = [];
  const waiting = [];
  let requeued = 0;
  // Items the agent already worked on are left alone: a person reruns one from its page.
  for (const i of items.filter((x) => !PUBLISHABLE.has(x.status) && x.by !== 'agent')) {
    if (isLive(i.job)) { busy.push(i.name); continue; }
    if (i.job?.state === 'queued') requeued++;
    else if (used >= r.room) { waiting.push(i); continue; } else used++;
    picked.push(i.sysId);
  }
  await spendRuns(r, used);
  const token = `${Date.now()}`;
  const at = new Date().toISOString();
  for (const sysId of picked) await setValue(`job:${sysId}`, { state: 'queued', at, token });
  for (const w of waiting) if (w.job?.state !== 'waiting') await setValue(`job:${w.sysId}`, { state: 'waiting', at });
  if (waiting.length) await setValue('waiting:any', true);
  const lanes = lanesOf(picked);
  if (lanes.length) await queue.push(lanes.map((ids) => ({ body: { sysId: ids[0], next: ids.slice(1), token } })));
  return { queued: picked.length, requeued, lanes: lanes.length, alreadyRunning: busy.length, waitingForTomorrow: waiting.length, cap: s.dailyRuns, monthCap: s.monthlyRuns, limitedBy: r.limitedBy, waitingNames: waiting.slice(0, 20).map((w) => w.name) };
}

// Hourly: runs a person asked for that did not fit under the cap start as soon as the day's cap
// allows, oldest request first. Nothing is started that nobody asked for, and the cap holds.
// It runs every hour, so it first reads one flag (set when runs are left waiting) rather than
// every job record; a missing flag (written before the flag existed) means "look".
export async function startWaiting() {
  if ((await getValue('waiting:any')) === false) return { started: 0, waiting: 0 };
  const s = await getSettings();
  const r = await runRoom(s);
  if (!r.room) return { started: 0, noRoom: r.limitedBy }; // the flag stays: they still wait
  const result = await startWaitingNow(s, r);
  await setValue('waiting:any', result.waiting > 0);
  return result;
}

async function startWaitingNow(s, r) {
  let waiting = (await listJson('job:')).filter((j) => j.state === 'waiting').sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  if (!waiting.length) return { started: 0, waiting: 0 };
  // An item that can go on the portal by now, or that the agent rebuilt since, needs no run.
  const { items } = await listItems();
  const byId = new Map(items.map((i) => [i.sysId, i]));
  const done = waiting.filter((j) => { const i = byId.get(j.key.slice(4)); return !i || PUBLISHABLE.has(i.status) || i.by === 'agent'; });
  for (const j of done) await setValue(j.key, { state: 'done', at: new Date().toISOString(), outcome: 'not_needed' });
  waiting = waiting.filter((j) => !done.includes(j));
  if (!waiting.length) return { started: 0, waiting: 0, notNeeded: done.length };
  const take = waiting.slice(0, r.room);
  if (!take.length) return { started: 0, waiting: waiting.length };
  await spendRuns(r, take.length);
  const token = `${Date.now()}`;
  const at = new Date().toISOString();
  for (const j of take) await setValue(j.key, { state: 'queued', at, token });
  const ids = take.map((j) => j.key.slice(4));
  await queue.push(lanesOf(ids).map((l) => ({ body: { sysId: l[0], next: l.slice(1), token } })));
  return { started: take.length, waiting: waiting.length - take.length };
}

// A lane stops if its run is stopped from outside (a deploy can end an invocation before its
// finally block runs). The nightly trigger queues such jobs again, in lanes, without counting
// them a second time; it never starts runs nobody asked for.
export async function resumeStalled() {
  const stalled = (await listJson('job:'))
    .filter((j) => j.key !== 'job:import' && j.state === 'queued' && Date.now() - Date.parse(j.at) > 30 * 60 * 1000);
  const ids = stalled.map((j) => j.key.slice(4));
  if (!ids.length) return { resumed: 0 };
  const token = `${Date.now()}`;
  const at = new Date().toISOString();
  for (const j of stalled) await setValue(j.key, { state: 'queued', at, resumed: true, token, ...(j.ask ? { ask: j.ask } : {}) });
  await queue.push(lanesOf(ids).map((l) => ({ body: { sysId: l[0], next: l.slice(1), token } })));
  return { resumed: ids.length };
}

// Called by the queue consumer after each run of a lane, whatever its outcome.
export async function continueLane(next, token) {
  if (next && next.length) await queue.push({ body: { sysId: next[0], next: next.slice(1), token } });
}

// What a queue event for an agent run should do. 'superseded': a later request replaced it.
// 'retried': the job is still marked running under this event's token, so its first delivery was
// stopped by Forge's 15-minute limit and Forge delivered the event again; a second run would
// spend Forge LLM that no cap counted, so it is not started. Otherwise 'run'.
export function jobDecision(job, token) {
  if (job?.token && job.token !== token) return 'superseded';
  if (job?.state === 'running' && job.token === token) return 'retried';
  return 'run';
}

export async function jobToRun(sysId, token) {
  const decision = jobDecision(await getValue(`job:${sysId}`), token);
  if (decision === 'retried') {
    await setValue(`job:${sysId}`, { state: 'failed', at: new Date().toISOString(), error: 'The agent run did not finish within the 15 minutes Forge allows. It was not started again, so no further run was used.', category: 'transient', token });
  }
  return decision === 'run';
}

async function pickModel(preferred) {
  try {
    const { list } = await import('@forge/llm');
    const models = (await list()).models.filter((m) => m.status === 'active').map((m) => m.model);
    for (const want of [preferred, DEFAULT_MODEL, 'claude-sonnet-5-5']) if (models.includes(want)) return want;
    return models.find((m) => m.includes('opus')) || models.find((m) => m.includes('sonnet')) || models[0];
  } catch {
    return preferred || DEFAULT_MODEL;
  }
}

export async function runRebuild(sysId, token) {
  const item = await getJson(`item:${sysId}`);
  if (!item) throw new AppError('Unknown item.', 'validation');
  const ask = (await getValue(`job:${sysId}`))?.ask;
  await setValue(`job:${sysId}`, { state: 'running', at: new Date().toISOString(), token, ...(ask ? { ask } : {}) });
  const settings = await getSettings();
  const model = await pickModel(settings.model);
  const before = ask ? (await itemAndResult(sysId)).result : null;
  const from = ask && (before?.by === 'agent' ? before.plan : agentStartPlan(item));
  const limits = { maxTurns: 30, budgetMs: 11 * 60 * 1000 };
  // The consumer is stopped at 15 minutes; stop starting model turns at 11, so the run is
  // always recorded and its lane always continues.
  const r = ask
    ? await applyDecision(item, from, ask, forgeTransport(model), limits)
    : await rebuildItem(item, forgeTransport(model), limits);
  // No model turn at all (Forge LLM refused every call, for example where it is not available):
  // nothing was decided, so the item keeps its previous result and the run is given back.
  if (r.outcome === 'model_error' && !(r.usage.input_tokens > 0)) {
    await refundRun();
    const why = r.trace.find((t) => t.error)?.error || 'no answer';
    throw new AppError(`The agent could not reach Forge LLM (${why}). Nothing was changed, and this run was not counted.`, 'transient', true);
  }
  // While it ran, the item may have changed in ServiceNow (an import, the nightly check) or a
  // person may have asked for a new run. Its result was checked against the old form, so it is
  // not written over the newer state.
  const jobNow = await getValue(`job:${sysId}`);
  const itemNow = await getJson(`item:${sysId}`);
  if ((jobNow?.token && jobNow.token !== token) || !itemNow || fingerprint(itemNow) !== fingerprint(item)) {
    if (jobNow?.token === token) await setValue(`job:${sysId}`, { state: 'done', at: new Date().toISOString(), outcome: 'superseded', token });
    return null;
  }
  await setValue(`usage:${today()}:${sysId}:${Date.now()}`, { input: r.usage.input_tokens || 0, output: r.usage.output_tokens || 0, model, outcome: r.outcome });
  if (ask && r.outcome !== 'end_turn') {
    // Half a decision is not what the owner asked for: the item stays as it was.
    throw new AppError(`The agent stopped before it finished (${r.outcome.replace(/_/g, ' ')}), so nothing was changed on this item. Ask again, perhaps in two smaller steps.`, 'transient', true);
  }
  const formOfPlan = (p) => JSON.stringify([p.questions, p.conditions, p.rules || [], p.flags || []]);
  if (ask && formOfPlan(r.plan) === formOfPlan(from)) {
    // A decision the agent could not carry out, or that is not about this form, is not one the form follows.
    throw new AppError(`The agent did not change this form. It said: ${r.summary || 'nothing'}`, 'business');
  }
  const record = { ...r.parity, plan: r.plan, decisions: r.decisions, trace: r.trace, summary: r.summary, outcome: r.outcome, model, usage: r.usage, ms: r.ms, engine: ENGINE, form: fingerprint(item) };
  // What a person accepted, before or while the agent worked, stays accepted wherever the same
  // difference is still there in the same words. A difference the agent worded anew is asked again,
  // and so is one whose question the form now also changes in another way.
  let now = await getJson(`result:${sysId}`);
  if (now?.plan) now = (await upToDate(sysId, item, now)).result;
  if (r.outcome !== 'end_turn' && (now?.by === 'agent' || acceptedOf(now?.plan || {}).length)) {
    // Half a rebuild does not replace a finished one, nor a form somebody accepted.
    throw new AppError(`The agent stopped before it finished (${r.outcome.replace(/_/g, ' ')}), so this form stays as it was. Press Rebuild with the agent to try again.`, 'transient', true);
  }
  if ((now?.plan?.flags || []).some((f) => f.acceptedBy)) {
    carryAcceptances(item, record.plan, now);
    Object.assign(record, parityForItem(item, record.plan), { plan: record.plan });
  }
  record.lapsed = lapsedFrom(now, record.plan, MADE_AGAIN, new Date().toISOString());
  record.dropped = ask ? now?.dropped : droppedFrom(now);
  if (ask) {
    record.decisions = [...(now?.decisions || []), ...r.decisions.map((d) => ({ ...d, asked: true }))];
    record.asks = [...(now?.asks || []), { text: ask, at: new Date().toISOString(), from: now?.status, to: record.status }];
    await putJson(`before:${sysId}`, now); // what "Undo" goes back to
  } else if ((now?.asks || []).length) {
    await putJson(`before:${sysId}`, now); // started again without the decisions, as a person asked: "Undo" brings them back
  } else if (!(now?.dropped || []).length) { // rebuilt once more: "Undo" still goes back to the form with the decisions
    await delJson(`before:${sysId}`);
  }
  await storeResult(sysId, record);
  await updateIndex(sysId, { ...summaryOf(item, record), currentOn: ENGINE });
  await setValue(`job:${sysId}`, { state: 'done', at: new Date().toISOString(), outcome: r.outcome, status: record.status, token });
  return record;
}

// What the owner had decided on a form that starts again without it. The page keeps listing it.
const droppedFrom = (old) => ((old?.asks || []).length ? [...(old.dropped || []), ...old.asks] : old?.dropped);
// A form that was changed as its owner decided, or rebuilt without what they had decided, can go
// back to the one before.
const hasEarlierForm = (result) => [result.asks, result.dropped].some((x) => (x || []).length > 0);

// Back to the form as it was before the last decision was carried out, or before a rebuild that
// started again without the decisions. The run stays paid for.
export async function undoDecision(sysId) {
  if (isLive(await getValue(`job:${sysId}`))) throw new AppError('The agent is working on this item. Wait for it to finish first.', 'business', true);
  if (importing(await getValue('job:import'))) throw new AppError('The catalog is being imported, so this form may be about to change. Wait for the import to finish first.', 'business', true);
  const item = await getJson(`item:${sysId}`);
  const before = await getJson(`before:${sysId}`);
  if (!item || !before?.plan) throw new AppError('There is no earlier form to go back to on this item.', 'validation');
  const form = before.form || (await getValue(`sum:${sysId}`))?.fingerprint || fingerprint(item);
  const r = { ...recheck(item, before), form };
  await storeResult(sysId, r);
  await delJson(`before:${sysId}`);
  await updateIndex(sysId, summaryOf(item, r));
  return { status: r.status };
}

const firstDifference = firstDifferenceOf;

// The migration report lives on the work item that asked for the migration: the cutover panel
// beside it reads the current state whenever it is opened, and a progress comment is written
// after an import, by the hourly trigger when results changed since the last one, and on demand.
//
// Storage reads are billed by the byte, and the items and results are the large records. So
// whether anything changed is decided from the small per-item summaries (a run, an import and
// an acceptance each rewrite one), and the rows built from the large records are kept under
// that hash: the report, the Rovo action and the MCP tool read them once per change.
const summaryHash = (items) => createHash('sha256').update(JSON.stringify(items.map((i) => [i.sysId, i.status, i.by, i.openLosses, i.published, i.olderOnPortal, i.at]))).digest('hex').slice(0, 16);

async function rowsFor(listed) {
  const hash = summaryHash(listed.items);
  if ((await getValue('rows:hash')) === hash) {
    const cached = await getJson('rows');
    if (cached) return { rows: cached, hash };
  }
  const rows = await buildRows(listed.items);
  await putJson('rows', rows);
  await setValue('rows:hash', hash);
  return { rows, hash };
}

// One row per item, with the differences still open and the notes the agent added to them.
async function buildRows(items) {
  return eachLimit(items, 8, async (i) => {
    const item = await getJson(`item:${i.sysId}`);
    const result = await getJson(`result:${i.sysId}`);
    const open = item && result?.plan ? lossesOf(item, result.plan).filter((f) => !f.acceptedBy) : [];
    const pub = i.published ? await getJson(`published:${i.sysId}`) : null;
    const notes = (f, k) => (f.notes || []).map((n) => n[k]);
    return {
      sysId: i.sysId, name: i.name, status: i.status, by: i.by, scenarios: i.scenarios, differences: i.differences, published: !!i.published, olderOnPortal: !!i.olderOnPortal,
      afterSubmit: item?.afterSubmit || null, handover: (await getValue(`handover:${i.sysId}`)) || null,
      portalPath: pub?.serviceDeskId ? `/servicedesk/customer/portal/${pub.serviceDeskId}/create/${pub.requestTypeId}` : null,
      flags: open.map((f) => ({ kind: f.kind, what: [f.detail, ...notes(f, 'detail')].join(' '), proposal: [f.proposal, ...notes(f, 'proposal')].filter(Boolean).join(' ') })),
      firstDifference: result && !PUBLISHABLE.has(i.status) ? firstDifference(result) : '',
    };
  });
}

// Published items that customers cannot find by browsing the portal yet, because their request type
// is in no portal group. Asked of Jira each time, since a person changes it there. An item whose
// request types cannot be read is left out: nothing is said about it.
export async function notListed(sysIds) {
  const pubs = (await eachLimit(sysIds, 8, (id) => getJson(`published:${id}`))).filter((p) => p?.serviceDeskId);
  const listed = new Map();
  for (const sd of new Set(pubs.map((p) => p.serviceDeskId))) {
    try { listed.set(sd, await jsm.listedRequestTypes(sd)); } catch (e) { console.error(`portal groups of ${sd}: ${String(e.message || e).slice(0, 160)}`); }
  }
  return pubs.filter((p) => listed.has(p.serviceDeskId) && !listed.get(p.serviceDeskId).has(p.requestTypeId)).map((p) => p.sysId);
}

// The answer to "what is left before we switch ServiceNow off?", from the same rows as the report.
export async function whatIsLeftNow() {
  const listed = await listItems();
  if (!listed.items.length) return null;
  const { rows: stored } = await rowsFor(listed);
  const unlisted = new Set(await notListed(stored.filter((r) => r.published).map((r) => r.sysId)));
  const rows = stored.map((r) => (unlisted.has(r.sysId) ? { ...r, notListed: true } : r));
  // The report is the migration work item itself (its panel and its comments), so the link is
  // built from the settings: a stored one could still name an earlier work item.
  const s = await getSettings();
  const reportUrl = s.workItemKey && s.siteUrl ? `${s.siteUrl.replace(/\/$/, '')}/browse/${s.workItemKey}` : null;
  return { source: listed.source?.instance || 'the sample catalog bundled with Twinform', readAt: listed.source?.readAt || null, ...(listed.truncated ? { notAllRead: `ServiceNow has more items than the ${listed.truncated} one import reads (the first by name). These counts cover only those: narrow the query on Twinform's admin page to read others.` } : {}), ...whatIsLeft(rows, { reportUrl }) };
}

export async function writeReport({ force = false } = {}) {
  const s = await getSettings();
  if (!s.workItemKey) return { skipped: 'Name the work item that asked for the migration on the settings tab first.' };
  let rev = await getValue('rev');
  if (!rev) { rev = new Date().toISOString(); await setValue('rev', rev); }
  const last = lastReportOn(await getValue('report:last'), s.workItemKey);
  if (!force && last?.rev === rev) return { unchanged: true, url: last.url };
  const listed = await listItems();
  if (!listed.items.length) return { skipped: 'No catalog has been imported yet.' };
  if (!force && last?.hash === summaryHash(listed.items)) {
    await setValue('report:last', { ...last, rev });
    return { unchanged: true, url: last.url };
  }
  const { rows, hash } = await rowsFor(listed);
  const now = countsOf(rows);
  // A comment that would repeat the last one on the same work item word for word is not posted,
  // asked for or not: results can change (a rerun) without any count changing.
  if (last?.marked === s.workItemKey && sameCounts(last.counts, now)) {
    await setValue('report:last', { ...last, rev, hash });
    return { unchanged: true, url: last.url };
  }
  // The link leaves the app, so it needs the site's address. The admin page saves it; the hourly
  // trigger may run before anyone opens that page, so ask Jira when it is missing.
  const site = s.siteUrl || (await workitem.siteUrl().catch(() => ''));
  if (site && !s.siteUrl) await saveSettings({ siteUrl: site });
  const url = site ? `${site}/browse/${s.workItemKey}` : null;
  if (last?.marked !== s.workItemKey) await workitem.markWorkItem(s.workItemKey);
  await workitem.commentOnWorkItem(s.workItemKey, progressComment({ now, before: last?.counts }));
  await setValue('report:last', { hash, rev, counts: now, at: new Date().toISOString(), marked: s.workItemKey, url });
  return { written: true, url, counts: now };
}

// The refusal's first sentence. An item whose scenarios all match, held only by a decision the
// scenarios cannot see, says so: "does not behave the same" would contradict its own result.
export function heldBackMessage(name, result, why) {
  const open = (result.losses || []).length;
  const waits = open === 1 ? 'one decision waits' : `${open} decisions wait`;
  const head = result.status === 'same_except_flagged' && open
    ? `"${name}" behaves the same in every scenario, but ${waits} for a person`
    : result.status === 'held_for_person' && open
      ? `every difference in "${name}" is explained, but ${waits} for a person`
      : `"${name}" does not behave the same yet`;
  return `Held back: ${head}. ${String(why).replace(/[.\s]+$/, '')}.`;
}

// The gate. A refusal names what the requester would see differently, with the inputs.
export async function publishItem(sysId) {
  const settings = await getSettings();
  if (!settings.projectKey) throw new AppError('Choose the JSM service space on the Settings tab first.', 'validation');
  const { item, result: stored } = await itemAndResult(sysId);
  // The gate is decided again here, on the form as stored now and the plan that will be
  // published, not on the stored status alone, which an older write could have left behind.
  const result = { ...stored, ...parityForItem(item, stored.plan), plan: stored.plan };
  if (!PUBLISHABLE.has(result.status)) {
    throw new AppError(heldBackMessage(item.name, result, firstDifference(result, inWords(item))), 'business', false, { status: result.status, differences: result.diffs.length, openLosses: result.losses.length });
  }
  // What was published before counts only in the space it went to: another space gets its own request
  // type and form. A request type made by a publish that then failed is found again the same way.
  const last = await getJson(`published:${sysId}`);
  const started = await getValue(`publishing:${sysId}`);
  let prior = [last, started].find((p) => p && p.projectKey === settings.projectKey);
  const sd = await jsm.serviceDeskFor(settings.projectKey);
  const wanted = { name: item.name, description: item.shortDescription, helpText: 'Rebuilt from ServiceNow by Twinform.' };
  const { requestType, created } = await jsm.ensureRequestType(sd.id, { id: prior?.requestTypeId, ...wanted }).catch(async (e) => {
    const holder = e.takenBy ? await getJson(`rt:${e.takenBy}`) : null;
    if (!holder) throw e;
    // This same item, published here before it went to another space: its request type and form are used again.
    if (holder.sysId === sysId) {
      prior = { requestTypeId: e.takenBy, formId: holder.formTemplateId };
      return jsm.ensureRequestType(sd.id, { id: e.takenBy, ...wanted });
    }
    // The name can be taken by another ServiceNow item of the same name that Twinform published.
    throw new AppError(`"${item.name}" is already on the portal, from another ServiceNow item with the same name, and a service space takes each name once. Rename one of the two items in ServiceNow and import again, or publish this one to another service space.`, 'business');
  });
  if (created) await setValue(`publishing:${sysId}`, { projectKey: settings.projectKey, requestTypeId: String(requestType.id) });
  // Prices are written into the form here, not into the plan: parity never reads them.
  const { design, map } = formToPublish(item, result.plan);
  const form = await jsm.saveFormTemplate(settings.projectKey, design, requestType.id, prior?.formId);
  const formId = form?.id || prior?.formId;
  // The portal id of a service project is its service desk id; the page builds the link with the site URL.
  const pub = { sysId, name: item.name, projectKey: settings.projectKey, serviceDeskId: String(sd.id), requestTypeId: String(requestType.id), requestTypeCreated: created, formId, status: result.status, at: new Date().toISOString() };
  await putJson(`published:${sysId}`, pub);
  await setValue(`onportal:${sysId}`, { print: printOf(item, result.plan) });
  await touch();
  await putJson(`rt:${requestType.id}`, { sysId, formTemplateId: formId, map, rules: result.plan.rules || [] });
  if (started) await delValue(`publishing:${sysId}`);
  return pub;
}

// A person accepts one open loss by its number in the list; it becomes an accepted flag.
// ref: the loss's id as the page and Rovo list it (shownId), its bare flagId, or its position in the open list (the page's older form).
export async function acceptLoss(sysId, ref, accountId) {
  if (!accountId || accountId === 'unknown') throw new AppError('Twinform could not tell who you are, so it cannot record the acceptance in your name.', 'permission');
  // Asked first: a run that ends between the two would otherwise be overwritten by the older form.
  if (isLive(await getValue(`job:${sysId}`))) throw new AppError('The agent is working on this item, so what you are accepting may be about to change. Wait for it to finish first.', 'business', true);
  if (importing(await getValue('job:import'))) throw new AppError('The catalog is being imported, so this form may be about to change. Wait for the import to finish first.', 'business', true);
  const { item, result, at: read } = await itemAndResult(sysId);
  const at = new Date().toISOString();
  if (typeof ref === 'string' && ref.includes('-')) {
    const [flag] = ref.split('-');
    const now = lossesOf(item, result.plan).find((f) => !f.acceptedBy && flagId(f) === flag);
    if (now && !canAccept(now)) throw new AppError(`${wordsOf(now)} For example: ${now.proposal}`, 'business');
    if (now && shownId(item, result.plan, now) !== ref) throw new AppError('The form changed since you were shown this difference. Look at it again as it is now, then accept it.', 'business', true);
    ref = flag;
  }
  const target = acceptLossInPlan(item, result.plan, ref, { accountId, at });
  if (!target) throw new AppError(typeof ref === 'string' ? `There is no open difference with id ${ref} on this item (it may be accepted already). Ask for the item's flags again.` : `There is no open difference number ${ref + 1}.`, 'validation');
  const r = afterAccepting(item, result);
  if ((await writtenAt(sysId)) !== read) throw new AppError('The form changed while you were accepting this. Look at it again as it is now, then accept it.', 'business', true);
  await storeResult(sysId, r);
  await updateIndex(sysId, summaryOf(item, r));
  await setValue(PRIVACY_KEY, remember((await getValue(PRIVACY_KEY)) || {}, accountId, at));
  return { status: r.status, openLosses: r.losses.length };
}

// Whether the work item an item was handed over on already names every difference that waits now.
// One made before the ids were kept is trusted for as many differences as it listed.
const askedAs = (f) => `${flagId(f)}${f.reopened ? ' again' : ''}`;
const handedOver = (prior, open) => (prior.flags ? open.every((f) => prior.flags.includes(askedAs(f))) : open.length <= prior.differences);

// What was accepted waits for a person again. The form does not change, so nothing is played again, and
// what is on the portal stays there: the page says so.
export async function takeBack(sysId, id) {
  if (isLive(await getValue(`job:${sysId}`))) throw new AppError('The agent is working on this item. Wait for it to finish first.', 'business', true);
  if (importing(await getValue('job:import'))) throw new AppError('The catalog is being imported, so this form may be about to change. Wait for the import to finish first.', 'business', true);
  const { item, result, at: read } = await itemAndResult(sysId);
  if (!takeBackInPlan(result.plan, id, new Date().toISOString())) throw new AppError('That acceptance is no longer on this item. Look at the list again.', 'validation');
  const r = afterAccepting(item, result);
  if ((await writtenAt(sysId)) !== read) throw new AppError('The form changed meanwhile. Look at it again as it is now.', 'business', true);
  await storeResult(sysId, r);
  await updateIndex(sysId, summaryOf(item, r));
  // The form "Undo" goes back to holds the same acceptance: undoing a decision does not bring it back.
  const earlier = await getJson(`before:${sysId}`);
  if (earlier?.plan && takeBackInPlan(earlier.plan, id, new Date().toISOString())) await putJson(`before:${sysId}`, earlier);
  return { status: r.status, openLosses: r.losses.length };
}

// Hand an item's open differences to the person who owns it: one Jira work item under the
// migration's, listing each difference and the proposed fix. It asks for the decision; accepting
// still happens on the admin page, in that person's name. When the form changed since and something
// new waits, a new work item takes over from the first and says so.
export async function handOver(sysId) {
  const s = await getSettings();
  if (!s.workItemKey) throw new AppError('Name the work item that asked for the migration on the Settings tab first: the decision is filed under it.', 'validation');
  const prior = await getValue(`handover:${sysId}`);
  const item = await getJson(`item:${sysId}`);
  const result = await getJson(`result:${sysId}`);
  if (!item || !result?.plan) throw new AppError('Unknown item; import the catalog first.', 'validation');
  const open = lossesOf(item, result.plan).filter((f) => !f.acceptedBy);
  if (!open.length) throw new AppError(`Nothing on "${item.name}" waits for a person.`, 'validation');
  if (prior && handedOver(prior, open)) return { ...prior, already: true };
  const { key, as } = await workitem.createDecisionItem(s.workItemKey, {
    summary: `Decide before cutover: ${item.name} (${open.length} ${open.length === 1 ? 'difference' : 'differences'} from ServiceNow)`,
    lines: [
      `The ServiceNow form "${item.name}" was rebuilt in Jira Service Management. ${open.length === 1 ? 'One thing' : `${open.length} things`} will not work the way ${open.length === 1 ? 'it does' : 'they do'} today. For each, decide whether that is acceptable, or ask for the fix.`,
      prior ? `The form changed since ${prior.key} was filed. This list replaces the one there.` : '',
      ...open.map((f, i) => `${i + 1}. ${wordsOf(f)}${[f.proposal, ...(f.notes || []).map((n) => n.proposal)].filter(Boolean).map((p) => ` Proposed: ${p}`).join('')}`),
      item.afterSubmit ? `After it is submitted, ServiceNow ${afterSubmitText(item.afterSubmit)}. That part is not rebuilt; set it up in Jira Service Management.` : '',
      'A Jira administrator records each acceptance on the Twinform admin page (Settings, Marketplace apps, Twinform). The form stays off the portal until then.',
    ],
  });
  const made = { key, as, differences: open.length, flags: open.map(askedAs), at: new Date().toISOString() };
  await setValue(`handover:${sysId}`, made);
  await touch();
  await setValue('rows:hash', ''); // the cached rows do not name this work item yet
  return made;
}

// Personal data (see src/core/privacy.js): the account IDs on acceptances are reported to
// Atlassian once a cycle, and a closed account is erased from every acceptance. Run hourly; an
// account is only sent when it is due, so most runs read one small key and stop.
const PRIVACY_KEY = 'privacy:accounts';

// Every stored result, and every form "Undo" goes back to: an item that is no longer in the imported
// catalog keeps its own.
async function eachResult(fn) {
  for (const prefix of ['result:', 'before:']) {
    for (const { key } of await listJson(prefix)) {
      const result = await getJson(key);
      if (result?.plan) await fn(key, result);
    }
  }
}

export async function reportPersonalData({ now = Date.now() } = {}) {
  let index = await getValue(PRIVACY_KEY);
  if (!index) {
    // Acceptances stored before the index existed: found once, by reading every result.
    index = {};
    await eachResult((_, result) => {
      for (const f of result.plan.flags || []) {
        if (f.acceptedBy?.accountId) index = remember(index, f.acceptedBy.accountId, f.acceptedBy.at);
      }
    });
    await setValue(PRIVACY_KEY, index);
  }
  const due = dueForReport(index, now);
  if (!due.length) return { tracked: Object.keys(index).length, reported: 0 };
  const closed = [];
  const updated = [];
  for (let k = 0; k < due.length; k += 90) {
    const batch = due.slice(k, k + 90);
    for (const u of (await privacy.reportPersonalData(batch)) || []) (u.status === 'closed' ? closed : updated).push(u.accountId);
    for (const a of batch) index[a.accountId] = { ...index[a.accountId], reportedAt: new Date(now).toISOString() };
  }
  let erased = 0;
  if (closed.length) {
    await eachResult(async (key, result) => {
      const n = closed.reduce((sum, id) => sum + eraseAccountIn(result, id), 0);
      if (!n) return;
      if (key.startsWith('result:')) erased += n; // a form "Undo" goes back to holds the same acceptances
      await putJson(key, result);
    });
    for (const id of closed) delete index[id];
  }
  // "updated" means the person's profile changed; Twinform keeps no name or email, so there is
  // nothing to refresh.
  await setValue(PRIVACY_KEY, index);
  return { tracked: Object.keys(index).length, reported: due.length, closed: closed.length, updated: updated.length, erased };
}

// Creation-time rules: on a new request of a rebuilt request type, compute what the
// ServiceNow scripts computed, write it into the form, and say so on the request.
export async function applyRulesOnCreate(issueKey) {
  const { requestTypeId, reporter } = await jsm.issueRequestType(issueKey);
  const mapping = await getJson(`rt:${requestTypeId}`);
  if (!mapping || !mapping.rules.length) return { skipped: true };
  const forms = (await jsm.formsOnIssue(issueKey)) || [];
  const ref = forms.find((f) => String(f.formTemplate?.id) === String(mapping.formTemplateId)) || forms[0];
  if (!ref) return { skipped: true, why: 'no form on the request' };
  const form = await jsm.getIssueForm(issueKey, ref.id);
  const answers = form.state?.answers || {};
  const values = {};
  for (const [v, m] of Object.entries(mapping.map.vars)) {
    const a = answers[m.qid];
    const inv = Object.fromEntries(Object.entries(m.choices || {}).map(([val, cid]) => [cid, val]));
    values[v] = !a ? (m.checkbox ? 'false' : '') : a.choices ? (m.checkbox ? (a.choices.length ? 'true' : 'false') : a.choices.map((c) => inv[c]).join(',')) : a.users ? a.users.map((u) => u.id ?? u).join(',') : (a.text ?? [a.date, a.time].filter(Boolean).join(' '));
  }
  // requester() is the person who raised the request.
  const { values: out, log } = runRules(mapping.rules, values, { requester: reporter });
  const changed = Object.keys(out).filter((k) => out[k] !== values[k] && mapping.map.vars[k]);
  if (!changed.length) return { changed: 0 };
  const patch = {};
  const unusable = [];
  for (const k of [...changed]) {
    const m = mapping.map.vars[k];
    const answer = answerFor(m, out[k]);
    if (answer) patch[m.qid] = answer;
    else { unusable.push(`- ${k}: "${out[k]}" is not a choice of this question, so it was left as the requester answered it`); changed.splice(changed.indexOf(k), 1); }
  }
  if (!changed.length) {
    await jsm.internalComment(issueKey, `Twinform could not fill in what the ServiceNow form computed:\n${unusable.join('\n')}`);
    return { changed: 0, unusable: unusable.length };
  }
  await jsm.saveIssueFormAnswers(issueKey, ref.id, patch, { wasSubmitted: !!ref.submitted });
  const lines = changed.map((k) => `- ${k}: ${values[k] === '' ? '(empty)' : values[k]} -> ${out[k]} (rule "${log.find((l) => l.set === k)?.rule}")`);
  await jsm.internalComment(issueKey, `Twinform filled ${changed.length} answer(s) the ServiceNow form computed while the requester typed:\n${[...lines, ...unusable].join('\n')}`);
  return { changed: changed.length };
}
