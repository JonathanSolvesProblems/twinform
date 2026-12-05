// A signed-in ServiceNow UI session from node, for the one thing the Table API will not do.
// The Table API accepts catalog_ui_policy_action.ui_policy / catalog_variable and
// catalog_script_client.cat_variable and silently leaves them empty, even for admin. A server
// script run from sys.scripts.do (the admin "Background scripts" page) sets them. The login comes
// from .env and is never printed.

import { snowConn } from './env.js';

export async function snowSession() {
  const conn = snowConn();
  const base = `https://${conn.instance}`;
  const jar = new Map();
  const keep = (res) => {
    for (const c of res.headers.getSetCookie?.() || []) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  };
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const go = async (path, init = {}) => {
    let url = `${base}/${path}`;
    for (let hop = 0; hop < 6; hop++) {
      const res = await fetch(url, { ...init, redirect: 'manual', headers: { ...(init.headers || {}), Cookie: cookie() } });
      keep(res);
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) { url = new URL(loc, url).href; init = {}; continue; }
      return { status: res.status, text: await res.text() };
    }
    throw new Error(`too many redirects from ${path}`);
  };

  await go('login.do');
  const form = new URLSearchParams({ user_name: conn.user, user_password: conn.password, sys_action: 'sysverb_login', sysparm_login_url: 'welcome.i18n' });
  await go('login.do', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });

  async function runScript(script) {
    const page = await go('sys.scripts.do');
    const ck = (page.text.match(/name="sysparm_ck"[^>]*value="([^"]+)"/) || [])[1];
    const scope = (page.text.match(/<option value="([0-9a-f]{32})">global<\/option>/) || [])[1];
    if (!ck) throw new Error('not signed in to the instance UI (no session token on sys.scripts.do); check SNOW_USER and SNOW_PASSWORD');
    const body = new URLSearchParams({ script, sysparm_ck: ck, runscript: 'Run script', quota_managed_transaction: 'on', record_for_rollback: 'on' });
    if (scope) body.set('sys_scope', scope);
    const res = await go('sys.scripts.do', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
    // Output lines look like "*** Script: ..." inside the response's <pre>.
    const text = res.text.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    return text.split('\n').map((l) => l.trim()).filter((l) => /^\*\*\* Script:|Evaluator|error/i.test(l));
  }

  return { runScript, instance: conn.instance };
}
