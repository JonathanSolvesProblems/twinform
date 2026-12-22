import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, {
  Box, Stack, Inline, Heading, Text, LoadingButton, SectionMessage,
  Tabs, TabList, Tab, TabPanel, Textfield, Label, Spinner, Code, Link,
} from '@forge/react';
import { view } from '@forge/bridge';
import { STATUS, call, Problem, SpacePicker } from './common.jsx';
import { Catalog } from './catalog.jsx';
import { ItemDetail } from './item.jsx';

// What a settings action did, in a sentence: the stored settings are not shown as data.
function savedText({ label, data }) {
  const d = data || {};
  if (label === 'Connected') return `Twinform can read ${d.instance}: ${d.activeItems} active catalog item(s).`;
  if (label === 'Saved work item') return d.workItemKey ? `${d.workItemKey} now shows the Twinform cutover panel. Open it to see what is left.` : 'No work item is followed now.';
  if (label === 'Saved') return d.projectKey ? `Rebuilt items are published to the service space ${d.projectKey}.` : 'Saved.';
  return 'Done.';
}

function Settings({ state, refresh }) {
  const [conn, setConn] = useState({ instance: '', user: '', password: '' });
  const [query, setQuery] = useState('active=true');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState('');
  const [importJob, setImportJob] = useState(null);
  const [exported, setExported] = useState(null);
  const followImport = useCallback(async () => { const r = await call('job', { sysId: 'import' }); if (r.ok) setImportJob(r.data); else setImportJob((j) => (j ? { ...j } : j)); }, []);
  const [workItem, setWorkItem] = useState(state.settings.workItemKey || '');
  useEffect(() => { followImport(); }, [followImport]);
  // A live import runs in the background; poll until it is done, then refresh the catalog.
  useEffect(() => {
    if (!importJob) return undefined;
    if (!['queued', 'running'].includes(importJob.state)) { if (importJob.state === 'done') refresh(); return undefined; }
    const t = setTimeout(followImport, 3000);
    return () => clearTimeout(t);
  }, [importJob, followImport]);
  const run = async (label, name, payload) => { setBusy(label); const r = await call(name, payload); setBusy(''); setMsg(r.ok ? { ok: true, label, data: r.data } : r); refresh(); };
  const startImport = async () => { setBusy('Imported'); const r = await call('import', { source: 'servicenow', itemQuery: query }); setBusy(''); setMsg(r.ok ? null : r); followImport(); };
  // Two statuses can share one label ("Waits for a person"), so they are counted by label.
  const byLabel = Object.entries(importJob?.counts || {}).reduce((a, [s, n]) => { const l = (STATUS[s] || [null, s])[1].toLowerCase(); return { ...a, [l]: (a[l] || 0) + n }; }, {});
  const counts = Object.entries(byLabel).map(([l, n]) => `${n} ${l}`).join(', ');

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading size="small">Where rebuilt items are published</Heading>
        <SpacePicker value={state.settings.projectKey} onSaved={(projectKey) => { setMsg({ ok: true, label: 'Saved', data: { projectKey } }); refresh(); }} />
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
        {importJob?.state === 'done' ? <SectionMessage appearance="success" title={`Imported ${importJob.items} item(s) with variables, of ${importJob.read} read`}><Text>{`${counts}. ${importJob.keptAgentWork ? `${importJob.keptAgentWork} item(s) the agent had rebuilt are unchanged in ServiceNow and kept its work, checked again. ` : ''}${(importJob.agentWorkToRedo || []).length ? `${importJob.agentWorkToRedo.length} more go back to the agent, because Twinform changed since in a way that touches them (${importJob.agentWorkToRedo.map((x) => `${x.name}: ${x.why}`).join('; ')}). ` : ''}${importJob.truncated ? `ServiceNow has more items than the ${importJob.truncated} one import reads: only the first ${importJob.truncated} by name were read. Narrow the query to read others. ` : ''}Query: ${importJob.itemQuery}. Took ${Math.round((importJob.ms || 0) / 1000)} s.`}</Text></SectionMessage> : null}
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
  // Kept here, so coming back from an item finds the list as it was left.
  const [listView, setListView] = useState({ filter: 'all', search: '' });
  const [batch, setBatch] = useState(null); // publishing every ready form goes on while an item is open
  const refresh = useCallback(async () => {
    const r = await call('state');
    // A new object on a failure too, so the page's own refresh keeps going (catalog.jsx).
    if (r.ok) { setState(r.data); setErr(null); } else { setErr(r); setState((s) => s && { ...s }); }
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
        <Text>Rebuilds each ServiceNow catalog item as a Jira Service Management request type, then plays the same requester through both forms and shows every difference.</Text>
        <Tabs id="twinform-tabs">
          <TabList>
            <Tab>Catalog</Tab>
            <Tab>Settings</Tab>
          </TabList>
          <TabPanel>
            <Box paddingBlock="space.200">
              {open ? <ItemDetail sysId={open} state={state} onBack={() => setOpen(null)} onChanged={refresh} publishing={!!batch && !batch.over} /> : <Catalog state={state} onOpen={setOpen} refresh={refresh} view={listView} setView={setListView} batch={batch} setBatch={setBatch} />}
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
