// Forge entry points. Each one is thin: the work and the publish gate live in forge/app.js.

import * as resolverPkg from '@forge/resolver';
import * as app from './forge/app.js';
import { serviceDesks, callerIsJiraAdmin } from './forge/jsm.js';
import { wordsOf } from './core/parity/run.js';
import { getValue, setValue } from './forge/store.js';

// Default export of a CommonJS package: the bundler and plain Node unwrap it differently.
const Resolver = resolverPkg.default?.default ?? resolverPkg.default;

// Errors go back to the page as data, so a refusal reads as a refusal, not a crash.
const safe = (fn) => async (req) => {
  try {
    return { ok: true, data: await fn(req.payload || {}, req.context || {}) };
  } catch (e) {
    if (!e.errorCategory) console.error(`resolver ${req.call?.functionKey || ''}: ${e.name} ${e.message} code=${e.code ?? ''} details=${JSON.stringify(e.details ?? null)}`);
    return { ok: false, error: String(e.message || e), category: e.errorCategory || 'internal', retryable: !!e.isRetryable, status: e.status, code: e.code, details: e.details, differences: e.differences, openLosses: e.openLosses };
  }
};
const accountOf = (ctx, payload) => ctx?.accountId || ctx?.principal?.accountId || payload?.context?.accountId || 'unknown';

const ui = new Resolver();
ui.define('state', safe(async () => ({ settings: await app.getSettings(), catalog: await app.listItems(), usage: await app.usageToday(), activeJobs: await app.activeJobs(), resync: (await getValue('resync:last')) || null })));
ui.define('serviceDesks', safe(() => serviceDesks()));
ui.define('notListed', safe(async () => app.notListed((await app.listItems()).items.filter((i) => i.published).map((i) => i.sysId))));
ui.define('saveSettings', safe((p) => app.saveSettings({
  ...(p.projectKey !== undefined ? { projectKey: p.projectKey } : {}),
  ...(p.workItemKey !== undefined ? { workItemKey: String(p.workItemKey || '').trim().toUpperCase() } : {}),
  ...(p.siteUrl ? { siteUrl: String(p.siteUrl).replace(/\/$/, '') } : {}),
})));
ui.define('writeReport', safe(() => app.writeReport({ force: true })));
ui.define('connect', safe((p) => app.connectServiceNow(p)));
ui.define('import', safe(({ source, itemQuery }) => (source === 'servicenow' ? app.requestImport(itemQuery) : app.importCatalog({ source: 'sample' }))));
ui.define('item', safe(async ({ sysId }) => ({ ...(await app.itemDetail(sysId)), job: await app.jobStatus(sysId) })));
ui.define('rebuild', safe(({ sysId, dropDecisions }) => app.requestRebuild(sysId, { dropDecisions: dropDecisions === true })));
ui.define('ask', safe(({ sysId, ask }) => app.requestRebuild(sysId, { ask: String(ask ?? '') })));
ui.define('undo', safe(({ sysId }) => app.undoDecision(sysId)));
ui.define('rebuildAll', safe(() => app.requestRebuildAll()));
ui.define('job', safe(({ sysId }) => app.jobStatus(sysId)));
ui.define('exportResults', safe(() => app.exportResults()));
ui.define('twin', safe(({ sysId, answers, copy }) => app.twin(sysId, { answers, copy })));
ui.define('handOver', safe(({ sysId }) => app.handOver(sysId)));
ui.define('publish', safe(({ sysId }) => app.publishItem(sysId)));
ui.define('accept', safe(({ sysId, id, index }, ctx) => app.acceptLoss(sysId, typeof id === 'string' && id ? id : Number(index), accountOf(ctx))));
ui.define('takeBack', safe(({ sysId, id }) => app.takeBack(sysId, String(id || ''))));
export const resolver = ui.getDefinitions();

// The cutover panel on the migration work item is seen by anyone who can open that work item, so
// it gets a resolver of its own that can only read: none of the admin page's actions are here.
const panel = new Resolver();
panel.define('cutover', safe((_, ctx) => app.cutoverPanel(ctx?.extension?.issue?.key)));
export const panelResolver = panel.getDefinitions();

// Queue consumer (@forge/events v2+): one agent run, or one live catalog import, per event;
// the data is event.body.
export async function rebuildWorker(event) {
  if (event?.body?.kind === 'import') {
    const itemQuery = event.body.itemQuery || undefined;
    try {
      await app.runImport(itemQuery);
      await reportQuietly('after import');
    } catch (e) {
      console.error(`import: ${e.name} ${e.message}`);
      await setValue('job:import', { state: 'failed', at: new Date().toISOString(), itemQuery, error: String(e.message || e).slice(0, 400), category: e.errorCategory || 'internal', retryable: !!e.isRetryable });
    }
    return;
  }
  const { sysId, next, token } = event?.body || {};
  if (!sysId) return;
  try {
    if (await app.jobToRun(sysId, token)) await app.runRebuild(sysId, token);
  } catch (e) {
    console.error(`rebuild ${sysId}: ${e.name} ${e.message}`);
    const ask = (await getValue(`job:${sysId}`))?.ask; // kept, so the page still shows what was asked
    await setValue(`job:${sysId}`, { state: 'failed', ...(ask ? { ask } : {}), at: new Date().toISOString(), error: String(e.message || e).slice(0, 400), category: e.errorCategory || 'internal', token });
  } finally {
    await app.continueLane(next, token);
  }
}

// A new request on a rebuilt request type: apply the creation-time rules.
export async function onRequestCreated(event) {
  const issue = event?.issue;
  if (!issue?.key) return;
  if (!(await app.publishesIn(issue.fields?.project?.key || issue.key.split('-')[0]))) return;
  try {
    await app.applyRulesOnCreate(issue.key);
  } catch (e) {
    console.error(`rules on ${issue.key}: ${e.message || e}`);
  }
}

// The report is a side channel: a failure to write it is logged, never a failed import or run.
async function reportQuietly(when) {
  try {
    const r = await app.writeReport();
    if (r.written) console.log(`report written ${when}: ${r.url || 'comment only'}`);
  } catch (e) {
    console.error(`report ${when}: ${e.status || ''} ${e.message}`);
  }
}

// Hourly: start agent runs a person asked for that waited for the daily cap to reset, and
// bring the migration report up to date if results changed since it was last written.
export async function startWaiting() {
  const r = await app.startWaiting();
  if (r.started) console.log(`started ${r.started} waiting agent run(s); ${r.waiting} still waiting`);
  await reportQuietly('hourly');
  try {
    const p = await app.reportPersonalData();
    if (p.reported) console.log(`personal data: reported ${p.reported} account(s), ${p.closed} closed, ${p.erased} acceptance(s) erased, ${p.tracked} tracked`);
  } catch (e) {
    console.error(`personal data report: ${e.status || ''} ${e.message}`);
  }
}

// Each step runs whatever the other does: a ServiceNow instance that is asleep must not stop
// stalled runs from resuming. The outcome is kept (resync:last) for the admin page.
export async function resync() {
  try {
    const r = await app.resync();
    console.log(`resync: ${JSON.stringify(r)}`);
    await setValue('resync:last', { ok: true, at: new Date().toISOString(), changed: r.changed?.length || 0 });
  } catch (e) {
    console.error(`resync: ${e.status || ''} ${e.message}`);
    await setValue('resync:last', { ok: false, at: new Date().toISOString(), error: String(e.message || e).slice(0, 300) });
  }
  try {
    const c = await app.recheckStale();
    if (c.checked || c.left) console.log(`checked again after an update: ${c.checked} item(s), ${c.left} left for tomorrow`);
  } catch (e) {
    console.error(`recheck: ${e.message}`);
  }
  const s = await app.resumeStalled();
  if (s.resumed) console.log(`resumed ${s.resumed} stalled agent run(s)`);
}

// ---- Rovo actions ---------------------------------------------------------------------
const LABEL = {
  same: 'behaves the same', same_on_submit: 'same once submitted (a value is computed on creation)', accepted: 'publishable, with differences a person accepted',
  same_except_flagged: 'behaves the same, but something was lost on the way and waits for a person', held_for_person: 'held: every difference is named, a person must accept them',
  differs: 'held: it behaves differently and the difference is not explained', unproven: 'held: the ServiceNow side uses code only ServiceNow can run, so only the live check can decide',
};

// Several ServiceNow items can share a name. Asked about, the first is described and the others are named
// by id; asked to change one, nothing is changed until the id says which.
const whichOne = (hit) => `${hit.sameName.length} catalog items are called "${hit.name}". Say which one by its id: ${hit.sameName.map((i) => `${i.id} (${LABEL[i.status] || i.status})`).join('; ')}.`;

const whichPart = (hit, said) => `${hit.couldBe.length} catalog items have "${said}" in their name: ${hit.couldBe.slice(0, 10).map((n) => `"${n}"`).join(', ')}${hit.couldBe.length > 10 ? ` and ${hit.couldBe.length - 10} more` : ''}. Say which one by its full name.`;

export async function rovoListItems(payload) {
  const { items, source } = await app.listItems();
  const want = payload?.status;
  const rows = items.filter((i) => !want || i.status === want);
  if (!rows.length) return items.length ? `No item has status ${want}.` : 'No catalog has been imported yet. An admin imports one on the Twinform admin page.';
  const shares = (i) => items.filter((x) => x.name.toLowerCase() === i.name.toLowerCase()).length > 1;
  return { source, items: rows.map((i) => ({ name: i.name, ...(shares(i) ? { id: i.sysId } : {}), status: i.status, meaning: LABEL[i.status] || i.status, scenarios: i.scenarios, differences: i.differences, openLosses: i.openLosses, published: i.published, ...(i.olderOnPortal ? { changedSincePublished: true } : {}) })) };
}

export async function rovoWhatIsLeft() {
  const left = await app.whatIsLeftNow();
  return left || 'No catalog has been imported yet. An admin imports one on the Twinform admin page.';
}

export async function rovoItemStatus(payload) {
  const hit = await app.findItem(payload?.item);
  if (!hit) return `No catalog item called "${payload?.item}". Ask for the list of items.`;
  if (hit.couldBe) return whichPart(hit, payload.item);
  const { item, result, published } = await app.itemDetail(hit.sysId);
  const LISTED = 8;
  return {
    item: item.name, ...(hit.sameName ? { othersWithThisName: `This is the first of ${hit.sameName.length} items with this name. ${whichOne(hit)}` } : {}), status: result.status, meaning: LABEL[result.status] || result.status, checkedBy: result.by, scenarios: result.scenarios, method: result.method,
    differences: result.diffs.slice(0, LISTED).map((d) => ({ variable: d.var, what: d.dim, scenarios: d.scenarios, inputs: d.example.scenario, servicenow: d.example.snow, jsm: d.example.jsm })),
    ...(result.diffs.length > LISTED ? { differencesNotListed: result.diffs.length - LISTED } : {}),
    ...((result.tablesShownDifferently || []).length ? { tablesShownDifferently: result.tablesShownDifferently.map((t) => ({ table: t.label, what: t.snow ? 'ServiceNow shows it and the JSM form does not' : 'ServiceNow hides it and the JSM form shows it', scenarios: t.scenarios })) } : {}),
    flagsWaitingForAPerson: result.losses.map((f) => ({ id: f.id, kind: f.kind, variables: f.variables, what: wordsOf(f), ...(f.canAccept ? {} : { cannotBeAccepted: 'Nobody can accept this one. The form has to change first: the owner decides something else for it.' }), proposal: [f.proposal, ...(f.notes || []).map((x) => x.proposal)].filter(Boolean).join(' ') || null })),
    accepted: (result.plan.flags || []).filter((f) => f.acceptedBy).map((f) => ({ kind: f.kind, what: f.detail, by: f.acceptedBy.closedAccount ? 'a person whose Atlassian account has since closed' : f.acceptedBy.accountId, at: f.acceptedBy.at })),
    afterSubmitNotRebuilt: item.afterSubmit || null,
    agentSummary: result.summary || null, published: published ? { requestTypeId: published.requestTypeId, at: published.at, ...(published.older ? { changedSincePublished: 'The form here has changed since. The portal keeps the one published then until a Jira admin publishes it again.' } : {}) } : null,
  };
}

// Starting a paid agent run and accepting a difference are decisions for the people who can open
// Twinform's admin page (Jira administrators). Anyone who can use Rovo or the MCP tools can ask
// for them, so the caller's own permission is checked first, as that user.
const adminOnly = async (what) => {
  const r = await callerIsJiraAdmin();
  return r.ok ? null : `Only a Jira administrator can ${what} (${r.reason}). An administrator can do it from Twinform's admin page: Settings, Marketplace apps, Twinform.`;
};

export async function rovoRebuildItem(payload) {
  const hit = await app.findItem(payload?.item);
  if (!hit) return `No catalog item called "${payload?.item}".`;
  if (hit.couldBe) return whichPart(hit, payload.item);
  if (hit.sameName) return whichOne(hit);
  const refused = await adminOnly('start an agent run');
  if (refused) return refused;
  try {
    const decision = String(payload?.decision || '').trim();
    const r = await app.requestRebuild(hit.sysId, decision ? { ask: decision } : {});
    if (decision) return `The agent is changing "${hit.name}" as you decided. It usually takes one to three minutes, then the form is checked against ServiceNow again; whatever differs on purpose waits for you to accept it.`;
    if (r.already) return `"${hit.name}" is already being rebuilt; nothing new was started. Ask for its status in a minute or two.`;
    return `Queued a rebuild of "${hit.name}". It usually takes one to three minutes; ask for its status after that.`;
  } catch (e) {
    return String(e.message || e);
  }
}

export async function rovoAcceptDifference(payload, context) {
  const hit = await app.findItem(payload?.item);
  if (!hit) return `No catalog item called "${payload?.item}".`;
  if (hit.couldBe) return whichPart(hit, payload.item);
  if (hit.sameName) return whichOne(hit);
  // Only an id: a number would name whatever flag sits at that place now, which moves up each
  // time one is accepted.
  const id = String(payload?.flag || '').trim();
  if (!/^f[0-9a-z]+-[0-9a-z]+$/.test(id)) return 'Give the flag\'s id as "Explain one item" lists it (for example f1x2y3z-k4m5n6). Numbers are not accepted, because they change after each acceptance.';
  const refused = await adminOnly('accept a difference');
  if (refused) return refused;
  try {
    const r = await app.acceptLoss(hit.sysId, id, accountOf(context, payload));
    return `Accepted flag ${id} on "${hit.name}" in your name. The item is now: ${LABEL[r.status] || r.status}. ${r.openLosses} flag(s) still wait for a person.`;
  } catch (e) {
    return String(e.message || e);
  }
}
