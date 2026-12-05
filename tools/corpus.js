// The public corpus on the ServiceNow instance: the Service Catalog category tools/snow-load.js
// files exported applications under, and that tools/snow-read.js --corpus reads back.
import { createHash } from 'node:crypto';

export const CORPUS_CATEGORY = createHash('sha256').update('twinform public corpus').digest('hex').slice(0, 32);
