// Metro/Hermes JavaScript and assets only. No APK, deployment or live services.
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const output = path.join(root, 'generated-artifacts/passenger-workflow-verification');
mkdirSync(output, { recursive: true });
const env = { ...process.env, CI: '1', EXPO_NO_DOTENV: '1', EXPO_NO_TELEMETRY: '1', EXPO_OFFLINE: '1',
  EXPO_PUBLIC_SUPABASE_URL: 'https://fixture.invalid', EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture_only',
  EXPO_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_fixture_only', EXPO_PUBLIC_REQUIRE_SERVER_QUOTES: 'false', EXPO_PUBLIC_QUOTE_API_URL: 'https://fixture.invalid/api' };
const results = [];
for (const role of ['pasajero', 'conductor']) for (const platform of ['android', 'ios']) {
  const app = path.join(root, 'artifacts', `dame-pon-${role}`), destination = path.join(output, `native-${role}-${platform}`);
  rmSync(destination, { recursive: true, force: true });
  const r = spawnSync(process.execPath, [path.join(app, 'node_modules/expo/bin/cli'), 'export', '--platform', platform, '--max-workers', '1', '--output-dir', destination],
    { cwd: app, env, encoding: 'utf8', maxBuffer: 12 * 1024 * 1024 });
  writeFileSync(path.join(output, `native-${role}-${platform}.log`), (r.stdout ?? '') + (r.stderr ?? ''));
  const mf = path.join(destination, 'metadata.json'), metadata = existsSync(mf) ? JSON.parse(readFileSync(mf, 'utf8')) : null;
  const bundle = metadata?.fileMetadata?.[platform]?.bundle, resolved = typeof bundle === 'string' ? path.resolve(destination, bundle) : null;
  const file = resolved?.startsWith(destination + path.sep) ? resolved : null;
  const passed = r.status === 0 && !r.error && metadata?.bundler === 'metro' && file && existsSync(file) && statSync(file).size > 0;
  results.push({ role, platform, status: passed ? 'passed' : 'failed', exitCode: r.status, bundle: passed ? path.relative(root, file) : null,
    bytes: passed ? statSync(file).size : null, apkCreated: false, published: false,
    ...(r.error ? { error: r.error.message, errorCode: r.error.code } : {}),
    checks: { bundler: metadata?.bundler ?? null, resolvedInsideOutput: !!file,
      bundleExists: !!file && existsSync(file) } });
  writeFileSync(path.join(output, 'native-exports.json'), JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2) + '\n');
  console.log(JSON.stringify(results.at(-1))); if (!passed) process.exit(1);
}
