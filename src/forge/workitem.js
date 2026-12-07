// The work item that asked for the migration: Twinform marks it so the cutover panel shows on it
// (and on no other work item), and comments on it each time results change. Jira only: the app
// is installed in Jira alone, so it can be listed on Marketplace as a free app.

import { asApp, route } from '@forge/api';

// The panel's display condition tests this issue entity property (manifest.yml).
export const MARK = 'twinform-migration';

export class WorkItemError extends Error {
  constructor(message, { status, category = 'transient' } = {}) {
    super(message);
    this.status = status;
    this.errorCategory = category;
    this.isRetryable = category === 'transient';
  }
}

async function call(path, { method = 'GET', body } = {}) {
  const res = await asApp().requestJira(path, { method, headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) {
    const category = res.status === 401 || res.status === 403 ? 'permission' : res.status === 404 ? 'validation' : res.status === 429 || res.status >= 500 ? 'transient' : 'validation';
    const why = res.status === 404 ? 'Jira has no work item with that key, or Twinform cannot see it.' : text.slice(0, 300);
    throw new WorkItemError(`${method} ${path?.value || path} -> ${res.status}: ${why}`, { status: res.status, category });
  }
  return text ? JSON.parse(text) : null;
}

// The site's own address, for links that leave the app (a comment, an MCP answer).
export async function siteUrl() {
  const r = await call(route`/rest/api/3/serverInfo`);
  return String(r?.baseUrl || '').replace(/\/$/, '');
}

export async function markWorkItem(issueKey) {
  await call(route`/rest/api/3/issue/${issueKey}/properties/${MARK}`, { method: 'PUT', body: { since: new Date().toISOString() } });
}

// A work item that is no longer the migration's loses the panel. Already gone is fine.
export async function unmarkWorkItem(issueKey) {
  try {
    await call(route`/rest/api/3/issue/${issueKey}/properties/${MARK}`, { method: 'DELETE' });
  } catch (e) {
    if (e.status !== 404) throw e;
  }
}

export async function commentOnWorkItem(issueKey, text) {
  const content = [{ type: 'paragraph', content: [{ type: 'text', text }] }];
  return call(route`/rest/api/3/issue/${issueKey}/comment`, { method: 'POST', body: { body: { type: 'doc', version: 1, content } } });
}
