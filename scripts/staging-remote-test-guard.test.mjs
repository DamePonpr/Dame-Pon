import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  DAME_PON_ALLOWED_STAGING_PROJECT_REFS,
  DAME_PON_PRODUCTION_PROJECT_REF,
  resolveStagingRemoteTestConfig,
} from './staging-remote-test-guard.mjs';

const stagingRef = DAME_PON_ALLOWED_STAGING_PROJECT_REFS[0];
const stagingUrl = `https://${stagingRef}.supabase.co`;
const authorization = `--authorize-staging-writes=${stagingRef}`;
const validEnv = () => ({
  DAME_PON_STAGING_PROJECT_REF: stagingRef,
  DAME_PON_STAGING_SUPABASE_URL: stagingUrl,
  DAME_PON_STAGING_PUBLISHABLE_KEY: 'sb_publishable_test_fixture_only',
  DAME_PON_STAGING_PASSENGER_EMAIL: 'passenger@example.invalid',
  DAME_PON_STAGING_PASSENGER_PASSWORD: 'not-a-real-password',
  DAME_PON_STAGING_DRIVER_EMAIL: 'driver@example.invalid',
  DAME_PON_STAGING_DRIVER_PASSWORD: 'not-a-real-password',
});

test('falla cerrado cuando faltan variables específicas de staging', () => {
  assert.throws(
    () => resolveStagingRemoteTestConfig({
      EXPO_PUBLIC_SUPABASE_URL: `https://${DAME_PON_PRODUCTION_PROJECT_REF}.supabase.co`,
      EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_production_fixture',
      SUPABASE_RLS_PASSENGER_EMAIL: 'old-passenger@example.invalid',
      SUPABASE_RLS_PASSENGER_PASSWORD: 'old-password',
    }, [authorization]),
    /DAME_PON_STAGING_PROJECT_REF.*DAME_PON_STAGING_SUPABASE_URL/,
  );
});

test('rechaza referencia y URL de producción aunque existan credenciales legacy', () => {
  const env = {
    ...validEnv(),
    DAME_PON_STAGING_PROJECT_REF: DAME_PON_PRODUCTION_PROJECT_REF,
    DAME_PON_STAGING_SUPABASE_URL: `https://${DAME_PON_PRODUCTION_PROJECT_REF}.supabase.co`,
  };
  assert.throws(
    () => resolveStagingRemoteTestConfig(env, [
      `--authorize-staging-writes=${DAME_PON_PRODUCTION_PROJECT_REF}`,
    ]),
    /es producción/,
  );
});

test('acepta únicamente staging autorizado y no usa el URL de producción como fallback', () => {
  const env = {
    ...validEnv(),
    EXPO_PUBLIC_SUPABASE_URL: `https://${DAME_PON_PRODUCTION_PROJECT_REF}.supabase.co`,
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_production_fixture',
    SUPABASE_RLS_PASSENGER_EMAIL: 'legacy-passenger@example.invalid',
    SUPABASE_RLS_PASSENGER_PASSWORD: 'legacy-password',
  };
  const config = resolveStagingRemoteTestConfig(env, [authorization]);
  assert.equal(config.projectRef, stagingRef);
  assert.equal(config.supabaseUrl, stagingUrl);
  assert.equal(config.passengerEmail, 'passenger@example.invalid');
  assert.notEqual(config.passengerEmail, env.SUPABASE_RLS_PASSENGER_EMAIL);
});

test('rechaza referencias no allowlisted y host manipulado', () => {
  const wrongRef = { ...validEnv(), DAME_PON_STAGING_PROJECT_REF: 'other-ref' };
  assert.throws(() => resolveStagingRemoteTestConfig(wrongRef, [authorization]), /no está en la lista/);

  const paddedRef = { ...validEnv(), DAME_PON_STAGING_PROJECT_REF: ` ${stagingRef}` };
  assert.throws(() => resolveStagingRemoteTestConfig(paddedRef, [authorization]), /espacios no válidos/);

  const wrongHost = {
    ...validEnv(),
    DAME_PON_STAGING_SUPABASE_URL: `https://${stagingRef}.supabase.co.attacker.invalid`,
  };
  assert.throws(() => resolveStagingRemoteTestConfig(wrongHost, [authorization]), /exactamente el host/);
});

test('rechaza URL con credenciales, query, puerto, ruta, fragmento o protocolo inseguro', () => {
  const invalidUrls = [
    `https://user:password@${stagingRef}.supabase.co`,
    `${stagingUrl}?apikey=example`,
    `${stagingUrl}:8443`,
    `${stagingUrl}/rest/v1`,
    `${stagingUrl}#section`,
    stagingUrl.replace('https:', 'http:'),
  ];
  for (const invalidUrl of invalidUrls) {
    assert.throws(
      () => resolveStagingRemoteTestConfig({
        ...validEnv(),
        DAME_PON_STAGING_SUPABASE_URL: invalidUrl,
      }, [authorization]),
    );
  }
});

test('requiere autorización explícita por ejecución y referencia exacta', () => {
  assert.throws(() => resolveStagingRemoteTestConfig(validEnv(), []), /Falta autorización explícita/);
  assert.throws(
    () => resolveStagingRemoteTestConfig(validEnv(), ['--authorize-staging-writes=other-ref']),
    /Falta autorización explícita/,
  );
});

test('rechaza claves que no sean publishable y usuarios duplicados', () => {
  assert.throws(
    () => resolveStagingRemoteTestConfig({
      ...validEnv(),
      DAME_PON_STAGING_PUBLISHABLE_KEY: 'sb_secret_example_not_a_secret',
    }, [authorization]),
    /Publishable key/,
  );
  assert.throws(
    () => resolveStagingRemoteTestConfig({
      ...validEnv(),
      DAME_PON_STAGING_DRIVER_EMAIL: 'PASSENGER@example.invalid',
    }, [authorization]),
    /deben ser distintas/,
  );
});

test('los ocho verificadores remotos usan la guardia y no se lanzan desde build/dev', () => {
  const appPackages = [
    'artifacts/dame-pon-pasajero/package.json',
    'artifacts/dame-pon-conductor/package.json',
  ];
  for (const file of [
    'verify-rls-hardening.mjs',
    'verify-supabase-rls.mjs',
    'verify-trip-realtime.mjs',
    'verify-trip-request.mjs',
  ]) {
    for (const app of ['artifacts/dame-pon-pasajero', 'artifacts/dame-pon-conductor']) {
      const source = readFileSync(`${app}/scripts/${file}`, 'utf8');
      assert.match(source, /staging-remote-test-guard\.mjs/, `${app}/${file} must use the staging guard`);
      assert.doesNotMatch(source, /process\.env\.EXPO_PUBLIC_SUPABASE_URL/);
      assert.doesNotMatch(source, /process\.env\.SUPABASE_RLS_(?:PASSENGER|DRIVER)_(?:EMAIL|PASSWORD)/);
    }
  }

  for (const file of appPackages) {
    const { scripts } = JSON.parse(readFileSync(file, 'utf8'));
    for (const command of ['dev', 'build', 'build:publish']) {
      assert.doesNotMatch(scripts[command] ?? '', /verify:(?:supabase-rls|trip-realtime|rls-hardening|trip-request)/);
    }
  }

  const workflows = readFileSync('.github/workflows/android-apk.yml', 'utf8');
  assert.doesNotMatch(workflows, /verify:(?:supabase-rls|trip-realtime|rls-hardening|trip-request)/);
});
