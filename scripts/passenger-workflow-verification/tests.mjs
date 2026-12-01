// Serial isolated local suite. PostgreSQL tools must be on PATH.
import { readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const output = path.join(root, 'generated-artifacts/passenger-workflow-verification/full-suite');
mkdirSync(output, { recursive: true });
const files = ['packages/shared/tests', 'artifacts/dame-pon-pasajero/scripts', 'artifacts/dame-pon-conductor/scripts', 'scripts/ui-verification']
  .flatMap(dir => readdirSync(path.join(root, dir)).filter(n => n.endsWith('.test.mjs')).map(n => `${dir}/${n}`)).sort();
files.push('scripts/profile-completion.test.mjs');
const totals = { tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 }, results = [];
const report = status => writeFileSync(path.join(output, 'results.json'), JSON.stringify({ status, checkedAt: new Date().toISOString(), isolation: 'one serial process per file', totals, files: results }, null, 2) + '\n');
report('running');
for (const file of files) {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--test', '--test-isolation=none', '--test-reporter=tap', file],
    { cwd: root, env: process.env, encoding: 'utf8', timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
  const log = (r.stdout ?? '') + (r.stderr ?? ''), counts = {};
  for (const m of log.matchAll(/^# (tests|pass|fail|cancelled|skipped|todo) (\d+)\s*$/gm)) counts[m[1]] = Number(m[2]);
  const valid = Object.keys(totals).every(k => Number.isInteger(counts[k])) && counts.tests > 0;
  const passed = r.status === 0 && !r.error && valid && counts.fail === 0 && counts.cancelled === 0;
  const name = file.replaceAll('/', '__') + '.tap'; writeFileSync(path.join(output, name), log);
  results.push({ file, status: passed ? 'passed' : 'failed', exitCode: r.status, counts, log: name, ...(r.error ? { error: r.error.message } : {}) });
  if (valid) for (const k of Object.keys(totals)) totals[k] += counts[k];
  console.log(`${passed ? 'PASS' : 'FAIL'} ${file}: ${valid ? `${counts.pass}/${counts.tests}` : 'unverified TAP totals'}`);
  if (!passed) { report('failed'); process.exit(1); } report('running');
}
report('passed'); console.log(JSON.stringify(totals));
