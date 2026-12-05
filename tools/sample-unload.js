// Writes the bundled sample catalog as a ServiceNow XML file.
// Load it on an instance: open any list (for example sc_cat_item.list), right-click a column
// header, Import XML, choose the file.
//   node tools/sample-unload.js [out.xml]

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { SAMPLE } from '../src/sample/catalog.js';
import { toUnloadXml } from '../src/sample/unload.js';

const out = process.argv[2] || 'data/sample/twinform-sample-catalog.xml';
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, toUnloadXml(SAMPLE.records, { at: new Date('2026-12-04T00:00:00Z') }));
console.log(`${SAMPLE.records.length} records, ${SAMPLE.items.length} items -> ${out}`);
