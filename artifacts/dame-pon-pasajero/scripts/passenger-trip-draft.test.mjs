import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
let id = 0;
const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../lib/passenger-trip-draft.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports, require: name => {
  if (name === '@workspace/dame-pon-shared/lib/passengerTripPlan') return { createPassengerRequestId: () => `test-id-${++id}` };
  throw Error(name);
} });
const { createPassengerTripDraft: create, reducePassengerTripDraft: reduce } = exports;
const A = { address: 'Origen', latitude: 18.45, longitude: -66.1 }, B = { address: 'Destino', latitude: 18.44, longitude: -66.09 };
function selected() {
  let d = create('actor-A');
  d = reduce(d, { type: 'select', field: 'origin', point: A });
  return reduce(d, { type: 'select', field: 'destination', point: B });
}
function snapshot(d) { return { userId: d.actorId, origin: { ...A }, destination: { ...B },
  route: { origin: A, destination: B, coordinates: [[-66.1, 18.45], [-66.09, 18.44]], calculatedAt: 100,
    distanceMeters: 2400, durationSeconds: 500 }, categoryId: 'sedan', paymentMethod: 'cash',
  quote: { id: 'original-quote' }, requestId: d.requestId }; }
test('inicio no selecciona puntos ni crea intención remota', () => {
  const d = create('actor-A');
  assert.equal(d.stage, 'home'); assert.equal(d.origin, null); assert.equal(d.destination, null);
  assert.equal(d.pending, null); assert.equal(d.submitting, false); assert.equal(d.uncertain, false);
});
test('seleccionar, editar e intercambiar preservan texto pero invalidan selección e identidad', () => {
  let d = selected(), previous = d.requestId;
  d = reduce(d, { type: 'swap' });
  assert.equal(d.origin.address, 'Destino'); assert.equal(d.destination.address, 'Origen'); assert.notEqual(d.requestId, previous);
  previous = d.requestId;
  d = reduce(d, { type: 'edit', field: 'origin', text: 'Dirección nueva' });
  assert.equal(d.origin, null); assert.equal(d.originQuery, 'Dirección nueva'); assert.notEqual(d.requestId, previous);
  assert.equal(d.destination.address, 'Origen');
});
test('volver conserva el borrador y GPS tardío no reemplaza origen escrito', () => {
  let d = selected();
  for (const stage of ['plan', 'review', 'plan', 'home', 'plan']) d = reduce(d, { type: 'stage', stage });
  assert.equal(d.origin.address, 'Origen'); assert.equal(d.destination.address, 'Destino');
  d = reduce(d, { type: 'edit', field: 'origin', text: 'Calle escrita' });
  d = reduce(d, { type: 'gps', point: A });
  assert.equal(d.origin, null); assert.equal(d.originQuery, 'Calle escrita');
});
test('envío conserva copia inmutable y bloquea pulsaciones/ediciones antes de React', () => {
  const initial = selected(), sent = snapshot(initial);
  let d = reduce(initial, { type: 'submitting', snapshot: sent });
  sent.origin.address = 'Mutada'; sent.route.coordinates[0][0] = -67;
  assert.equal(d.pending.origin.address, 'Origen'); assert.equal(d.pending.route.coordinates[0][0], -66.1);
  for (const event of [{ type: 'edit', field: 'origin', text: 'Otra' }, { type: 'swap' }, { type: 'category', id: 'luxury' },
    { type: 'payment', id: 'card' }, { type: 'submitting', snapshot: snapshot(initial) }]) assert.equal(reduce(d, event), d);
});
test('pérdida de respuesta mantiene UUID y cotización originales y bloquea nuevo plan', () => {
  const initial = selected();
  let d = reduce(initial, { type: 'submitting', snapshot: snapshot(initial) });
  d = reduce(d, { type: 'uncertain' });
  assert.equal(d.submitting, false); assert.equal(d.uncertain, true);
  assert.equal(d.pending.requestId, initial.requestId); assert.equal(d.pending.quote.id, 'original-quote');
  assert.equal(reduce(d, { type: 'select', field: 'destination', point: A }), d);
  assert.equal(reduce(d, { type: 'stage', stage: 'plan' }).stage, 'review');
  const altered = { ...snapshot(initial), quote: { id: 'new-quote' } };
  d = reduce(d, { type: 'submitting', snapshot: altered });
  assert.equal(d.pending.quote.id, 'original-quote');
});
test('rechazo definitivo libera el borrador y éxito autoritativo lo reinicia', () => {
  const initial = selected();
  let d = reduce(initial, { type: 'submitting', snapshot: snapshot(initial) });
  d = reduce(d, { type: 'settled' });
  assert.equal(d.pending, null); assert.equal(d.submitting, false); assert.equal(d.destination.address, 'Destino');
  d = reduce(d, { type: 'submitting', snapshot: snapshot(d) });
  d = reduce(d, { type: 'reset' });
  assert.equal(d.actorId, 'actor-A'); assert.equal(d.origin, null); assert.equal(d.pending, null); assert.notEqual(d.requestId, initial.requestId);
});
test('snapshot de otra cuenta u otra intención no se envía', () => {
  const d = selected();
  assert.equal(reduce(d, { type: 'submitting', snapshot: { ...snapshot(d), userId: 'actor-B' } }), d);
  assert.equal(reduce(d, { type: 'submitting', snapshot: { ...snapshot(d), requestId: 'another-id' } }), d);
});
