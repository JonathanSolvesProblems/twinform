// The catalog: how far the cutover is, the next thing to do, and every item.
import React, { useEffect, useState } from 'react';
import {
  Box, Stack, Inline, Heading, Text, Button, ButtonGroup, LoadingButton, SectionMessage, DynamicTable, Textfield, Strong, ProgressBar,
  Modal, ModalTransition, ModalHeader, ModalTitle, ModalBody, ModalFooter, Link,
} from '@forge/react';
import { view as bridgeView } from '@forge/bridge';
// The same sentence the cutover panel, the Rovo agent and MCP clients get (src/core/report.js has
// no imports, so it bundles into the page as is).
import { NOT_COMPARED } from '../core/report.js';
import { PUBLISHABLE, groupOf, Status, count, call, Problem, SpacePicker, portalGroupsPath } from './common.jsx';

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
const FILTERS = [['all', 'All'], ['ready', 'Ready'], ['waits', 'Waits for a person'], ['open', 'Not explained yet'], ['portal', 'Published']];
const RANK = { open: 0, waits: 1, ready: 2 };
const k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const CARD = { padding: 'space.200', borderRadius: 'border.radius', borderWidth: 'border.width', borderStyle: 'solid', borderColor: 'color.border', backgroundColor: 'elevation.surface.raised' };

// Every form that can go on the portal, published one after the other behind one confirmation.
// Each goes through the same gate as a single publish, so an item that changed meanwhile is refused.
// run: how far it is, kept by the page (index.jsx), so opening an item meanwhile does not hide it.
function PublishReady({ ready, projectKey, refresh, run, setRun }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState('');
  const space = projectKey || picked; // always the space the settings name now
  const publish = async () => {
    setOpen(false);
    const failed = [];
    for (let n = 0; n < ready.length; n++) {
      setRun({ done: n, total: ready.length, failed, now: ready[n].name });
      const r = await call('publish', { sysId: ready[n].sysId });
      if (!r.ok) failed.push(`${ready[n].name}: ${r.error}`);
    }
    setRun({ done: ready.length, total: ready.length, failed, over: true });
    refresh();
  };
  if (run && !run.over) {
    return (
      <Box xcss={{ width: '320px' }}>
        <Stack space="space.050">
          <Text>{`Publishing ${run.done + 1} of ${run.total}: ${run.now}`}</Text>
          <ProgressBar value={run.done / run.total} ariaLabel="Publishing" />
        </Stack>
      </Box>
    );
  }
  return (
    <Stack space="space.100">
      {ready.length ? <Button appearance="primary" onClick={() => setOpen(true)}>{`Publish ${count(ready.length, 'ready form')}`}</Button> : null}
      {run ? <Text>{`${count(run.total - run.failed.length, 'form')} published.${run.failed.length ? ` Not published: ${run.failed.join('; ')}` : ''}`}</Text> : null}
      <ModalTransition>
        {open ? (
          <Modal onClose={() => setOpen(false)}>
            <ModalHeader><ModalTitle>{`Publish ${count(ready.length, 'form')} to the portal?`}</ModalTitle></ModalHeader>
            <ModalBody>
              <Stack space="space.150">
                <Text>{`Each becomes a request type your customers can use${space ? ` in ${space}` : ''}: ${ready.slice(0, 8).map((i) => i.name).join(', ')}${ready.length > 8 ? ` and ${ready.length - 8} more` : ''}.`}</Text>
                {space ? null : <SpacePicker onSaved={setPicked} id="publish-space" />}
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setOpen(false)}>Cancel</Button>
              <Button appearance="primary" isDisabled={!space} onClick={publish}>Publish</Button>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
}

export function Catalog({ state, onOpen, refresh, view, setView, batch, setBatch }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const items = state.catalog.items || [];
  const importSample = async () => { setBusy(true); const r = await call('import', { source: 'sample' }); setBusy(false); setMsg(r.ok ? null : r); refresh(); };
  // A run waiting for the cap to reset can also be started by hand once the day has room.
  const room = state.usage.room > 0;
  const monthly = state.usage.limitedBy === 'month';
  const resets = monthly ? 'on the first of next month (UTC)' : 'after midnight UTC';
  const asked = (i) => ['queued', 'running'].includes(i.job?.state) || (i.job?.state === 'waiting' && !room);
  const unseen = items.filter((i) => !PUBLISHABLE.has(i.status) && i.by !== 'agent' && !asked(i)).length;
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
  // Which published forms are in no portal group yet: asked of Jira, where a person changes it.
  const [siteUrl, setSiteUrl] = useState('');
  const [unlisted, setUnlisted] = useState(new Set());
  const publishedCount = items.filter((i) => i.published).length;
  useEffect(() => { bridgeView.getContext().then((c) => setSiteUrl(c?.siteUrl || '')).catch(() => {}); }, []);
  useEffect(() => { if (publishedCount) call('notListed').then((r) => { if (r.ok) setUnlisted(new Set(r.data)); }); }, [publishedCount]);

  if (!items.length) {
    return (
      <Stack space="space.200">
        <Text>No catalog yet. Connect a ServiceNow instance on the Settings tab, or try Twinform on a sample catalog of seven IT and facilities requests.</Text>
        <Inline><LoadingButton appearance="primary" isLoading={busy} onClick={importSample}>Load the sample catalog</LoadingButton></Inline>
        <Problem r={msg} />
      </Stack>
    );
  }

  const by = { all: items.length, ready: 0, waits: 0, open: 0, portal: items.filter((i) => i.published).length };
  for (const i of items) by[groupOf(i.status)]++;
  const toPublish = items.filter((i) => PUBLISHABLE.has(i.status) && (!i.published || i.olderOnPortal));
  const older = items.filter((i) => i.olderOnPortal);
  const search = view.search.trim().toLowerCase();
  const shown = items.filter((i) => (view.filter === 'all' || (view.filter === 'portal' ? i.published : groupOf(i.status) === view.filter)) && (!search || i.name.toLowerCase().includes(search)));

  return (
    <Stack space="space.200">
      <Box xcss={CARD}>
        <Stack space="space.150">
          <Inline space="space.200" alignBlock="center" spread="space-between" shouldWrap>
            <Heading size="medium">{`${by.ready} of ${items.length} forms can go on the portal now`}</Heading>
            <Inline space="space.100" alignBlock="center">
              {unseen ? <LoadingButton appearance={room ? 'primary' : 'default'} isLoading={busy} onClick={rebuildAll}>{`Rebuild ${count(unseen, 'item')} with the agent`}</LoadingButton> : null}
              <PublishReady ready={toPublish} projectKey={state.settings.projectKey} refresh={refresh} run={batch} setRun={setBatch} />
            </Inline>
          </Inline>
          <ProgressBar value={by.ready / items.length} appearance={by.ready === items.length ? 'success' : 'default'} ariaLabel={`${by.ready} of ${items.length} ready`} />
          <Text>{[by.waits ? `${count(by.waits, 'form waits', 'forms wait')} for a person to decide.` : '', by.open ? `${count(by.open, 'form still differs', 'forms still differ')} or could not be proven the same.` : '', by.portal ? `${by.portal} published.` : ''].filter(Boolean).join(' ') || 'Nothing is left to decide.'}</Text>
          {unlisted.size && siteUrl && state.settings.projectKey ? <Text>{`${unlisted.size} published ${unlisted.size === 1 ? 'form is' : 'forms are'} in no portal group yet, so customers reach ${unlisted.size === 1 ? 'it' : 'them'} only by link. A person adds ${unlisted.size === 1 ? 'it' : 'them'}: Jira gives apps no way to. `}<Link href={`${siteUrl}${portalGroupsPath(state.settings.projectKey)}`} openNewTab>Open the portal groups</Link></Text> : null}
          {older.length ? <Text>{`${count(older.length, 'published form has', 'published forms have')} changed since: ${older.slice(0, 5).map((i) => i.name).join(', ')}${older.length > 5 ? ' and others' : ''}. The portal keeps the old ${older.length === 1 ? 'one' : 'ones'} until published again.`}</Text> : null}
          {active && following ? <Text>{`${count(active, 'agent run')} queued or running. This page refreshes every 30 seconds.`}</Text> : null}
          {active && !following ? <Inline><Button onClick={() => { setSince(Date.now()); refresh(); }}>{`${count(active, 'agent run')} queued or running. Refresh`}</Button></Inline> : null}
          {tomorrow && !room ? <Text>{`${tomorrow} more start on their own ${resets}, when this site's limit of ${monthly ? `${state.usage.monthCap} runs a month` : `${state.usage.cap} runs a day`} resets.`}</Text> : null}
        </Stack>
      </Box>

      {state.resync && !state.resync.ok && state.catalog.kind === 'servicenow' ? (
        <SectionMessage appearance="warning" title="The nightly check against ServiceNow did not run">
          <Text>{`On ${state.resync.at.slice(0, 10)} Twinform could not read the catalog again: ${String(state.resync.error).replace(/\.?\s*$/, '.')} Until it can, a form changed in ServiceNow is not picked up. Check the connection on the Settings tab.`}</Text>
        </SectionMessage>
      ) : null}
      {queuedMsg ? <SectionMessage appearance="information" title={queuedMsg.queued ? `Queued ${count(queuedMsg.queued, 'agent run')}, ${queuedMsg.lanes} at a time` : 'No agent run can start today'}><Text>{queuedMsg.requeued ? `${queuedMsg.requeued} of them had been queued before and never started; they are not counted twice. ` : ''}{queuedMsg.waitingForTomorrow ? (queuedMsg.limitedBy === 'month' ? `${queuedMsg.waitingForTomorrow} more start on their own on the first of next month (UTC): this site's limit is ${queuedMsg.monthCap} runs a month. ` : `${queuedMsg.waitingForTomorrow} more start on their own after midnight UTC: this site's limit is ${queuedMsg.cap} runs a day. `) : ''}{queuedMsg.alreadyRunning ? `${queuedMsg.alreadyRunning} were already queued or running.` : ''}</Text></SectionMessage> : null}
      <Problem r={msg} />

      <Inline space="space.200" alignBlock="center" spread="space-between" shouldWrap rowSpace="space.100">
        <ButtonGroup label="Show">
          {FILTERS.filter(([key]) => key === 'all' || by[key]).map(([key, label]) => <Button key={key} isSelected={view.filter === key} onClick={() => setView({ ...view, filter: key })}>{`${label} ${by[key]}`}</Button>)}
        </ButtonGroup>
        <Box xcss={{ width: '260px' }}><Textfield aria-label="Find an item" placeholder="Find an item" value={view.search} onChange={(e) => setView({ ...view, search: e.target.value })} /></Box>
      </Inline>
      {/* A cell's key is what its column sorts by; the fractions keep the keys of one row apart. */}
      <DynamicTable
        rowsPerPage={25}
        emptyView={<Text>No item matches.</Text>}
        head={{ cells: [{ key: 'n', content: 'Catalog item', isSortable: true, width: 28 }, { key: 's', content: 'Status', isSortable: true, width: 18 }, { key: 'd', content: 'Differ', isSortable: true, width: 10 }, { key: 'l', content: 'To decide', isSortable: true, width: 10 }, { key: 'c', content: 'Scenarios', isSortable: true, width: 13 }, { key: 'b', content: 'Checked by', isSortable: true, width: 12 }, { key: 'p', content: 'Portal', isSortable: true, width: 9 }] }}
        rows={shown.map((i) => ({ key: i.sysId, cells: [
          { key: i.name.toLowerCase(), content: <Button appearance="link" spacing="none" onClick={() => onOpen(i.sysId)}>{i.name}</Button> },
          { key: RANK[groupOf(i.status)] + 0.1, content: <Status s={i.status} /> },
          { key: i.differences + 0.2, content: String(i.differences) }, { key: i.openLosses + 0.3, content: String(i.openLosses) }, { key: i.scenarios + 0.4, content: String(i.scenarios) },
          { key: `by ${jobText(i)}`, content: jobText(i) }, { key: i.published ? 1.5 : 0.5, content: i.published ? (i.olderOnPortal ? 'Older form' : unlisted.has(i.sysId) ? 'By link' : 'Published') : '' },
        ] }))}
      />
      <Text size="small">{`Source: ${state.catalog.source?.instance || 'the bundled sample catalog'}. Agent runs on this site: ${state.usage.runs} of ${state.usage.cap} today, ${state.usage.month} of ${state.usage.monthCap} this month (Forge LLM, today ${k(tokens.input)} tokens read, ${k(tokens.output)} written).`}</Text>
      <Text size="small">{NOT_COMPARED}</Text>
      {state.catalog.kind === 'servicenow' ? null : <Inline><LoadingButton isLoading={busy} onClick={importSample}>Reload the sample catalog</LoadingButton></Inline>}
    </Stack>
  );
}
