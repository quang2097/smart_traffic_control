// Tests database setup and the Wokwi browser flow against a disposable database.
// Does not read the project's DATABASE_URL or mount any host database directory.
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from '../Web/backend/node_modules/pg/lib/index.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const backend = join(root, 'Web/backend');
const adminOnly = process.argv.includes('--admin-only');
const accountsOnly = process.argv.includes('--accounts-only');
const name = 'codex-wokwi-test-' + randomUUID();
const env = { ...process.env, NODE_ENV: 'development', APP_URL: 'http://localhost:5173', TRAFFIC_DEMO_POLICY_MANIFEST: '' };
delete env.PGOPTIONS;
const npmCli = process.env.npm_execpath || join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
let created = false, pool;
const docker = args => {
  const result = spawnSync('docker', args, { encoding: 'utf8', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || 'Docker command failed.');
  return result.stdout.trim();
};
async function run(command, args, cwd = root) {
  const child = spawn(command, args, { cwd, env, stdio: 'inherit', windowsHide: true });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`Wokwi check failed (${code}).`)));
  });
}
try {
  docker(['run', '-d', '--rm', '--pull=never', '--name', name, '--label', 'codex.test=wokwi',
    '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_USER=traffic_test',
    '-e', 'POSTGRES_PASSWORD=traffic_test', '-e', 'POSTGRES_DB=traffic_test',
    '-p', '127.0.0.1::5432', 'postgres:17-alpine']);
  created = true;
  const address = docker(['port', name, '5432/tcp']);
  if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error('Test database must use a loopback port.');
  env.DATABASE_URL = `postgresql://traffic_test:traffic_test@${address}/traffic_test`;
  pool = new pg.Pool({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 1000, max: 1 });
  const deadline = Date.now() + 30000;
  while (true) {
    try { await pool.query('SELECT 1'); break; }
    catch { if (Date.now() > deadline) throw new Error('Test database did not become ready.'); await new Promise(resolve => setTimeout(resolve, 200)); }
  }
  await run(process.execPath, [npmCli, 'run', 'build'], backend);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (process.platform === 'win32') await run('powershell.exe', ['-NoProfile', '-File', join(root, 'Setup-Database.ps1')]);
    else await run(process.execPath, ['--import', 'tsx', 'src/manage.ts', 'migrate'], backend);
  }
  await run(process.execPath, [npmCli, 'run', 'prestart'], backend);
  const ready = await pool.query("SELECT to_regclass('embedded_simulation_links') IS NOT NULL AS ready");
  if (!ready.rows[0].ready) throw new Error('Wokwi links table was not initialized.');
  console.log('PASS database setup: fresh database, repeated setup and normal start hook.');
  if (accountsOnly) {
    await run(process.execPath, ['--import', 'tsx', '--test', 'src/accounts.integration.ts'], backend);
    console.log('PASS isolated administrator account management.');
  } else if (adminOnly) {
    await run(process.execPath, ['--import', 'tsx', '--test', 'src/startup-admin.integration.ts'], backend);
    console.log('PASS isolated startup administrator provisioning and login.');
  } else {
    await run(process.execPath, ['--import', 'tsx', '--test', 'src/prepared-demo.integration.ts'], backend);
    await run(process.execPath, ['--import', 'tsx', '--test', 'src/traffic.integration.ts'], backend);
    await run(process.execPath, [npmCli, 'run', 'test:wokwi'], join(root, 'Desktop'));
    console.log('PASS isolated Wokwi setup and connection workflow.');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await pool?.end();
  if (created) docker(['rm', '-f', name]);
}
