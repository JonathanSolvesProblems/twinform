// Jira Service Management writes: request types, form templates on the project, published
// to the request type; and reads of a submitted request's form answers.
// Forms REST API from Forge: requestJira with the /forms/... resource path (no cloud id).

import { asApp, asUser, route } from '@forge/api';

export class JsmError extends Error {
  constructor(message, { status, retryable = false, category = 'transient', takenBy } = {}) {
    super(message);
    this.status = status;
    this.isRetryable = retryable;
    this.errorCategory = category;
    if (takenBy) this.takenBy = takenBy; // the request type that already has the name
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

// Whether the person calling (a Rovo or MCP request, run as that user) is a Jira administrator,
// the people who can open Twinform's admin page. ok is false, with the reason, when it cannot be
// confirmed: the caller then gets a refusal, never the action.
export async function callerIsJiraAdmin() {
  try {
    const r = await call(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, { asUser: true });
    return r?.permissions?.ADMINISTER?.havePermission === true ? { ok: true } : { ok: false, reason: 'not a Jira administrator' };
  } catch (e) {
    console.error(`permission check: ${e.status || ''} ${String(e.message || e).slice(0, 200)}`);
    return { ok: false, reason: 'Twinform could not check your permissions' };
  }
}

// Team-managed spaces are left out: Jira lets no app add a request type to one. When the space
// kinds cannot be read, every service space is offered and Jira refuses the wrong one itself.
export async function serviceDesks() {
  const [r, kinds] = await Promise.all([
    call(route`/rest/servicedeskapi/servicedesk?limit=100`),
    call(route`/rest/api/3/project/search?typeKey=service_desk&maxResults=100`).catch(() => null),
  ]);
  const teamManaged = new Set((kinds?.values || []).filter((p) => p.style === 'next-gen' || p.simplified).map((p) => p.key));
  const all = (r.values || []).map((x) => ({ id: String(x.id), projectKey: x.projectKey, projectName: x.projectName }));
  return { spaces: all.filter((x) => !teamManaged.has(x.projectKey)), leftOut: all.filter((x) => teamManaged.has(x.projectKey)).map((x) => x.projectName) };
}

export async function serviceDeskFor(projectKey) {
  const r = await call(route`/rest/servicedeskapi/servicedesk?limit=100`);
  const sd = (r.values || []).find((x) => x.projectKey === projectKey);
  if (!sd) throw new JsmError(`No service space with key ${projectKey}.`, { category: 'validation' });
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

// The request types that are in at least one portal group. Jira shows only those on the portal's
// pages; one in no group opens by its link alone, and the REST API can read a group but not set it.
export async function listedRequestTypes(serviceDeskId) {
  return new Set((await requestTypes(serviceDeskId)).filter((rt) => (rt.groupIds || []).length).map((rt) => String(rt.id)));
}

// The issue type most request types in the project use (normally "Service Request").
async function issueTypeFor(serviceDeskId, existing) {
  const counts = new Map();
  for (const rt of existing) counts.set(rt.issueTypeId, (counts.get(rt.issueTypeId) || 0) + 1);
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (best) return best[0];
  throw new JsmError('The service space has no request type to take an issue type from; add one request type by hand first.', { category: 'validation' });
}

// id: the request type Twinform made for this item before, if any; it is found again by its id,
// so a rename in JSM or a name over 60 characters does not make a second one. A request type of
// the same name that Twinform did not make is not taken over: its fields would sit beside the
// rebuilt form.
export async function ensureRequestType(serviceDeskId, { id, name, description, helpText }) {
  const existing = await requestTypes(serviceDeskId);
  const mine = id ? existing.find((rt) => String(rt.id) === String(id)) : null;
  if (mine) return { requestType: mine, created: false };
  const shortName = name.slice(0, 60);
  const taken = existing.find((rt) => rt.name === shortName);
  if (taken) {
    throw new JsmError(`The service space already has a request type named "${shortName}" that Twinform did not make, so Twinform will not put its form on it. Rename that request type, or publish to another service space.`, { category: 'business', takenBy: String(taken.id) });
  }
  const issueTypeId = await issueTypeFor(serviceDeskId, existing);
  const rt = await call(route`/rest/servicedeskapi/servicedesk/${serviceDeskId}/requesttype`, {
    method: 'POST',
    body: { issueTypeId, name: shortName, description: (description || '').slice(0, 250), helpText: (helpText || '').slice(0, 250) },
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
    try {
      return await call(route`/forms/project/${projectKey}/form/${existingFormId}`, { method: 'PUT', body });
    } catch (e) {
      // Someone deleted the form in Jira: make it again instead of refusing every later publish.
      if (e.status !== 404) throw e;
    }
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
  // The form is submitted again whatever the write does: a refused answer must not leave the
  // requester's form open for editing.
  try {
    try {
      await call(route`/forms/issue/${issueKey}/form/${formId}`, { method: 'PUT', body: { answers } });
    } catch (e) {
      if (!Object.values(answers).some((a) => a.users)) throw e;
      await call(route`/forms/issue/${issueKey}/form/${formId}`, { method: 'PUT', body: { answers: userObjects(answers) } });
    }
  } finally {
    if (wasSubmitted) await call(route`/forms/issue/${issueKey}/form/${formId}/action/submit`, { method: 'PUT' });
  }
}

export async function internalComment(issueKey, text) {
  return call(route`/rest/servicedeskapi/request/${issueKey}/comment`, { method: 'POST', body: { body: text, public: false } });
}

export async function issueRequestType(issueKey) {
  const r = await call(route`/rest/servicedeskapi/request/${issueKey}?expand=requestType`);
  return { requestTypeId: String(r.requestTypeId || r.requestType?.id || ''), serviceDeskId: String(r.serviceDeskId || ''), reporter: r.reporter?.accountId || '' };
}
