// Confluence writes for the migration report (REST v2), and the Jira comment that tells the
// person who asked for the migration how it is going.

import { asApp, route } from '@forge/api';

export class ConfluenceError extends Error {
  constructor(message, { status, category = 'transient' } = {}) {
    super(message);
    this.status = status;
    this.errorCategory = category;
    this.isRetryable = category === 'transient';
  }
}

async function call(product, path, { method = 'GET', body } = {}) {
  const client = asApp();
  const res = await (product === 'confluence' ? client.requestConfluence(path, opts()) : client.requestJira(path, opts()));
  function opts() { return { method, headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }; }
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) {
    const category = res.status === 401 || res.status === 403 ? 'permission' : res.status === 429 || res.status >= 500 ? 'transient' : 'validation';
    throw new ConfluenceError(`${method} ${path?.value || path} -> ${res.status}: ${text.slice(0, 300)}`, { status: res.status, category });
  }
  return text ? JSON.parse(text) : null;
}

export async function spaces() {
  const r = await call('confluence', route`/wiki/api/v2/spaces?limit=100&type=global&status=current`);
  return (r.results || []).map((s) => ({ id: s.id, key: s.key, name: s.name }));
}

// Create the page the first time, then update it in place (same page id, next version).
export async function writePage({ spaceId, pageId, title, body }) {
  const value = { representation: 'storage', value: body };
  if (pageId) {
    try {
      const cur = await call('confluence', route`/wiki/api/v2/pages/${pageId}`);
      const r = await call('confluence', route`/wiki/api/v2/pages/${pageId}`, { method: 'PUT', body: { id: pageId, status: 'current', title, body: value, version: { number: (cur.version?.number || 1) + 1, message: 'Updated by Twinform' } } });
      return { pageId: r.id, url: `/wiki${r._links?.webui || ''}`, version: r.version?.number };
    } catch (e) {
      if (e.status !== 404) throw e; // the page was deleted: write a new one
    }
  }
  const r = await call('confluence', route`/wiki/api/v2/pages`, { method: 'POST', body: { spaceId, status: 'current', title, body: value } });
  return { pageId: r.id, url: `/wiki${r._links?.webui || ''}`, version: r.version?.number };
}

// The site's own address, for links that leave the app (a Jira comment, a Confluence page).
export async function siteUrl() {
  const r = await call('jira', route`/rest/api/3/serverInfo`);
  return String(r?.baseUrl || '').replace(/\/$/, '');
}

export async function commentOnWorkItem(issueKey, text, link) {
  const content = [{ type: 'paragraph', content: [{ type: 'text', text }] }];
  if (link) content.push({ type: 'paragraph', content: [{ type: 'text', text: 'Open the migration report', marks: [{ type: 'link', attrs: { href: link } }] }] });
  return call('jira', route`/rest/api/3/issue/${issueKey}/comment`, { method: 'POST', body: { body: { type: 'doc', version: 1, content } } });
}
