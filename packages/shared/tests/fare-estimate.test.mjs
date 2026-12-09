import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const src = readFileSync(new URL('../src/lib/fareEstimate.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const mod = { exports: {} };
vm.runInNewContext(js, { module: mod, exports: mod.exports, require: () => ({ supabase: null }), Math, Number, Date });
const { estimateFare, formatUsd, METERS_PER_MILE } = mod.exports;

// Approved table v1 (per km = per mile / 1.609344, rounded).
const damePon = { vehicleType: 'sedan', name: 'Dame Pon', baseCents: 150, perKmCents: 56, perMinCents: 20, minimumCents: 600 };
const xl = { vehicleType: 'van', name: 'Dame Pon XL', baseCents: 250, perKmCents: 84, perMinCents: 30, minimumCents: 1000 };
const settings = { platformCommissionPct: 30, insuranceFeeCents: 20, demandMultiplier: 1, demandMultiplierCap: 1.5 };
const miles = m => m * METERS_PER_MILE;

test('5 millas y 15 minutos cuesta lo aprobado (~$9.20)', () => {
  const e = estimateFare(damePon, settings, miles(5), 15 * 60);
  assert.equal(formatUsd(e.totalCents), '$9.21'); // $0.56/km x 8.05 km = $4.51 (≈ $0.90/mi)
  assert.equal(e.insuranceCents, 20);
  assert.equal(e.driverCents + e.platformCents, e.totalCents);
});

test('Caguas → Coliseo (26.4 km, 25 min) ronda $21.46 y el conductor recibe 70%', () => {
  const e = estimateFare(damePon, settings, 26_400, 25 * 60);
  assert.equal(formatUsd(e.totalCents), '$21.48');
  assert.equal(e.driverCents, Math.round(e.rideCents * 0.7));
  assert.equal(e.platformCents, e.rideCents - e.driverCents + 20);
});

test('viajes cortos pagan el mínimo', () => {
  const e = estimateFare(damePon, settings, 800, 120);
  assert.equal(e.minimumApplied, true);
  assert.equal(e.rideCents, 600);
  assert.equal(formatUsd(e.totalCents), '$6.20');
  const big = estimateFare(xl, settings, 800, 120);
  assert.equal(formatUsd(big.totalCents), '$10.20');
});

test('el recargo por demanda nunca pasa del tope', () => {
  const e = estimateFare(damePon, { ...settings, demandMultiplier: 3 }, miles(5), 15 * 60);
  assert.equal(e.demandMultiplier, 1.5);
  const normal = estimateFare(damePon, settings, miles(5), 15 * 60);
  assert.equal(e.rideCents, Math.round(normal.rideCents * 1.5));
});

test('datos de ruta inválidos no producen precio', () => {
  assert.equal(estimateFare(damePon, settings, NaN, 60), null);
  assert.equal(estimateFare(damePon, settings, -1, 60), null);
});

test('con precio fijo del servidor, "Tú recibes" sale de ese precio', () => {
  const { withFixedTotal } = mod.exports;
  const e = withFixedTotal(estimateFare(damePon, settings, 26_000, 1500), 2148);
  assert.equal(e.totalCents, 2148);
  assert.equal(e.driverCents, 1490);
  assert.equal(e.platformCents, 658);
});

test('los nombres de tarifa guardados como "Dame Pon" se muestran con la marca Pa’Hora', () => {
  const { brandFareName } = mod.exports;
  assert.equal(brandFareName('Dame Pon'), 'Pa’Hora');
  assert.equal(brandFareName('Dame Pon XL'), 'Pa’Hora XL');
  assert.equal(brandFareName('Otra regla'), 'Otra regla');
});
