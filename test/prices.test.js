// Prices: read from both ServiceNow sources, shown on the JSM form as the portal shows them, and
// kept out of everything that decides whether an item behaves the same.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordFromTableApi, recordsFromXml } from '../src/core/snow/records.js';
import { buildCatalog } from '../src/core/snow/catalog.js';
import { priceTag, choiceLabel, itemPriceLine, withPrices, pricesSummary } from '../src/core/convert/prices.js';
import { buildFormDesign } from '../src/core/jsm/forms.js';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { parityForItem } from '../src/core/parity/run.js';
import { SAMPLE_CATALOG } from '../src/sample/catalog.js';

const cell = (value, display_value = value) => ({ value, display_value });

// The shape the Table API returns with sysparm_display_value=all (read off Apple iPhone 13 pro).
function iphone({ omit = 'false' } = {}) {
  const rows = [
    recordFromTableApi('sc_cat_item', { sys_id: cell('i1'), name: cell('Phone'), active: cell('true'), price: cell('999', '$999.00'), recurring_price: cell('45', '$45.00'), recurring_frequency: cell('monthly', 'Monthly'), omit_price: cell(omit) }),
    recordFromTableApi('item_option_new', { sys_id: cell('v1'), name: cell('storage'), question_text: cell('Choose the storage'), type: cell('3'), cat_item: cell('i1'), active: cell('true'), order: cell('100') }),
    recordFromTableApi('item_option_new', { sys_id: cell('v2'), name: cell('colour'), question_text: cell('Choose the colour'), type: cell('3'), cat_item: cell('i1'), active: cell('true'), order: cell('200') }),
    ...[['128', '128 GB', '0', '$0.00'], ['256', '256 GB', '100', '$100.00'], ['512', '512 GB', '300', '$300.00']].map(([value, text, misc, dv], i) =>
      recordFromTableApi('question_choice', { sys_id: cell(`c${i}`), question: cell('v1'), value: cell(value), text: cell(text), order: cell(String((i + 1) * 100)), misc: cell(misc, dv), rec_misc: cell('0', '$0.00'), inactive: cell('false') })),
    ...['green', 'gold'].map((value, i) =>
      recordFromTableApi('question_choice', { sys_id: cell(`k${i}`), question: cell('v2'), value: cell(value), text: cell(value), order: cell(String((i + 1) * 100)), misc: cell('0', '$0.00'), rec_misc: cell('0', '$0.00') })),
  ];
  return buildCatalog(rows).items[0];
}

test('the Table API path reads the item price, its recurring price and every priced choice', () => {
  const item = iphone();
  assert.equal(itemPriceLine(item), 'Price: $999.00 + $45.00 Monthly');
  assert.deepEqual(Object.keys(item.prices.choices), ['storage']);
  assert.deepEqual(item.variables[0].choices.map((c) => choiceLabel(item, 'storage', c)), ['128 GB', '256 GB [add $100.00]', '512 GB [add $300.00]']);
  assert.deepEqual(pricesSummary(item), { line: 'Price: $999.00 + $45.00 Monthly', pricedChoices: 2 });
});

test('prices stay off the variables, so a priced item keeps its fingerprint and its agent work', () => {
  const item = iphone();
  for (const v of item.variables) for (const c of v.choices) assert.deepEqual(Object.keys(c).sort(), ['inactive', 'label', 'order', 'value']);
});

test('an item that omits its price shows none, and its choices still show theirs', () => {
  const item = iphone({ omit: 'true' });
  assert.equal(itemPriceLine(item), null);
  assert.equal(pricesSummary(item).pricedChoices, 2);
});

test('an export carries the number only, so the price is written as a number, with no currency', () => {
  const xml = `<unload><sc_cat_item><sys_id>i9</sys_id><name>Big order</name><active>true</active><price>300000</price><recurring_price>0</recurring_price></sc_cat_item>
<item_option_new><sys_id>v9</sys_id><name>q</name><question_text>Q</question_text><type>6</type><cat_item>i9</cat_item><active>true</active></item_option_new></unload>`;
  const item = buildCatalog(recordsFromXml(xml)).items[0];
  assert.equal(itemPriceLine(item), 'Price: 300,000.00');
});

test('an item with no price carries no prices at all', () => {
  const item = SAMPLE_CATALOG.items.find((i) => i.name === 'VPN Access');
  assert.equal(item.prices, undefined);
  assert.equal(itemPriceLine(item), null);
  const plan = baselinePlan(item);
  assert.equal(withPrices(plan, item), plan);
});

test('a negative or recurring choice price is written the way the one-time price is', () => {
  assert.equal(priceTag({ price: { amount: -4, text: '$4.00' } }), ' [subtract $4.00]');
  assert.equal(priceTag({ recurring: { amount: 4, text: '$4.00' } }, 'Monthly'), ' [add $4.00 Monthly]');
  assert.equal(priceTag({ price: { amount: 10, text: '$10.00' }, recurring: { amount: 2, text: '$2.00' } }, 'Monthly'), ' [add $10.00 + $2.00 Monthly]');
  assert.equal(priceTag({ price: { amount: 10, text: '$10.00' }, recurring: { amount: -2, text: '$2.00' } }, 'Monthly'), ' [add $10.00, subtract $2.00 Monthly]');
  assert.equal(priceTag(null), '');
});

test('the published form opens with the price and labels the priced choices; parity is unchanged', () => {
  const item = SAMPLE_CATALOG.items.find((i) => i.name === 'Developer Laptop');
  assert.equal(itemPriceLine(item), 'Price: $1,899.00');
  const plan = baselinePlan(item);
  const priced = withPrices(plan, item);
  assert.equal(plan.questions.find((q) => q.var === 'operating_system').choices[0].label, 'macOS', 'the plan itself is not changed');
  const { design, map } = buildFormDesign(priced, { intro: itemPriceLine(item) });
  const os = design.questions[map.vars.operating_system.qid];
  assert.deepEqual(os.choices.map((c) => c.label), ['macOS [add $300.00]', 'Windows', 'Linux']);
  assert.deepEqual(design.layout[0].content[0], { type: 'paragraph', content: [{ type: 'text', text: 'Price: $1,899.00' }] });
  // Same sections, same conditions, same choice ids as the form parity checked.
  const plain = buildFormDesign(plan);
  assert.deepEqual(design.sections, plain.design.sections);
  assert.deepEqual(design.conditions, plain.design.conditions);
  assert.deepEqual(map, plain.map);
  const unpriced = { ...structuredClone(item), prices: undefined };
  assert.deepEqual(parityForItem(item, plan).counts, parityForItem(unpriced, baselinePlan(unpriced)).counts);
});

test('when the first section shows only under a condition, the price gets a section of its own', () => {
  const plan = {
    questions: [{ var: 'a', label: 'A', type: 'ts', cond: 'c1' }, { var: 'b', label: 'B', type: 'cs', choices: [{ value: 'y', label: 'Y' }] }],
    conditions: { c1: { t: 'sh', dnf: [[{ var: 'b', op: 'in', values: ['y'] }]] } },
  };
  const { design, map, problems } = buildFormDesign(plan, { intro: 'Price: $5.00' });
  assert.deepEqual(problems, []);
  assert.equal(design.layout.length, 3);
  assert.deepEqual(design.layout[0].content, [{ type: 'paragraph', content: [{ type: 'text', text: 'Price: $5.00' }] }]);
  assert.equal(design.sections['0'].conditions, undefined, 'the price section always shows');
  assert.deepEqual(Object.values(design.conditions)[0].o.sIds, ['1'], 'the condition still governs the section with A');
  assert.deepEqual(map.sections.map((s) => s.vars), [[], ['a'], ['b']]);
});
