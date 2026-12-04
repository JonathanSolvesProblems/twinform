// Load an exported ServiceNow application or update set (a folder of XML files) into the catalog model.
import fs from 'node:fs';
import path from 'node:path';
import { recordsFromXml } from '../src/core/snow/records.js';
import { buildCatalog } from '../src/core/snow/catalog.js';

function* xmlFiles(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== '.git' && e.name !== 'node_modules') yield* xmlFiles(p); }
    else if (e.name.endsWith('.xml')) yield p;
  }
}

export function loadFolder(dir, source = {}) {
  const records = [];
  for (const f of xmlFiles(dir)) {
    try { records.push(...recordsFromXml(fs.readFileSync(f, 'utf8'))); } catch { /* not an update record */ }
  }
  return buildCatalog(records, { folder: dir, ...source });
}
