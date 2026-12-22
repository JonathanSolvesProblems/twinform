// Read a service catalog from a ServiceNow instance through the Table API, into the same
// catalog model the exported-XML path produces. Read-only: Twinform never writes to ServiceNow.

import { fetch as forgeFetch } from '@forge/api';
import { recordFromTableApi } from '../core/snow/records.js';
import { buildCatalog } from '../core/snow/catalog.js';
import { getSecret } from './store.js';

const PAGE = 500;
const IN_CHUNK = 40;

export class SnowError extends Error {
  constructor(message, { status, retryable = false, category = 'transient' } = {}) {
    super(message);
    this.status = status;
    this.isRetryable = retryable;
    this.errorCategory = category;
  }
}

export async function connection() {
  const c = await getSecret('conn:servicenow');
  if (!c || !c.instance) throw new SnowError('No ServiceNow instance is connected yet. Add it on the Twinform admin page.', { category: 'validation' });
  return c;
}

async function getRows(conn, table, query, fields, limit = Infinity) {
  const fetch = conn.fetch || forgeFetch;
  const rows = [];
  const size = Math.min(PAGE, limit);
  for (let offset = 0; rows.length < limit; offset += size) {
    const url = `https://${conn.instance}/api/now/table/${table}?sysparm_query=${encodeURIComponent(query)}&sysparm_display_value=all&sysparm_exclude_reference_link=true&sysparm_limit=${size}&sysparm_offset=${offset}${fields ? `&sysparm_fields=${fields.join(',')}` : ''}`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json', Authorization: `Basic ${Buffer.from(`${conn.user}:${conn.password}`).toString('base64')}` },
    });
    if (res.status === 401 || res.status === 403) throw new SnowError(`ServiceNow refused access to ${table} (${res.status}). The integration user needs read access to the catalog tables.`, { status: res.status, category: 'permission' });
    if (res.status === 429 || res.status >= 500) throw new SnowError(`ServiceNow returned ${res.status} on ${table}.`, { status: res.status, retryable: true });
    if (!res.ok) throw new SnowError(`ServiceNow returned ${res.status} on ${table}: ${(await res.text()).slice(0, 200)}`, { status: res.status, category: 'validation' });
    const body = await res.json();
    const page = body.result || [];
    rows.push(...page);
    if (page.length < size) break;
  }
  return rows.slice(0, limit);
}

// The chunks of one IN query are independent: ask for them together.
async function inChunks(conn, table, field, ids, extra = '') {
  const list = [...new Set(ids)].filter(Boolean);
  const qs = [];
  for (let i = 0; i < list.length; i += IN_CHUNK) qs.push(`${field}IN${list.slice(i, i + IN_CHUNK).join(',')}${extra ? `^${extra}` : ''}`);
  return (await Promise.all(qs.map((q) => getRows(conn, table, q)))).flat();
}

const val = (row, f) => (row[f] && typeof row[f] === 'object' ? row[f].value : row[f]) || '';

// itemQuery: an encoded query on sc_cat_item, e.g. "active=true^sc_catalogsLIKE<id>" or "nameIN...".
// conn and fetchFn let the same reader run outside Forge (tools/snow-read.js).
// One import reads at most MAX_ITEMS items. The catalog says when the query has more (truncated).
export const MAX_ITEMS = 500;
export async function readCatalog({ itemQuery = 'active=true', maxItems = MAX_ITEMS, conn: given, fetchFn } = {}) {
  const conn = { ...(given || (await connection())), ...(fetchFn ? { fetch: fetchFn } : {}) };
  const found = await getRows(conn, 'sc_cat_item', `${itemQuery}^sys_class_nameINsc_cat_item,sc_cat_item_producer^ORDERBYname`, undefined, maxItems + 1);
  const items = found.slice(0, maxItems);
  const itemIds = items.map((r) => val(r, 'sys_id'));
  // What hangs off the items directly, and the variable-set links, in one round.
  const [links, itemVars, itemPolicies, itemScripts] = await Promise.all([
    inChunks(conn, 'io_set_item', 'sc_cat_item', itemIds),
    inChunks(conn, 'item_option_new', 'cat_item', itemIds, 'active=true'),
    inChunks(conn, 'catalog_ui_policy', 'catalog_item', itemIds, 'active=true'),
    inChunks(conn, 'catalog_script_client', 'cat_item', itemIds, 'active=true'),
  ]);
  const setIds = links.map((r) => val(r, 'variable_set'));
  const [sets, setVars, setPolicies, setScripts] = await Promise.all([
    inChunks(conn, 'item_option_new_set', 'sys_id', setIds),
    inChunks(conn, 'item_option_new', 'variable_set', setIds, 'active=true'),
    inChunks(conn, 'catalog_ui_policy', 'variable_set', setIds, 'active=true'),
    inChunks(conn, 'catalog_script_client', 'variable_set', setIds, 'active=true'),
  ]);
  const vars = [...itemVars, ...setVars];
  const policies = [...itemPolicies, ...setPolicies];
  const scripts = [...itemScripts, ...setScripts];
  const [choices, actions] = await Promise.all([
    inChunks(conn, 'question_choice', 'question', vars.map((r) => val(r, 'sys_id'))),
    inChunks(conn, 'catalog_ui_policy_action', 'ui_policy', policies.map((r) => val(r, 'sys_id'))),
  ]);

  const records = [
    ...items.map((r) => recordFromTableApi(val(r, 'sys_class_name') || 'sc_cat_item', r)),
    ...links.map((r) => recordFromTableApi('io_set_item', r)),
    ...sets.map((r) => recordFromTableApi('item_option_new_set', r)),
    ...vars.map((r) => recordFromTableApi('item_option_new', r)),
    ...choices.map((r) => recordFromTableApi('question_choice', r)),
    ...policies.map((r) => recordFromTableApi('catalog_ui_policy', r)),
    ...actions.map((r) => recordFromTableApi('catalog_ui_policy_action', r)),
    ...scripts.map((r) => recordFromTableApi('catalog_script_client', r)),
  ];
  const catalog = buildCatalog(records, { instance: conn.instance, readAt: new Date().toISOString() });
  if (found.length > maxItems) catalog.truncated = maxItems;

  // Choices that live in a table: copy the current rows as fixed choices, and say so. Each
  // distinct source is read once, all of them together, and a lookup reads only its two fields.
  const reads = new Map();
  const once = (key, f) => { if (!reads.has(key)) reads.set(key, f()); return reads.get(key); };
  // A field's choice list can be defined on a parent table: catalog_ui_policy_action takes
  // its "mandatory" choices from sys_ui_policy_action. The nearest table that has one wins.
  const chainOf = (table) => once(`chain:${table}`, async () => {
    const chain = [table];
    let rows = await getRows(conn, 'sys_db_object', `name=${table}`, ['name', 'super_class'], 1);
    for (let hop = 0; hop < 6 && rows.length && val(rows[0], 'super_class'); hop++) {
      rows = await getRows(conn, 'sys_db_object', `sys_id=${val(rows[0], 'super_class')}`, ['name', 'super_class'], 1);
      if (rows.length) chain.push(val(rows[0], 'name'));
    }
    return chain;
  });
  const fills = [];
  // A lookup can name a table the instance does not have (a plugin removed, an application not
  // installed) or that the integration user cannot read. That variable gets no choices and says
  // why; it does not stop the import. A transient failure still does, so it can be retried.
  const unavailable = (v, table) => (e) => {
    if (e.errorCategory !== 'validation' && e.errorCategory !== 'permission') throw e;
    v.choicesUnavailable = { table, status: e.status, reason: e.errorCategory === 'permission' ? 'the integration user cannot read it' : 'the instance has no such table' };
  };
  for (const item of catalog.items) {
    for (const v of item.variables) {
      if (v.choices.length) continue;
      if (v.choiceTable && v.choiceField) {
        fills.push(once(`choice:${v.choiceTable}.${v.choiceField}`, async () => {
          const chain = await chainOf(v.choiceTable);
          const rows = await getRows(conn, 'sys_choice', `nameIN${chain.join(',')}^element=${v.choiceField}^inactive=false^language=en^ORDERBYsequence`, ['name', 'value', 'label']);
          const from = chain.find((t) => rows.some((r) => val(r, 'name') === t)) || v.choiceTable;
          return { rows: rows.filter((r) => val(r, 'name') === from), from };
        }).then(({ rows, from }) => {
            v.choices = rows.map((r, i) => ({ value: val(r, 'value'), label: val(r, 'label') || val(r, 'value'), order: i }));
            v.choicesCopiedFrom = `${from}.${v.choiceField}`;
          }, unavailable(v, v.choiceTable)));
      } else if (v.type === 'lookup_select' && v.lookupTable && v.lookupValue) {
        const q = v.referenceQual && !v.referenceQual.startsWith('javascript:') ? v.referenceQual : 'ORDERBYsys_id';
        const fields = [...new Set([v.lookupValue, v.lookupLabel || v.lookupValue])];
        fills.push(once(`lookup:${v.lookupTable}:${q}:${fields}`, () => getRows(conn, v.lookupTable, q, fields, 200))
          .then((rows) => {
            v.choices = rows.map((r, i) => ({ value: val(r, v.lookupValue), label: val(r, v.lookupLabel || v.lookupValue), order: i }));
            v.choicesCopiedFrom = v.lookupTable;
            // 200 rows came back: the table may hold more, and the copy would be cut short.
            if (rows.length >= 200) v.choicesTruncated = true;
          }, unavailable(v, v.lookupTable)));
      }
    }
  }
  await Promise.all(fills);
  return catalog;
}

// One cheap call that proves the connection and the read access, for the admin page.
export async function testConnection() {
  const conn = await connection();
  const rows = await getRows(conn, 'sc_cat_item', 'active=true^ORDERBYname', ['sys_id', 'name']);
  return { instance: conn.instance, activeItems: rows.length };
}
