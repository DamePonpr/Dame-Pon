// Real app exports, synthetic credentials only; no gate normalization.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertQuoteGateExport } from './verify-quote-gate.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const app = path.join(root, 'artifacts/dame-pon-pasajero');
const output = path.join(root, 'generated-artifacts/passenger-workflow-verification');
mkdirSync(output, { recursive: true });
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CI: '1', EXPO_NO_DOTENV: '1', EXPO_NO_TELEMETRY: '1', EXPO_OFFLINE: '1',
  EXPO_PUBLIC_SUPABASE_URL: 'https://fixture.invalid', EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture_only',
  EXPO_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_fixture_only', EXPO_PUBLIC_QUOTE_API_URL: 'https://fixture.invalid/api' };
const results = [];
for (const mode of ['required', 'legacy']) {
  const destination = path.join(output, 'builds', mode);
  rmSync(destination, { recursive: true, force: true });
  const result = spawnSync(process.execPath, [path.join(app, 'node_modules/expo/bin/cli'), 'export', '--clear', '--platform', 'web', '--max-workers', '2', '--output-dir', destination],
    { cwd: app, stdio: 'inherit', env: { ...env, EXPO_PUBLIC_REQUIRE_SERVER_QUOTES: String(mode === 'required') } });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
  const assertion = assertQuoteGateExport(destination, mode === 'required');
  results.push({ mode, gate: assertion.enabled, bundle: path.relative(root, assertion.file), sourceRewritten: false });
}
writeFileSync(path.join(output, 'exports.json'), JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2) + '\n');
