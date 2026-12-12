import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as zones from '../lib/driverZone.ts';

const caguas = { latitude: 18.2341, longitude: -66.0485, label: 'Caguas' };
const sanJuan = { latitude: 18.4655, longitude: -66.1057 };
const ponce = { latitude: 18.0111, longitude: -66.6141 };
const trip = (id, from, to) => ({ id, pickup_lat: from.latitude, pickup_lng: from.longitude, dropoff_lat: to.latitude, dropoff_lng: to.longitude });
const zone = (extra = {}) => ({ ...zones.DEFAULT_ZONE, anchor: caguas, ...extra });

test('zona municipal: dentro primero; fuera solo si pidió avisos, marcado y con km de más', () => {
  const near = trip('near', { latitude: 18.24, longitude: -66.05 }, sanJuan);
  const far = trip('far', ponce, caguas);
  const shown = zones.classifyTrips([far, near], zone(), caguas);
  assert.deepEqual(shown.map(item => [item.trip.id, item.tag]), [['near', 'zone'], ['far', 'outside']]);
  assert.ok(shown[1].outsideKm > 30);
  assert.deepEqual(zones.classifyTrips([far, near], zone({ outOfZoneAlerts: false }), caguas).map(item => item.trip.id), ['near']);
});

test('toda la isla muestra todo y nunca pregunta al terminar', () => {
  const z = zone({ mode: 'isla' });
  assert.equal(zones.classifyTrips([trip('far', ponce, sanJuan)], z, caguas)[0].tag, 'zone');
  assert.equal(zones.needsZoneDecision(z, ponce), false);
});

test('al terminar fuera de la zona pregunta; dentro no', () => {
  assert.equal(zones.needsZoneDecision(zone(), sanJuan), true);
  assert.equal(zones.needsZoneDecision(zone(), { latitude: 18.25, longitude: -66.04 }), false);
  assert.equal(zones.needsZoneDecision(zone({ mode: 'limitrofes', km: { municipio: 10, limitrofes: 45 } }), sanJuan), false);
});

test('regresando a la zona: ve viajes que lo acercan a Caguas, no otros de San Juan', () => {
  const homeward = trip('home', { latitude: 18.46, longitude: -66.1 }, { latitude: 18.23, longitude: -66.05 });
  const local = trip('local', { latitude: 18.46, longitude: -66.1 }, { latitude: 18.44, longitude: -66.07 });
  const shown = zones.classifyTrips([local, homeward], zone({ returning: true, outOfZoneAlerts: false }), sanJuan);
  assert.deepEqual(shown.map(item => [item.trip.id, item.tag]), [['home', 'homeward']]);
  const withAlerts = zones.classifyTrips([local, homeward], zone({ returning: true }), sanJuan);
  assert.deepEqual(withAlerts.map(item => item.tag), ['homeward', 'outside']);
});

test('preferencias guardadas dañadas vuelven a los valores por defecto', () => {
  assert.deepEqual(zones.parseZone('no es json'), zones.DEFAULT_ZONE);
  const parsed = zones.parseZone(JSON.stringify({ mode: 'limitrofes', km: { limitrofes: 999 }, anchor: caguas, returning: true }));
  assert.equal(parsed.mode, 'limitrofes');
  assert.equal(parsed.km.limitrofes, 25);
  assert.equal(parsed.anchor.label, 'Caguas');
  assert.equal(parsed.returning, true);
});
