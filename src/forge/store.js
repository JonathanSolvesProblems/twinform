// App storage on Forge KVS. Plans and parity results can exceed one value's size limit,
// so JSON values are split across numbered chunk keys under a small header.

import { kvs, WhereConditions } from '@forge/kvs';

const CHUNK = 180000;

export async function putJson(key, value) {
  const text = JSON.stringify(value);
  const n = Math.max(1, Math.ceil(text.length / CHUNK));
  const old = await kvs.get(key);
  for (let i = 0; i < n; i++) await kvs.set(`${key}#${i}`, text.slice(i * CHUNK, (i + 1) * CHUNK));
  if (old && old.chunks > n) for (let i = n; i < old.chunks; i++) await kvs.delete(`${key}#${i}`);
  await kvs.set(key, { chunks: n, at: new Date().toISOString(), bytes: text.length });
}

export async function getJson(key) {
  const head = await kvs.get(key);
  if (!head || !head.chunks) return null;
  const parts = [];
  for (let i = 0; i < head.chunks; i++) parts.push(await kvs.get(`${key}#${i}`));
  if (parts.some((p) => p == null)) return null;
  return JSON.parse(parts.join(''));
}

export async function delJson(key) {
  const head = await kvs.get(key);
  if (head && head.chunks) for (let i = 0; i < head.chunks; i++) await kvs.delete(`${key}#${i}`);
  await kvs.delete(key);
}

// Headers (not chunks) of every JSON value whose key starts with prefix.
export async function listJson(prefix) {
  const out = [];
  let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    for (const r of page.results) if (!r.key.includes('#')) out.push({ key: r.key, ...r.value });
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

export const getValue = (k) => kvs.get(k);
export const setValue = (k, v) => kvs.set(k, v);
export const delValue = (k) => kvs.delete(k);
export const getSecret = (k) => kvs.getSecret(k);
export const setSecret = (k, v) => kvs.setSecret(k, v);
