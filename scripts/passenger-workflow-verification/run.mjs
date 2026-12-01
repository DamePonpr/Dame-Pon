// Runs the actual exported Passenger UI with synthetic loopback-only services.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? '/opt/codex/runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const output = path.join(root, 'generated-artifacts/passenger-workflow-verification');
await mkdir(output, { recursive: true });
const ports = { required: 18761, legacy: 18762 }, children = [];
let browser;
const results = { startedAt: new Date().toISOString(), status: 'running', loopbackOnly: true,
  appSourceOrBundleModifiedForTests: false, nativeGlAndPhysicalAndroidVerified: false, scenarios: [] };
const report = () => writeFile(path.join(output, 'browser-results.json'), JSON.stringify(results, null, 2) + '\n');
await report();
const base = mode => `http://127.0.0.1:${ports[mode]}`;
async function control(mode, command) { return (await fetch(base(mode) + '/__fixture/control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) })).json(); }
async function state(mode) { return (await fetch(base(mode) + '/__fixture/state')).json(); }
function writes(s) {
  return s.requests.filter(r => r.method === 'POST' && (
    r.path === '/rest/v1/trips' || r.path === '/api/quotes/confirm'
    || r.path === '/rest/v1/rpc/request_trip_with_availability'
  ));
}
async function ready() { for (const mode of Object.keys(ports)) for (let attempt = 0; attempt < 40; attempt++) { try { await state(mode); break; } catch { if (attempt === 39) throw Error('Fixture server unavailable'); await new Promise(resolve => setTimeout(resolve, 100)); } } }
async function plan(page) { await page.getByTestId('passenger-home-screen').waitFor(); await page.getByTestId('passenger-start-plan').click(); await page.getByTestId('passenger-plan-screen').waitFor(); }
async function choose(page, field, query, label) { await page.getByTestId(`plan-${field}`).fill(query); await page.getByRole('button', { name: new RegExp(label) }).click(); }
async function points(page) { await choose(page, 'origin', 'Plaza', 'Plaza Ficticia, 10 Calle Prueba'); await choose(page, 'destination', 'Museo', 'Museo Ficticio, 10 Calle Prueba'); }
async function review(page) {
  await page.getByTestId('passenger-review-route').click();
  await page.getByTestId('passenger-review-screen').waitFor();
  await page.getByTestId('road-route-status').getByText(/2\.4 km/).waitFor();
  await page.getByTestId('passenger-category-sedan').waitFor();
}
async function quote(page) { await page.getByTestId('passenger-quote-total').getByText(/9\.87/).waitFor(); assert.equal(await page.getByTestId('passenger-confirm-trip').isEnabled(), true); }
async function record(name, mode, fn, viewport = { width: 390, height: 844 }) {
  await control(mode, { reset: true });
  const context = await browser.newContext({ viewport, timezoneId: 'UTC' }), page = await context.newPage(), errors = [];
  page.setDefaultTimeout(10000); page.on('pageerror', error => errors.push(String(error)));
  await context.route('**/*', route => { const u = new URL(route.request().url()); return u.hostname === '127.0.0.1' && Object.values(ports).includes(Number(u.port)) ? route.continue() : route.abort(); });
  const row = { name, mode, status: 'passed', startedAt: new Date().toISOString() };
  try { await page.goto(base(mode) + '/home'); row.details = await fn(page); assert.deepEqual(errors, [], 'No uncaught browser errors'); }
  catch (error) { row.status = 'failed'; row.error = String(error.stack ?? error); }
  row.pageErrors = errors; row.finishedAt = new Date().toISOString();
  try { row.screenshot = path.join(output, name + '.png'); await page.screenshot({ path: row.screenshot, fullPage: true, animations: 'disabled' }); }
  catch (error) { row.screenshotError = String(error); }
  results.scenarios.push(row); await report(); console.log(`${row.status}: ${name}${row.error ? ' ' + row.error.split('\n')[0] : ''}`);
  await context.close();
}
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium', args: ['--no-sandbox'], env: { PATH: process.env.PATH, HOME: process.env.HOME } });
  for (const [mode, port] of Object.entries(ports)) {
    const child = spawn(process.execPath, [path.join(root, 'scripts/passenger-workflow-verification/server.mjs'), path.join(output, 'builds', mode), String(port)],
      { cwd: root, env: { PATH: process.env.PATH, HOME: process.env.HOME }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stderr.on('data', chunk => process.stderr.write(chunk)); children.push(child);
  }
  await ready();
  await record('legacy-plan-route-panel-payment-single-confirm', 'legacy', async page => {
    await plan(page); await points(page); assert.equal(writes(await state('legacy')).length, 0, 'Selection must not request a trip');
    await review(page); await page.getByTestId('ride-sheet-expand').click(); await page.getByRole('button', { name: 'Reducir opciones' }).waitFor();
    await page.getByTestId('passenger-category-sedan').click(); await page.getByTestId('passenger-payment-cash').click();
    assert.equal(await page.getByTestId('passenger-category-sedan').getAttribute('aria-checked'), 'true');
    assert.equal(await page.getByTestId('passenger-payment-cash').getAttribute('aria-checked'), 'true');
    assert.equal(await page.getByText('Tarjeta', { exact: true }).count(), 0);
    assert.match(await page.getByTestId('passenger-quote-state').innerText(), /No hay una cotización comercial/);
    assert.equal((await state('legacy')).quotes.length, 0);
    await page.getByTestId('passenger-confirm-trip').dblclick(); await page.getByText('PON ACTIVO', { exact: true }).waitFor();
    const s = await state('legacy'); assert.equal(s.trips.length, 1); assert.equal(writes(s).length, 1);
    assert.equal(s.trips[0].payment_status, 'pending'); assert.equal(s.trips[0].fare_estimate, null);
    return { tripCount: 1, creationRequests: 1, onlySupportedCategory: 'sedan', onlyPayment: 'cash', geometryPoints: s.lastRoad.coordinates.length, nativeMapVisualVerified: false };
  });
  await record('back-edit-swap-invalidates-and-preserves-draft', 'legacy', async page => {
    await plan(page); await points(page); await review(page); await page.getByTestId('passenger-review-back').click();
    assert.match(await page.getByTestId('plan-origin').inputValue(), /Plaza Ficticia/); await page.getByTestId('passenger-swap').click();
    assert.match(await page.getByTestId('plan-origin').inputValue(), /Museo Ficticio/); assert.match(await page.getByTestId('plan-destination').inputValue(), /Plaza Ficticia/);
    await page.getByTestId('plan-destination').fill('Parque'); assert.equal(await page.getByTestId('passenger-review-route').isEnabled(), false);
    await page.getByRole('button', { name: /Parque Ficticio, 10 Calle Prueba/ }).click(); await review(page);
    const s = await state('legacy'); assert.deepEqual(s.lastRoad.origin, [-66.1001, 18.4621]); assert.deepEqual(s.lastRoad.destination, [-66.094, 18.4598]);
    await page.getByTestId('passenger-review-back').click(); await page.getByTestId('passenger-plan-back').click(); await page.getByTestId('passenger-start-plan').click();
    assert.match(await page.getByTestId('plan-destination').inputValue(), /Parque Ficticio/); assert.equal(writes(await state('legacy')).length, 0);
    return { backPreservedDraft: true, swapMovedSelectedPoints: true, typingBlocksUntilRealSelection: true };
  });
  await record('gps-denied-manual-and-road-network-recovery', 'legacy', async page => {
    await plan(page); await page.getByTestId('passenger-gps').click(); await page.getByText(/Permiso de ubicación denegado/).waitFor();
    await control('legacy', { patch: { roadError: true } }); await points(page); await page.getByTestId('passenger-review-route').click();
    await page.getByText(/Sin conexión al servicio de rutas/).waitFor({ timeout: 18000 }); assert.equal(await page.getByTestId('passenger-confirm-trip').isEnabled(), false);
    await control('legacy', { patch: { roadError: false } }); await page.getByRole('button', { name: 'Reintentar ruta' }).click(); await page.getByTestId('road-route-status').getByText(/2\.4 km/).waitFor();
    await page.getByTestId('passenger-category-sedan').waitFor();
    assert.equal(await page.getByTestId('passenger-confirm-trip').isEnabled(), true); assert.equal(writes(await state('legacy')).length, 0);
    return { gpsDeniedManualWorks: true, routeFailureBlocked: true, recovered: true };
  });
  await record('address-outage-is-not-a-selection', 'legacy', async page => {
    await plan(page); await control('legacy', { patch: { searchError: true } }); await page.getByTestId('plan-origin').fill('Plaza');
    await page.getByText(/No pudimos|Sin conexión|temporalmente|Reintenta/).first().waitFor(); assert.equal(await page.getByTestId('passenger-review-route').isEnabled(), false);
    await control('legacy', { patch: { searchError: false } }); await page.getByTestId('plan-origin').fill('Plaza nueva'); await page.getByRole('button', { name: /Plaza Ficticia, 10 Calle Prueba/ }).click();
    assert.equal(writes(await state('legacy')).length, 0); return { noTripFromTypingOrSearchFailure: true };
  });
  await record('required-quote-error-invalid-and-recovery', 'required', async page => {
    await plan(page); await points(page); await control('required', { patch: { quoteError: true } }); await review(page);
    await page.getByTestId('passenger-quote-state').getByText(/Cotización no disponible/).waitFor(); assert.equal(await page.getByTestId('passenger-confirm-trip').isEnabled(), false);
    await control('required', { patch: { quoteError: false, quoteInvalid: true } }); await page.getByRole('button', { name: 'Actualizar cotización' }).click();
    await page.getByText('Respuesta de cotización inválida.').waitFor(); assert.equal(await page.getByTestId('passenger-confirm-trip').isEnabled(), false);
    await control('required', { patch: { quoteInvalid: false } }); await page.getByRole('button', { name: 'Actualizar cotización' }).click(); await quote(page);
    assert.equal(writes(await state('required')).length, 0); return { missingAndInvalidQuoteBlocked: true, freshQuoteRecovered: true };
  });
  await record('required-expiry-and-endpoint-change', 'required', async page => {
    await plan(page); await points(page); await control('required', { patch: { quoteTtl: 1800 } }); await review(page); await quote(page);
    await page.getByTestId('passenger-quote-state').getByText(/venció/).waitFor({ timeout: 6000 }); assert.equal(await page.getByTestId('passenger-confirm-trip').isEnabled(), false);
    await control('required', { patch: { quoteTtl: 120000 } }); await page.getByRole('button', { name: 'Actualizar cotización' }).click(); await quote(page);
    const before = (await state('required')).quotes.at(-1).id; await page.getByTestId('passenger-edit-addresses').click(); await choose(page, 'destination', 'Parque', 'Parque Ficticio, 10 Calle Prueba'); await review(page); await quote(page);
    const s = await state('required'); assert.notEqual(s.quotes.at(-1).id, before); assert.match(s.quotes.at(-1).destination.address, /Parque Ficticio/); assert.equal(writes(s).length, 0);
    return { expiryBlocks: true, changedDestinationRequotes: true };
  });
  await record('required-definitive-server-expiry', 'required', async page => {
    await plan(page); await points(page); await review(page); await quote(page); await control('required', { patch: { confirmError: true } }); await page.getByTestId('passenger-confirm-trip').click();
    await page.getByText('La cotización venció. Solicita otra.').waitFor(); assert.equal(await page.getByTestId('passenger-confirm-trip').isEnabled(), false); assert.equal((await state('required')).trips.length, 0);
    await control('required', { patch: { confirmError: false } }); await page.getByRole('button', { name: 'Actualizar cotización' }).click(); await quote(page);
    return { serverRejectedQuoteInvalidated: true, noTripCreated: true };
  });
  await record('required-double-confirm-and-lost-response-recovery', 'required', async page => {
    await plan(page); await points(page); await review(page); await quote(page); await control('required', { patch: { confirmLoseResponse: true } });
    await page.getByTestId('passenger-confirm-trip').dblclick();
    const recovery = page.getByRole('button', { name: 'Comprobar solicitud' }), active = page.getByText('PON ACTIVO', { exact: true });
    await Promise.race([recovery.waitFor(), active.waitFor()]);
    const manualRecovery = await recovery.isVisible(); if (manualRecovery) await recovery.click(); await active.waitFor();
    const s = await state('required'), requests = writes(s); assert.equal(s.trips.length, 1); assert.ok(requests.length >= 1 && requests.length <= 2); assert.equal(new Set(requests.map(r => r.body.quoteId)).size, 1);
    assert.equal(s.trips[0].payment_status, 'pending'); return { oneTripAfterDoubleTapAndLostResponse: true, recoveryUsedSameQuote: true, requests: requests.length, manualRecovery };
  });
  await record('legacy-lost-response-keeps-same-intent', 'legacy', async page => {
    await plan(page); await points(page); await review(page); await control('legacy', { patch: { legacyLoseResponse: true, legacyReadErrors: 1 } }); await page.getByTestId('passenger-confirm-trip').click();
    const recovery = page.getByRole('button', { name: 'Comprobar solicitud' }), active = page.getByText('PON ACTIVO', { exact: true });
    await Promise.race([recovery.waitFor(), active.waitFor()]); const manualRecovery = await recovery.isVisible(); if (manualRecovery) await recovery.click(); await active.waitFor();
    const s = await state('legacy'), requests = writes(s); assert.equal(s.trips.length, 1);
    assert.ok(requests.length >= 1 && requests.length <= 2);
    assert.equal(new Set(requests.map(r => r.body?.p_request_key)).size, 1);
    return { oneTripAcrossResponseLoss: true, sameIdempotencyKey: true, requestAttempts: requests.length, manualRecovery };
  });
  await record('legacy-entrypoints-cannot-bypass-planner', 'legacy', async page => {
    for (const route of ['find-ride', 'confirm-ride', 'book-ride']) {
      await page.goto(base('legacy') + '/' + route); await page.getByTestId('passenger-plan-screen').waitFor();
      assert.equal(await page.getByTestId('passenger-review-route').isEnabled(), false); assert.equal(writes(await state('legacy')).length, 0);
    }
    return { routes: ['find-ride', 'confirm-ride', 'book-ride'], creationRequests: 0 };
  });
  await record('desktop-panel-and-small-screen-no-overflow', 'legacy', async page => {
    await plan(page); await points(page); await review(page); await page.getByTestId('ride-sheet-expand').click(); assert.equal(await page.getByTestId('passenger-confirm-trip').isVisible(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    return { viewport: '1080x920', confirmationVisible: true, horizontalOverflow: false };
  }, { width: 1080, height: 920 });
} catch (error) { results.infrastructureError = String(error.stack ?? error); process.exitCode = 1; }
finally {
  results.finishedAt = new Date().toISOString(); results.passed = results.scenarios.filter(row => row.status === 'passed').length;
  results.failed = results.scenarios.filter(row => row.status === 'failed').length;
  results.status = results.infrastructureError || results.failed || results.scenarios.length !== 11 ? 'failed' : 'passed';
  await report(); if (browser) await browser.close(); for (const child of children) child.kill('SIGTERM');
}
if (results.status !== 'passed') process.exitCode = 1;
