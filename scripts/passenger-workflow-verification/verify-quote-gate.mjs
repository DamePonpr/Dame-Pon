// Inspect the actual emitted module without rewriting source or bundle.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
export function assertQuoteGateExport(exportRoot, expected) {
  const root = path.join(exportRoot, '_expo/static/js/web');
  const entries = readdirSync(root).filter(name => name.startsWith('entry-') && name.endsWith('.js'));
  assert.equal(entries.length, 1);
  const file = path.join(root, entries[0]), bundle = readFileSync(file, 'utf8');
  const matches = [...bundle.matchAll(/Object\.defineProperty\([^,]+,["']quotesRequired["']/g)];
  assert.equal(matches.length, 1, 'Expected one quoteClient module');
  const offset = matches[0].index, start = bundle.lastIndexOf('__d(', offset);
  let end = bundle.indexOf('\n__d(', offset); if (end < 0) end = bundle.length;
  assert.ok(start >= 0);
  const module = { exports: {} }, dependency = { Platform: { OS: 'web' }, supabase: {}, quoteMatches: () => false };
  const context = vm.createContext({ module, process: { env: new Proxy({}, { get() { throw Error('Gate not compiled inline'); } }) },
    load: () => dependency, __d(factory) { context.factory = factory; } });
  vm.runInContext(bundle.slice(start, end), context, { timeout: 1000 });
  vm.runInContext('factory(globalThis,load,load,load,module,module.exports,[]);', context, { timeout: 1000 });
  const enabled = vm.runInContext('module.exports.quotesRequired()', context, { timeout: 1000 });
  assert.equal(enabled, expected, 'Compiled gate differs from export environment');
  return { file, enabled };
}
