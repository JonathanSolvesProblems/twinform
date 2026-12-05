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

async function getRows(conn, table, query, fields) {
  const fetch = conn.fetch || forgeFetch;
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const url = `https://${conn.instance}/api/now/table/${table}?sysparm_query=${encodeURIComponent(query)}&sysparm_display_value=all&sysparm_exclude_reference_link=true&sysparm_limit=${PAGE}&sysparm_offset=${offset}${fields ? `&sysparm_fields=${fields.join(',')}` : ''}`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json', Authorization: `Basic ${Buffer.from(`${conn.user}:${conn.password}`).toString('base64')}` },
    });
    if (res.status === 401 || res.status === 403) throw new SnowError(`ServiceNow refused access to ${table} (${res.status}). The integration user needs read access to the catalog tables.`, { status: res.status, category: 'permission' });
    if (res.status === 429 || res.status >= 500) throw new SnowError(`ServiceNow returned ${res.status} on ${table}.`, { status: res.status, retryable: true });
    if (!res.ok) throw new SnowError(`ServiceNow returned ${res.status} on ${table}: ${(await res.text()).slice(0, 200)}`, { status: res.status, category: 'validation' });
    const body = await res.json();
    const page = body.result || [];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}

async function inChunks(conn, table, field, ids, extra = '') {
  const out = [];
  const list = [...new Set(ids)].filter(Boolean);
  for (let i = 0; i < list.length; i += IN_CHUNK) {
    const q = `${field}IN${list.slice(i, i + IN_CHUNK).join(',')}${extra ? `^${extra}` : ''}`;
    out.push(...(await getRows(conn, table, q)));
  }
  return out;
}

const val = (row, f) => (row[f] && typeof row[f] === 'object' ? row[f].value : row[f]) || '';

// itemQuery: an encoded query on sc_cat_item, e.g. "active=true^sc_catalogsLIKE<id>" or "nameIN...".
// conn and fetchFn let the same reader run outside Forge (tools/snow-read.js).
export async function readCatalog({ itemQuery = 'active=true', maxItems = 200, conn: given, fetchFn } = {}) {
  const conn = { ...(given || (await connection())), ...(fetchFn ? { fetch: fetchFn } : {}) };
  const items = (await getRows(conn, 'sc_cat_item', `${itemQuery}^sys_class_nameINsc_cat_item,sc_cat_item_producer^ORDERBYname`)).slice(0, maxItems);
  const itemIds = items.map((r) => val(r, 'sys_id'));
  const links = await inChunks(conn, 'io_set_item', 'sc_cat_item', itemIds);
  const setIds = links.map((r) => val(r, 'variable_set'));
  const sets = await inChunks(conn, 'item_option_new_set', 'sys_id', setIds);
  const vars = [
    ...(await inChunks(conn, 'item_option_new', 'cat_item', itemIds, 'active=true')),
    ...(await inChunks(conn, 'item_option_new', 'variable_set', setIds, 'active=true')),
  ];
  const choices = await inChunks(conn, 'question_choice', 'question', vars.map((r) => val(r, 'sys_id')));
  const policies = [
    ...(await inChunks(conn, 'catalog_ui_policy', 'catalog_item', itemIds, 'active=true')),
    ...(await inChunks(conn, 'catalog_ui_policy', 'variable_set', setIds, 'active=true')),
  ];
  const actions = await inChunks(conn, 'catalog_ui_policy_action', 'ui_policy', policies.map((r) => val(r, 'sys_id')));
  const scripts = [
    ...(await inChunks(conn, 'catalog_script_client', 'cat_item', itemIds, 'active=true')),
    ...(await inChunks(conn, 'catalog_script_client', 'variable_set', setIds, 'active=true')),
  ];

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

  // Choices that live in a table: copy the current rows as fixed choices, and say so.
  for (const item of catalog.items) {
    for (const v of item.variables) {
      if (v.choices.length) continue;
      if (v.choiceTable && v.choiceField) {
        const rows = await getRows(conn, 'sys_choice', `name=${v.choiceTable}^element=${v.choiceField}^inactive=false^language=en^ORDERBYsequence`);
        v.choices = rows.map((r, i) => ({ value: val(r, 'value'), label: val(r, 'label') || val(r, 'value'), order: i }));
        v.choicesCopiedFrom = `${v.choiceTable}.${v.choiceField}`;
      } else if (v.type === 'lookup_select' && v.lookupTable && v.lookupValue) {
        const rows = (await getRows(conn, v.lookupTable, v.referenceQual && !v.referenceQual.startsWith('javascript:') ? v.referenceQual : 'ORDERBYsys_id')).slice(0, 200);
        v.choices = rows.map((r, i) => ({ value: val(r, v.lookupValue), label: val(r, v.lookupLabel || v.lookupValue), order: i }));
        v.choicesCopiedFrom = v.lookupTable;
      }
    }
  }
  return catalog;
}

// One cheap call that proves the connection and the read access, for the admin page.
export async function testConnection() {
  const conn = await connection();
  const rows = await getRows(conn, 'sc_cat_item', 'active=true^ORDERBYname', ['sys_id', 'name']);
  return { instance: conn.instance, activeItems: rows.length };
}
