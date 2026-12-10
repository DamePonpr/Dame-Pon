// Regression: the passenger app selects PASSENGER_TRIP_COLUMNS from the
// passenger_trips view, so every column must exist in its latest definition.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';

const root = new URL('../../../', import.meta.url);
const source = readFileSync(new URL('packages/shared/src/lib/rideService.ts', root), 'utf8');

test('la vista passenger_trips tiene todas las columnas que pide la app', () => {
  const tripColumns = /const TRIP_COLUMNS =\s*'([^']+)'/.exec(source)?.[1];
  assert.ok(tripColumns, 'TRIP_COLUMNS no encontrado');
  const wanted = [...tripColumns.split(','), 'passenger_pin'];
  const dir = new URL('supabase/migrations/', root);
  const latest = readdirSync(dir).filter(f => f.endsWith('.sql')).sort().reverse()
    .map(f => readFileSync(new URL(f, dir), 'utf8'))
    .find(sql => /create or replace view public\.passenger_trips/i.test(sql));
  assert.ok(latest, 'no hay definición de passenger_trips');
  const select = /view public\.passenger_trips[\s\S]*?select([\s\S]*?)from public\.trips/i.exec(latest)[1];
  const have = new Set(select.split(',').map(c => c.trim()));
  assert.deepEqual(wanted.filter(c => !have.has(c)), []);
});
