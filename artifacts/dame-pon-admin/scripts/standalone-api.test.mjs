import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createStandaloneHandler, safeDocumentPath, documentMime } from '../src/lib/standalone-api.ts';

const ADMIN = '11111111-1111-4111-8111-111111111111';
const config = { supabaseUrl: 'https://demo.supabase.co', publishableKey: 'sb_publishable_test' };

function fakeSupabase({ role = 'admin', actorId = ADMIN, rpcError } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    calls.push({ path: u.pathname + u.search, init });
    const ok = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.pathname === '/auth/v1/user') return ok({ id: ADMIN });
    if (u.pathname === '/rest/v1/profiles') return ok([{ id: ADMIN, role }]);
    if (u.pathname === '/rest/v1/rpc/admin_console_session') return ok({ actorId, email: 'a@b.c' });
    if (rpcError && u.pathname.startsWith('/rest/v1/rpc/')) {
      return new Response(JSON.stringify({ message: rpcError }), { status: 400, headers: { 'content-type': 'application/json' } });
    }
    if (u.pathname.startsWith('/rest/v1/rpc/')) return ok({ called: u.pathname.split('/').pop(), body: JSON.parse(init.body) });
    return new Response('{}', { status: 404 });
  };
  return { calls, fetchImpl };
}

const auth = { headers: { Authorization: 'Bearer user-jwt' } };

test('config is served locally and never contacts Supabase', async () => {
  const { calls, fetchImpl } = fakeSupabase();
  const handle = createStandaloneHandler(config, fetchImpl);
  const res = await handle('/config', new URLSearchParams(), {});
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { enabled: true, supabaseUrl: config.supabaseUrl, publishableKey: config.publishableKey });
  assert.equal(calls.length, 0);
});

test('requests without a token are rejected before any RPC', async () => {
  const { calls, fetchImpl } = fakeSupabase();
  const res = await createStandaloneHandler(config, fetchImpl)('/overview', new URLSearchParams(), {});
  assert.equal(res.status, 401);
  assert.equal(calls.length, 0);
});

test('non-admin profiles are refused', async () => {
  const { calls, fetchImpl } = fakeSupabase({ role: 'conductor' });
  const res = await createStandaloneHandler(config, fetchImpl)('/overview', new URLSearchParams(), auth);
  assert.equal(res.status, 403);
  assert.ok(!calls.some(c => c.path.includes('admin_console_overview')));
});

test('session actor must match the JWT user', async () => {
  const { fetchImpl } = fakeSupabase({ actorId: '22222222-2222-4222-8222-222222222222' });
  const res = await createStandaloneHandler(config, fetchImpl)('/session', new URLSearchParams(), auth);
  assert.equal(res.status, 403);
});

test('records list validates section and paging, then forwards the user JWT', async () => {
  const { calls, fetchImpl } = fakeSupabase();
  const handle = createStandaloneHandler(config, fetchImpl);
  assert.equal((await handle('/records', new URLSearchParams('section=passwords'), auth)).status, 400);
  assert.equal((await handle('/records', new URLSearchParams('section=drivers&limit=500'), auth)).status, 400);
  const res = await handle('/records', new URLSearchParams('section=drivers&offset=0&limit=25'), auth);
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).body, { p_section: 'drivers', p_offset: 0, p_limit: 25 });
  const rpc = calls.find(c => c.path.endsWith('admin_console_list'));
  assert.equal(rpc.init.headers.Authorization, 'Bearer user-jwt');
  assert.equal(rpc.init.headers.apikey, config.publishableKey);
});

test('actions need a reason and map database errors to Spanish 409s', async () => {
  const { fetchImpl } = fakeSupabase({ rpcError: 'revision_conflict' });
  const handle = createStandaloneHandler(config, fetchImpl);
  const short = await handle('/actions', new URLSearchParams(), { ...auth, method: 'POST', body: JSON.stringify({ reason: 'no' }) });
  assert.equal(short.status, 400);
  const res = await handle('/actions', new URLSearchParams(), { ...auth, method: 'POST', body: JSON.stringify({ reason: 'Documentos verificados en persona' }) });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /Otro cambio/);
});

test('unknown routes return 404', async () => {
  const { fetchImpl } = fakeSupabase();
  const res = await createStandaloneHandler(config, fetchImpl)('/secrets', new URLSearchParams(), auth);
  assert.equal(res.status, 404);
});

test('document path and media guards', () => {
  assert.equal(safeDocumentPath(`${ADMIN}/license.jpg`), true);
  assert.equal(safeDocumentPath(`${ADMIN}/../other/x.jpg`), false);
  assert.equal(safeDocumentPath(`${ADMIN}/a%2f.jpg`), false);
  assert.equal(safeDocumentPath('not-a-uuid/x.jpg'), false);
  assert.equal(documentMime(new Uint8Array([255, 216, 255, 224])), 'image/jpeg');
  assert.equal(documentMime(new Uint8Array([37, 80, 68, 70, 45, 49])), 'application/pdf');
  assert.equal(documentMime(new Uint8Array([60, 104, 116, 109, 108])), null);
});
