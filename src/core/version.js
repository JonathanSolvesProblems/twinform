// Twinform's engine version, and what each change affects. A run of the agent records the
// engine it worked on. When a later change affects its item, the import drops that work, so the
// agent redoes the item with what Twinform now knows, instead of keeping a plan that predates it.
// Items a change does not affect keep the agent's work.

import { isRequesterDefault, createSnowForm } from './sim/snow.js';
import { scenariosFor } from './parity/scenarios.js';
import { play } from './parity/run.js';
import { INPUT_TYPES } from './snow/catalog.js';

export const ENGINE = 7;

// Version 3 corrects the ServiceNow stand-in against the live portal (tools/live-snow.js). An item
// is touched when one of the corrections can change what its form does:
const touchedByPortalCorrections = (item) =>
  // A12: a Requested For variable starts on the requester and is required.
  item.variables.some((v) => v.type === 'requested_for')
  // Choices with the same order number are listed by value, so the first choice may change.
  || item.variables.some((v) => v.choices.length > 1 && v.choices.filter((c) => c.order === v.choices[0].order).length > 1)
  // A checkbox default written "True" is the value "true".
  || item.variables.some((v) => v.type === 'checkbox' && /^(true|false)$/i.test(v.defaultValue || '') && v.defaultValue !== v.defaultValue.toLowerCase())
  // A13: making a hidden empty variable mandatory shows it; decided by playing the item.
  || firesA13(item);
// (An empty answer is no longer offered where a requester cannot give one: that removes
// scenarios, which can only keep or improve an earlier result, so it touches nothing.)

function firesA13(item) {
  const inputs = item.variables.filter((v) => INPUT_TYPES.has(v.type));
  if (!item.policies.some((p) => p.actions.some((a) => a.mandatory !== 'ignore')) && !item.clientScripts.some((s) => /setMandatory\s*\(/.test(s.script))) return false;
  for (const sc of scenariosFor(item).scenarios) {
    const form = createSnowForm(item);
    play(form, item, sc, inputs);
    if (form.log.platform.some((x) => x.rule === 'A13')) return true;
  }
  return false;
}

export const ENGINE_CHANGES = [
  { version: 2, what: 'a default of the person filling the form (gs.getUserID()) is now carried over', affects: (item) => item.variables.some(isRequesterDefault) },
  { version: 3, what: 'the ServiceNow side now behaves as the live portal does: a Requested For variable starts on the requester and is required, tied choices are listed by value, and making a hidden empty variable mandatory shows it', affects: touchedByPortalCorrections },
  // Version 4 only checks more: the JSM form's own conditions and dates are varied too, one
  // explanation no longer covers another difference, and a script that does something no stand-in
  // can see waits for a person. The import plays every stored plan again, so no plan is redone.
  { version: 4, what: 'the comparison is stricter', affects: () => false },
  // So does version 5: what JSM stores for a question ServiceNow hides, a rule that replaces what the
  // requester typed, the values a rule names, what a carried policy script does besides, every field that
  // blocks a submit, a required question nobody can answer, and a default ServiceNow's server works out.
  { version: 5, what: 'the comparison is stricter', affects: () => false },
  // So does version 6: a JSM question no longer starts on the person filling the form, and a policy that
  // depends on something ServiceNow fills in from outside the form is told, whoever rebuilt the form.
  { version: 6, what: 'the comparison is stricter', affects: () => false },
  // So does version 7: a script named as carried over counts only when the answers tried made it do
  // something, the typed values a script compares with are tried, and messages, alerts and changed
  // wording wait for a person like everything else no stand-in can compare.
  { version: 7, what: 'the comparison is stricter', affects: () => false },
];

// The changes since `built` (agent work with no version predates versioning: 1) that touch item.
export function changesSince(item, built = 1) {
  return ENGINE_CHANGES.filter((c) => c.version > built && c.affects(item));
}
