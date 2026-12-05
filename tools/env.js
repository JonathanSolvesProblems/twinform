// Reads the gitignored .env into an object. Values are never printed by the tools that use it.
import { readFileSync, existsSync } from 'node:fs';

export function loadEnv(file = '.env') {
  if (!existsSync(file)) return {};
  return Object.fromEntries(readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]));
}

export function snowConn() {
  const env = loadEnv();
  if (!env.SNOW_INSTANCE || !env.SNOW_USER || !env.SNOW_PASSWORD) throw new Error('SNOW_INSTANCE, SNOW_USER and SNOW_PASSWORD must be set in .env');
  return { instance: env.SNOW_INSTANCE, user: env.SNOW_USER, password: env.SNOW_PASSWORD };
}
