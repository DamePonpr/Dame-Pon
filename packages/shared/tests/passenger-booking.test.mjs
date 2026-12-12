import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import * as road from '../src/lib/roadRouting.ts';
import * as quotes from '../src/lib/quotePolicy.ts';

const workspace = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const A = { latitude: 18.45, longitude: -66.1, address: '12 Calle Luna, San Juan, Puerto Rico' };
const B = { latitude: 18.44, longitude: -66.09, address: '8 Calle Sol, San Juan, Puerto Rico' };
const route = {
  origin: { latitude: A.latitude, longitude: A.longitude },
  destination: { latitude: B.latitude, longitude: B.longitude },
  coordinates: [[A.longitude, A.latitude], [B.longitude, B.latitude]],
  distanceMeters: 2_380,
  durationSeconds: 420,
  calculatedAt: 1_000,
};
const quote = {
  id: 'fixture-quote',
  currency: 'USD',
  totalCents: 0,
  origin: A,
  destination: B,
  vehicleType: 'sedan',
  expiresAt: new Date(10_000).toISOString(),
  serverTime: new Date(1_000).toISOString(),
  ruleVersionId: 'fixture-rule',
  policyVersion: 'fixed-route-v1',
  distanceMm: 2_380_000,
  durationMs: 420_000,
  breakdown: {},
};

const source = readFileSync(new URL('../src/lib/passengerBooking.ts', import.meta.url), 'utf8');
const exports = {};
vm.runInNewContext(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, {
  exports,
  Date,
  Number,
  Math,
  require(name) {
    if (name === './roadRouting') return road;
    if (name === './quotePolicy') return quotes;
    throw new Error(`Unexpected dependency: ${name}`);
  },
});

const passengerApp = (path) => readFileSync(resolve(workspace, path), 'utf8');

test('un viaje requiere dos puntos precisos seleccionados dentro de Puerto Rico', () => {
  assert.equal(exports.hasPreciseTripPoints(A, B), true);
  assert.equal(exports.hasPreciseTripPoints({ ...A, address: '' }, B), false);
  assert.equal(exports.hasPreciseTripPoints(A, { ...B, longitude: -75 }), false);
  assert.equal(exports.canAdvancePassengerBooking('plan', {
    origin: A, destination: null, route: null, selectedOption: null,
    quoteRequired: false, quote: null,
  }), false);
});

test('editar un extremo o dejar vencer la ruta invalida el avance al mapa', () => {
  assert.equal(exports.hasCurrentRoadRoute(route, A, B, 5_000), true);
  assert.equal(exports.hasCurrentRoadRoute(route, { ...A, latitude: 18.451 }, B, 5_000), false);
  assert.equal(exports.hasCurrentRoadRoute(route, A, B, 301_000), false);
  assert.equal(exports.hasCurrentRoadRoute(route, A, B, 999), false);
});

test('cotización requerida debe coincidir en puntos y seguir vigente', () => {
  assert.equal(exports.hasCurrentServerQuote(quote, A, B, 2_000), true);
  assert.equal(exports.hasCurrentServerQuote(quote, { ...A, address: 'Otra dirección' }, B, 2_000), false);
  assert.equal(exports.hasCurrentServerQuote(quote, A, B, 10_000), false);
});

test('no se confirma sin categoría disponible y verificada por el servicio', () => {
  const base = {
    origin: A, destination: B, route, selectedOption: null,
    quoteRequired: false, quote: null, now: 2_000,
  };
  const verifiedOption = {
    id: 'sedan', vehicleType: 'sedan', minimumSeatCapacity: 4, maximumSeatCapacity: 4,
    availableVehicleCount: 1, checkedAt: new Date(1_000).toISOString(),
    enabled: true, availabilityVerified: true,
  };
  assert.equal(exports.canConfirmPassengerBooking(base), false);
  assert.equal(exports.canConfirmPassengerBooking({
    ...base, selectedOption: {
      id: 'sedan', vehicleType: 'sedan', minimumSeatCapacity: 4, maximumSeatCapacity: 4,
      availableVehicleCount: 0, checkedAt: new Date(1_000).toISOString(),
      enabled: false, availabilityVerified: false,
    },
  }), false);
  assert.equal(exports.canConfirmPassengerBooking({
    ...base, selectedOption: verifiedOption,
  }), true);
  assert.equal(exports.canAdvancePassengerBooking('rides', {
    ...base, selectedOption: verifiedOption,
  }), true);
  assert.equal(exports.hasCurrentRideAvailability({
    id: 'sedan', vehicleType: 'sedan', minimumSeatCapacity: 4, maximumSeatCapacity: 4,
    availableVehicleCount: 1, checkedAt: new Date(1_000).toISOString(),
    enabled: true, availabilityVerified: true,
  }, 31_001), false);
  assert.equal(exports.canAdvancePassengerBooking('rides', base), false);
});

test('la app pasajero dibuja categorías solo desde disponibilidad del servidor y nunca inventa ETA', () => {
  const screen = passengerApp('artifacts/dame-pon-pasajero/components/PassengerBookingScreen.tsx');
  const availability = passengerApp('packages/shared/src/hooks/useRideAvailability.ts');
  assert.match(screen, /useRideAvailability/);
  assert.match(screen, /availability\.categories\.map/);
  assert.match(screen, /availableOptions\.map/);
  assert.match(availability, /no hay ETA de recogida/);
  assert.match(screen, /no es el tiempo de llegada de un conductor/);
  assert.doesNotMatch(screen, /const (?:categories|rideOptions)\s*=\s*\[\s*\{\s*id:\s*['"]sedan/);
});

test('cotización obligatoria bloquea precio viejo o ausente al confirmar', () => {
  const base = {
    origin: A, destination: B, route,
    selectedOption: {
      id: 'sedan', vehicleType: 'sedan', minimumSeatCapacity: 4, maximumSeatCapacity: 4,
      availableVehicleCount: 1, checkedAt: new Date(1_000).toISOString(),
      enabled: true, availabilityVerified: true,
    },
    quoteRequired: true, quote: null, now: 2_000,
  };
  assert.equal(exports.canConfirmPassengerBooking(base), false);
  assert.equal(exports.canConfirmPassengerBooking({ ...base, quote }), true);
  assert.equal(exports.canConfirmPassengerBooking({
    ...base, quote: { ...quote, expiresAt: new Date(1_500).toISOString() },
  }), false);
});

test('compuerta de envío admite una confirmación concurrente y bloquea dobles pulsaciones', () => {
  const gate = exports.createPassengerRequestGate();
  assert.equal(gate.tryStart(), true);
  assert.equal(gate.tryStart(), false);
  gate.finish('committed');
  assert.equal(gate.tryStart(), false);
  gate.reset();
  assert.equal(gate.tryStart(), true);
});

test('error ambiguo bloquea reintentos que podrían duplicar el viaje', () => {
  const gate = exports.createPassengerRequestGate();
  assert.equal(gate.tryStart(), true);
  gate.finish('uncertain');
  assert.equal(gate.tryStart(), false);
  assert.equal(gate.getState().uncertain, true);
});

test('el pasajero no incluye controles de cobertura y las rutas antiguas comparten el planificador', () => {
  const passengerScreens = [
    'artifacts/dame-pon-pasajero/components/PassengerBookingExperience.tsx',
    'artifacts/dame-pon-pasajero/components/PassengerHome.tsx',
    'artifacts/dame-pon-pasajero/components/PassengerBookingScreen.tsx',
  ].map(passengerApp);
  for (const screen of passengerScreens) {
    assert.doesNotMatch(screen, /municipal\s*\/\s*(?:pueblos|municipios)|pueblos limítrofes|a nivel isla/i);
  }
  for (const path of [
    'artifacts/dame-pon-pasajero/app/(root)/find-ride.tsx',
    'artifacts/dame-pon-pasajero/app/(root)/confirm-ride.tsx',
    'artifacts/dame-pon-pasajero/app/(root)/book-ride.tsx',
  ]) {
    assert.match(passengerApp(path), /PassengerPlannerEntry/);
    assert.doesNotMatch(passengerApp(path), /requestTrip|home\.selectDestination/);
  }
});

test('la selección de dirección no crea viajes; solo la confirmación explícita llama al envío', () => {
  const screen = passengerApp('artifacts/dame-pon-pasajero/components/PassengerBookingScreen.tsx');
  assert.equal((screen.match(/home\.selectDestination\(/g) ?? []).length, 1);
  assert.match(screen, /async function confirm\(\)[\s\S]*home\.selectDestination\(/);
  assert.match(screen, /handlePress=\{\(value\)\s*=>\s*\{\s*draft\.setDestination\(value\)/);
  assert.match(screen, /onSelectionCleared=\{\(\)\s*=>\s*\{\s*draft\.setDestination\(null\)/);
  assert.doesNotMatch(passengerApp('artifacts/dame-pon-pasajero/components/Payment.tsx'), /requestTrip/);
});

test('la nueva ruta de reserva conserva el bloqueo autenticado del rol pasajero', () => {
  const route = passengerApp('artifacts/dame-pon-pasajero/app/(root)/booking.tsx');
  assert.match(route, /RoleAccessBoundary|RoleMismatchScreen/);
  assert.match(route, /auth\.profile\.role !== 'pasajero'/);
  assert.match(route, /expectedRole="pasajero"/);
  assert.match(route, /auth\.user/);
});

test('el registro del conductor y su cobertura se conservan en su app separada', () => {
  const driverRegistration = readFileSync(resolve(workspace,
    'artifacts/dame-pon-conductor/app/(auth)/sign-up.tsx'), 'utf8');
  const driverHome = readFileSync(resolve(workspace,
    'artifacts/dame-pon-conductor/components/DriverHome.tsx'), 'utf8');
  assert.match(driverRegistration, /Municipio base \(obligatorio\)/);
  assert.match(driverRegistration, /role = "conductor"/);
  assert.match(driverHome, /ZONE_KEY/);
  assert.match(driverHome, /classifyTrips\(home\.trips/);
  assert.match(driverHome, /saveDriverZone\(/);
});

test('zona del conductor: municipal, limítrofes o isla, avisos fuera de zona y pregunta al terminar fuera', () => {
  const passenger = [
    'artifacts/dame-pon-pasajero/components/PassengerBookingScreen.tsx',
    'artifacts/dame-pon-pasajero/components/PassengerBookingExperience.tsx',
    'artifacts/dame-pon-pasajero/components/PassengerHome.tsx',
  ].map(passengerApp).join('\n');
  const driver = ['artifacts/dame-pon-conductor/components/DriverHome.tsx', 'artifacts/dame-pon-conductor/components/DriverDashboard.tsx']
    .map(passengerApp).join('\n');
  assert.doesNotMatch(passenger, /Zona municipal|pueblos limítrofes|Dónde recibir viajes/);
  assert.match(driver, /Dónde recibir viajes/);
  assert.match(driver, /Zona municipal/);
  assert.match(driver, /Municipio y pueblos limítrofes/);
  assert.match(driver, /Toda la isla/);
  assert.match(driver, /Avisarme de viajes fuera de mi zona/);
  assert.match(driver, /Terminaste fuera de tu zona/);
  assert.doesNotMatch(driver, /<DriverWorkCoverageCard|Ámbito de servicio/);
});

