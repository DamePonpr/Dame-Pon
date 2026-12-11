import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source = readFileSync(new URL('../hooks/usePassengerHome.ts', import.meta.url), 'utf8');
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const settle = async () => { for (let n = 0; n < 5; n++) await Promise.resolve(); };
const trip = (actor, id = `${actor}-trip`) => ({ id, passenger_id: actor, driver_id: null, status: 'requested' });
const snapshot = actor => ({ userId: actor, origin: { address: 'Origen', latitude: 18.45, longitude: -66.1 },
  destination: { address: 'Destino', latitude: 18.46, longitude: -66.11 }, categoryId: 'sedan', paymentMethod: 'cash',
  quote: null, route: {}, requestId: '10000000-0000-4000-8000-000000000001' });
function hook(config = {}) {
  const slots = [], pending = []; let cursor = 0, actor, output, requests = 0, expired = 0;
  const React = {
    useState(initial) { const i = cursor++; if (!slots[i]) slots[i] = { value: typeof initial === 'function' ? initial() : initial };
      return [slots[i].value, value => { slots[i].value = typeof value === 'function' ? value(slots[i].value) : value; }]; },
    useRef(initial) { const i = cursor++; return slots[i] ??= { current: initial }; },
    useCallback(fn) { return fn; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i];
      if (!old || deps.some((v, n) => !Object.is(v, old.deps[n]))) {
        slots[i] = { deps, cleanup: old?.cleanup }; pending.push(() => { old?.cleanup?.(); slots[i].cleanup = fn(); });
      }
    },
  };
  const service = {
    getPassengerActiveTrip: config.active ?? (async () => ({ data: null, error: null })),
    getTripHistory: config.history ?? (async () => ({ data: [], error: null })),
    getTripParticipantDetails: config.details ?? (async () => ({ data: null, error: null })),
    getAvailableRideCategories: config.availability ?? (async () => ({ data: { status: 'available', checkedAt: new Date().toISOString(),
      categories: [{ vehicleType: 'sedan', availableVehicleCount: 1 }] }, error: null })),
    subscribeToTrips: () => () => {}, isActiveTripStatus: status => ['requested', 'accepted', 'arrived', 'in_progress'].includes(status),
    isLikelySessionError: text => /expired/.test(text),
    requestTrip: async (...args) => { requests++; return config.request ? config.request(...args) : { data: trip(args[0]), error: null }; },
    cancelTrip: config.cancel ?? (async () => ({ data: true, error: null })),
    rateTrip: config.rate ?? (async () => ({ data: true, error: null })),
  };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, setTimeout, clearTimeout, console, require(name) {
      if (name === 'react') return React;
      if (name === 'expo-location') return { requestForegroundPermissionsAsync: config.permission ?? (async () => ({ status: 'denied' })),
        hasServicesEnabledAsync: config.services ?? (async () => true), Accuracy: { Balanced: 1 }, getLastKnownPositionAsync: config.lastKnown ?? (async () => null), getCurrentPositionAsync: config.position ?? (async () => { throw Error('Unexpected GPS'); }), reverseGeocodeAsync: async () => [] };
      if (name === './useAssignedDriverPresence') return { useAssignedDriverPresence: () => ({ location: null }) };
      if (name.endsWith('/rideService')) return service;
      if (name.endsWith('/roadRouting')) return { isPuertoRicoPoint: p => !!p && p.latitude > 17.8 && p.latitude < 18.6 && p.longitude < -65.1 && p.longitude > -68 };
      if (name.endsWith('/passengerTripPlan')) return { validatePassengerTripPlan: config.validate ?? (() => ({ ready: true })), categoryVehicleType: id => id === 'xl' ? 'suv' : 'sedan' };
      if (name.endsWith('/passengerBooking')) return {
        createPassengerRequestGate: () => ({ tryStart: () => true, finish: () => {}, reset: () => {}, getState: () => ({ uncertain: false }) }),
        hasCurrentRideAvailability: () => true, hasCurrentServerQuote: () => true,
      };
      if (name.endsWith('/quoteClient')) return { quotesRequired: () => false };
      throw Error('Unexpected dependency ' + name);
    } });
  const render = id => { actor = id ?? actor; cursor = 0; output = exports.usePassengerHome(actor, () => { expired++; }); while (pending.length) pending.shift()(); return output; };
  return { render, get output() { return output; }, get requests() { return requests; }, get expired() { return expired; } };
}
test('lectura inicial fallida bloquea confirmar hasta comprobar viaje activo', async () => {
  const h = hook({ active: async () => ({ data: null, error: 'Synthetic offline' }) }); h.render('A'); await settle();
  const home = h.render('A'); assert.equal(home.tripLoadReady, false); await home.confirmTrip(snapshot('A')); assert.equal(h.requests, 0);
});
test('doble toque sin rerender ejecuta una confirmación', async () => {
  const write = defer(), h = hook({ request: () => write.promise }); h.render('A'); await settle(); const home = h.render('A');
  const first = home.confirmTrip(snapshot('A')), second = home.confirmTrip(snapshot('A')); await settle(); assert.equal(h.requests, 1);
  write.resolve({ data: trip('A'), error: null }); await Promise.all([first, second]);
  assert.equal(h.render('A').activeTrip.id, 'A-trip');
});
test('respuesta de confirmación A no cambia viaje ni sesión B', async () => {
  const write = defer(), h = hook({ request: () => write.promise }); h.render('A'); await settle();
  const first = h.render('A').confirmTrip(snapshot('A')); h.render('B'); await settle();
  write.resolve({ data: trip('A'), error: 'jwt expired' }); await first;
  const b = h.render('B'); assert.equal(b.activeTrip, null); assert.equal(b.error, ''); assert.equal(h.expired, 0); assert.equal(b.actionLoading, false);
});
test('lectura de cuenta A tardía no restaura su viaje sobre B', async () => {
  const old = defer(), h = hook({ active: id => id === 'A' ? old.promise : Promise.resolve({ data: trip('B'), error: null }) });
  h.render('A'); h.render('B'); await settle(); old.resolve({ data: trip('A'), error: null }); await settle();
  assert.equal(h.render('B').activeTrip.id, 'B-trip');
});
test('refresh iniciado durante confirmación no borra viaje recién creado', async () => {
  const write = defer(), stale = defer(); let reads = 0;
  const h = hook({ active: () => ++reads === 1 ? Promise.resolve({ data: null, error: null }) : stale.promise, request: () => write.promise });
  h.render('A'); await settle(); const home = h.render('A'), confirming = home.confirmTrip(snapshot('A')), reading = home.retry();
  write.resolve({ data: trip('A'), error: null }); await confirming; stale.resolve({ data: null, error: null }); await reading;
  assert.equal(h.render('A').activeTrip.id, 'A-trip');
});
test('referencia del viaje confirmado bloquea otro intento antes de rerender', async () => {
  const h = hook(); h.render('A'); await settle(); const home = h.render('A');
  await home.confirmTrip(snapshot('A')); await home.confirmTrip({ ...snapshot('A'), requestId: 'other-intent' }); assert.equal(h.requests, 1);
});
test('cancelación A tardía no borra viaje B', async () => {
  const cancel = defer(), h = hook({ active: async id => ({ data: trip(id), error: null }), cancel: () => cancel.promise });
  h.render('A'); await settle(); const cancelling = h.render('A').cancel(); h.render('B'); await settle();
  cancel.resolve({ data: true, error: null }); await cancelling; assert.equal(h.render('B').activeTrip.id, 'B-trip');
});
test('detalles de calificación A tardíos no muestran finalización en B', async () => {
  const detail = defer(), h = hook({ active: async id => ({ data: trip(id), error: null }), details: () => detail.promise });
  h.render('A'); await settle(); const rating = h.render('A').rate(5); await settle(); h.render('B'); await settle();
  detail.resolve({ data: { passenger_name: 'Private A' }, error: null }); await rating;
  const b = h.render('B'); assert.equal(b.completion, null); assert.equal(b.activeTrip.id, 'B-trip');
});
test('permiso GPS A tardío no inicia lectura precisa dentro de sesión B', async () => {
  const permission = defer(); let permissions = 0, positions = 0;
  const h = hook({ permission: () => ++permissions === 1 ? permission.promise : Promise.resolve({ status: 'denied' }), position: async () => { positions++; throw Error('Unexpected GPS'); } });
  h.render('A'); h.render('B'); await settle(); permission.resolve({ status: 'granted' }); await settle();
  assert.equal(positions, 0); assert.equal(h.render('B').pickup, null);
});
test('validación fallida o actor ajeno nunca llama transporte', async () => {
  const h = hook({ validate: () => ({ ready: false, error: 'Sin ruta' }) }); h.render('A'); await settle(); const home = h.render('A');
  await home.confirmTrip(snapshot('B')); await home.confirmTrip(snapshot('A')); assert.equal(h.requests, 0); assert.equal(h.render('A').error, 'Sin ruta');
});

test('respuesta de servicios GPS A tardía no empieza lectura en sesión B', async () => {
  const services = defer(); let permissions = 0, positions = 0;
  const h = hook({ permission: async () => ({ status: ++permissions === 1 ? 'granted' : 'denied' }), services: () => services.promise,
    position: async () => { positions++; throw Error('Unexpected GPS'); } });
  h.render('A'); await settle(); h.render('B'); await settle(); services.resolve(true); await settle();
  assert.equal(positions, 0); assert.equal(h.render('B').pickup, null);
});
