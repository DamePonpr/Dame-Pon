import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Fake client with supabase-js' real rule: channel(name) returns the existing
// channel for a reused name, and .on() after subscribe() throws.
function fakeSupabase() {
  const channels = new Map();
  return {
    names: () => [...channels.keys()],
    channel(name) {
      if (channels.has(name)) return channels.get(name);
      const chan = { subscribed: false,
        on() { if (this.subscribed) throw new Error(`cannot add \`postgres_changes\` callbacks for realtime:${name} after \`subscribe()\`.`); return this; },
        subscribe() { this.subscribed = true; return this; } };
      channels.set(name, chan);
      return chan;
    },
    removeChannel: async () => {},
  };
}

function loadRideService(supabase) {
  const src = readFileSync(new URL('../src/lib/rideService.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  const stub = new Proxy({}, { get: () => () => undefined });
  vm.runInNewContext(js, { module: mod, exports: mod.exports, console, setInterval, clearInterval, setTimeout, clearTimeout,
    require: (id) => (id.endsWith('/supabase') ? { supabase } : stub) });
  return mod.exports;
}

test('home y chat pueden escuchar los mismos viajes a la vez sin cerrar la app', () => {
  const supabase = fakeSupabase();
  const ride = loadRideService(supabase);
  const stops = [];
  assert.doesNotThrow(() => {
    stops.push(ride.subscribeToTrips('driver-1', 'conductor', () => {}));
    stops.push(ride.subscribeToTrips('driver-1', 'conductor', () => {}));
    stops.push(ride.subscribeToTripMessages('trip-1', () => {}));
    stops.push(ride.subscribeToTripMessages('trip-1', () => {}));
  });
  assert.equal(new Set(supabase.names()).size, 4, 'cada suscripción usa su propio canal');
  stops.forEach(stop => stop());
});
