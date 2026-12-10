import assert from 'node:assert/strict';
import test from 'node:test';
import { formatClock, waitElapsedSeconds, waitFeeCents } from '../src/lib/waitFee.ts';

test('espera: 1:50 gratis, luego $1.00 por minuto prorrateado, tope 20 minutos', () => {
  assert.equal(waitFeeCents(0), 0);
  assert.equal(waitFeeCents(110), 0);
  assert.equal(waitFeeCents(170), 100);   // 2:50 → 1 minuto cobrable
  assert.equal(waitFeeCents(140), 50);    // 30 s cobrables → $0.50
  assert.equal(waitFeeCents(290), 300);   // 4:50 → $3.00
  assert.equal(waitFeeCents(5 * 3600), 2000);
});

test('reloj y tiempo transcurrido', () => {
  assert.equal(formatClock(110), '1:50');
  assert.equal(formatClock(5), '0:05');
  const now = Date.parse('2026-12-09T20:00:00Z');
  assert.equal(waitElapsedSeconds('2026-12-09T19:58:10Z', now), 110);
  assert.equal(waitElapsedSeconds(null, now), 0);
  assert.equal(waitElapsedSeconds('2026-12-09T20:05:00Z', now), 0);
});

import { noShowSecondsLeft, passengerCancelFeeCents } from '../src/lib/waitFee.ts';
test('cargo por cancelación: gratis hasta 2 min de aceptado, $5 después o con el conductor ya llegado', () => {
  const now = Date.parse('2026-12-10T14:00:00Z');
  assert.equal(passengerCancelFeeCents({ status: 'requested' }, now), 0);
  assert.equal(passengerCancelFeeCents({ status: 'accepted', accepted_at: '2026-12-10T13:59:00Z' }, now), 0);
  assert.equal(passengerCancelFeeCents({ status: 'accepted', accepted_at: '2026-12-10T13:57:00Z' }, now), 500);
  assert.equal(passengerCancelFeeCents({ status: 'arrived', accepted_at: '2026-12-10T13:59:30Z' }, now), 500);
  assert.equal(noShowSecondsLeft('2026-12-10T13:58:00Z', now), 180);
  assert.equal(noShowSecondsLeft('2026-12-10T13:50:00Z', now), 0);
});
