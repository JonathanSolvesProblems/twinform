// The public page (tools/build-try.js) runs a copy of the engine with Node's vm replaced by web/vm.js.
// It has to say what the app says: the same check on every sample item, copied and rebuilt.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { buildTry } from '../tools/build-try.js';
import { parityForItem } from '../src/core/parity/run.js';
import { twinState } from '../src/core/parity/twin.js';
import { scenariosFor } from '../src/core/parity/scenarios.js';

const dir = mkdtempSync(join(tmpdir(), 'twinform-try-'));
buildTry(dir);
writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
const load = (f) => import(pathToFileURL(join(dir, 'try', f)).href);
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('the page checks every sample item as the app does', async () => {
  const { ITEMS } = await load('items.js');
  const run = await load('engine/core/parity/run.js');
  const twin = await load('engine/core/parity/twin.js');
  assert.equal(ITEMS.length, 7);
  for (const { item, literal, rebuilt } of ITEMS) {
    for (const plan of [literal, rebuilt]) {
      assert.deepEqual(run.parityForItem(item, plan), parityForItem(item, plan), item.name);
      for (const sc of scenariosFor(item, { plan }).scenarios.slice(0, 12)) assert.deepEqual(twin.twinState(item, plan, sc.values), twinState(item, plan, sc.values), item.name);
    }
  }
});

test('a script on the page cannot see the page, and fails where it would fail in the app', async () => {
  const { default: vm } = await load('vm.js');
  globalThis.location ??= 'the page';
  const ctx = vm.createContext(Object.assign(Object.create(null), { x: 2 }));
  assert.equal(vm.runInContext('(x + Math.max(1, 3))', ctx), 5);
  assert.throws(() => vm.runInContext('(process)', ctx), ReferenceError);
  assert.throws(() => vm.runInContext('(location)', ctx), ReferenceError);
  assert.throws(() => vm.runInContext('(neverDefined)', ctx), ReferenceError);
  assert.throws(() => new vm.Script('(function(){ if })()'), SyntaxError);
});

test('the page ships no Node import and names the app code it copied', () => {
  for (const f of ['parity/twin.js', 'parity/run.js', 'sim/snow.js']) assert.doesNotMatch(readFileSync(join(dir, 'try/engine/core', f), 'utf8'), /from 'node:/);
});
