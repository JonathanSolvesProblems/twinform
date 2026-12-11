import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, {
  Box, Stack, Inline, Heading, Text, Button, LoadingButton, Lozenge, Badge, SectionMessage, DynamicTable,
  Tabs, TabList, Tab, TabPanel, Textfield, Label, Select, Spinner, Code, Strong, Link,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';
import { summaryParts } from './summary.js';
// The same sentence the cutover panel, the Rovo agent and MCP clients get (src/core/report.js has
// no imports, so it bundles into the page as is).
import { NOT_COMPARED } from '../core/report.js';

const STATUS = {
  same: ['success', 'Same'],
  same_on_submit: ['success', 'Same on submit'],
  accepted: ['success', 'Accepted by a person'],
  same_except_flagged: ['moved', 'Waits for a person'],
  held_for_person: ['moved', 'Held for a person'],
  differs: ['removed', 'Differs'],
  unproven: ['removed', 'Unproven'],
};
const PUBLISHABLE = new Set(['same', 'same_on_submit', 'accepted']);
const Status = ({ s }) => <Lozenge appearance={(STATUS[s] || ['default'])[0]} isBold>{(STATUS[s] || [null, s])[1]}</Lozenge>;
const inputs = (sc) => Object.entries(sc || {}).map(([k, v]) => `${k} = ${v === '' ? '(empty)' : v}`).join(', ') || 'the form as it opens';
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const shown = (x) =>(typeof x === 'boolean' ? (x ? 'yes' : 'no') : x === '' || x == null ? '(empty)' : String(x));
// Who checked the item, or what the agent is doing with it now.
const jobText = (i) => {
  const j = i.job;
  const mins = j?.at ? Math.max(0, Math.round((Date.now() - Date.parse(j.at)) / 60000)) : 0;
  if (j && j.state === 'running') return `Agent running (${mins} min)`;
  if (j && j.state === 'queued') return 'Agent queued';
  if (j && j.state === 'waiting') return 'Agent: after midnight UTC';
  if (j && j.state === 'failed') return 'Agent run failed';
  return i.by === 'agent' ? 'Agent' : 'Literal';
};
const DIM = { visible: 'shown', mandatory: 'required', readOnly: 'read-only', value_live: 'value while typing', value_submitted: 'value submitted', submit: 'form submits' };

async function call(name, payload) {
  const r = await invoke(name, payload);
  return r || { ok: false, error: 'No answer from the app.' };
}

// What a settings action did, in a sentence: the stored settings are not shown as data.
function savedText({ label, data }) {
  const d = data || {};
  if (label === 'Connected') return `Twinform can read ${d.instance}: ${d.activeItems} active catalog item(s).`;
  if (label === 'Saved work item') return d.workItemKey ? `${d.workItemKey} now shows the Twinform cutover panel. Open it to see what is left.` : 'No work item is followed now.';
  if (label === 'Saved') return d.projectKey ? `Rebuilt items are published to the service space ${d.projectKey}.` : 'Saved.';
  return 'Done.';
}

function Problem({ r }) {
  if (!r || r.ok) return null;
  const held = r.error && r.error.startsWith('Held back');
  return (
    <SectionMessage appearance={held ? 'warning' : 'error'} title={held ? 'Not published' : 'That did not work'}>
      <Text>{r.error}</Text>
      {r.code || r.details ? <Text>{`code ${r.code ?? ''} ${r.details ? JSON.stringify(r.details) : ''}`}</Text> : null}
      {held ? <Text>Twinform publishes an item only when every scenario behaves the same, or a person has accepted each difference by name.</Text> : null}
    </SectionMessage>
  );
}

function ItemDetail({ sysId, onBack, onChanged }) {
  const [d, setD] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState('');
  const [siteUrl, setSiteUrl] = useState('');
  useEffect(() => { view.getContext().then((c) => setSiteUrl(c?.siteUrl || '')).catch(() => {}); }, []);

  const load = useCallback(async () => {
    const r = await call('item', { sysId });
    if (r.ok) setD(r.data); else setMsg(r);
  }, [sysId]);
  useEffect(() => { load(); }, [load]);

  // While the agent runs, poll the small job record only; the item and its result (the large
  // records) are read again once, when the run ends. Storage reads are billed by the byte.
  useEffect(() => {
    if (!d?.job || !['queued', 'running'].includes(d.job.state)) return undefined;
    const t = setTimeout(async () => {
      const r = await call('job', { sysId });
      if (!r.ok) return setMsg(r);
      if (r.data && r.data.state === d.job.state) setD({ ...d, job: r.data });
      else load();
    }, 6000);
    return () => clearTimeout(t);
  }, [d, load, sysId]);

  if (!d) return msg ? <Problem r={msg} /> : <Spinner label="Loading" />;
  const { item, result, published, job } = d;
  const open = (result.losses || []);
  const act = async (name, payload, label) => {
    setBusy(label); setMsg(null);
    const r = await call(name, payload);
    setBusy('');
    setMsg(r.ok ? { ok: true, info: label } : r);
    await load(); onChanged();
  };

  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center">
        <Button appearance="subtle" onClick={onBack}>All items</Button>
        <Heading size="medium">{item.name}</Heading>
        <Status s={result.status} />
        {published ? <Lozenge appearance="inprogress">On the portal</Lozenge> : null}
        {published && published.serviceDeskId && siteUrl ? <Link href={`${siteUrl}/servicedesk/customer/portal/${published.serviceDeskId}/create/${published.requestTypeId}`} openNewTab>Open it on the portal</Link> : null}
      </Inline>
      <Text>{count(item.variables, 'variable')}, {count(item.policies, 'UI policy', 'UI policies')}, {count(item.scripts, 'client script')}. Checked over <Strong>{result.scenarios}</Strong> requester {result.scenarios === 1 ? 'scenario' : 'scenarios'} ({result.method === 'exhaustive' ? 'every combination' : 'all pairs'}), by {result.by === 'agent' ? 'the Twinform agent' : 'the literal translation'}.</Text>
      {item.prices ? <Text><Strong>Prices:</Strong> {[item.prices.line ? `the form opens with "${item.prices.line}"` : '', item.prices.pricedChoices ? `${count(item.prices.pricedChoices, 'choice')} ${item.prices.pricedChoices === 1 ? 'shows its' : 'show their'} price as in ServiceNow` : ''].filter(Boolean).join(', and ')}. Jira Service Management adds no order total and keeps no price on the request.</Text> : null}

      {job && ['queued', 'running'].includes(job.state) ? <SectionMessage appearance="information" title="The agent is working on this item"><Text>It is {job.state}. This page refreshes on its own.</Text></SectionMessage> : null}
      {job && job.state === 'failed' ? <SectionMessage appearance="error" title="The last agent run failed"><Text>{job.error}</Text></SectionMessage> : null}
      {result.summary ? (
        <SectionMessage appearance="discovery" title="What the agent says">
          <Stack space="space.100">
            {summaryParts(result.summary).map((para, i) => <Text key={i}>{para.map((s, k) => (s.bold ? <Strong key={k}>{s.text}</Strong> : s.text))}</Text>)}
          </Stack>
        </SectionMessage>
      ) : null}
      <Problem r={msg} />
      {msg && msg.ok && msg.info === 'Published' ? <SectionMessage appearance="success" title="Published"><Text>The request type and its form are live on the portal.</Text></SectionMessage> : null}
      {published ? (
        <SectionMessage appearance="warning" title="One step Twinform cannot do: hide the Summary">
          <Text>Jira asks every requester for a Summary, which this ServiceNow item never asked for, and the JSM REST API has no way to hide a request type's field. Until a person hides it, the portal form starts with a Summary box. In the request type's settings, open Summary, tick <Strong>Use preset value and hide from portal</Strong> and type a default text (the item's name will do; Jira does not save it empty).</Text>
          {published.projectKey && published.requestTypeId && siteUrl ? <Link href={`${siteUrl}/jira/servicedesk/projects/${published.projectKey}/settings/request-types/request-type/${published.requestTypeId}/request-form`} openNewTab>Open the request type's settings</Link> : null}
        </SectionMessage>
      ) : null}

      <Inline space="space.100">
        <LoadingButton appearance="primary" isLoading={busy === 'Rebuild'} isDisabled={!!job && ['queued', 'running'].includes(job.state)} onClick={() => act('rebuild', { sysId }, 'Rebuild')}>Rebuild with the agent</LoadingButton>
        <LoadingButton appearance={PUBLISHABLE.has(result.status) ? 'primary' : 'default'} isLoading={busy === 'Published'} onClick={() => act('publish', { sysId }, 'Published')}>Publish to the portal</LoadingButton>
      </Inline>

      <Heading size="small">Differences a requester would notice ({result.diffs.length})</Heading>
      {result.diffs.length ? (
        <DynamicTable
          head={{ cells: [{ key: 'v', content: 'Question' }, { key: 'd', content: 'What differs' }, { key: 'i', content: 'When the requester enters' }, { key: 's', content: 'ServiceNow' }, { key: 'j', content: 'JSM' }, { key: 'n', content: 'Scenarios' }] }}
          rows={result.diffs.slice(0, 25).map((x, i) => ({ key: `d${i}`, cells: [
            { key: 'v', content: <Code>{x.var}</Code> }, { key: 'd', content: DIM[x.dim] || x.dim }, { key: 'i', content: inputs(x.example.scenario) },
            { key: 's', content: shown(x.example.snow) }, { key: 'j', content: shown(x.example.jsm) }, { key: 'n', content: <Badge>{x.scenarios}</Badge> },
          ] }))}
        />
      ) : <Text>None. Every scenario shows, requires and submits the same.</Text>}

      <Heading size="small">Waiting for a person ({open.length})</Heading>
      {open.length ? (
        <DynamicTable
          head={{ cells: [{ key: 'k', content: 'Kind' }, { key: 'w', content: 'What changes' }, { key: 'p', content: 'Proposal' }, { key: 'a', content: '' }] }}
          rows={open.map((f, i) => ({ key: `f${i}`, cells: [
            { key: 'k', content: <Lozenge>{f.kind.replace(/_/g, ' ')}</Lozenge> }, { key: 'w', content: [f.detail, ...(f.notes || []).map((n) => n.detail)].join(' ') },
            { key: 'p', content: [f.proposal, ...(f.notes || []).map((n) => n.proposal)].filter(Boolean).join(' ') },
            { key: 'a', content: <LoadingButton isLoading={busy === `Accept ${i}`} onClick={() => act('accept', { sysId, id: f.id, index: i }, `Accept ${i}`)}>Accept in my name</LoadingButton> },
          ] }))}
        />
      ) : <Text>Nothing.</Text>}
      {result.unexplained && result.unexplained.length ? <SectionMessage appearance="warning" title="Not explained yet"><Text>{result.unexplained.join('; ')}</Text></SectionMessage> : null}

      {(result.decisions || []).length ? (
        <Stack space="space.100">
          <Heading size="small">What the agent decided ({result.decisions.length})</Heading>
          <DynamicTable
            head={{ cells: [{ key: 't', content: 'Tool' }, { key: 'v', content: 'Questions' }, { key: 'r', content: 'Why' }] }}
            rows={result.decisions.map((x, i) => ({ key: `x${i}`, cells: [
              { key: 't', content: <Code>{x.tool}</Code> }, { key: 'v', content: (x.variables || []).join(', ') }, { key: 'r', content: x.reason || x.flag || x.rule || '' },
            ] }))}
          />
        </Stack>
      ) : null}
    </Stack>
  );
}

function Catalog({ state, onOpen, refresh }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const items = state.catalog.items || [];
  const counts = items.reduce((a, i) => ({ ...a, [i.status]: (a[i.status] || 0) + 1 }), {});
  const ready = items.filter((i) => PUBLISHABLE.has(i.status)).length;
  const importSample = async () => { setBusy(true); const r = await call('import', { source: 'sample' }); setBusy(false); setMsg(r.ok ? null : r); refresh(); };
  // A run waiting for the cap to reset can also be started by hand once the day has room.
  const room = state.usage.room > 0;
  const resets = state.usage.limitedBy === 'month' ? 'on the first of next month (UTC)' : 'after midnight UTC';
  const asked = (i) => ['queued', 'running'].includes(i.job?.state) || (i.job?.state === 'waiting' && !room);
  const waitingCount = items.filter((i) => !PUBLISHABLE.has(i.status) && i.by !== 'agent' && !asked(i)).length;
  const tomorrow = items.filter((i) => i.job?.state === 'waiting').length;
  const [queuedMsg, setQueuedMsg] = useState(null);
  const rebuildAll = async () => { setBusy(true); const r = await call('rebuildAll'); setBusy(false); setMsg(r.ok ? null : r); setQueuedMsg(r.ok ? r.data : null); refresh(); };
  const active = state.activeJobs || 0;
  // While agent runs are queued or running, the table refreshes on its own, every 30 seconds
  // for at most 20 minutes after the page was opened, so a tab left open does not read the
  // whole catalog all day (storage reads are billed by the byte). Refresh starts it again.
  const [since, setSince] = useState(Date.now());
  const following = active && Date.now() - since < 20 * 60 * 1000;
  useEffect(() => {
    if (!following) return undefined;
    const t = setTimeout(refresh, 30000);
    return () => clearTimeout(t);
  }, [state, following]);
  const tokens = state.usage.tokens || { input: 0, output: 0 };
  const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

  if (!items.length) {
    return (
      <Stack space="space.200">
        <Text>No catalog yet. Connect a ServiceNow instance on the Settings tab, or try Twinform on a sample catalog of seven IT and facilities requests.</Text>
        <Inline><LoadingButton appearance="primary" isLoading={busy} onClick={importSample}>Load the sample catalog</LoadingButton></Inline>
        <Problem r={msg} />
      </Stack>
    );
  }
  return (
    <Stack space="space.200">
      <Inline space="space.200" alignBlock="center">
        <Text><Strong>{ready} of {items.length}</Strong> items can go on the portal now.</Text>
        {Object.entries(counts).map(([s, n]) => <Inline key={s} space="space.050"><Status s={s} /><Badge>{n}</Badge></Inline>)}
      </Inline>
      <Text size="small">{NOT_COMPARED}</Text>
      <Text>{`Source: ${state.catalog.source?.instance || 'the bundled sample catalog'}. Agent runs on this site: ${state.usage.runs} of ${state.usage.cap} today, ${state.usage.month} of ${state.usage.monthCap} this month (Forge LLM, today ${k(tokens.input)} tokens read, ${k(tokens.output)} written).`}</Text>
      {state.resync && !state.resync.ok && state.catalog.kind === 'servicenow' ? (
        <SectionMessage appearance="warning" title="The nightly check against ServiceNow did not run">
          <Text>{`On ${state.resync.at.slice(0, 10)} Twinform could not read the catalog again: ${String(state.resync.error).replace(/\.?\s*$/, '.')} Until it can, a form changed in ServiceNow is not picked up. Check the connection on the Settings tab.`}</Text>
        </SectionMessage>
      ) : null}
      {waitingCount || active || tomorrow ? (
        <Inline space="space.100" alignBlock="center">
          {waitingCount ? <LoadingButton appearance="primary" isLoading={busy} onClick={rebuildAll}>{`Let the agent work on the ${waitingCount} item(s) it has not seen that cannot go on the portal yet`}</LoadingButton> : null}
          {active && following ? <Text>{`${active} agent run(s) queued or running; this table refreshes every 30 seconds.`}</Text> : null}
          {active && !following ? <Button onClick={() => { setSince(Date.now()); refresh(); }}>{`${active} agent run(s) queued or running. Refresh`}</Button> : null}
          {tomorrow && !room ? <Text>{`${tomorrow} more start on their own ${resets}, when this site's limit of ${state.usage.limitedBy === 'month' ? `${state.usage.monthCap} runs a month` : `${state.usage.cap} runs a day`} resets.`}</Text> : null}
        </Inline>
      ) : null}
      {queuedMsg ? <SectionMessage appearance="information" title={queuedMsg.queued ? `Queued ${queuedMsg.queued} agent run(s), ${queuedMsg.lanes} at a time` : 'No agent run can start today'}><Text>{queuedMsg.requeued ? `${queuedMsg.requeued} of them had been queued before and never started; they are not counted twice. ` : ''}{queuedMsg.waitingForTomorrow ? (queuedMsg.limitedBy === 'month' ? `${queuedMsg.waitingForTomorrow} more start on their own on the first of next month (UTC): this site's limit is ${queuedMsg.monthCap} runs a month. ` : `${queuedMsg.waitingForTomorrow} more start on their own after midnight UTC: this site's limit is ${queuedMsg.cap} runs a day. `) : ''}{queuedMsg.alreadyRunning ? `${queuedMsg.alreadyRunning} were already queued or running.` : ''}</Text></SectionMessage> : null}
      <Problem r={msg} />
      <DynamicTable
        head={{ cells: [{ key: 'n', content: 'Catalog item' }, { key: 's', content: 'Status' }, { key: 'c', content: 'Scenarios' }, { key: 'd', content: 'Differences' }, { key: 'l', content: 'Waiting for a person' }, { key: 'b', content: 'Checked by' }, { key: 'p', content: 'Portal' }] }}
        rows={items.map((i) => ({ key: i.sysId, cells: [
          { key: 'n', content: <Button appearance="link" onClick={() => onOpen(i.sysId)}>{i.name}</Button> },
          { key: 's', content: <Status s={i.status} /> }, { key: 'c', content: i.scenarios }, { key: 'd', content: i.differences },
          { key: 'l', content: i.openLosses }, { key: 'b', content: jobText(i) }, { key: 'p', content: i.published ? 'Published' : '' },
        ] }))}
      />
      {state.catalog.kind === 'servicenow' ? null : <Inline><LoadingButton isLoading={busy} onClick={importSample}>Reload the sample catalog</LoadingButton></Inline>}
    </Stack>
  );
}

function Settings({ state, refresh }) {
  const [desks, setDesks] = useState([]);
  const [conn, setConn] = useState({ instance: '', user: '', password: '' });
  const [query, setQuery] = useState('active=true');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState('');
  const [importJob, setImportJob] = useState(null);
  const [exported, setExported] = useState(null);
  const followImport = useCallback(async () => { const r = await call('job', { sysId: 'import' }); if (r.ok) setImportJob(r.data); }, []);
  const [desksErr, setDesksErr] = useState(null);
  const [workItem, setWorkItem] = useState(state.settings.workItemKey || '');
  useEffect(() => {
    call('serviceDesks').then((r) => (r.ok ? setDesks(r.data) : setDesksErr(r)));
    followImport();
  }, [followImport]);
  // A live import runs in the background; poll until it is done, then refresh the catalog.
  useEffect(() => {
    if (!importJob) return undefined;
    if (!['queued', 'running'].includes(importJob.state)) { if (importJob.state === 'done') refresh(); return undefined; }
    const t = setTimeout(followImport, 3000);
    return () => clearTimeout(t);
  }, [importJob, followImport]);
  const run = async (label, name, payload) => { setBusy(label); const r = await call(name, payload); setBusy(''); setMsg(r.ok ? { ok: true, label, data: r.data } : r); refresh(); };
  const startImport = async () => { setBusy('Imported'); const r = await call('import', { source: 'servicenow', itemQuery: query }); setBusy(''); setMsg(r.ok ? null : r); followImport(); };
  const options = desks.map((d) => ({ label: `${d.projectName} (${d.projectKey})`, value: d.projectKey }));
  const counts = importJob?.counts ? Object.entries(importJob.counts).map(([s, n]) => `${n} ${(STATUS[s] || [null, s])[1].toLowerCase()}`).join(', ') : '';

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading size="small">Where rebuilt items are published</Heading>
        <Label labelFor="project">Service space</Label>
        <Select inputId="project" options={options} value={options.find((o) => o.value === state.settings.projectKey) || null} onChange={(o) => run('Saved', 'saveSettings', { projectKey: o.value })} />
        {desksErr ? <Problem r={desksErr} /> : null}
        {!desksErr && !desks.length ? <Text>No service space is visible to Twinform on this site yet. Create one (Spaces, Create space, Service management), then come back to this tab.</Text> : null}
      </Stack>
      <Stack space="space.100">
        <Heading size="small">Where the migration is followed</Heading>
        <Text>The work item that asked for the migration gets a Twinform cutover panel: what can go on the portal now, the decisions waiting for a person, and what nobody has explained yet, read whenever it is opened. Twinform also comments on it each time results change.</Text>
        <Label labelFor="wi">Work item that asked for the migration (key, e.g. ITS-12)</Label>
        <Textfield id="wi" value={workItem} onChange={(e) => setWorkItem(e.target.value)} />
        <Inline space="space.100">
          <LoadingButton isLoading={busy === 'Saved work item'} onClick={() => run('Saved work item', 'saveSettings', { workItemKey: workItem })}>Save the work item</LoadingButton>
          <LoadingButton isLoading={busy === 'Report written'} onClick={() => run('Report written', 'writeReport', {})}>Comment on it now</LoadingButton>
        </Inline>
      </Stack>
      <Stack space="space.100">
        <Heading size="small">ServiceNow instance (read-only)</Heading>
        <Text>Twinform reads the catalog tables through the Table API and never writes to ServiceNow. The password is kept in Forge secret storage.</Text>
        <Label labelFor="inst">Instance</Label>
        <Textfield id="inst" placeholder="dev12345.service-now.com" value={conn.instance} onChange={(e) => setConn({ ...conn, instance: e.target.value })} />
        <Label labelFor="user">User</Label>
        <Textfield id="user" value={conn.user} onChange={(e) => setConn({ ...conn, user: e.target.value })} />
        <Label labelFor="pw">Password</Label>
        <Textfield id="pw" type="password" value={conn.password} onChange={(e) => setConn({ ...conn, password: e.target.value })} />
        <Inline><LoadingButton isLoading={busy === 'Connected'} onClick={() => run('Connected', 'connect', conn)}>Connect and test</LoadingButton></Inline>
        <Label labelFor="q">Items to import (encoded query on sc_cat_item)</Label>
        <Textfield id="q" value={query} onChange={(e) => setQuery(e.target.value)} />
        <Inline><LoadingButton appearance="primary" isLoading={busy === 'Imported' || ['queued', 'running'].includes(importJob?.state)} onClick={startImport}>Import from ServiceNow</LoadingButton></Inline>
        {importJob && ['queued', 'running'].includes(importJob.state) ? <SectionMessage appearance="information" title="Reading the catalog from ServiceNow"><Text>{`The import is ${importJob.state}. This page follows it.`}</Text></SectionMessage> : null}
        {importJob?.state === 'done' ? <SectionMessage appearance="success" title={`Imported ${importJob.items} item(s) with variables, of ${importJob.read} read`}><Text>{`${counts}. ${importJob.keptAgentWork ? `${importJob.keptAgentWork} item(s) the agent had rebuilt are unchanged in ServiceNow and kept its work, checked again. ` : ''}${(importJob.agentWorkToRedo || []).length ? `${importJob.agentWorkToRedo.length} more go back to the agent, because Twinform changed since in a way that touches them (${importJob.agentWorkToRedo.map((x) => `${x.name}: ${x.why}`).join('; ')}). ` : ''}Query: ${importJob.itemQuery}. Took ${Math.round((importJob.ms || 0) / 1000)} s.`}</Text></SectionMessage> : null}
        {importJob?.state === 'failed' ? <SectionMessage appearance="error" title="The import did not finish"><Text>{importJob.error}</Text></SectionMessage> : null}
      </Stack>
      <Problem r={msg} />
      {msg && msg.ok && msg.label === 'Report written' ? <SectionMessage appearance="success" title={msg.data?.written ? 'Comment written' : msg.data?.skipped ? 'Nothing written' : 'Nothing changed since the last comment'}><Text>{msg.data?.skipped || (msg.data?.url ? <Link href={msg.data.url} openNewTab>Open the work item</Link> : 'Open the work item to see its cutover panel.')}</Text></SectionMessage> : null}
      {msg && msg.ok && msg.label !== 'Report written' ? <SectionMessage appearance="success" title={msg.label}><Text>{savedText(msg)}</Text></SectionMessage> : null}
      <Stack space="space.100">
        <Heading size="small">Results</Heading>
        <Text>Every item's last parity result as stored here, by ServiceNow sys_id, for anyone who wants to check the numbers.</Text>
        <Inline><LoadingButton isLoading={busy === 'Exported'} onClick={async () => { setBusy('Exported'); const r = await call('exportResults'); setBusy(''); setExported(r.ok ? JSON.stringify(r.data) : null); if (!r.ok) setMsg(r); }}>Show the results as JSON</LoadingButton></Inline>
        {exported ? <Code>{exported}</Code> : null}
      </Stack>
    </Stack>
  );
}

function App() {
  const [state, setState] = useState(null);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState(null);
  const refresh = useCallback(async () => {
    const r = await call('state');
    if (r.ok) setState(r.data); else setErr(r);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  // The report links back to this site; the backend has no other way to learn its address.
  useEffect(() => {
    if (!state) return;
    view.getContext().then((c) => { if (c?.siteUrl && c.siteUrl !== state.settings.siteUrl) call('saveSettings', { siteUrl: c.siteUrl }); });
  }, [state?.settings?.siteUrl]);
  if (!state) return err ? <Problem r={err} /> : <Spinner label="Loading" />;
  return (
    <Box padding="space.200">
      <Stack space="space.200">
        <Heading size="large">Twinform</Heading>
        <Text>Rebuilds each ServiceNow catalog item as a Jira Service Management request type, then plays the same requester through both forms and shows every difference.</Text>
        <Tabs id="twinform-tabs">
          <TabList>
            <Tab>Catalog</Tab>
            <Tab>Settings</Tab>
          </TabList>
          <TabPanel>
            <Box paddingBlock="space.200">
              {open ? <ItemDetail sysId={open} onBack={() => setOpen(null)} onChanged={refresh} /> : <Catalog state={state} onOpen={setOpen} refresh={refresh} />}
            </Box>
          </TabPanel>
          <TabPanel>
            <Box paddingBlock="space.200"><Settings state={state} refresh={refresh} /></Box>
          </TabPanel>
        </Tabs>
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
