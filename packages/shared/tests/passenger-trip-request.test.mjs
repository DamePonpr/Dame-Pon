import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source = readFileSync(new URL('../src/lib/rideService.ts', import.meta.url), 'utf8');
const ID = '10000000-0000-4000-8000-000000000001';
const A = { address: 'Origen de prueba', latitude: 18.45, longitude: -66.1 };
const B = { latitude: 18.46, longitude: -66.11 };
function service(config = {}) {
  const rows = new Map(), posts = [], quotes = [];
  let reads = 0, failedCommittedReads = config.failedCommittedReads ?? 0;
  const supabase = { from(relation) {
    const filters = {}; let payload;
    return { select() { return this; }, eq(k, v) { filters[k] = v; return this; },
      insert(value) { assert.equal(relation, 'trips'); payload = value; return this; },
      async maybeSingle() {
        reads++;
        if (config.readFailure || rows.size && failedCommittedReads-- > 0) return { data: null, error: { message: 'Synthetic read failure' } };
        const row = rows.get(filters.id);
        return { data: row?.passenger_id === filters.passenger_id ? row : null, error: null };
      },
      async single() {
        assert.ok(payload); posts.push(payload);
        if (config.insertError) return { data: null, error: config.insertError, status: config.errorStatus ?? 400 };
        if (rows.has(payload.id)) return { data: null, error: { code: '23505' }, status: 409 };
        const row = { ...payload, status: 'requested', driver_id: null, payment_status: 'pending' };
        rows.set(payload.id, row);
        if (config.insertGate) await config.insertGate;
        if (config.loseResponse) return { data: null, error: { message: 'Synthetic lost response' }, status: 0 };
        return { data: row, error: null, status: 201 };
      },
    };
  } };
  const exports = {};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, console: { error() {} }, require(name) {
      if (name === './quoteClient') return { quotesRequired: () => !!config.required, quoteApi: async (_path, body) => {
        quotes.push(body); if (config.quoteError) throw config.quoteError;
        const row = { id: ID, passenger_id: 'passenger', pickup_address: A.address, pickup_lat: A.latitude, pickup_lng: A.longitude,
          dropoff_address: 'Destino de prueba', dropoff_lat: B.latitude, dropoff_lng: B.longitude, status: 'requested', driver_id: null };
        rows.set(ID, row); return { tripId: ID };
      } };
      if (name === './quotePolicy') return { quoteMatches: () => !config.quoteMismatch };
      if (name === '../lib/supabase') return { supabase };
      if (name === '../lib/ratingLogic') return {};
      throw Error(name);
    } });
  return { rows, posts, quotes, get reads() { return reads; },
    request: (options = { requestId: ID }, pickup = A, quote = null) => exports.requestTrip('passenger', 'Destino de prueba', pickup, B, quote, options),
    raw: exports.requestTrip };
}
test('selección sin confirmación no escribe; request explícito usa UUID sin precio ni cobro', async () => {
  const s = service(); assert.equal(s.posts.length, 0);
  const result = await s.request(); assert.equal(result.data.id, ID); assert.equal(s.posts.length, 1);
  assert.equal(s.posts[0].id, ID); assert.equal(result.data.payment_status, 'pending');
  for (const k of ['fare_estimate', 'fare_final', 'distance_km', 'payment_status', 'payment_method']) assert.equal(k in s.posts[0], false);
});
test('reintento recupera mismo viaje sin otro INSERT', async () => {
  const s = service(); const first = await s.request(), second = await s.request();
  assert.equal(second.data.id, first.data.id); assert.equal(s.posts.length, 1);
});
test('confirmaciones concurrentes comparten solicitud y viaje', async () => {
  let release; const s = service({ insertGate: new Promise(r => { release = r; }) });
  const first = s.request(), second = s.request(); await new Promise(r => setImmediate(r));
  assert.equal(s.posts.length, 1); release();
  const results = await Promise.all([first, second]); assert.equal(results[0].data.id, results[1].data.id);
});
test('reutilización concurrente de UUID con otro origen falla sin insertar otro', async () => {
  let release; const s = service({ insertGate: new Promise(r => { release = r; }) });
  const pending = s.request(); const changed = await s.request({ requestId: ID }, { ...A, address: 'Otro origen' });
  assert.equal(changed.errorCode, 'request_conflict'); release(); await pending; assert.equal(s.posts.length, 1);
});
test('reutilización posterior con otro payload no modifica viaje existente', async () => {
  const s = service(); await s.request(); const changed = await s.request({ requestId: ID }, { ...A, longitude: -66.12 });
  assert.equal(changed.errorCode, 'request_conflict'); assert.equal(s.posts.length, 1);
});
test('respuesta perdida recupera escritura confirmada sin duplicar', async () => {
  const s = service({ loseResponse: true }); const result = await s.request();
  assert.equal(result.data.id, ID); assert.equal(s.posts.length, 1); assert.equal(s.rows.size, 1);
});
test('lectura perdida conserva incertidumbre e intención para recuperarla', async () => {
  const s = service({ loseResponse: true, failedCommittedReads: 1 });
  assert.equal((await s.request()).errorCode, 'request_uncertain');
  assert.equal((await s.request()).data.id, ID); assert.equal(s.posts.length, 1);
});
test('fallo al comprobar intento previo bloquea nueva escritura', async () => {
  const s = service({ readFailure: true }); assert.equal((await s.request()).errorCode, 'request_uncertain'); assert.equal(s.posts.length, 0);
});
test('ACL 42501 no provoca fallback que omita UUID', async () => {
  const s = service({ insertError: { code: '42501', message: 'permission denied' } });
  const result = await s.request(); assert.equal(result.data, null); assert.match(result.error, /permisos/);
  assert.equal(s.posts.length, 1); assert.equal(s.posts[0].id, ID);
});
test('UUID inválido no produce lectura ni escritura', async () => {
  const s = service(); assert.match((await s.request({ requestId: 'invalid' })).error, /identificación/);
  assert.equal(s.posts.length, 0); assert.equal(s.reads, 0);
});
test('cotización obligatoria recupera con mismo quote ID aunque venza fecha local', async () => {
  const s = service({ required: true });
  const quote = { id: 'original-quote', expiresAt: '2000-01-01T00:00:00Z' };
  assert.equal((await s.request(undefined, A, quote)).data.id, ID);
  assert.equal((await s.request(undefined, A, quote)).data.id, ID);
  assert.deepEqual(s.quotes.map(q => ({ ...q })), [{ quoteId: 'original-quote', idempotencyKey: 'original-quote' }, { quoteId: 'original-quote', idempotencyKey: 'original-quote' }]);
  assert.equal(s.posts.length, 0);
});
test('rechazo definitivo por vencimiento no crea viaje y conserva código', async () => {
  const s = service({ required: true, quoteError: { code: 'quote_expired' } });
  const result = await s.request(undefined, A, { id: 'rejected' }); assert.equal(result.errorCode, 'quote_expired');
  assert.equal(s.posts.length, 0); assert.equal(s.rows.size, 0);
});
