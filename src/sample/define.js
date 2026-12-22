// A small builder for catalog items written by hand. It emits ServiceNow records (the same
// shape the readers produce), so one definition yields both the catalog model the app
// bundles and an update set that loads the same items into a real ServiceNow instance.

import { createHash } from 'node:crypto';
import { VAR_TYPES, buildCatalog } from '../core/snow/catalog.js';

const TYPE_CODE = Object.fromEntries(Object.entries(VAR_TYPES).map(([code, name]) => [name, code]));
export const sysId = (...parts) => createHash('md5').update(parts.join('|')).digest('hex');
// 1899 -> "$1,899.00"; -4 -> "($4.00)", as the Table API displays a price.
const dollars = (n) => {
  const t = `$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return n < 0 ? `(${t})` : t;
};

export class SampleCatalog {
  constructor(name) {
    this.name = name;
    this.records = [];
    this.items = [];
  }

  add(table, v, dv = {}) {
    const rec = { table, sysId: v.sys_id, v: { ...v }, dv };
    this.records.push(rec);
    return rec;
  }

  // price, recurringPrice: numbers in dollars; frequency: ServiceNow's value, e.g. 'monthly'.
  // after: what happens once it is submitted ({ flow, group, delivery }), by name.
  item({ name, shortDescription = '', description = '', category = 'Hardware', price = 0, recurringPrice = 0, frequency = '', after = {} }) {
    const id = sysId('item', name);
    // Category, flow and group stay empty in the record (none of them exists on a fresh instance);
    // the display values keep their names for the admin page. Prices are displayed as an instance in US
    // dollars displays them.
    this.add('sc_cat_item', {
      sys_id: id, name, short_description: shortDescription, description, active: 'true', category: '',
      price: String(price), recurring_price: String(recurringPrice), recurring_frequency: frequency,
    }, { category, price: dollars(price), recurring_price: dollars(recurringPrice), ...(frequency ? { recurring_frequency: frequency.replace(/^\w/, (x) => x.toUpperCase()) } : {}),
      ...(after.flow ? { flow_designer_flow: after.flow } : {}), ...(after.group ? { group: after.group } : {}), ...(after.delivery ? { delivery_time: after.delivery } : {}) });
    const item = new SampleItem(this, id, name);
    this.items.push(item);
    return item;
  }

  catalog() {
    return buildCatalog(this.records, { sample: this.name });
  }
}

class SampleItem {
  constructor(cat, id, name) {
    this.cat = cat;
    this.id = id;
    this.name = name;
    this.order = 100;
    this.vars = new Map();
    this.sets = new Map();
  }

  variable(name, type, label, opts = {}) {
    if (!TYPE_CODE[type]) throw new Error(`unknown variable type ${type}`);
    const id = sysId('var', this.name, opts.set || '', name);
    const v = {
      sys_id: id, name, question_text: label, type: TYPE_CODE[type], order: String(opts.order ?? (this.order += 100)),
      mandatory: opts.mandatory ? 'true' : 'false', active: 'true', read_only: opts.readOnly ? 'true' : 'false',
      default_value: opts.default ?? '', include_none: opts.includeNone ? 'true' : 'false', do_not_select_first: opts.doNotSelectFirst ? 'true' : 'false',
      help_text: opts.help ?? '', reference: opts.reference ?? '', cat_item: opts.set ? '' : this.id, variable_set: opts.set ? this.sets.get(opts.set) : '',
    };
    if (opts.set && !this.sets.has(opts.set)) throw new Error(`variable ${name} names unknown set ${opts.set}`);
    this.cat.add('item_option_new', v);
    // A choice is 'value', ['value', 'Label'], or ['value', 'Label', { price, recurring }] (dollars).
    (opts.choices || []).forEach((c, i) => {
      const [value, text, p = {}] = Array.isArray(c) ? c : [c, c];
      this.cat.add('question_choice', {
        sys_id: sysId('choice', id, value), question: id, value, text, order: String((i + 1) * 100),
        misc: String(p.price || 0), rec_misc: String(p.recurring || 0),
      }, { misc: dollars(p.price || 0), rec_misc: dollars(p.recurring || 0) });
    });
    this.vars.set(name, id);
    return this;
  }

  // A multi-row (one_to_many) or single-row variable set attached to this item.
  variableSet(name, title, type = 'one_to_one') {
    const id = sysId('set', this.name, name);
    this.cat.add('item_option_new_set', { sys_id: id, internal_name: name, title, type, order: '100' });
    this.cat.add('io_set_item', { sys_id: sysId('io', this.name, name), sc_cat_item: this.id, variable_set: id, order: String(this.order += 100) });
    this.sets.set(name, id);
    return this;
  }

  // condition: "employee_type=Contractor^admin_rights=Yes" with variable names; ^OR and ^NQ allowed.
  policy(name, condition, actions, { reverse = true, onLoad = true, order = 100, scriptTrue = '', scriptFalse = '', uiType = '10' } = {}) {
    const id = sysId('policy', this.name, name);
    const cond = condition.replace(/(^|\^OR|\^NQ|\^)([a-z_][a-z0-9_]*)(?=ISNOTEMPTY|ISEMPTY|STARTSWITH|ENDSWITH|NOT LIKE|LIKE|!=|>=|<=|=|>|<)/g, (m, sep, v) => {
      if (!this.vars.has(v)) throw new Error(`policy "${name}" reads unknown variable ${v}`);
      return `${sep}IO:${this.vars.get(v)}`;
    });
    this.cat.add('catalog_ui_policy', {
      sys_id: id, short_description: name, catalog_item: this.id, applies_to: 'item', active: 'true', applies_catalog: 'true',
      catalog_conditions: `${cond}^EQ`, on_load: onLoad ? 'true' : 'false', reverse_if_false: reverse ? 'true' : 'false',
      order: String(order), run_scripts: scriptTrue || scriptFalse ? 'true' : 'false', script_true: scriptTrue, script_false: scriptFalse, ui_type: uiType,
    });
    actions.forEach((a, i) => {
      if (!this.vars.has(a.variable)) throw new Error(`policy "${name}" acts on unknown variable ${a.variable}`);
      this.cat.add('catalog_ui_policy_action', {
        sys_id: sysId('action', id, a.variable), ui_policy: id, catalog_item: this.id, variable: a.variable,
        catalog_variable: `IO:${this.vars.get(a.variable)}`, visible: a.visible ?? 'ignore', mandatory: a.mandatory ?? 'ignore',
        disabled: a.readOnly ?? 'ignore', cleared: a.cleared ? 'true' : 'false', order: String((i + 1) * 100),
      });
    });
    return this;
  }

  script(name, type, variable, script, { uiType = '10' } = {}) {
    if (variable && !this.vars.has(variable)) throw new Error(`script "${name}" watches unknown variable ${variable}`);
    this.cat.add('catalog_script_client', {
      sys_id: sysId('script', this.name, name), name, type, cat_item: this.id, applies_to: 'item', active: 'true', applies_catalog: 'true',
      cat_variable: variable ? `IO:${this.vars.get(variable)}` : '', ui_type: uiType, script, order: '100',
    });
    return this;
  }
}
