// The Twinform cutover panel, beside the work item that asked for the migration. It shows the
// same state the Rovo agent and the MCP tools answer from, read when the panel opens, so it is
// never out of date. It can only read: accepting a difference stays on the admin page.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Stack, Inline, Text, Strong, Lozenge, ProgressBar, SectionMessage, Spinner, Link, Heading } from '@forge/react';
import { invoke, view } from '@forge/bridge';

const date = (s) => (s ? new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'an unknown date');

function Cutover({ left, adminPath, commentedAt, siteUrl }) {
  if (!left) return <Text>No catalog has been imported yet. A Jira admin imports one on the <Link href={adminPath}>Twinform admin page</Link>.</Text>;
  const by = left.notExplainedByStatus || {};
  return (
    <Stack space="space.200">
      <Stack space="space.050">
        <Text><Strong>{left.canGoNow} of {left.items}</Strong> catalog items can go on the portal now. {left.published} {left.published === 1 ? 'is' : 'are'} published.</Text>
        <ProgressBar value={left.items ? left.canGoNow / left.items : 0} appearance={left.done ? 'success' : 'default'} ariaLabel={`${left.canGoNow} of ${left.items} ready`} />
        <Inline space="space.100" shouldWrap>
          <Lozenge appearance="success">Ready {left.canGoNow}</Lozenge>
          <Lozenge appearance="moved">Waits for a person {left.waitForAPerson}</Lozenge>
          {by.Differs ? <Lozenge appearance="removed">Differs {by.Differs}</Lozenge> : null}
          {by.Unproven ? <Lozenge appearance="removed">Unproven {by.Unproven}</Lozenge> : null}
        </Inline>
      </Stack>
      {left.notAllRead ? <Text>{left.notAllRead}</Text> : null}
      {left.notCompared ? <Text size="small">{left.notCompared}</Text> : null}

      {left.decisionsWaiting.length ? (
        <Stack space="space.075">
          <Heading size="xsmall">Decisions waiting for a person</Heading>
          {left.decisionsWaiting.slice(0, 6).map((d) => (
            <Text key={d.kind}><Strong>{d.itemCount}</Strong> {d.itemCount === 1 ? 'item' : 'items'}: {d.decision} (for example {d.examples.slice(0, 2).join(', ')})</Text>
          ))}
        </Stack>
      ) : null}

      {left.notExplained.length ? (
        <Stack space="space.075">
          <Heading size="xsmall">Not explained yet</Heading>
          {left.notExplained.slice(0, 5).map((x) => (
            <Text key={x.item}><Strong>{x.item}</Strong> ({x.status}): {x.firstDifference || 'the difference is not named yet'}</Text>
          ))}
          {left.notExplainedYet > 5 ? <Text>and {left.notExplainedYet - 5} more on the admin page.</Text> : null}
        </Stack>
      ) : null}

      {(left.handedOver || []).length ? (
        <Stack space="space.075">
          <Heading size="xsmall">Handed over</Heading>
          {left.handedOver.slice(0, 6).map((h) => <Text key={h.workItem}><Link href={`${siteUrl}/browse/${h.workItem}`}>{h.workItem}</Link> {h.item}</Text>)}
        </Stack>
      ) : null}

      {(left.publishedNotListed || []).length ? (
        <Text><Strong>{left.publishedNotListed.length}</Strong> published {left.publishedNotListed.length === 1 ? 'form is' : 'forms are'} in no portal group yet, so customers only reach {left.publishedNotListed.length === 1 ? 'it' : 'them'} by link: {left.publishedNotListed.slice(0, 5).join(', ')}{left.publishedNotListed.length > 5 ? ' and others' : ''}.</Text>
      ) : null}

      {(left.changedSincePublished || []).length ? (
        <Text><Strong>{left.changedSincePublished.length}</Strong> published {left.changedSincePublished.length === 1 ? 'form has' : 'forms have'} changed since, and the portal keeps the old {left.changedSincePublished.length === 1 ? 'one' : 'ones'} until published again: {left.changedSincePublished.slice(0, 5).join(', ')}{left.changedSincePublished.length > 5 ? ' and others' : ''}.</Text>
      ) : null}

      {(left.processesToSetUp || []).length ? (
        <Stack space="space.075">
          <Heading size="xsmall">Still to set up in Jira: what runs after a request</Heading>
          {left.processesToSetUp.slice(0, 5).map((p) => <Text key={`${p.kind} ${p.name}`}><Strong>{p.name}</Strong> ({p.kind}): {p.itemCount} {p.itemCount === 1 ? 'form' : 'forms'}{p.groups.length ? `, for ${p.groups.join(', ')}` : ''}</Text>)}
          {left.processCount > 5 ? <Text>{`and ${left.processCount - 5} more.`}</Text> : null}
        </Stack>
      ) : null}

      <Text>{left.readAt ? `Catalog read from ${left.source} on ${date(left.readAt)}.` : `Catalog: ${left.source}.`}{commentedAt ? ` Last progress comment ${date(commentedAt)}.` : ''} A Jira admin accepts each difference by name on the <Link href={adminPath}>Twinform admin page</Link>; nothing is published until it behaves the same or a person has accepted it.</Text>
    </Stack>
  );
}

function Panel() {
  const [r, setR] = useState(null);
  const [siteUrl, setSiteUrl] = useState('');
  useEffect(() => { view.getContext().then((c) => setSiteUrl(c?.siteUrl || '')).catch(() => {}); }, []);
  useEffect(() => { invoke('cutover').catch((e) => ({ ok: false, error: `The app did not answer (${e?.message || 'no reason given'}). Reload the work item to try again.` })).then((x) => setR(x || { ok: false, error: 'No answer from the app.' })); }, []);
  if (!r) return <Spinner label="Reading the cutover state" />;
  if (!r.ok) return <SectionMessage appearance="error" title="Twinform could not read the cutover state"><Text>{r.error}</Text></SectionMessage>;
  if (!r.data.isMigrationItem) {
    return <Text>{r.data.workItemKey ? `The ServiceNow migration is followed on ${r.data.workItemKey}, not on this work item.` : 'No work item is set to follow the ServiceNow migration.'}</Text>;
  }
  return <Cutover {...r.data} siteUrl={siteUrl} />;
}

ForgeReconciler.render(<React.StrictMode><Panel /></React.StrictMode>);
