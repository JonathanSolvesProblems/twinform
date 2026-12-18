// What the admin page, the Rovo actions and the triggers call. One place for the publish
// gate: an item reaches the JSM portal only when its parity status is publishable.

import { createHash } from 'node:crypto';
import { Queue } from '@forge/events';
import { getAppContext, privacy } from '@forge/api';
import { baselinePlan } from '../core/convert/baseline.js';
import { buildFormDesign } from '../core/jsm/forms.js';
import { withPrices, itemPriceLine, pricesSummary } from '../core/convert/prices.js';
import { parityForItem, PUBLISHABLE, acceptLossInPlan, lossesOf, flagId } from '../core/parity/run.js';
import { progressComment, countsOf, sameCounts, whatIsLeft, firstDifferenceOf, lastReportOn } from '../core/report.js';
import { runRules } from '../core/rules/engine.js';
import { remember, dueForReport, eraseAccountIn } from '../core/privacy.js';
import { ENGINE, changesSince } from '../core/version.js';
import { rebuildItem } from '../agent/rebuild.js';
import { forgeTransport, DEFAULT_MODEL } from '../agent/model.js';
import { readCatalog, testConnection } from './servicenow.js';
import * as jsm from './jsm.js';
import * as workitem from './workitem.js';
import { putJson, getJson, listJson, getValue, setValue, setSecret } from './store.js';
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
  await setValue('settings', s);
  return s;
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

function summaryOf(item, r) {
  return {
    sysId: item.sysId, name: item.name, status: r.status, by: r.by, scenarios: r.scenarios, counts: r.counts,
    differences: r.diffs.length, openLosses: r.losses.length, questions: r.questions, rules: (r.rules || []).length,
    at: new Date().toISOString(),
  };
}

// What the form is made of, without the read time: two reads of an unchanged item match.
// Empty and false fields are left out, so a field this reader newly records ('' on most
// items) does not make every item look changed; compare against the stored item, not a
// stored hash, so a change to this function cannot either.
const dropEmpty = (k, v) => (v === '' || v === false || v == null ? undefined : v);
const fingerprint = (item) => createHash('sha256').update(JSON.stringify({ v: item.variables, p: item.policies, s: item.clientScripts, sets: item.sets }, dropEmpty)).digest('hex').slice(0, 16);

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
    const prevItem = prev && prev.by === 'agent' ? await getJson(`item:${item.sysId}`) : null;
    await putJson(`item:${item.sysId}`, item);
    if (prevItem && fingerprint(prevItem) === fp) {
      const old = await getJson(`result:${item.sysId}`);
      const since = old?.plan ? changesSince(item, old.engine) : [];
      if (since.length) redo.push({ name: item.name, why: since.map((c) => c.what).join('; ') });
      else if (old?.plan) {
        const r = parityForItem(item, old.plan);
        await putJson(`result:${item.sysId}`, { ...old, ...r, plan: old.plan });
        // No change since the run touches this item, so the agent's work is current on this engine.
        const sum = { ...summaryOf(item, r), fingerprint: fp, currentOn: ENGINE };
        await setValue(`sum:${item.sysId}`, sum);
        kept++;
        return sum;
      }
    }
    const plan = baselinePlan(item);
    const r = parityForItem(item, plan);
    await putJson(`result:${item.sysId}`, { ...r, plan, decisions: [], trace: [], summary: '' });
    const sum = { ...summaryOf(item, r), fingerprint: fingerprint(item) };
    await setValue(`sum:${item.sysId}`, sum);
    return sum;
  });
  await putJson('index', { source: catalog.source || { sample: true }, kind: source, itemQuery: itemQuery || '', items: index, at: new Date().toISOString() });
  await touch();
  const counts = {};
  for (const s of index) counts[s.status] = (counts[s.status] || 0) + 1;
  return { items: index.length, read: catalog.items.length, keptAgentWork: kept, agentWorkToRedo: redo, counts, source };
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
    await putJson(`item:${item.sysId}`, item);
    const plan = baselinePlan(item);
    const r = parityForItem(item, plan);
    await putJson(`result:${item.sysId}`, { ...r, plan, decisions: [], trace: [], summary: '' });
    const entry = { ...summaryOf(item, r), fingerprint: fp, changedInServiceNow: new Date().toISOString() };
    await setValue(`sum:${item.sysId}`, entry);
    if (prev) Object.assign(prev, entry); else idx.items.push(entry);
    changed.push(item);
  }
  await putJson('index', { ...idx, resyncedAt: new Date().toISOString() });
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

export async function findItem(nameOrId) {
  const idx = (await getJson('index')) || { items: [] };
  const want = String(nameOrId || '').trim().toLowerCase();
  if (!want) return null; // every name contains the empty string
  return idx.items.find((i) => i.sysId === nameOrId) || idx.items.find((i) => i.name.toLowerCase() === want) || idx.items.find((i) => i.name.toLowerCase().includes(want)) || null;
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
  const jobs = new Map((await listJson('job:')).map((x) => [x.key.slice(4), { state: x.state, at: x.at, outcome: x.outcome }]));
  return { ...idx, items: idx.items.map((i) => ({ ...i, ...(sums.get(i.sysId) || {}), key: undefined, published: pub.has(i.sysId), job: jobs.get(i.sysId) || null })) };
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
  const item = await getJson(`item:${sysId}`);
  const result = await getJson(`result:${sysId}`);
  if (!item || !result) throw new AppError('Unknown item; import the catalog first.', 'validation');
  const published = await getJson(`published:${sysId}`);
  const withIds = { ...result, losses: (result.losses || []).map((l) => ({ ...l, id: flagId(l) })) };
  return { item: { sysId: item.sysId, name: item.name, shortDescription: item.shortDescription, variables: item.variables.length, policies: item.policies.length, scripts: item.clientScripts.length, prices: pricesSummary(item) }, result: withIds, published };
}

async function updateIndex(sysId, summary) {
  const prev = (await getValue(`sum:${sysId}`)) || {};
  await setValue(`sum:${sysId}`, { ...prev, ...summary });
  await touch();
}

// Queue an agent run, inside the site's daily and monthly caps (see RUNS_PER_DAY).
// Who asked is not kept: an account ID is personal data, and the run does not need it.
export async function requestRebuild(sysId) {
  const known = await findItem(sysId);
  if (!known || known.sysId !== sysId) throw new AppError('Unknown item; import the catalog first.', 'validation');
  // A second press (or a Rovo request) while a run is queued or running starts nothing and
  // spends nothing: the page already refreshes on its own.
  if (isLive(await getValue(`job:${sysId}`))) return { queued: true, already: true };
  const s = await getSettings();
  const r = await runRoom(s);
  if (!r.room) throw new AppError(capMessage(s, r), 'business');
  await spendRuns(r, 1);
  const token = `${Date.now()}`;
  await setValue(`job:${sysId}`, { state: 'queued', at: new Date().toISOString(), token });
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
  const ids = (await listJson('job:'))
    .filter((j) => j.key !== 'job:import' && j.state === 'queued' && Date.now() - Date.parse(j.at) > 30 * 60 * 1000)
    .map((j) => j.key.slice(4));
  if (!ids.length) return { resumed: 0 };
  const token = `${Date.now()}`;
  const at = new Date().toISOString();
  for (const sysId of ids) await setValue(`job:${sysId}`, { state: 'queued', at, resumed: true, token });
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
  await setValue(`job:${sysId}`, { state: 'running', at: new Date().toISOString(), token });
  const settings = await getSettings();
  const model = await pickModel(settings.model);
  // The consumer is stopped at 15 minutes; stop starting model turns at 11, so the run is
  // always recorded and its lane always continues.
  const r = await rebuildItem(item, forgeTransport(model), { maxTurns: 30, budgetMs: 11 * 60 * 1000 });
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
  const record = { ...r.parity, plan: r.plan, decisions: r.decisions, trace: r.trace, summary: r.summary, outcome: r.outcome, model, usage: r.usage, ms: r.ms, engine: ENGINE };
  await putJson(`result:${sysId}`, record);
  await updateIndex(sysId, { ...summaryOf(item, r.parity), currentOn: ENGINE });
  await setValue(`usage:${today()}:${sysId}:${Date.now()}`, { input: r.usage.input_tokens || 0, output: r.usage.output_tokens || 0, model, outcome: r.outcome });
  await setValue(`job:${sysId}`, { state: 'done', at: new Date().toISOString(), outcome: r.outcome, status: r.parity.status, token });
  return record;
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
const summaryHash = (items) => createHash('sha256').update(JSON.stringify(items.map((i) => [i.sysId, i.status, i.by, i.openLosses, i.published, i.at]))).digest('hex').slice(0, 16);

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
      sysId: i.sysId, name: i.name, status: i.status, by: i.by, scenarios: i.scenarios, differences: i.differences, published: !!i.published,
      portalPath: pub?.serviceDeskId ? `/servicedesk/customer/portal/${pub.serviceDeskId}/create/${pub.requestTypeId}` : null,
      flags: open.map((f) => ({ kind: f.kind, what: [f.detail, ...notes(f, 'detail')].join(' '), proposal: [f.proposal, ...notes(f, 'proposal')].filter(Boolean).join(' ') })),
      firstDifference: result && !PUBLISHABLE.has(i.status) ? firstDifference(result) : '',
    };
  });
}

// The answer to "what is left before we switch ServiceNow off?", from the same rows as the report.
export async function whatIsLeftNow() {
  const listed = await listItems();
  if (!listed.items.length) return null;
  const { rows } = await rowsFor(listed);
  // The report is the migration work item itself (its panel and its comments), so the link is
  // built from the settings: a stored one could still name an earlier work item.
  const s = await getSettings();
  const reportUrl = s.workItemKey && s.siteUrl ? `${s.siteUrl.replace(/\/$/, '')}/browse/${s.workItemKey}` : null;
  return { source: listed.source?.instance || 'the sample catalog bundled with Twinform', readAt: listed.source?.readAt || null, ...whatIsLeft(rows, { reportUrl }) };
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
  const head = result.status === 'same_except_flagged' && open
    ? `"${name}" behaves the same in every scenario, but ${open === 1 ? 'one decision waits' : `${open} decisions wait`} for a person`
    : `"${name}" does not behave the same yet`;
  return `Held back: ${head}. ${String(why).replace(/[.\s]+$/, '')}.`;
}

// The gate. A refusal names what the requester would see differently, with the inputs.
export async function publishItem(sysId) {
  const settings = await getSettings();
  if (!settings.projectKey) throw new AppError('Choose the JSM service space on the Settings tab first.', 'validation');
  const item = await getJson(`item:${sysId}`);
  const stored = await getJson(`result:${sysId}`);
  if (!item || !stored) throw new AppError('Unknown item; import the catalog first.', 'validation');
  // The gate is decided again here, on the form as stored now and the plan that will be
  // published, not on the stored status alone, which an older write could have left behind.
  const result = { ...stored, ...parityForItem(item, stored.plan), plan: stored.plan };
  if (!PUBLISHABLE.has(result.status)) {
    throw new AppError(heldBackMessage(item.name, result, firstDifference(result)), 'business', false, { status: result.status, differences: result.diffs.length, openLosses: result.losses.length });
  }
  const prior = await getJson(`published:${sysId}`);
  const sd = await jsm.serviceDeskFor(settings.projectKey);
  const { requestType, created } = await jsm.ensureRequestType(sd.id, { id: prior?.requestTypeId, name: item.name, description: item.shortDescription, helpText: 'Rebuilt from ServiceNow by Twinform.' });
  // Prices are written into the form here, not into the plan: parity never reads them.
  const { design, map } = buildFormDesign(withPrices(result.plan, item), { intro: itemPriceLine(item) });
  const form = await jsm.saveFormTemplate(settings.projectKey, design, requestType.id, prior?.formId);
  const formId = form?.id || prior?.formId;
  // The portal id of a service project is its service desk id; the page builds the link with the site URL.
  const pub = { sysId, name: item.name, projectKey: settings.projectKey, serviceDeskId: String(sd.id), requestTypeId: String(requestType.id), requestTypeCreated: created, formId, status: result.status, at: new Date().toISOString() };
  await putJson(`published:${sysId}`, pub);
  await touch();
  await putJson(`rt:${requestType.id}`, { sysId, formTemplateId: formId, map, rules: result.plan.rules || [] });
  return pub;
}

// A person accepts one open loss by its number in the list; it becomes an accepted flag.
// ref: the loss's id (flagId), or its position in the open list (the page's older form).
export async function acceptLoss(sysId, ref, accountId) {
  if (!accountId || accountId === 'unknown') throw new AppError('Twinform could not tell who you are, so it cannot record the acceptance in your name.', 'permission');
  const item = await getJson(`item:${sysId}`);
  const result = await getJson(`result:${sysId}`);
  if (!item || !result) throw new AppError('Unknown item; import the catalog first.', 'validation');
  const at = new Date().toISOString();
  const target = acceptLossInPlan(item, result.plan, ref, { accountId, at });
  if (!target) throw new AppError(typeof ref === 'string' ? `There is no open difference with id ${ref} on this item (it may be accepted already). Ask for the item's flags again.` : `There is no open difference number ${ref + 1}.`, 'validation');
  const r = parityForItem(item, result.plan);
  await putJson(`result:${sysId}`, { ...result, ...r, plan: result.plan });
  await updateIndex(sysId, summaryOf(item, r));
  await setValue(PRIVACY_KEY, remember((await getValue(PRIVACY_KEY)) || {}, accountId, at));
  return { status: r.status, openLosses: r.losses.length };
}

// Personal data (see src/core/privacy.js): the account IDs on acceptances are reported to
// Atlassian once a cycle, and a closed account is erased from every acceptance. Run hourly; an
// account is only sent when it is due, so most runs read one small key and stop.
const PRIVACY_KEY = 'privacy:accounts';

async function eachResult(fn) {
  const { items } = await listItems();
  for (const i of items) {
    const result = await getJson(`result:${i.sysId}`);
    if (result?.plan) await fn(i.sysId, result);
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
    await eachResult(async (sysId, result) => {
      const n = closed.reduce((sum, id) => sum + eraseAccountIn(result, id), 0);
      if (n) { erased += n; await putJson(`result:${sysId}`, result); }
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
    values[v] = !a ? (m.checkbox ? 'false' : '') : a.choices ? (m.checkbox ? (a.choices.length ? 'true' : 'false') : a.choices.map((c) => inv[c]).join(',')) : a.users ? a.users.map((u) => u.id ?? u).join(',') : (a.text ?? a.date ?? '');
  }
  // requester() is the person who raised the request.
  const { values: out, log } = runRules(mapping.rules, values, { requester: reporter });
  const changed = Object.keys(out).filter((k) => out[k] !== values[k] && mapping.map.vars[k]);
  if (!changed.length) return { changed: 0 };
  const patch = {};
  for (const k of changed) {
    const m = mapping.map.vars[k];
    patch[m.qid] = m.choices && Object.keys(m.choices).length ? { choices: String(out[k]).split(',').map((x) => m.choices[x]).filter(Boolean) }
      : m.type === 'us' || m.type === 'um' ? { users: String(out[k]).split(',').filter(Boolean) } : { text: out[k] };
  }
  await jsm.saveIssueFormAnswers(issueKey, ref.id, patch, { wasSubmitted: !!ref.submitted });
  const lines = changed.map((k) => `- ${k}: ${values[k] === '' ? '(empty)' : values[k]} -> ${out[k]} (rule "${log.find((l) => l.set === k)?.rule}")`);
  await jsm.internalComment(issueKey, `Twinform filled ${changed.length} answer(s) the ServiceNow form computed while the requester typed:\n${lines.join('\n')}`);
  return { changed: changed.length };
}
