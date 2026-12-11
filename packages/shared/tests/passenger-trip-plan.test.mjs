import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const load = (file, mocks = {}) => {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, require: name => { if (name in mocks) return mocks[name]; throw Error(name); }, crypto: globalThis.crypto,
    fetch, AbortController, setTimeout, clearTimeout });
  return exports;
};
const road = load('../src/lib/roadRouting.ts'), quotePolicy = load('../src/lib/quotePolicy.ts');
const policy = load('../src/lib/passengerTripPlan.ts', { './roadRouting': road, './quotePolicy': quotePolicy });
const now = 1_800_000_000_000;
const origin = { latitude: 18.45, longitude: -66.1, address: 'Origen de prueba' };
const destination = { latitude: 18.44, longitude: -66.09, address: 'Destino de prueba' };
function plan(patch = {}) {
  return { userId: 'actor-A', origin, destination, route: { origin, destination,
    coordinates: [[origin.longitude, origin.latitude], [-66.095, 18.445], [destination.longitude, destination.latitude]],
    calculatedAt: now, distanceMeters: 2400, durationSeconds: 500 },
    categoryId: 'sedan', paymentMethod: 'cash', quotesRequired: false, quote: null, ...patch };
}
function quote(patch = {}) {
  return { id: 'test-quote', ruleVersionId: 'approved-test-version', origin, destination, vehicleType: 'sedan',
    currency: 'USD', policyVersion: 'fixed-route-v1', totalCents: 987, distanceMm: 2_400_000, durationMs: 500_000,
    breakdown: {}, serverTime: new Date(now).toISOString(), expiresAt: new Date(now + 120_000).toISOString(), ...patch };
}
const code = (input, expected, time = now) => assert.equal(policy.validatePassengerTripPlan(input, time).errorCode, expected);
test('solo sedan y efectivo (fiado apagado): sin inventar categoría, asientos, recogida ni precio', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(policy.SUPPORTED_PASSENGER_CATEGORIES.map(c => [c.id, c.vehicleType, c.seats]))), [['sedan', 'sedan', 4], ['xl', 'suv', 6]]);
  assert.equal(policy.categoryVehicleType('xl'), 'suv');
  assert.deepEqual(JSON.parse(JSON.stringify(policy.SUPPORTED_PASSENGER_PAYMENT_METHODS.map(m => m.id))), ['cash', 'credit']);
  assert.equal(policy.CREDIT_PAYMENT_ENABLED, false);
  assert.deepEqual(JSON.parse(JSON.stringify(policy.OFFERED_PASSENGER_PAYMENT_METHODS.map(m => m.id))), ['cash']);
  code(plan({ paymentMethod: 'credit' }), 'payment_unavailable');
  assert.ok(policy.UPCOMING_PASSENGER_PAYMENT_METHODS.includes('ATH Móvil'));
  assert.equal(policy.validatePassengerTripPlan(plan(), now).ready, true);
  code(plan({ categoryId: 'luxury' }), 'category_unavailable');
  code(plan({ paymentMethod: 'card' }), 'payment_unavailable');
});
test('sesión, origen y destino seleccionados y diferentes son obligatorios', () => {
  code(plan({ userId: '' }), 'session_required');
  code(plan({ origin: null }), 'invalid_origin');
  code(plan({ origin: { ...origin, address: ' ' } }), 'invalid_origin');
  code(plan({ destination: { ...destination, latitude: 0 } }), 'invalid_destination');
  code(plan({ destination: origin }), 'same_point');
});
test('ruta por carretera coincidente, geometría y métricas válidas; caduca exactamente', () => {
  code(plan({ route: null }), 'route_required');
  const initial = plan();
  code(plan({ route: { ...initial.route, destination: origin } }), 'route_mismatch');
  for (const change of [{ coordinates: [] }, { distanceMeters: 0 }, { durationSeconds: NaN }, { coordinates: [[0, 0], [-66, 18]] }]) {
    code(plan({ route: { ...initial.route, ...change } }), 'route_invalid');
  }
  assert.equal(policy.validatePassengerTripPlan(initial, now + 299_999).ready, true);
  code(initial, 'route_expired', now + 300_000);
  code(plan({ route: { ...initial.route, calculatedAt: now + 10_001 } }), 'route_invalid');
});
test('modo obligatorio bloquea cotización ausente, cambiada, inválida o vencida', () => {
  code(plan({ quotesRequired: true }), 'quote_required');
  code(plan({ quotesRequired: true, quote: quote({ destination: { ...destination, address: 'Otra dirección' } }) }), 'quote_mismatch');
  code(plan({ quotesRequired: true, quote: quote({ totalCents: -1 }) }), 'quote_invalid');
  code(plan({ quotesRequired: true, quote: quote(), quoteValidUntil: now }), 'quote_expired');
  assert.equal(policy.validatePassengerTripPlan(plan({ quotesRequired: true, quote: quote() }), now).ready, true);
});
test('deadline local compensado por reloj del servidor; el total no cambia', () => {
  const skew = -86_400_000;
  const q = quote({ serverTime: new Date(now + skew).toISOString(), expiresAt: new Date(now + skew + 120_000).toISOString() });
  const p = plan({ quotesRequired: true, quote: q, quoteValidUntil: now + 120_000 });
  assert.equal(policy.validatePassengerTripPlan(p, now).ready, true);
  code(p, 'quote_expired', now + 120_000);
  assert.equal(q.totalCents, 987);
});
test('IDs de solicitud son UUID distintos y no dependen de datos personales', () => {
  const ids = Array.from({ length: 100 }, () => policy.createPassengerRequestId());
  for (const id of ids) assert.match(id, /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i);
  assert.equal(new Set(ids).size, ids.length);
});
