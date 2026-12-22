// What the admin page's screens share: the words for each status, one way to call the backend, and
// how a refusal is shown.
import React, { useEffect, useState } from 'react';
import { Text, Lozenge, SectionMessage, Select, Label, Stack, Spinner } from '@forge/react';
import { invoke } from '@forge/bridge';

export const STATUS = {
  same: ['success', 'Same'],
  same_on_submit: ['success', 'Same on submit'],
  accepted: ['success', 'Accepted by a person'],
  same_except_flagged: ['moved', 'Waits for a person'],
  held_for_person: ['moved', 'Waits for a person'],
  differs: ['removed', 'Differs'],
  unproven: ['removed', 'Unproven'],
};
export const PUBLISHABLE = new Set(['same', 'same_on_submit', 'accepted']);
// The three questions a migration owner has about an item: can it go, do I have to decide, or is
// something still unexplained.
export const groupOf = (s) => (PUBLISHABLE.has(s) ? 'ready' : ['same_except_flagged', 'held_for_person'].includes(s) ? 'waits' : 'open');

export const Status = ({ s }) => <Lozenge appearance={(STATUS[s] || ['default'])[0]} isBold>{(STATUS[s] || [null, s])[1]}</Lozenge>;
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Where a person puts a request type in a portal group, the step Jira's REST API leaves to them.
export const portalGroupsPath = (projectKey) => `/jira/servicedesk/projects/${projectKey}/settings/portal-settings/portal-groups`;

// Every call to the backend. One that never gets an answer (the network, a timeout) comes back as a
// problem to show, so no button or page is left waiting for it.
export async function call(name, payload) {
  try {
    return (await invoke(name, payload)) || { ok: false, error: 'No answer from the app.' };
  } catch (e) {
    return { ok: false, error: `The app did not answer${e?.message ? ` (${e.message})` : ''}. Try again.` };
  }
}

export function Problem({ r }) {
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

// The JSM service space rebuilt forms are published to, picked where it is needed: on the Settings
// tab, and in place of a refusal the first time someone publishes.
export function SpacePicker({ value, onSaved, id = 'project' }) {
  const [desks, setDesks] = useState(null);
  const [problem, setProblem] = useState(null);
  useEffect(() => { call('serviceDesks').then((r) => (r.ok ? setDesks(r.data) : setProblem(r))); }, []);
  if (problem) return <Problem r={problem} />;
  if (!desks) return <Spinner size="small" label="Reading the service spaces" />;
  const { spaces, leftOut } = desks;
  if (!spaces.length) return <Text>No {leftOut.length ? 'company-managed ' : ''}service space is visible to Twinform on this site yet. Create one (Spaces, Create space, Service management), then come back here.</Text>;
  const options = spaces.map((d) => ({ label: `${d.projectName} (${d.projectKey})`, value: d.projectKey }));
  const save = async (o) => { const r = await call('saveSettings', { projectKey: o.value }); if (r.ok) onSaved(o.value); else setProblem(r); };
  return (
    <Stack space="space.050">
      <Label labelFor={id}>Service space</Label>
      <Select inputId={id} options={options} value={options.find((o) => o.value === value) || null} onChange={save} />
      {leftOut.length ? <Text size="small">{`Not offered: ${leftOut.join(', ')}. Jira does not let an app add request types to a team-managed space.`}</Text> : null}
    </Stack>
  );
}
