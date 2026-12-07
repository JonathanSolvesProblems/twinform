// Prices, carried into the JSM form the way ServiceNow's portal shows them: a choice that costs
// more says so in its label ("256 GB [add $100.00]"; the portal writes "256 GB[ add $100.00 ]"),
// and the item's own price opens the form. They change no answer and no rule, so parity never
// reads them and they are added only when the form is written: agent work stays current.
//
// What does not carry over: JSM keeps no order total and records no price on the request, so a
// requester sees each price but nothing adds them up. The admin page says so on the item.

// "$100.00", "$4.00 Monthly".
const part = (m, frequency) => `${m.text}${frequency ? ` ${frequency}` : ''}`;

// " [add $100.00]", " [subtract $4.00]", " [add $4.00 Monthly]", or '' for a choice with no price.
// The one-time form is the live portal's (gallery capture snow-form.png, Apple iPhone 13 pro); the
// subtract and recurring forms follow it, with no active item on the instance to compare against.
export function priceTag(p, frequency = '') {
  if (!p || (!p.price && !p.recurring)) return '';
  const parts = [];
  if (p.price) parts.push({ neg: p.price.amount < 0, text: part(p.price) });
  if (p.recurring) parts.push({ neg: p.recurring.amount < 0, text: part(p.recurring, frequency) });
  if (parts.length === 2 && parts[0].neg === parts[1].neg) return ` [${parts[0].neg ? 'subtract' : 'add'} ${parts[0].text} + ${parts[1].text}]`;
  return ` [${parts.map((x) => `${x.neg ? 'subtract' : 'add'} ${x.text}`).join(', ')}]`;
}

// The label a requester sees for one choice of one variable on the published form.
export function choiceLabel(item, varName, choice) {
  const label = choice.label || choice.value;
  const p = item?.prices?.choices?.[varName]?.[choice.value];
  return p ? `${label}${priceTag(p, item.prices.frequency || '')}` : label;
}

// "Price: $999.00 + $45.00 Monthly", or null when ServiceNow shows no price for the item.
export function itemPriceLine(item) {
  const p = item?.prices;
  if (!p || (!p.price && !p.recurring)) return null;
  const parts = [];
  if (p.price) parts.push(part(p.price));
  if (p.recurring) parts.push(part(p.recurring, p.frequency));
  return `Price: ${parts.join(' + ')}`;
}

// The plan with every priced choice labelled; the plan passed in is not changed.
export function withPrices(plan, item) {
  if (!item?.prices?.choices) return plan;
  return {
    ...plan,
    questions: plan.questions.map((q) => (q.choices && item.prices.choices[q.var]
      ? { ...q, choices: q.choices.map((c) => ({ ...c, label: choiceLabel(item, q.var, c) })) }
      : q)),
  };
}

// For the admin page: the item's price line and how many choices carry a price, or null.
export function pricesSummary(item) {
  const line = itemPriceLine(item);
  const pricedChoices = Object.values(item?.prices?.choices || {}).reduce((s, ch) => s + Object.keys(ch).length, 0);
  if (!line && !pricedChoices) return null;
  return { line, pricedChoices };
}
