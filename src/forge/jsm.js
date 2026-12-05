// Jira Service Management writes: request types, form templates on the project, published
// to the request type; and reads of a submitted request's form answers.
// Forms REST API from Forge: requestJira with the /forms/... resource path (no cloud id).

import { asApp, asUser, route } from '@forge/api';

export class JsmError extends Error {
  constructor(message, { status, retryable = false, category = 'transient' } = {}) {
    super(message);
    this.status = status;
    this.isRetryable = retryable;
    this.errorCategory = category;
  }
}

async function call(path, { method = 'GET', body, asUser: asUserCall = false } = {}) {
  const client = asUserCall ? asUser() : asApp();
  const res = await client.requestJira(path, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-ExperimentalApi': 'opt-in' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) {
    const category = res.status === 401 || res.status === 403 ? 'permission' : res.status === 429 || res.status >= 500 ? 'transient' : 'validation';
    const shown = typeof path === 'string' ? path : path?.value || String(path);
    throw new JsmError(`${method} ${shown} -> ${res.status}: ${text.slice(0, 300)}`, { status: res.status, retryable: category === 'transient', category });
  }
  return text ? JSON.parse(text) : null;
}

export async function serviceDesks() {
  const r = await call(route`/rest/servicedeskapi/servicedesk?limit=100`);
  return (r.values || []).map((x) => ({ id: String(x.id), projectKey: x.projectKey, projectName: x.projectName }));
}

export async function serviceDeskFor(projectKey) {
  const r = await call(route`/rest/servicedeskapi/servicedesk?limit=100`);
  const sd = (r.values || []).find((x) => x.projectKey === projectKey);
  if (!sd) throw new JsmError(`No service project with key ${projectKey}.`, { category: 'validation' });
  return sd;
}

export async function requestTypes(serviceDeskId) {
  const out = [];
  for (let start = 0; ; start += 50) {
    const r = await call(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype?start=${start}&limit=50`);
    out.push(...(r.values || []));
    if (r.isLastPage !== false) break;
  }
  return out;
}

// The issue type most request types in the project use (normally "Service Request").
async function issueTypeFor(serviceDeskId, existing) {
  const counts = new Map();
  for (const rt of existing) counts.set(rt.issueTypeId, (counts.get(rt.issueTypeId) || 0) + 1);
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (best) return best[0];
  throw new JsmError('The service project has no request type to take an issue type from; add one request type by hand first.', { category: 'validation' });
}

export async function ensureRequestType(serviceDeskId, { name, description, helpText }) {
  const existing = await requestTypes(serviceDeskId);
  const found = existing.find((rt) => rt.name === name);
  if (found) return { requestType: found, created: false };
  const issueTypeId = await issueTypeFor(serviceDeskId, existing);
  const rt = await call(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype`, {
    method: 'POST',
    body: { issueTypeId, name: name.slice(0, 60), description: (description || '').slice(0, 250), helpText: (helpText || '').slice(0, 250) },
  });
  return { requestType: rt, created: true };
}

export async function saveFormTemplate(projectKey, design, requestTypeId, existingFormId) {
  const body = {
    design,
    publish: {
      portal: { portalRequestTypeIds: [Number(requestTypeId)], submitOnCreate: true, validateOnCreate: true },
    },
  };
  if (existingFormId) {
    return call(route`/forms/project/${projectKey}/form/${existingFormId}`, { method: 'PUT', body });
  }
  return call(route`/forms/project/${projectKey}/form`, { method: 'POST', body });
}

export async function getFormTemplate(projectKey, formId) {
  return call(route`/forms/project/${projectKey}/form/${formId}`);
}

export async function formsOnIssue(issueKey) {
  return call(route`/forms/issue/${issueKey}/form`);
}

export async function getIssueForm(issueKey, formId) {
  return call(route`/forms/issue/${issueKey}/form/${formId}`);
}

// The Forms API reads a user answer as {users: [{id, name}]} and documents two shapes for writing
// one: account ids as strings (FormAnswerRequest) or as {id} objects (FormAnswer). Strings first.
const userObjects = (answers) => Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, a.users ? { users: a.users.map((id) => ({ id })) } : a]));

export async function saveIssueFormAnswers(issueKey, formId, answers, { wasSubmitted }) {
  if (wasSubmitted) await call(route`/forms/issue/${issueKey}/form/${formId}/action/reopen`, { method: 'PUT' });
  try {
    await call(route`/forms/issue/${issueKey}/form/${formId}`, { method: 'PUT', body: { answers } });
  } catch (e) {
    if (!Object.values(answers).some((a) => a.users)) throw e;
    await call(route`/forms/issue/${issueKey}/form/${formId}`, { method: 'PUT', body: { answers: userObjects(answers) } });
  }
  if (wasSubmitted) await call(route`/forms/issue/${issueKey}/form/${formId}/action/submit`, { method: 'PUT' });
}

export async function internalComment(issueKey, text) {
  return call(route`/rest/servicedeskapi/request/${issueKey}/comment`, { method: 'POST', body: { body: text, public: false } });
}

export async function issueRequestType(issueKey) {
  const r = await call(route`/rest/servicedeskapi/request/${issueKey}?expand=requestType`);
  return { requestTypeId: String(r.requestTypeId || r.requestType?.id || ''), serviceDeskId: String(r.serviceDeskId || ''), reporter: r.reporter?.accountId || '' };
}
