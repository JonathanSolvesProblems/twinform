// The literal copy of one sample item, put on the JSM portal beside Twinform's rebuild for
// comparison only: the same questions, field for field, with none of ServiceNow's rules. It is the
// "literal translation" tier of the ablation (baselinePlan), built into a form the way Twinform
// builds every form (buildFormDesign). It exists so the gallery and the video can show, on the
// real portal and not in a simulator, the failure Twinform removes: on the literal copy of
// Developer Laptop, Linux still asks about a docking station.
//
// Twinform's own publish path refuses this form, because parity says it differs. So it is written
// here, from outside the app, with the account's API token, under a name and help text that say
// what it is. tools/live-jsm.js grades only request types whose help text says Twinform rebuilt
// them, so it leaves this one alone.
//
//   node tools/literal-copy.js --site <site>                 make it (or report the one there)
//   node tools/literal-copy.js --site <site> --remove        delete it and its form
//   [--item "Developer Laptop"]                              another sample item
// Credentials: ATLASSIAN_EMAIL and ATLASSIAN_API_TOKEN (or FORGE_EMAIL and FORGE_API_TOKEN), read
// from the environment and never printed. Writes devpost/gallery/captures/literal-copy.json (ids
// only, no site address).

import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { baselinePlan } from '../src/core/convert/baseline.js';
import { buildFormDesign } from '../src/core/jsm/forms.js';
import { parityForItem } from '../src/core/parity/run.js';
import { SAMPLE_CATALOG } from '../src/sample/catalog.js';

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const SITE = arg('--site');
const ITEM = arg('--item') || 'Developer Laptop';
const REMOVE = process.argv.includes('--remove');
const OUT = 'devpost/gallery/captures/literal-copy.json';
const TWINFORM_HELP = 'Rebuilt from ServiceNow by Twinform.';
const HELP = 'Literal copy for comparison: the ServiceNow questions field for field, without its rules. Not published by Twinform.';

const email = process.env.ATLASSIAN_EMAIL || process.env.FORGE_EMAIL;
const token = process.env.ATLASSIAN_API_TOKEN || process.env.FORGE_API_TOKEN;
if (!SITE || !/^[a-z0-9-]+$/.test(SITE)) { console.error('Give --site, the site name before .atlassian.net.'); process.exit(2); }
if (!email || !token) { console.error('Set ATLASSIAN_EMAIL and ATLASSIAN_API_TOKEN.'); process.exit(2); }
const AUTH = `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`;
const BASE = `https://${SITE}.atlassian.net`;

async function call(url, { method = 'GET', body } = {}) {
  const r = await fetch(url, {
    method,
    headers: { Authorization: AUTH, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), 'X-ExperimentalApi': 'opt-in' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${url.replace(BASE, '')}: ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

const all = async (path) => {
  const out = [];
  for (let start = 0; ; start += 50) {
    const page = await call(`${BASE}${path}${path.includes('?') ? '&' : '?'}start=${start}&limit=50`);
    out.push(...page.values);
    if (page.isLastPage !== false || !page.values.length) return out;
  }
};

const item = (SAMPLE_CATALOG.items || SAMPLE_CATALOG).find((i) => i.name === ITEM);
if (!item) throw new Error(`No sample item called "${ITEM}".`);
const name = `${ITEM} (literal copy)`;

// Twinform's rebuild of the item tells which service space to use and which work type.
let desk = null, rebuilt = null, copy = null;
for (const d of await all('/rest/servicedeskapi/servicedesk')) {
  const types = await all(`/rest/servicedeskapi/servicedesk/${d.id}/requesttype`);
  const r = types.find((t) => t.name === ITEM && (t.helpText || '').includes(TWINFORM_HELP));
  if (r) { desk = d; rebuilt = r; copy = types.find((t) => t.name === name) || null; break; }
}
if (!rebuilt) throw new Error(`Twinform has not published "${ITEM}" on this site, so there is nothing to compare the copy with.`);
const cloudId = (await call(`${BASE}/_edge/tenant_info`)).cloudId;
const FORMS = `https://api.atlassian.com/jira/forms/cloud/${cloudId}/project/${desk.projectKey}`;
const saved = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : null;

if (REMOVE) {
  if (!copy) { console.log(`No "${name}" on this site; nothing to remove.`); process.exit(0); }
  if (saved?.formId && String(saved.requestTypeId) === String(copy.id)) await call(`${FORMS}/form/${saved.formId}`, { method: 'DELETE' }).catch((e) => console.log(`form: ${e.message}`));
  await call(`${BASE}/rest/servicedeskapi/servicedesk/${desk.id}/requesttype/${copy.id}`, { method: 'DELETE' });
  console.log(`removed request type ${copy.id} ("${name}")`);
  process.exit(0);
}

// The literal plan, checked first: this copy is only worth showing if parity says it differs.
const plan = baselinePlan(item);
const parity = parityForItem(item, plan);
if (parity.status === 'same') throw new Error(`The literal copy of "${ITEM}" already behaves the same; there is no failure to show.`);
const { design } = buildFormDesign(plan);

if (!copy) {
  copy = await call(`${BASE}/rest/servicedeskapi/servicedesk/${desk.id}/requesttype`, {
    method: 'POST',
    body: { issueTypeId: rebuilt.issueTypeId, name, description: `${ITEM}, as a literal copy would rebuild it.`, helpText: HELP },
  });
}
let formId = saved && String(saved.requestTypeId) === String(copy.id) ? saved.formId : null;
const body = { design, publish: { portal: { portalRequestTypeIds: [Number(copy.id)], submitOnCreate: true, validateOnCreate: true } } };
const form = formId ? await call(`${FORMS}/form/${formId}`, { method: 'PUT', body }) : await call(`${FORMS}/form`, { method: 'POST', body });
formId = form?.id || formId;

const record = {
  item: ITEM, requestTypeId: String(copy.id), serviceDeskId: String(desk.id), formId, rebuiltRequestTypeId: String(rebuilt.id),
  literalStatus: parity.status, firstDifference: parity.diffs[0] ? { variable: parity.diffs[0].var, dimension: parity.diffs[0].dim, example: parity.diffs[0].example } : null,
  at: new Date().toISOString(),
};
writeFileSync(OUT, `${JSON.stringify(record, null, 1)}\n`);
console.log(`literal copy: request type ${copy.id}, form ${formId}, portal path /servicedesk/customer/portal/${desk.id}/create/${copy.id}; parity says ${parity.status}`);
