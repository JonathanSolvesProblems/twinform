// One catalog item: both forms side by side, what differs, what a person has to decide, and what the
// agent did.
import React, { useEffect, useState, useCallback } from 'react';
import {
  Box, Stack, Inline, Heading, Text, Button, ButtonGroup, LoadingButton, Lozenge, Badge, SectionMessage, DynamicTable, TextArea, Label, Spinner, Code, Strong, Link, User,
} from '@forge/react';
import { view as bridgeView } from '@forge/bridge';
import { summaryParts, kindWords, unexplainedWords } from './summary.js';
import { TwinView } from './twin.jsx';
import { PUBLISHABLE, STATUS, Status, count, call, Problem, SpacePicker, portalGroupsPath } from './common.jsx';

const inputs = (sc) => Object.entries(sc || {}).map(([k, v]) => `${k} = ${v === '' ? '(empty)' : v}`).join(', ') || 'the form as it opens';
const shown = (x) => (typeof x === 'boolean' ? (x ? 'yes' : 'no') : x === '' || x == null ? '(empty)' : String(x));
const DIM = { visible: 'shown', mandatory: 'required', readOnly: 'read-only', value_live: 'value while typing', value_submitted: 'value submitted', submit: 'form submits' };
// How the scenarios were chosen (src/core/parity/scenarios.js).
const METHOD = { none: 'the form as it opens: no answer changes what it asks', exhaustive: 'every combination of the answers that change the form', 'all-pairs': 'every pair of the answers that change the form', sampled: 'pairs of answers, with long lists cut to their first choices and the ones a rule names' };
const CARD = { padding: 'space.200', borderRadius: 'border.radius', borderWidth: 'border.width', borderStyle: 'solid', borderColor: 'color.border', backgroundColor: 'elevation.surface.raised' };
const label = (status) => (STATUS[status] || [null, status])[1];
const live = (job) => !!job && ['queued', 'running'].includes(job.state);

// What the owner decided instead, in their own words. The agent changes the form, every scenario is
// played again, and what then differs on purpose comes back here to be accepted.
function Decide({ text, setText, onSend, busy, room, job, done, waiting }) {
  const working = live(job);
  return (
    <Stack space="space.100">
      <Heading size="small">Decide something else</Heading>
      <Text>Say what the form should do instead. The agent changes only that, both forms are played again, and whatever then differs from ServiceNow on purpose waits for you to accept it. Uses one agent run.</Text>
      <Label labelFor="ask">What the form should do</Label>
      <TextArea id="ask" name="ask" value={text} placeholder='For example: ask "Has Co-Borrower" as a tick box, and show the co-borrower section when it is ticked.' onChange={(e) => setText(e.target.value)} />
      <Inline space="space.100" alignBlock="center">
        <LoadingButton isLoading={busy} isDisabled={working || !room || text.trim().length < 5} onClick={onSend}>Send to the agent</LoadingButton>
        {room ? null : <Text size="small">This site has used its agent runs for now.</Text>}
      </Inline>
      {/* The message at the top of the page is out of view from here. */}
      {working ? (
        <SectionMessage appearance="information" title={job.ask ? 'The agent is carrying out your decision' : 'The agent is working on this item'}>
          <Text>{job.ask ? `"${job.ask}" ` : ''}This takes from half a minute to a few minutes, and the result appears here on its own.</Text>
        </SectionMessage>
      ) : null}
      {!working && job?.state === 'failed' && job.ask ? (
        <SectionMessage appearance="error" title="The agent could not carry out your decision">
          <Stack space="space.100">
            <Text>{`"${job.ask}" ${job.error}`}</Text>
            {text ? null : <Inline><Button spacing="compact" onClick={() => setText(job.ask)}>Put it back in the box</Button></Inline>}
          </Stack>
        </SectionMessage>
      ) : null}
      {done ? (
        <SectionMessage appearance={waiting ? 'information' : 'success'} title="The agent has finished">
          <Text>{`"${done}" Both forms were played again. ${waiting ? `${count(waiting, 'point')} ${waiting === 1 ? 'waits' : 'wait'} for a person, in the list above.` : 'Nothing waits for a person.'}`}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
}

// Who accepted what, and when. Each can be taken back; one that stopped counting because the form was
// made again stays listed, with the reason.
const Who = ({ id }) => (id ? <User accountId={id} /> : <Text>A person whose Atlassian account has closed</Text>);
const row = (f, i, last) => ({ key: `a${i}`, cells: [
  { key: 'k', content: <Lozenge>{kindWords(f.kind)}</Lozenge> }, { key: 'w', content: <Text>{f.words}</Text> }, { key: 'p', content: <Who id={f.by} /> },
  { key: 'd', content: (f.at || '').slice(0, 10) }, { key: 'x', content: last },
] });
const heads = (last) => ({ cells: [{ key: 'k', content: 'Kind', width: 13 }, { key: 'w', content: 'What was accepted', width: last ? 36 : 48 }, { key: 'p', content: 'By', width: 16 }, { key: 'd', content: 'On', width: 11 }, { key: 'x', content: last, width: last ? 24 : 12 }] });

function Accepted({ accepted, lapsed, locked, busy, onTakeBack }) {
  if (!accepted.length && !lapsed.length) return null;
  return (
    <Stack space="space.100">
      <Heading size="small">Accepted ({accepted.length})</Heading>
      {accepted.length ? <DynamicTable head={heads('')} rows={accepted.map((f, i) => row(f, i, <LoadingButton spacing="compact" isLoading={busy === `Take back ${f.id}`} isDisabled={locked && busy !== `Take back ${f.id}`} onClick={() => onTakeBack(f.id)}>Take back</LoadingButton>))} /> : null}
      {lapsed.length ? <Text>{count(lapsed.length, 'earlier acceptance')} no longer {lapsed.length === 1 ? 'counts' : 'count'}, because the form was made again since:</Text> : null}
      {lapsed.length ? <DynamicTable head={heads('Why it no longer counts')} rows={lapsed.map((f, i) => row(f, `l${i}`, <Text>{`On ${(f.since || '').slice(0, 10)}, ${f.why}.`}</Text>))} /> : null}
    </Stack>
  );
}

// What only a person can do after a publish, each with the page it is done on. Whether the form is
// in a portal group is read from Jira, so that step goes away once it is done.
function LeftForYou({ published, unlisted, siteUrl }) {
  if (!siteUrl) return null;
  const { projectKey, requestTypeId } = published;
  return (
    <SectionMessage appearance="warning" title={unlisted ? 'Two steps left for you in Jira' : 'One step left for you in Jira'}>
      <Stack space="space.100">
        {unlisted ? <Text><Strong>Add it to a portal group.</Strong> Until then customers can open the form by its link, but do not see it on the portal. Jira gives apps no way to do this. <Link href={`${siteUrl}${portalGroupsPath(projectKey)}`} openNewTab>Open the portal groups</Link></Text> : null}
        <Text><Strong>Hide the Summary.</Strong> Jira asks every requester for one, and ServiceNow did not. In the request type's settings, open Summary, tick <Strong>Use preset value and hide from portal</Strong> and type a default, such as the item's name. <Link href={`${siteUrl}/jira/servicedesk/projects/${projectKey}/settings/request-types/request-type/${requestTypeId}/request-form`} openNewTab>Open the request type's settings</Link></Text>
      </Stack>
    </SectionMessage>
  );
}

export function ItemDetail({ sysId, state, onBack, onChanged, publishing }) {
  const [d, setD] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState('');
  const [siteUrl, setSiteUrl] = useState('');
  const [jump, setJump] = useState(null);
  const [ask, setAsk] = useState('');
  const [sent, setSent] = useState(null); // the decisions there were when one was sent from this page, to say here when it is carried out
  const [needSpace, setNeedSpace] = useState(false);
  const [startOver, setStartOver] = useState(false); // asking first: a rebuild would drop what the owner decided
  const [unlisted, setUnlisted] = useState(null); // null until Jira has answered
  useEffect(() => { bridgeView.getContext().then((c) => setSiteUrl(c?.siteUrl || '')).catch(() => {}); }, []);

  const load = useCallback(async () => {
    const r = await call('item', { sysId });
    // A failed read keeps what is on the page; a new object restarts the polling below when a run is live.
    if (r.ok) setD(r.data); else { setMsg(r); setD((x) => x && { ...x }); }
  }, [sysId]);
  useEffect(() => { load(); }, [load]);
  const publishedAt = d?.published?.at;
  useEffect(() => {
    if (publishedAt) call('notListed').then((r) => { if (r.ok) setUnlisted(r.data.includes(sysId)); });
  }, [publishedAt, sysId]);

  // While the agent runs, poll the small job record only; the item and its result (the large
  // records) are read again once, when the run ends. Storage reads are billed by the byte.
  useEffect(() => {
    if (!live(d?.job)) return undefined;
    const t = setTimeout(async () => {
      const r = await call('job', { sysId });
      // One missed answer is not the end of the run: say so, and ask again.
      if (!r.ok) { setMsg(r); setD({ ...d }); return; }
      if (r.data && r.data.state === d.job.state) setD({ ...d, job: r.data });
      else { load(); onChanged(); }
    }, 6000);
    return () => clearTimeout(t);
  }, [d, load, sysId]);

  if (!d) return msg ? <Problem r={msg} /> : <Spinner label="Loading" />;
  const { item, result, published, job, handover } = d;
  const open = (result.losses || []);
  const writtenOn = ((result.decisions || [])[(result.decisions || []).length - 1]?.at || '').slice(0, 10);
  const working = live(job);
  const locked = working || !!busy || publishing; // one change at a time: two at once would overwrite each other
  const act = async (name, payload, label) => {
    setBusy(label); setMsg(null);
    const r = await call(name, payload);
    setBusy('');
    setMsg(r.ok ? { ok: true, info: label, data: r.data } : r);
    await load(); onChanged();
    return r;
  };
  const decided = result.asks || [];
  const dropped = (result.dropped || []).filter((a) => !decided.some((x) => x.text === a.text));
  const publish = () => (state.settings.projectKey || !PUBLISHABLE.has(result.status) ? act('publish', { sysId }, 'Published') : setNeedSpace(true));
  const send = async () => { const before = (result.asks || []).length; const r = await act('ask', { sysId, ask }, 'Ask'); if (r.ok) { setSent(before); setAsk(''); } };
  const done = sent !== null && !working && job?.state !== 'failed' && (result.asks || []).length > sent ? result.asks[result.asks.length - 1].text : '';
  const proposalOf = (f) => [f.proposal, ...(f.notes || []).map((n) => n.proposal)].filter(Boolean).join(' ');

  return (
    <Stack space="space.250">
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Button appearance="subtle" onClick={onBack}>All items</Button>
          <Heading size="medium">{item.name}</Heading>
          <Status s={result.status} />
          {published ? <Lozenge appearance="inprogress">Published</Lozenge> : null}
          {published && published.serviceDeskId && siteUrl ? <Link href={`${siteUrl}/servicedesk/customer/portal/${published.serviceDeskId}/create/${published.requestTypeId}`} openNewTab>Open it on the portal</Link> : null}
        </Inline>
        <Text>{count(item.variables, 'variable')}, {count(item.policies, 'UI policy', 'UI policies')}, {count(item.scripts, 'client script')}. Checked over <Strong>{result.scenarios}</Strong> requester {result.scenarios === 1 ? 'scenario' : 'scenarios'} ({METHOD[result.method] || 'all pairs'}), by {result.by === 'agent' ? 'the Twinform agent' : 'the literal translation'}.</Text>
        {item.prices ? <Text><Strong>Prices:</Strong> {[item.prices.line ? `the form opens with "${item.prices.line}"` : '', item.prices.pricedChoices ? `${count(item.prices.pricedChoices, 'choice')} ${item.prices.pricedChoices === 1 ? 'shows its' : 'show their'} price as in ServiceNow` : ''].filter(Boolean).join(', and ')}. Jira Service Management adds no order total and keeps no price on the request.</Text> : null}
        {item.afterSubmit ? <Text><Strong>After it is submitted,</Strong> ServiceNow {item.afterSubmit}. Twinform does not rebuild that part: set it up in Jira Service Management before cutover.</Text> : null}
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <LoadingButton appearance={PUBLISHABLE.has(result.status) || result.by === 'agent' ? 'default' : 'primary'} isLoading={busy === 'Rebuild'} isDisabled={locked && busy !== 'Rebuild'} onClick={() => (decided.length ? setStartOver(true) : act('rebuild', { sysId }, 'Rebuild'))}>Rebuild with the agent</LoadingButton>
          <LoadingButton appearance={PUBLISHABLE.has(result.status) ? 'primary' : 'default'} isLoading={busy === 'Published'} isDisabled={locked && busy !== 'Published'} onClick={publish}>Publish to the portal</LoadingButton>
          {d.canUndo ? <LoadingButton appearance="subtle" isLoading={busy === 'Undone'} isDisabled={locked && busy !== 'Undone'} onClick={() => act('undo', { sysId }, 'Undone')}>{decided.length ? 'Undo the last decision' : 'Undo the rebuild'}</LoadingButton> : null}
        </Inline>
      </Stack>

      {needSpace && !state.settings.projectKey ? (
        <SectionMessage appearance="information" title="Which service space should this form go to?">
          <SpacePicker id="item-space" onSaved={() => { setNeedSpace(false); act('publish', { sysId }, 'Published'); }} />
        </SectionMessage>
      ) : null}
      {startOver && decided.length && !working ? (
        <SectionMessage appearance="warning" title={decided.length === 1 ? 'Start again without this decision?' : `Start again without these ${decided.length} decisions?`}>
          <Stack space="space.100">
            {decided.map((a) => <Text key={a.at}>{`"${a.text}" (${a.at.slice(0, 10)})`}</Text>)}
            <Text>A rebuild starts from ServiceNow's form, so the new one will not do this. To change the form as it is, write it under "Decide something else" instead. "Undo the rebuild" brings this form back.</Text>
            <ButtonGroup>
              <Button appearance="warning" isDisabled={locked} onClick={() => { setStartOver(false); act('rebuild', { sysId, dropDecisions: true }, 'Rebuild'); }}>Start again without {decided.length === 1 ? 'it' : 'them'}</Button>
              <Button appearance="subtle" onClick={() => setStartOver(false)}>Keep the form</Button>
            </ButtonGroup>
          </Stack>
        </SectionMessage>
      ) : null}
      {publishing ? <Text>The ready forms are still being published. This item can be changed once that ends.</Text> : null}
      <Problem r={msg} />
      {msg && msg.ok && msg.info === 'Published' ? <SectionMessage appearance="success" title="Published"><Text>The request type and its form are live. Customers can open it by its link{unlisted ? ', and see it on the portal once it is in a portal group' : ''}.</Text></SectionMessage> : null}
      {msg && msg.ok && msg.info === 'Undone' ? <SectionMessage appearance="success" title="Undone"><Text>The form is back to what it was before.{published && !published.older ? ' The portal keeps the published form until you publish again.' : ''}</Text></SectionMessage> : null}
      {working ? <SectionMessage appearance="information" title={job.ask ? 'The agent is carrying out your decision' : 'The agent is working on this item'}><Text>{job.ask ? `"${job.ask}" ` : ''}{job.state === 'queued' ? 'It is queued.' : 'It is running.'} This page refreshes on its own.</Text></SectionMessage> : null}
      {job && job.state === 'failed' ? <SectionMessage appearance="error" title="The last agent run failed"><Text>{job.error}{job.ask ? ` The decision was: "${job.ask}"` : ''}</Text></SectionMessage> : null}
      {published?.older ? (
        <SectionMessage appearance="warning" title={`The portal still has the form published on ${published.at.slice(0, 10)}`}>
          <Text>{`The form on this page is not the one on the portal: it has changed since. The portal keeps the published one until ${PUBLISHABLE.has(result.status) ? 'you press Publish to the portal again' : 'this one can be published'}.`}</Text>
        </SectionMessage>
      ) : null}
      {published && !published.older && !PUBLISHABLE.has(result.status) ? (
        <SectionMessage appearance="warning" title="On the portal, and waiting for a person again">
          <Text>This form was published when every difference was accepted, and that is no longer so. Twinform does not take a form off the portal: accept what waits below, or hide the request type in Jira.</Text>
        </SectionMessage>
      ) : null}
      {published && published.projectKey && published.requestTypeId ? <LeftForYou published={published} unlisted={unlisted} siteUrl={siteUrl} /> : null}

      <Box xcss={CARD}><TwinView sysId={sysId} byAgent={result.by === 'agent'} jump={jump} version={`${result.by}|${result.ms || 0}|${(result.asks || []).length}`} waiting={(result.losses || []).length} /></Box>

      {result.summary ? (
        <SectionMessage appearance="discovery" title="What the agent says">
          <Stack space="space.100">
            {summaryParts(result.summary).map((para, i) => <Text key={i}>{para.map((s, k) => (s.bold ? <Strong key={k}>{s.text}</Strong> : s.text))}</Text>)}
            {writtenOn ? <Text size="small">{`Written on ${writtenOn}, when it last worked on this form. Everything below is worked out again each time the form is checked.`}</Text> : null}
          </Stack>
        </SectionMessage>
      ) : null}

      <Stack space="space.100">
        <Heading size="small">Differences a requester would notice ({result.diffs.length})</Heading>
        {result.diffs.length ? (
          <DynamicTable
            head={{ cells: [{ key: 'v', content: 'Question' }, { key: 'd', content: 'What differs' }, { key: 'i', content: 'When the requester enters' }, { key: 's', content: 'ServiceNow' }, { key: 'j', content: 'JSM' }, { key: 'n', content: 'Scenarios' }, { key: 'b', content: '' }] }}
            rows={result.diffs.slice(0, 25).map((x, i) => ({ key: `d${i}`, cells: [
              { key: 'v', content: x.label ? <Text>{x.label}</Text> : <Code>{x.var}</Code> }, { key: 'd', content: DIM[x.dim] || x.dim }, { key: 'i', content: x.when || inputs(x.example.scenario) },
              { key: 's', content: shown(x.example.snow) }, { key: 'j', content: shown(x.example.jsm) }, { key: 'n', content: <Badge>{x.scenarios}</Badge> },
              { key: 'b', content: <Button spacing="compact" onClick={() => setJump({ n: (jump?.n || 0) + 1, answers: x.example.scenario || {} })}>Show it above</Button> },
            ] }))}
          />
        ) : <Text>{(result.publishProblems || []).length ? 'None in the scenarios, but Jira cannot build this form as it stands. See below.' : 'None. Every scenario shows, requires and submits the same.'}</Text>}
        <Text size="small">Each scenario fills the form in once, from top to bottom; a requester who changes an answer back is not played.{(result.hiddenValues || []).length ? ` ServiceNow also stores an answer for questions it hides (${result.hiddenValues.slice(0, 6).map((h) => `${h.var} = ${h.value}`).join(', ')}); the JSM request leaves them empty.` : ''}</Text>
        {(result.tablesShownDifferently || []).map((t) => <Text key={t.var}><Strong>{`The "${t.label}" table: `}</Strong>{`${t.snow ? 'ServiceNow shows it and this form does not' : 'ServiceNow hides it and this form shows it'}, in ${t.scenarios} of ${result.scenarios} scenarios. Check that before accepting it.`}</Text>)}
        {result.diffs.length > 25 ? <Text size="small">{`And ${result.diffs.length - 25} more.`}</Text> : null}
        {result.unexplained && result.unexplained.length ? <SectionMessage appearance="warning" title="Not explained yet"><Text>{`${unexplainedWords(result.unexplained, result.diffs).join('; ')}.`}</Text></SectionMessage> : null}
      </Stack>

      <Stack space="space.150">
        <Inline space="space.200" alignBlock="center" spread="space-between" shouldWrap>
          <Heading size="small">Waiting for a person ({open.length})</Heading>
          {handover && siteUrl ? <Text>Handed over on <Link href={`${siteUrl}/browse/${handover.key}`} openNewTab>{handover.key}</Link></Text> : null}
          {open.length && !handover?.covers && state.settings.workItemKey ? <LoadingButton spacing="compact" isLoading={busy === 'Handed over'} isDisabled={locked && busy !== 'Handed over'} onClick={() => act('handOver', { sysId }, 'Handed over')}>{handover ? 'Hand over what changed' : 'Hand over in Jira'}</LoadingButton> : null}
        </Inline>
        {open.length ? (
          <DynamicTable
            head={{ cells: [{ key: 'k', content: 'Kind' }, { key: 'w', content: 'What changes' }, { key: 'p', content: 'Proposal' }, { key: 'a', content: '' }] }}
            rows={open.map((f, i) => ({ key: `f${i}`, cells: [
              { key: 'k', content: <Lozenge>{kindWords(f.kind)}</Lozenge> }, { key: 'w', content: f.words || f.detail },
              { key: 'p', content: proposalOf(f) },
              { key: 'a', content: (
                <Stack space="space.050">
                  {f.canAccept === false ? null : <LoadingButton spacing="compact" isDisabled={locked && busy !== `Accept ${i}`} isLoading={busy === `Accept ${i}`} onClick={() => act('accept', { sysId, id: f.id, index: i }, `Accept ${i}`)}>Accept in my name</LoadingButton>}
                  {proposalOf(f) ? <Button spacing="compact" appearance="subtle" isDisabled={working} onClick={() => setAsk(proposalOf(f).slice(0, 1000))}>Use this proposal</Button> : null}
                </Stack>
              ) },
            ] }))}
          />
        ) : <Text>Nothing.</Text>}
        <Decide text={ask} setText={setAsk} onSend={send} busy={busy === 'Ask'} room={state.usage.room > 0} job={job} done={done} waiting={open.length} />
      </Stack>

      <Accepted accepted={result.accepted || []} lapsed={result.lapsed || []} locked={locked} busy={busy} onTakeBack={(id) => act('takeBack', { sysId, id }, `Take back ${id}`)} />

      {(result.asks || []).length ? (
        <Stack space="space.100">
          <Heading size="small">What people decided ({result.asks.length})</Heading>
          {result.asks.map((a) => <Text key={a.at}><Strong>{a.at.slice(0, 10)}</Strong> "{a.text}" ({label(a.from) === label(a.to) ? `${label(a.to)}, before and after` : `${label(a.from)}, then ${label(a.to)}`})</Text>)}
        </Stack>
      ) : null}
      {dropped.length ? (
        <Stack space="space.100">
          <Heading size="small">Decided earlier, and not in this form ({dropped.length})</Heading>
          <Text>The form was started again from ServiceNow's after these.</Text>
          {dropped.map((a) => (
            <Inline key={a.at} space="space.100" alignBlock="center" shouldWrap>
              <Text><Strong>{a.at.slice(0, 10)}</Strong> "{a.text}"</Text>
              <Button spacing="compact" appearance="subtle" isDisabled={working} onClick={() => setAsk(a.text)}>Ask for it again</Button>
            </Inline>
          ))}
        </Stack>
      ) : null}
      {(result.decisions || []).length ? (
        <Stack space="space.100">
          <Heading size="small">What the agent decided ({result.decisions.length})</Heading>
          <DynamicTable
            rowsPerPage={15}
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
