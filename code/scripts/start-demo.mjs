import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { runtimeBuildIsCurrent } from '../Simulation/scripts/build-inputs.mjs';
const root = fileURLToPath(new URL('..', import.meta.url));
const backend = join(root, 'Web/backend');
const setup = process.argv.includes('--setup'), check = process.argv.includes('--check');
const defaults = 'postgresql://parking:parking@localhost:5433/smart_parking';
const env = { ...process.env, DATABASE_URL: process.env.DATABASE_URL || defaults,
  PORT: '3000', APP_URL: 'http://localhost:3000', DEV_APP_URL: process.env.DEV_APP_URL || 'http://localhost:5173', SERVE_FRONTEND: 'true', NODE_ENV: 'development' };
const require = createRequire(import.meta.url);
let child;
async function run(command, args, cwd = root) {
  const stdio = args.includes('--cloudflare') || args.includes('--ngrok') ? ['inherit', 'inherit', 'inherit', 'ipc'] : 'inherit';
  child = spawn(command, args, { cwd, env, stdio, windowsHide: true });
  await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(new Error(`${command} failed (${code}).`))); });
  child = undefined;
}
const npm = (args, cwd) => process.platform === 'win32' ? run('cmd.exe', ['/d', '/s', '/c', `npm ${args.join(' ')}`], cwd) : run('npm', args, cwd);
// On Windows kill() can terminate Node before it has shut down its tunnel.
function stopChild(signal) {
  if (child?.connected) child.send('stop');
  else child?.kill(signal);
}
process.on('SIGINT', () => stopChild('SIGINT'));
process.on('SIGTERM', () => stopChild('SIGTERM'));
try {
  if (Number(process.versions.node.split('.')[0]) < 24) throw new Error('Install Node.js 24 LTS or newer.');
  const ngrok = process.argv.indexOf('--ngrok');
  if (ngrok !== -1 && (process.argv.includes('--cloudflare') || !process.argv[ngrok + 1])) {
    throw new Error('Use one tunnel at a time. Supply the assigned HTTPS address after --ngrok.');
  }
  if (setup) {
    env.SEED_ROLE = 'admin';
    for (const directory of ['Web/frontend', 'Web/backend']) await npm(['ci'], join(root, directory));
    await run(process.execPath, ['scripts/build.mjs'], join(root, 'Simulation'));
    await run(process.execPath, ['scripts/setup-python.mjs'], join(root, 'Simulation'));
    for (const directory of ['Web/frontend', 'Web/backend']) await npm(['run', 'build'], join(root, directory));
  }
  for (const file of ['Web/backend/dist/server.js', 'Web/frontend/dist/index.html'])
    if (!existsSync(join(root, file))) throw new Error(`Missing ${file}. Run .\Start-Demo.ps1 -Setup (requires CMake, C++ tools, uv and the initialized submodule).`);
  if (!runtimeBuildIsCurrent()) {
    if (check) throw new Error('Native runtime is missing or outdated. Run Start-Demo.ps1 to rebuild it, or npm --prefix Simulation run build.');
    console.log('Native runtime is missing or outdated; rebuilding it for the current Traffic_Simulation source.');
    await run(process.execPath, ['scripts/build.mjs'], join(root, 'Simulation'));
  }
  if (!check && env.DATABASE_URL === defaults) await run('docker', ['compose', '-f', 'Web/compose.yaml', 'up', '-d', '--wait', 'postgres']);
  await run(process.execPath, ['dist/manage.js', 'migrate'], backend);
  if (setup) {
    if (!env.SEED_EMAIL || !env.SEED_PASSWORD || !env.SEED_NAME) throw new Error('Set SEED_EMAIL, SEED_NAME and SEED_PASSWORD to bootstrap the first admin.');
    await run(process.execPath, ['dist/manage.js', 'startup-admin', '--required'], backend);
    // Account bootstrap is complete; do not pass the password to the server.
    delete env.SEED_PASSWORD;
  }
  const { SimulationRuntime } = require('../Simulation/runtime/runtime.cjs');
  const { loadExample } = require('../Simulation/runtime/demo-scenario.cjs');
  const runtime = new SimulationRuntime();
  try {
    const example = await loadExample();
    const run = await runtime.call('launcher-readiness', 'create', example.input);
    const next = await runtime.call('launcher-readiness', 'advance', {id: run.id, seconds: 0.1});
    if (example.input.policy && !next.latestDecision) throw new Error('The prepared policy did not perform inference.');
    console.log(`Ready: database, Native scenario ${example.scenario.version}${example.input.policy ? ', reviewed policy load and inference' : '. Fixed timing only; no reviewed deployment policy configured'}.`);
  } finally { await runtime.close(); }
  if (!check) {
    console.log('Open http://localhost:3000 — one origin for the website and API. Ctrl+C stops the application; the database volume is preserved.');
    const args = ['dist/server.js'];
    if (process.argv.includes('--cloudflare')) args.push('--cloudflare');
    if (ngrok !== -1) args.push('--ngrok', process.argv[ngrok + 1]);
    await run(process.execPath, args, backend);
  }
} catch (error) { console.error(error.message); process.exitCode = 1; }
