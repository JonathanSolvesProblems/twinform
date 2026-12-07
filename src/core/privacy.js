// The only personal data Twinform keeps is the Atlassian account ID of the person who accepted a
// difference, stamped on that difference so the acceptance stays a decision in someone's name.
// Atlassian counts an account ID as personal data: each one is reported to Atlassian at most once
// per cycle (7 days unless Atlassian says otherwise), and when Atlassian says the account was
// closed, the person is erased from every acceptance while the acceptance itself stays.
// Pure functions; src/forge/app.js does the storage and the API call.

export const CYCLE_MS = 7 * 24 * 60 * 60 * 1000;

// Atlassian APIs can answer "unknown" for an account; it is never stored as a person or reported.
const isAccount = (id) => typeof id === 'string' && id.length > 0 && id !== 'unknown';

// Returns how many acceptances lost their person. The date of the acceptance is kept.
export function eraseAccountIn(plan, accountId) {
  let erased = 0;
  for (const f of plan?.flags || []) {
    if (f.acceptedBy?.accountId === accountId) {
      f.acceptedBy = { accountId: null, closedAccount: true, at: f.acceptedBy.at };
      erased++;
    }
  }
  return erased;
}

// index: { [accountId]: { storedAt, reportedAt } }. An account is due when it was never reported,
// or was last reported a full cycle ago. updatedAt is when Twinform stored the ID, which is the age
// of the personal data it holds (it keeps no name or email to go stale).
export function dueForReport(index, now, cycleMs = CYCLE_MS) {
  return Object.entries(index || {})
    .filter(([id, r]) => isAccount(id) && (!r.reportedAt || now - Date.parse(r.reportedAt) >= cycleMs))
    .map(([accountId, r]) => ({ accountId, updatedAt: r.storedAt }));
}

export function remember(index, accountId, at) {
  if (!isAccount(accountId) || index[accountId]) return index;
  return { ...index, [accountId]: { storedAt: at, reportedAt: null } };
}
