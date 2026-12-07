// The migration report says only what the stored results say, and escapes what ServiceNow sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportPage, progressComment, countsOf, whatIsLeft, firstDifferenceOf } from '../src/core/report.js';

const rows = [
  { sysId: 'a', name: 'Laptop <Pro>', status: 'same', by: 'agent', scenarios: 12, differences: 0, published: true, portalPath: '/servicedesk/customer/portal/1/create/7', flags: [], firstDifference: '' },
  { sysId: 'b', name: 'Badge', status: 'held_for_person', by: 'agent', scenarios: 4, differences: 2, published: false, flags: [{ kind: 'server_lookup', what: 'ServiceNow fills the office & desk.', proposal: 'Fill on creation.' }], firstDifference: '' },
  { sysId: 'c', name: 'Loan', status: 'differs', by: 'baseline', scenarios: 9, differences: 3, published: false, flags: [], firstDifference: 'amount: value differs' },
];

test('the page counts, groups and escapes', () => {
  const { title, body } = reportPage({ instance: 'dev1.service-now.com', readAt: '2026-12-05T04:00:00Z', rows, adminPath: '/jira/settings/apps/x/y', at: '2026-12-05T05:00:00Z' });
  assert.equal(title, 'Twinform migration report: dev1.service-now.com');
  assert.match(body, /<strong>1 of 3<\/strong> items can go/);
  assert.match(body, /Laptop &lt;Pro&gt;/);
  assert.match(body, /office &amp; desk/);
  assert.match(body, /Waiting for a person \(1\)/);
  assert.match(body, /Not explained yet \(1\)[\s\S]*amount: value differs/);
  assert.match(body, /href="\/servicedesk\/customer\/portal\/1\/create\/7"/);
  assert.match(body, /rebuilt 2 of the 3 items\. 1 is published/);
  assert.ok(!/<script/i.test(body));
});

test('the page says "are" for more than one published item', () => {
  const two = rows.map((r) => ({ ...r, published: true }));
  assert.match(reportPage({ instance: 'i', rows: two, adminPath: '/' }).body, /3 are published/);
});

test('an unproven item is not said to differ', () => {
  const body = (rs) => reportPage({ instance: 'i', rows: rs, adminPath: '/' }).body;
  assert.match(body(rows), /1 is not explained yet: 1 behaves differently for a reason nobody has named\./);
  const mixed = [...rows, { ...rows[2], sysId: 'd', name: 'Lease', status: 'unproven' }, { ...rows[2], sysId: 'e', name: 'Stop', status: 'unproven' }];
  assert.match(body(mixed), /3 are not explained yet: 1 behaves differently for a reason nobody has named, and 2 call the ServiceNow server, so only a live check can decide them\./);
});

test('the comment says what changed since the last one', () => {
  const now = countsOf(rows);
  assert.match(progressComment({ now, before: { ...now, ready: 0 }, reportUrl: 'x' }), /1 of 3 .* \(1 more than at the last update\)/);
  assert.ok(!/more than/.test(progressComment({ now, before: null, reportUrl: null })));
  assert.match(progressComment({ now, before: null, reportUrl: 'https://x/wiki/p' }), /The report lists every item/);
  assert.ok(!/The report lists/.test(progressComment({ now, before: null, reportUrl: null })));
});

test('what is left groups the decisions a person makes and lists what nobody explained', () => {
  const more = [...rows, { sysId: 'd', name: 'Access', status: 'same_except_flagged', by: 'baseline', scenarios: 3, differences: 0, published: false, flags: [{ kind: 'server_lookup', what: 'x' }, { kind: 'reference', what: 'y' }], firstDifference: '' }];
  const left = whatIsLeft(more, { reportUrl: 'https://x/wiki/p', limit: 1 });
  assert.equal(left.canGoNow, 1);
  assert.equal(left.waitForAPerson, 2);
  assert.equal(left.done, false);
  assert.deepEqual(left.decisionsWaiting[0], { kind: 'server_lookup', decision: 'a difference the agent named', itemCount: 2, examples: ['Access', 'Badge'] });
  assert.equal(left.decisionsWaiting[1].decision, 'a ServiceNow table with no Jira counterpart is asked as text');
  assert.deepEqual(left.notExplained, [{ item: 'Loan', status: 'Differs', firstDifference: 'amount: value differs' }]);
  assert.equal(left.notExplainedNotListed, 0);
  assert.deepEqual(left.notExplainedByStatus, { Differs: 1 });
  assert.equal(left.report, 'https://x/wiki/p');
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
