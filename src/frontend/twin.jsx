// The twin view: answer as a requester, and watch the ServiceNow form and the JSM form react side by
// side. The backend plays the answers through the same simulators the parity check uses
// (src/core/parity/twin.js); this file only draws what they show.

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Box, Stack, Inline, Heading, Text, Button, ButtonGroup, Lozenge, Label, Select, Spinner, SectionMessage } from '@forge/react';
import { call } from './common.jsx';

const CELL = { padding: 'space.100', borderRadius: 'border.radius', borderWidth: 'border.width' };
const PLAIN = { ...CELL, borderStyle: 'solid', borderColor: 'color.border', backgroundColor: 'elevation.surface' };
const WRONG = { ...CELL, borderStyle: 'solid', borderColor: 'color.border.danger', backgroundColor: 'color.background.danger' };
const MEANT = { ...CELL, borderStyle: 'solid', borderColor: 'color.border.warning', backgroundColor: 'color.background.warning' };
const GONE = { ...CELL, borderStyle: 'dashed', borderColor: 'color.border', backgroundColor: 'elevation.surface.sunken' };

// Why a question is marked, said about the JSM form. Red is a difference nobody has explained; a
// difference the owner decided on, or one a flag names, is yellow and says so.
const WHY = {
  visible: (r) => (r.snow.shown ? 'ServiceNow asks this. This form does not.' : r.snow.held ? 'ServiceNow fills this in itself and never asks it.' : 'ServiceNow does not ask this with these answers.'),
  mandatory: (r) => (r.snow.required ? 'ServiceNow requires an answer here.' : 'ServiceNow does not require an answer here.'),
  readOnly: (r) => (r.snow.readOnly ? 'ServiceNow locks this field.' : 'ServiceNow lets the requester change this field.'),
  value_live: (r) => (r.snow.value ? `ServiceNow shows "${r.snow.value}" here.` : 'ServiceNow leaves this empty.'),
};

// before: the field-for-field copy of an item the agent has since rebuilt. Nothing waits on that copy.
const EXPLAINED = (e, before) => (before ? 'Known to be lost in a copy.' : e.accepted ? 'Accepted by a person.' : e.decided ? 'The owner of the form decided this.' : 'Explained below. It waits for a person.');

function Question({ label, side, wrong, explained, why }) {
  const marked = wrong ? (explained ? MEANT : WRONG) : null;
  if (!side.shown) {
    return (
      <Box xcss={marked || GONE}>
        <Text size="small" color="color.text.subtlest">{`Not shown: ${label}${side.held ? `, which ServiceNow would hold as "${side.held}"` : ''}`}</Text>
        {why.map((w) => <Text key={w} size="small" weight="medium">{w}</Text>)}
      </Box>
    );
  }
  const notes = [side.required ? 'required' : '', side.readOnly ? 'read-only' : '', side.table ? 'a table with several rows' : ''].filter(Boolean).join(', ');
  return (
    <Box xcss={marked || PLAIN}>
      <Text size="small" weight="medium">{label}{notes ? ` (${notes})` : ''}</Text>
      <Text size="small" color={side.value ? 'color.text' : 'color.text.subtlest'}>{side.value || 'no answer yet'}</Text>
      {why.map((w) => <Text key={w} size="small" weight="medium">{w}</Text>)}
    </Box>
  );
}

const half = { width: '50%' };

// jump: answers asked for from the differences table ({ n, answers }); a new n replays them.
// accepted: how many differences still wait; when a person accepts one, the same answers are played again.
export function TwinView({ sysId, byAgent, jump, version, waiting }) {
  const [copy, setCopy] = useState(byAgent ? 'rebuilt' : 'literal');
  const [answers, setAnswers] = useState(null);
  const [data, setData] = useState(null);
  const [controls, setControls] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const asks = useRef(0);
  const shown = useRef(null);
  const lastAsked = useRef([null, 'literal']); // what "Try again" sends once more
  const latest = useRef(null); // the answers picked so far, ahead of the last reply: two quick picks both count

  const play = useCallback(async (nextAnswers, nextCopy) => {
    const ask = ++asks.current;
    lastAsked.current = [nextAnswers, nextCopy];
    if (nextAnswers) { latest.current = nextAnswers; setAnswers(nextAnswers); }
    setBusy(true);
    const r = await call('twin', { sysId, copy: nextCopy, ...(nextAnswers ? { answers: nextAnswers } : {}) });
    if (ask !== asks.current) return; // a later question was asked meanwhile: only its answer counts
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setError('');
    setData(r.data);
    latest.current = r.data.answers;
    setAnswers(r.data.answers);
    setCopy(nextCopy);
    if (r.data.controls) setControls(r.data.controls);
  }, [sysId]);

  // Opened, or the item's result changed (an agent run ended): start again on the current form. Only a
  // decision accepted since: keep the answers, and play them again. One effect, so that the end of an
  // agent run, which changes both, cannot replay the old copy over the new one.
  useEffect(() => {
    const now = `${byAgent}|${version}`;
    const changed = shown.current !== now;
    shown.current = now;
    if (changed || !data) play(null, byAgent ? 'rebuilt' : 'literal'); else play(answers, copy);
  }, [play, byAgent, version, waiting]);
  useEffect(() => { if (jump) play(jump.answers, byAgent ? 'rebuilt' : 'literal'); }, [jump?.n]);

  const failed = error ? (
    <SectionMessage appearance="error" title="The two forms could not be played">
      <Text>{error}</Text>
      <Inline><Button spacing="compact" isDisabled={busy} onClick={() => play(...lastAsked.current)}>Try again</Button></Inline>
    </SectionMessage>
  ) : null;
  if (!data) return failed || <Spinner label="Playing both forms" />;

  const answer = (name, option) => {
    const next = { ...latest.current };
    if (option && option.value !== undefined) next[name] = option.value; else delete next[name];
    play(next, copy);
  };
  const asked = new Set(data.rows.filter((r) => r.snow.shown || r.jsm.shown).map((r) => r.var));
  const literal = copy === 'literal';

  return (
    <Stack space="space.150">
      <Inline space="space.200" alignBlock="center" spread="space-between" shouldWrap>
        <Heading size="small">Fill in both forms</Heading>
        <ButtonGroup label="Which JSM form to compare">
          <Button spacing="compact" isSelected={literal} isDisabled={busy} onClick={() => play(answers, 'literal')}>Field-for-field copy</Button>
          <Button spacing="compact" isSelected={!literal} isDisabled={busy || !byAgent} onClick={() => play(answers, 'rebuilt')}>{byAgent ? 'Rebuilt by the agent' : 'Rebuilt by the agent (not yet)'}</Button>
        </ButtonGroup>
      </Inline>
      <Text>Answer as a requester would. Both forms react to the same answers.</Text>
      {failed}
      {controls.some((c) => asked.has(c.var) || (answers && c.var in answers)) ? (
        <Inline space="space.150" shouldWrap rowSpace="space.100">
          {controls.filter((c) => asked.has(c.var) || (answers && c.var in answers)).map((c) => {
            const options = [{ label: 'As the form opens' }, ...c.options];
            const current = answers && Object.prototype.hasOwnProperty.call(answers, c.var) ? c.options.find((o) => o.value === answers[c.var]) : options[0];
            return (
              <Box key={c.var} xcss={{ width: '250px' }}>
                <Label labelFor={`twin-${c.var}`}>{c.label}</Label>
                <Select inputId={`twin-${c.var}`} spacing="compact" options={options} value={current || options[0]} onChange={(o) => answer(c.var, o)} />
              </Box>
            );
          })}
        </Inline>
      ) : <Text>No answer a requester can give changes what this form asks.</Text>}
      <Inline space="space.100" alignBlock="center">
        {data.differ
          ? <Lozenge appearance={data.open ? 'removed' : 'moved'} isBold>{data.differ === 1 ? '1 question differs' : `${data.differ} questions differ`}</Lozenge>
          : <Lozenge appearance="success" isBold>Same questions</Lozenge>}
        <Text>{data.differ ? (data.open ? 'With these answers, a requester would notice.' : literal && byAgent ? 'Copying a form field by field is known to lose these.' : 'Every difference here is explained: a person decided it, or it waits for one.') : 'With these answers, both forms ask, require and show the same.'}</Text>
        {busy ? <Spinner size="small" label="Playing both forms" /> : null}
      </Inline>
      {data.unproven.length ? <Text size="small">{`This ServiceNow form also calls its server (${data.unproven.slice(0, 3).join(', ')}), which Twinform cannot run, so the left side may be missing what the server would fill in.`}</Text> : null}
      <Stack space="space.075">
        <Inline space="space.150">
          <Box xcss={half}><Heading size="xsmall">ServiceNow</Heading></Box>
          <Box xcss={half}><Heading size="xsmall">{literal ? 'Jira Service Management, copied field for field' : 'Jira Service Management, rebuilt by Twinform'}</Heading></Box>
        </Inline>
        {data.rows.map((r) => (
          <Inline key={r.var} space="space.150" alignBlock="stretch">
            <Box xcss={half}><Question label={r.label} side={r.snow} why={[]} /></Box>
            <Box xcss={half}><Question label={r.jsmLabel} side={r.jsm} wrong={r.differs.length > 0} explained={r.explained} why={r.rowsNotCompared ? ['A table asked as text, one row per line: what is typed in it is not compared.'] : [...r.differs.map((d) => WHY[d](r)), ...(r.explained ? [EXPLAINED(r.explained, literal && byAgent)] : [])]} /></Box>
          </Inline>
        ))}
      </Stack>
    </Stack>
  );
}
