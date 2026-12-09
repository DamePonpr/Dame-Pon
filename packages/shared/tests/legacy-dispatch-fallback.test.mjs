import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// Production today: the category-dispatch RPCs are not installed (PGRST202).
const MISSING = { code: 'PGRST202', message: 'Could not find the function public.get_available_ride_categories(p_dropoff_lat, p_dropoff_lng, p_pickup_lat, p_pickup_lng) in the schema cache' };

function fakeSupabase() {
  const calls = { rpc: [], inserts: [] };
  let stored = null;
  const chain = (result) => { const c = { select: () => c, eq: () => c, single: async () => result(), maybeSingle: async () => result() }; return c; };
  return {
    calls,
    rpc: async (name) => { calls.rpc.push(name); return { data: null, error: MISSING, status: 404 }; },
    from: (table) => ({
      insert: (row) => { calls.inserts.push({ table, row }); stored = { ...row, status: 'requested' }; return chain(() => ({ data: stored, error: null, status: 201 })); },
      select: () => chain(() => ({ data: table === 'passenger_trips' ? stored : null, error: null })),
    }),
  };
}

function loadRideService(supabase) {
  const src = readFileSync(new URL('../src/lib/rideService.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  const stubs = { quotesRequired: () => false, quoteMatches: () => true };
  vm.runInNewContext(js, { module: mod, exports: mod.exports, console: { ...console, error() {}, warn() {} }, setInterval, clearInterval, setTimeout, clearTimeout, Date, Promise, JSON, Math, Number, String, Array, Set, Map, Error,
    require: (id) => (id.endsWith('/supabase') ? { supabase } : new Proxy(stubs, { get: (t, k) => t[k] ?? (() => undefined) })) });
  return mod.exports;
}

const pickup = { address: 'Caguas, PR', latitude: 18.2341, longitude: -66.0485 };
const dropoff = { latitude: 18.4268, longitude: -66.0607 };

test('sin el despacho por categorías instalado, la app ofrece el viaje clásico', async () => {
  const ride = loadRideService(fakeSupabase());
  const result = await ride.getAvailableRideCategories(pickup, dropoff);
  assert.equal(result.error, null);
  assert.equal(result.data.status, 'available');
  assert.equal(result.data.mode, 'legacy');
  assert.equal(result.data.categories[0].vehicleType, 'sedan');
});

test('si la función de solicitud no existe, se crea el viaje por la vía clásica', async () => {
  const supabase = fakeSupabase();
  const ride = loadRideService(supabase);
  const requestId = '11111111-2222-4333-8444-555555555555';
  const result = await ride.requestTrip('passenger-1', 'Coliseo de Puerto Rico', pickup, dropoff, null,
    { requestId, idempotencyKey: requestId, vehicleType: 'sedan' });
  assert.equal(result.error, null, result.error);
  assert.equal(supabase.calls.rpc[0], 'request_trip_with_availability');
  assert.equal(supabase.calls.inserts.length, 1);
  assert.equal(supabase.calls.inserts[0].table, 'trips');
  assert.equal(supabase.calls.inserts[0].row.id, requestId);
  assert.match(supabase.calls.inserts[0].row.passenger_pin, /^[0-9]{4}$/);
});

test('otros errores de la base de datos siguen mostrándose y no se reintenta', async () => {
  const supabase = fakeSupabase();
  supabase.rpc = async () => ({ data: null, error: { code: '42501', message: 'permission denied' }, status: 403 });
  const ride = loadRideService(supabase);
  const availability = await ride.getAvailableRideCategories(pickup, dropoff);
  assert.equal(availability.data, null);
  assert.ok(availability.error);
});

test('el conductor ve la cobertura apagada, sin error, si el despacho no está instalado', async () => {
  const ride = loadRideService(fakeSupabase());
  const result = await ride.getDriverServiceCoverage();
  assert.equal(result.error, null);
  assert.equal(result.data.canChange, false);
  assert.equal(result.data.enforcementEnabled, false);
});

test('las funciones del despacho que no existen se consultan una sola vez', async () => {
  const supabase = fakeSupabase();
  const ride = loadRideService(supabase);
  for (let i = 0; i < 5; i += 1) await ride.getDriverServiceCoverage();
  assert.equal(supabase.calls.rpc.filter(name => name === 'get_driver_service_coverage').length, 1);
});
