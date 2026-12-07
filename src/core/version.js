// Twinform's engine version, and what each change affects. A run of the agent records the
// engine it worked on. When a later change affects its item, the import drops that work, so the
// agent redoes the item with what Twinform now knows, instead of keeping a plan that predates it.
// Items a change does not affect keep the agent's work.

import { isRequesterDefault } from './sim/snow.js';

export const ENGINE = 3;

export const ENGINE_CHANGES = [
  { version: 2, what: 'a default of the person filling the form (gs.getUserID()) is now carried over', affects: (item) => item.variables.some(isRequesterDefault) },
  { version: 3, what: 'a Requested For variable now starts on the person filling the form and is required, as on the live portal', affects: (item) => item.variables.some((v) => v.type === 'requested_for') },
];

// The changes since `built` (agent work with no version predates versioning: 1) that touch item.
export function changesSince(item, built = 1) {
  return ENGINE_CHANGES.filter((c) => c.version > built && c.affects(item));
}
