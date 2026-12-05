// Write catalog records as a ServiceNow XML export (<unload>), the format "Import XML" on
// any list accepts. Loading the sample this way puts the same items on a real instance,
// where the live check can compare them against what the stand-in predicted.

// The out-of-box "Service Catalog" record, so imported items show on the portal.
// Unverified until the sample is loaded into a real instance; the import still works
// without it, the items are then only reachable by URL.
export const SERVICE_CATALOG_ID = 'e0d08b13c3330100c8b837659bba8fb4';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function toUnloadXml(records, { at = new Date() } = {}) {
  const stamp = at.toISOString().replace('T', ' ').slice(0, 19);
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', `<unload unload_date="${stamp}">`];
  for (const r of records) {
    const v = { ...r.v };
    if (r.table === 'sc_cat_item') {
      v.sc_catalogs = v.sc_catalogs || SERVICE_CATALOG_ID;
      v.sys_class_name = 'sc_cat_item';
    }
    lines.push(`<${r.table} action="INSERT_OR_UPDATE">`);
    for (const [k, val] of Object.entries(v)) lines.push(`<${k}>${esc(val)}</${k}>`);
    lines.push(`</${r.table}>`);
  }
  lines.push('</unload>', '');
  return lines.join('\n');
}
