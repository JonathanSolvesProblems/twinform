// The sample catalog the app bundles, so anyone can try Twinform without a ServiceNow
// instance. The items are written for this project. Each one is built on a pattern found
// in a real, public ServiceNow catalog (named in `pattern` below), because those patterns
// are what a literal translation gets wrong. tools/sample-update-set.js writes the same
// items as an update set, so they can be loaded into a real instance and graded there.

import { SampleCatalog } from './define.js';

export const PATTERNS = {
  'Developer Laptop': 'A client script that hides a field (NIH Tissue Resource Request, "Hide fields" scripts)',
  'Building Access Badge': 'Policies that read a hidden control variable a script sets (Loan Process, case_has_co_borrower)',
  'Software Purchase': 'Read-only fields a script computes (Loan Process, loan_amount)',
  'Vendor Account': 'A server lookup that fills fields (NIH Tissue Resource Request, GlideAjax contact lookup)',
  'New Starter Kit': 'A multi-row variable set (Loan Process, property_set)',
  'Shared Mailbox': 'Plain UI policies on a select box (both catalogs)',
  'VPN Access': 'A checkbox that makes a date mandatory, with reverse-if-false (both catalogs)',
};

const c = new SampleCatalog('Twinform sample catalog');

c.item({ name: 'Developer Laptop', shortDescription: 'A laptop set up for software development', category: 'Hardware', price: 1899, after: { flow: 'Laptop request: manager approves, then IT prepares it', group: 'Hardware', delivery: '5 Days' } })
  .variable('employment', 'select', 'Are you an employee or a contractor?', { mandatory: true, includeNone: true, choices: [['employee', 'Employee'], ['contractor', 'Contractor']] })
  .variable('operating_system', 'select', 'Operating system', { mandatory: true, includeNone: true, choices: [['macos', 'macOS', { price: 300 }], ['windows', 'Windows'], ['linux', 'Linux']] })
  .variable('docking_station', 'checkbox', 'Include a docking station')
  .variable('admin_rights', 'yes_no', 'Do you need local administrator rights?', { includeNone: true })
  .variable('admin_reason', 'multi_line', 'Why do you need administrator rights?')
  .variable('contract_end', 'date', 'Contract end date (the laptop comes back then)')
  .policy('Admin rights need a reason', 'admin_rights=Yes', [{ variable: 'admin_reason', visible: 'true', mandatory: 'true' }], { order: 100 })
  .policy('Contractors give an end date, no admin rights', 'employment=contractor', [
    { variable: 'contract_end', visible: 'true', mandatory: 'true' },
    { variable: 'admin_rights', visible: 'false', cleared: true },
  ], { order: 200 })
  .script('Linux ships without a dock', 'onChange', 'operating_system', `function onChange(control, oldValue, newValue, isLoading) {
  if (newValue == 'linux') {
    g_form.setValue('docking_station', 'false');
    g_form.setDisplay('docking_station', false);
  } else {
    g_form.setDisplay('docking_station', true);
  }
}`);

c.item({ name: 'Building Access Badge', shortDescription: 'Badge access to an office floor or a lab', category: 'Facilities', after: { flow: 'Badge request: facilities approves', group: 'Facilities', delivery: '1 Day' } })
  .variable('access_level', 'select', 'What access do you need?', { mandatory: true, includeNone: true, choices: [['standard', 'Office floors, business hours'], ['after_hours', 'Office floors, after hours'], ['lab', 'Hardware lab']] })
  .variable('restricted_area', 'checkbox', 'Restricted area (set by the form)')
  .variable('start_date', 'date', 'First day you need the badge', { mandatory: true })
  .variable('after_hours_reason', 'multi_line', 'Why do you need access outside business hours?')
  .variable('safety_training', 'date', 'Date you completed lab safety training')
  .variable('lab_supervisor', 'single_line', 'Lab supervisor who approves your access')
  .policy('Restricted areas need training and a supervisor', 'restricted_area=true', [
    { variable: 'safety_training', visible: 'true', mandatory: 'true' },
    { variable: 'lab_supervisor', visible: 'true', mandatory: 'true' },
  ])
  .policy('After hours needs a reason', 'access_level=after_hours^ORaccess_level=lab', [{ variable: 'after_hours_reason', visible: 'true', mandatory: 'true' }], { order: 200 })
  .script('Hide the restricted flag', 'onLoad', null, `function onLoad() {
  g_form.setDisplay('restricted_area', false);
}`)
  .script('Flag restricted areas', 'onChange', 'access_level', `function onChange(control, oldValue, newValue, isLoading) {
  g_form.setValue('restricted_area', newValue == 'lab' ? 'true' : 'false');
}`);

c.item({ name: 'Software Purchase', shortDescription: 'Buy seats of a paid application', category: 'Software', after: { flow: 'Software purchase: finance approves', group: 'Software Asset Management', delivery: '3 Days' } })
  .variable('product', 'select', 'Which application?', { mandatory: true, includeNone: true, choices: [['figma', 'Figma Professional'], ['jetbrains', 'JetBrains All Products'], ['acrobat', 'Adobe Acrobat Pro'], ['other', 'Something else']] })
  .variable('other_product', 'single_line', 'Name and link of the application')
  .variable('seats', 'single_line', 'Number of seats', { mandatory: true, default: '1' })
  .variable('unit_price', 'single_line', 'Price per seat per year (USD)', { readOnly: true })
  .variable('total_cost', 'single_line', 'Total per year (USD)', { readOnly: true })
  .variable('cost_center', 'single_line', 'Cost center to charge')
  .policy('Other software needs a name', 'product=other', [{ variable: 'other_product', visible: 'true', mandatory: 'true' }])
  .script('Price per seat', 'onChange', 'product', `function onChange(control, oldValue, newValue, isLoading) {
  var prices = { figma: 180, jetbrains: 299, acrobat: 240 };
  g_form.setValue('unit_price', prices[newValue] ? String(prices[newValue]) : '');
  var seats = parseInt(g_form.getValue('seats'), 10) || 0;
  g_form.setValue('total_cost', prices[newValue] ? String(prices[newValue] * seats) : '');
}`)
  .script('Total for the seats', 'onChange', 'seats', `function onChange(control, oldValue, newValue, isLoading) {
  if (isLoading) return;
  var price = parseInt(g_form.getValue('unit_price'), 10) || 0;
  var seats = parseInt(newValue, 10) || 0;
  g_form.setValue('total_cost', price ? String(price * seats) : '');
}`);

c.item({ name: 'Vendor Account', shortDescription: 'Set up a supplier so we can pay their invoices', category: 'Finance', after: { flow: 'Supplier set-up: finance checks the bank letter', group: 'Accounts Payable', delivery: '2 Days' } })
  .variable('vendor_name', 'single_line', 'Supplier legal name', { mandatory: true })
  .variable('tax_number', 'single_line', 'Supplier tax or VAT number', { mandatory: true })
  .variable('vendor_id', 'single_line', 'Existing supplier number (filled in for you)', { readOnly: true })
  .variable('payment_terms', 'select', 'Payment terms', { choices: [['net30', 'Net 30'], ['net45', 'Net 45'], ['net60', 'Net 60']] })
  .variable('bank_letter', 'attachment', 'Bank confirmation letter', { mandatory: true })
  .script('Look up the supplier', 'onChange', 'tax_number', `function onChange(control, oldValue, newValue, isLoading) {
  if (isLoading || newValue == '') return;
  var ga = new GlideAjax('VendorLookup');
  ga.addParam('sysparm_name', 'byTaxNumber');
  ga.addParam('sysparm_tax', newValue);
  ga.getXMLAnswer(function(answer) {
    g_form.setValue('vendor_id', answer || '');
    if (answer) g_form.addInfoMessage('This supplier already exists as ' + answer + '.');
  });
}`);

c.item({ name: 'New Starter Kit', shortDescription: 'Everything a new hire needs on day one', category: 'Onboarding', after: { flow: 'New starter: one task for each team', group: 'HR Operations', delivery: '5 Days' } })
  .variableSet('kit_items', 'Equipment', 'one_to_many')
  .variable('starter_name', 'single_line', 'New starter full name', { mandatory: true, order: 100 })
  .variable('start_day', 'date', 'Start date', { mandatory: true, order: 200 })
  .variable('works_remote', 'yes_no', 'Will they work remotely?', { mandatory: true, includeNone: true, order: 300 })
  .variable('shipping_address', 'multi_line', 'Where should the equipment be shipped?', { order: 400 })
  .variable('kit_item', 'select', 'Item', { set: 'kit_items', mandatory: true, choices: [['monitor', 'Monitor'], ['headset', 'Headset'], ['keyboard', 'Keyboard'], ['chair', 'Desk chair']] })
  .variable('kit_quantity', 'single_line', 'Quantity', { set: 'kit_items', mandatory: true, default: '1' })
  .policy('Remote starters get it shipped', 'works_remote=Yes', [{ variable: 'shipping_address', visible: 'true', mandatory: 'true' }]);

c.item({ name: 'Shared Mailbox', shortDescription: 'A mailbox several people can read and send from', category: 'Email', after: { flow: 'Mailbox request', group: 'Messaging', delivery: '4 Hours' } })
  .variable('mailbox_type', 'select', 'What is it for?', { mandatory: true, includeNone: true, choices: [['team', 'A team'], ['project', 'A project'], ['external', 'Talking to customers']] })
  .variable('mailbox_address', 'single_line', 'Address you would like', { mandatory: true })
  .variable('team_name', 'single_line', 'Team that owns it')
  .variable('project_end', 'date', 'When does the project end?')
  .variable('customer_signature', 'multi_line', 'Signature customers will see')
  .policy('Team mailboxes name the team', 'mailbox_type=team', [{ variable: 'team_name', visible: 'true', mandatory: 'true' }])
  .policy('Project mailboxes end', 'mailbox_type=project', [{ variable: 'project_end', visible: 'true', mandatory: 'true' }], { order: 200 })
  .policy('External mailboxes need a signature', 'mailbox_type=external', [{ variable: 'customer_signature', visible: 'true' }], { order: 300 });

c.item({ name: 'VPN Access', shortDescription: 'Connect to internal systems from outside the office', category: 'Network', after: { flow: 'VPN request: manager approves', group: 'Network', delivery: '1 Day' } })
  .variable('vpn_profile', 'multiple_choice', 'Which network?', { choices: [['corporate', 'Corporate'], ['engineering', 'Engineering'], ['finance', 'Finance systems']] })
  .variable('temporary', 'checkbox', 'Only for a limited time')
  .variable('access_until', 'date', 'Access ends on')
  .variable('finance_approver', 'single_line', 'Finance manager who approves')
  .policy('Temporary access ends', 'temporary=true', [{ variable: 'access_until', visible: 'true', mandatory: 'true' }])
  .policy('Finance needs an approver', 'vpn_profile=finance', [{ variable: 'finance_approver', visible: 'true', mandatory: 'true' }], { order: 200 });

export const SAMPLE = c;
export const SAMPLE_CATALOG = c.catalog();
