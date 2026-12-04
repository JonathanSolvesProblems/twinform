// One record shape for both ServiceNow sources: an exported update set (XML files)
// and the Table API (JSON with sysparm_display_value=all).
//
// Record: { table, sysId, v: { field: value }, dv: { field: displayValue } }

import { XMLParser } from 'fast-xml-parser';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  isArray: () => false,
});

function text(node) {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'object' && '#text' in node) return String(node['#text']);
  return '';
}

function fromXmlElement(table, el) {
  const v = {};
  const dv = {};
  for (const [k, node] of Object.entries(el)) {
    if (k.startsWith('@')) continue;
    v[k] = text(node).trim();
    if (node && typeof node === 'object' && node['@display_value'] != null) {
      dv[k] = String(node['@display_value']);
    }
  }
  return { table, sysId: v.sys_id || '', v, dv };
}

// Parse one update-set XML document (one <record_update>, or an <unload> export of many).
export function recordsFromXml(xml) {
  const doc = parser.parse(xml);
  const out = [];
  const containers = [];
  if (doc.record_update) containers.push(doc.record_update);
  if (doc.unload) containers.push(doc.unload);
  for (const c of containers) {
    for (const [tag, node] of Object.entries(c)) {
      if (tag.startsWith('@') || tag === '#text') continue;
      const els = Array.isArray(node) ? node : [node];
      for (const el of els) {
        if (!el || typeof el !== 'object') continue;
        const action = el['@action'];
        if (action === 'delete_multiple' || action === 'DELETE') continue;
        const rec = fromXmlElement(tag, el);
        if (rec.sysId) out.push(rec);
      }
    }
  }
  return out;
}

// Normalise one Table API row fetched with sysparm_display_value=all.
export function recordFromTableApi(table, row) {
  const v = {};
  const dv = {};
  for (const [k, cell] of Object.entries(row)) {
    if (cell && typeof cell === 'object' && 'value' in cell) {
      v[k] = cell.value == null ? '' : String(cell.value);
      if (cell.display_value != null && cell.display_value !== cell.value) dv[k] = String(cell.display_value);
    } else {
      v[k] = cell == null ? '' : String(cell);
    }
  }
  return { table, sysId: v.sys_id || '', v, dv };
}
