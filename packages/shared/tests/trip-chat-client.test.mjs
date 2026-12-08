import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import vm from 'node:vm';
import ts from 'typescript';

// Pure helpers only; the Supabase client is replaced with a stub.
const source = readFileSync(new URL('../src/lib/tripChat.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const mod = { exports: {} };
vm.runInNewContext(js, { module: mod, exports: mod.exports, require: () => ({ supabase: null }) });

const { isTripChatOpen, messageBodyError, mergeTripMessages, normalizeMessageBody } = mod.exports;

test('el chat abre solo con conductor asignado y viaje activo', () => {
  for (const status of ['accepted', 'arrived', 'in_progress']) assert.equal(isTripChatOpen(status, 'd1'), true);
  for (const status of ['requested', 'offered', 'completed', 'cancelled', null]) assert.equal(isTripChatOpen(status, 'd1'), false);
  assert.equal(isTripChatOpen('accepted', null), false);
});

test('valida el texto del mensaje', () => {
  assert.equal(normalizeMessageBody('  hola  '), 'hola');
  assert.match(messageBodyError('   '), /Escribe/);
  assert.match(messageBodyError('a'.repeat(501)), /500/);
  assert.equal(messageBodyError('a'.repeat(500)), null);
});

test('une mensajes sin duplicados y en orden', () => {
  const a = { id: 'a', trip_id: 't', sender_id: 'p', body: '1', created_at: '2026-12-08T10:00:00Z' };
  const b = { id: 'b', trip_id: 't', sender_id: 'd', body: '2', created_at: '2026-12-08T10:01:00Z' };
  const merged = mergeTripMessages([b], [a, b]);
  assert.equal(merged.map(m => m.id).join(','), 'a,b');
});
