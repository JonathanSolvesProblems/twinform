// The cutover state says only what the stored results say.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { progressComment, countsOf, sameCounts, notExplainedSentence, whatIsLeft, firstDifferenceOf, lastReportOn, processesOf, afterSubmitText } from '../src/core/report.js';

const rows = [
  { sysId: 'a', name: 'Laptop <Pro>', status: 'same', by: 'agent', scenarios: 12, differences: 0, published: true, portalPath: '/servicedesk/customer/portal/1/create/7', flags: [], firstDifference: '' },
  { sysId: 'b', name: 'Badge', status: 'held_for_person', by: 'agent', scenarios: 4, differences: 2, published: false, flags: [{ kind: 'server_lookup', what: 'ServiceNow fills the office & desk.', proposal: 'Fill on creation.' }], firstDifference: '' },
  { sysId: 'c', name: 'Loan', status: 'differs', by: 'baseline', scenarios: 9, differences: 3, published: false, flags: [], firstDifference: 'amount: value differs' },
];

test('the counts split what is not explained into differs and unproven', () => {
  assert.deepEqual(countsOf(rows), { items: 3, ready: 1, person: 1, open: 1, differs: 1, unproven: 0, agent: 2, published: 1, older: 0 });
});

test('an unproven item is not said to differ', () => {
  assert.equal(notExplainedSentence(countsOf(rows)), '1 is not explained yet: 1 behaves differently for a reason nobody has named.');
  const mixed = [...rows, { ...rows[2], sysId: 'd', name: 'Lease', status: 'unproven' }, { ...rows[2], sysId: 'e', name: 'Stop', status: 'unproven' }];
  assert.equal(notExplainedSentence(countsOf(mixed)), '3 are not explained yet: 1 behaves differently for a reason nobody has named, and 2 use code only ServiceNow can run, so only a live check can decide them.');
  assert.equal(notExplainedSentence(countsOf(rows.slice(0, 2))), '0 are not explained yet.');
});

test('the comment says what changed since the last one and points at the panel', () => {
  const now = countsOf(rows);
  assert.match(progressComment({ now, before: { ...now, ready: 0 } }), /1 of 3 .* \(1 more than at the last update\)/);
  assert.ok(!/more than/.test(progressComment({ now, before: null })));
  assert.match(progressComment({ now, before: null }), /1 is not explained yet: 1 behaves differently/);
  assert.match(progressComment({ now, before: null }), /cutover panel on this work item/);
  // A comment written from counts stored before the split existed still reads.
  assert.match(progressComment({ now: { items: 3, ready: 1, person: 1, open: 1, agent: 2 }, before: null }), /1 are not explained yet\./);
});

test('a comment that would repeat the last one is recognised', () => {
  const now = countsOf(rows);
  assert.ok(sameCounts(now, { ...now, published: 9 }));
  assert.ok(!sameCounts(now, { ...now, ready: 0 }));
  // Counts stored before the split existed never match, so the first comment after it is written.
  assert.ok(!sameCounts(now, { items: 3, ready: 1, person: 1, open: 1, agent: 2 }));
  assert.ok(!sameCounts(now, null));
});

test('a form that changed after it was published is counted, listed and worth a comment', () => {
  const later = [{ ...rows[0], olderOnPortal: true }, ...rows.slice(1)];
  const now = countsOf(later);
  assert.equal(now.older, 1);
  assert.match(progressComment({ now, before: null }), /1 published form has changed since: the portal keeps the old one until it is published again\./);
  assert.ok(!sameCounts(now, countsOf(rows)));
  // Counts stored before this was counted match a catalog where nothing changed.
  const { older, ...before } = countsOf(rows);
  assert.ok(sameCounts(countsOf(rows), before));
  assert.deepEqual(whatIsLeft(later).changedSincePublished, ['Laptop <Pro>']);
  assert.deepEqual(whatIsLeft(rows).changedSincePublished, []);
});

test('what is left groups the decisions a person makes and lists what nobody explained', () => {
  const more = [...rows, { sysId: 'd', name: 'Access', status: 'same_except_flagged', by: 'baseline', scenarios: 3, differences: 0, published: false, flags: [{ kind: 'server_lookup', what: 'x' }, { kind: 'reference', what: 'y' }], firstDifference: '' }];
  const left = whatIsLeft(more, { reportUrl: 'https://x/wiki/p', limit: 1 });
  assert.equal(left.canGoNow, 1);
  assert.equal(left.waitForAPerson, 2);
  assert.equal(left.done, false);
  assert.deepEqual(left.decisionsWaiting[0], { kind: 'server_lookup', decision: 'a value ServiceNow looked up on its server while the form was filled in', itemCount: 2, examples: ['Access', 'Badge'] });
  assert.equal(left.decisionsWaiting[1].decision, 'a ServiceNow table with no Jira counterpart is asked as text');
  assert.deepEqual(left.notExplained, [{ item: 'Loan', status: 'Differs', firstDifference: 'amount: value differs' }]);
  assert.equal(left.notExplainedNotListed, 0);
  assert.deepEqual(left.notExplainedByStatus, { Differs: 1 });
  assert.equal(left.report, 'https://x/wiki/p');
  // Every reader is told what "can go on the portal" does not cover.
  assert.match(left.notCompared, /Approvals, routing and fulfilment .* are not compared/);
});

test('a kind the agent records has its own decision, and an unknown one the generic wording', () => {
  const held = (sysId, name, kind) => ({ ...rows[1], sysId, name, flags: [{ kind, what: 'x' }] });
  const left = whatIsLeft([held('p', 'P', 'value_after_submit'), held('q', 'Q', 'other')]);
  assert.deepEqual(left.decisionsWaiting.map((d) => d.decision).sort(), ['a difference the agent named', 'a value ServiceNow set while the form was filled in is set when the request is created']);
});

test('an unproven item says its difference was seen without the ServiceNow server', () => {
  const left = whatIsLeft([{ ...rows[2], status: 'unproven' }]);
  assert.deepEqual(left.notExplained, [{ item: 'Loan', status: 'Unproven', firstDifference: 'only a live check can decide, since its form uses code only ServiceNow can run; without that code, amount: value differs' }]);
  assert.deepEqual(left.notExplainedByStatus, { Unproven: 1 });
});

test('the first difference skips one that is the same once submitted', () => {
  const result = { diffs: [
    { var: 'requested_for', dim: 'value_live', example: { scenario: {}, snow: '@requester', jsm: '' } },
    { var: 'plant', dim: 'readOnly', example: { scenario: { plant: '', request_type: 'update' }, snow: true, jsm: false } },
  ] };
  assert.equal(firstDifferenceOf(result), 'plant: ServiceNow makes it read-only, JSM would let the requester change it, when plant = (empty), request_type = update');
  assert.match(firstDifferenceOf({ diffs: [result.diffs[0]] }), /^requested_for: while the form is filled in it shows "@requester" in ServiceNow and \(empty\) in JSM, when the form opens$/);
  assert.equal(firstDifferenceOf({ diffs: [{ var: '(form)', dim: 'submit', example: { scenario: { a: 'x' }, snow: 'accepted', jsm: 'blocked: b' } }] }), 'ServiceNow accepts the form, JSM stops it (blocked: b), when a = x');
  assert.equal(firstDifferenceOf({ diffs: [], losses: [{ detail: 'a script was not carried over' }] }), 'a script was not carried over');
});

test('a comment on an earlier work item does not count as the new one\'s last comment', () => {
  const last = { marked: 'ITO-1', counts: { same: 1 }, rev: 'r1', url: 'https://x.atlassian.net/browse/ITO-1' };
  assert.equal(lastReportOn(last, 'ITO-1'), last);
  assert.equal(lastReportOn(last, 'ITO-2'), null, 'the new work item gets its own first comment and link');
  assert.equal(lastReportOn(last, ''), null);
  assert.equal(lastReportOn(null, 'ITO-1'), null);
});

test('the processes behind the catalog are listed once each, most used first, and a nameless one is not a name', () => {
  const p = [
    { ...rows[0], afterSubmit: { workflow: 'Service Catalog Request', group: 'Hardware', delivery: '2 Days' } },
    { ...rows[1], afterSubmit: { flow: 'Badge request', group: 'Facilities' } },
    { ...rows[2], afterSubmit: { workflow: 'Service Catalog Request', group: 'Network' } },
    { ...rows[2], sysId: 'z', name: 'Z', afterSubmit: { flow: 'one this export does not name' } },
  ];
  assert.deepEqual(processesOf(p), [
    { kind: 'workflow', name: 'Service Catalog Request', itemCount: 2, groups: ['Hardware', 'Network'], examples: ['Laptop <Pro>', 'Loan'] },
    { kind: 'flow', name: 'Badge request', itemCount: 1, groups: ['Facilities'], examples: ['Badge'] },
  ]);
  assert.equal(whatIsLeft(p).processCount, 2);
  assert.equal(afterSubmitText(p[0].afterSubmit), 'runs the workflow "Service Catalog Request", gives it to the group "Hardware" and promises delivery in 2 days');
  assert.equal(afterSubmitText({ creates: 'incident' }), 'creates a record in incident');
  assert.equal(afterSubmitText({ flow: 'one this export does not name' }), 'runs a flow the export does not name');
  assert.equal(afterSubmitText(null), '');
});
