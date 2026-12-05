// The migration report says only what the stored results say, and escapes what ServiceNow sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportPage, progressComment, countsOf } from '../src/core/report.js';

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

test('the comment says what changed since the last one', () => {
  const now = countsOf(rows);
  assert.match(progressComment({ now, before: { ...now, ready: 0 }, reportUrl: 'x' }), /1 of 3 .* \(1 more than at the last update\)/);
  assert.ok(!/more than/.test(progressComment({ now, before: null, reportUrl: null })));
  assert.match(progressComment({ now, before: null, reportUrl: 'https://x/wiki/p' }), /The report lists every item/);
  assert.ok(!/The report lists/.test(progressComment({ now, before: null, reportUrl: null })));
});
