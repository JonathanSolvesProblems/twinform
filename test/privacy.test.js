// The account IDs on acceptances are reported once a cycle and erased when the account closes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { remember, dueForReport, eraseAccountIn, CYCLE_MS } from '../src/core/privacy.js';

// Atlassian's published test accounts (Forge user privacy guidelines).
const ACTIVE = '5be24ad8b1653240376955d2';
const CLOSED = '5be24ba3f91c106033269289';

test('an account is remembered once, with when it was stored, and "unknown" never is', () => {
  let index = remember({}, ACTIVE, '2026-12-01T00:00:00.000Z');
  index = remember(index, ACTIVE, '2026-12-05T00:00:00.000Z');
  index = remember(index, 'unknown', '2026-12-05T00:00:00.000Z');
  index = remember(index, '', '2026-12-05T00:00:00.000Z');
  assert.deepEqual(index, { [ACTIVE]: { storedAt: '2026-12-01T00:00:00.000Z', reportedAt: null } });
});

test('an account is due when never reported or reported a full cycle ago', () => {
  const now = Date.parse('2026-12-10T00:00:00.000Z');
  const index = {
    [ACTIVE]: { storedAt: '2026-12-01T00:00:00.000Z', reportedAt: null },
    [CLOSED]: { storedAt: '2026-12-01T00:00:00.000Z', reportedAt: new Date(now - CYCLE_MS + 1000).toISOString() },
    old: { storedAt: '2026-11-01T00:00:00.000Z', reportedAt: new Date(now - CYCLE_MS).toISOString() },
  };
  assert.deepEqual(dueForReport(index, now), [
    { accountId: ACTIVE, updatedAt: '2026-12-01T00:00:00.000Z' },
    { accountId: 'old', updatedAt: '2026-11-01T00:00:00.000Z' },
  ]);
  assert.deepEqual(dueForReport(undefined, now), []);
});

test('a closed account is erased from its acceptances, and the acceptances stay', () => {
  const plan = { flags: [
    { kind: 'reference', acceptedBy: { accountId: CLOSED, at: '2026-12-02T00:00:00.000Z' } },
    { kind: 'masked', acceptedBy: { accountId: ACTIVE, at: '2026-12-03T00:00:00.000Z' } },
    { kind: 'client_script' },
  ] };
  assert.equal(eraseAccountIn(plan, CLOSED), 1);
  assert.deepEqual(plan.flags[0].acceptedBy, { accountId: null, closedAccount: true, at: '2026-12-02T00:00:00.000Z' });
  assert.equal(plan.flags[1].acceptedBy.accountId, ACTIVE);
  assert.equal(plan.flags[2].acceptedBy, undefined);
  assert.equal(eraseAccountIn(plan, CLOSED), 0);
  assert.equal(eraseAccountIn({}, CLOSED), 0);
});

test('a stored result loses the closed account from every copy of the acceptance', () => {
  // Stored as JSON, a result's flags, losses and acceptedLosses are copies of its plan's flags.
  const flag = { kind: 'reference', variables: ['manager'], detail: 'd', acceptedBy: { accountId: CLOSED, at: '2026-12-02T00:00:00.000Z' } };
  const result = JSON.parse(JSON.stringify({ plan: { flags: [flag] }, flags: [flag], losses: [flag], acceptedLosses: [flag] }));
  assert.equal(eraseAccountIn(result, CLOSED), 1, 'one acceptance, however many copies');
  assert.ok(!JSON.stringify(result).includes(CLOSED));
  for (const copy of [result.plan.flags[0], result.flags[0], result.losses[0], result.acceptedLosses[0]]) {
    assert.deepEqual(copy.acceptedBy, { accountId: null, closedAccount: true, at: '2026-12-02T00:00:00.000Z' });
  }
});
