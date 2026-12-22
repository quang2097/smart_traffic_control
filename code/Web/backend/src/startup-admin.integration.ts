import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { pool } from './db.js';
import { hashPassword, verifyPassword } from './security.js';
import { ensureStartupAdmin, startupAdminProblem } from './startup-admin.js';

test('startup administrator is created once, preserves existing credentials and works through normal server login', { timeout: 60000 }, async () => {
  const suffix = randomUUID(), emails: string[] = [];
  const config = { SEED_EMAIL: `startup-${suffix}@example.com`, SEED_PASSWORD: 'Startup # fixture password 2026!', SEED_NAME: 'Startup fixture', SEED_ROLE: 'admin' };
  emails.push(config.SEED_EMAIL);
  const directory = mkdtempSync(join(tmpdir(), 'traffic-startup-admin-'));
  let child: ReturnType<typeof spawn> | undefined;
  let logs = '';
  const stop = async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise<void>(resolve => child!.once('exit', () => resolve()));
      child.kill(); await exited;
    }
    child = undefined;
  };
  try {
    assert.equal((await ensureStartupAdmin({})).status, 'not-configured');
    await assert.rejects(ensureStartupAdmin({ ...config, SEED_PASSWORD: 'short' }), /12–128/);
    const results = await Promise.all([ensureStartupAdmin(config), ensureStartupAdmin(config)]);
    assert.equal(results.filter(result => result.status === 'created').length, 1);
    const original = (await pool.query('SELECT id,role,name,password_hash FROM users WHERE email=$1', [config.SEED_EMAIL])).rows[0];
    assert.equal(original.role, 'admin');
    assert.ok(await verifyPassword(config.SEED_PASSWORD, original.password_hash));
    const mismatch = await ensureStartupAdmin({ ...config, SEED_PASSWORD: 'Different seed password 2026!', SEED_NAME: 'Changed display name' });
    assert.equal(mismatch.status, 'existing');
    assert.ok(startupAdminProblem(mismatch).includes('does not reset'));
    const preserved = (await pool.query('SELECT name,password_hash FROM users WHERE id=$1', [original.id])).rows[0];
    assert.equal(preserved.name, config.SEED_NAME);
    assert.equal(preserved.password_hash, original.password_hash);
    await pool.query('UPDATE users SET active=false WHERE id=$1', [original.id]);
    assert.ok(startupAdminProblem(await ensureStartupAdmin(config)).includes('disabled'));
    assert.equal((await pool.query('SELECT active FROM users WHERE id=$1', [original.id])).rows[0].active, false);
    const ordinaryEmail = `ordinary-${suffix}@example.com`; emails.push(ordinaryEmail);
    await pool.query("INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,'Ordinary fixture','user',$3)", [randomUUID(), ordinaryEmail, await hashPassword(config.SEED_PASSWORD)]);
    assert.ok(startupAdminProblem(await ensureStartupAdmin({ ...config, SEED_EMAIL: ordinaryEmail })).includes('non-admin'));
    assert.equal((await pool.query('SELECT role FROM users WHERE email=$1', [ordinaryEmail])).rows[0].role, 'user');

    // Exercise the actual server entry point with credentials read from an env file,
    // including a quoted password containing # and spaces. No provisioning CLI.
    const startupEmail = `entrypoint-${suffix}@example.com`; emails.push(startupEmail);
    const envFile = join(directory, 'startup.env');
    writeFileSync(envFile, `SEED_EMAIL=${startupEmail}\nSEED_NAME="Startup entrypoint"\nSEED_ROLE=admin\nSEED_PASSWORD="${config.SEED_PASSWORD}"\n`);
    const listener = createServer(); await new Promise<void>(resolve => listener.listen(0, '127.0.0.1', resolve));
    const address = listener.address(); assert.ok(address && typeof address === 'object');
    const port = address.port; await new Promise<void>(resolve => listener.close(() => resolve()));
    const env = { ...process.env, PORT: String(port), NODE_ENV: 'development', APP_URL: 'http://localhost:3000', DEV_APP_URL: 'http://localhost:5173', SERVE_FRONTEND: 'false' };
    for (const key of ['SEED_EMAIL', 'SEED_PASSWORD', 'SEED_NAME', 'SEED_ROLE']) delete env[key as keyof typeof env];
    child = spawn(process.execPath, ['--env-file=' + envFile, '--import', 'tsx', 'src/server.ts'], { cwd: process.cwd(), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout!.on('data', chunk => { logs += chunk.toString(); }); child.stderr!.on('data', chunk => { logs += chunk.toString(); });
    const base = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 15000;
    while (true) {
      if (child.exitCode !== null) throw new Error('Startup server exited before becoming ready.');
      try { if ((await fetch(base + '/api/health', { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* Await startup. */ }
      if (Date.now() >= deadline) throw new Error('Startup server did not become ready.');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:3000', 'http://127.0.0.1:3000']) {
      const response = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ email: startupEmail, password: config.SEED_PASSWORD }) });
      assert.equal(response.status, 200, `Startup login should accept ${origin}`);
      assert.equal(response.headers.get('access-control-allow-origin'), origin);
      assert.equal((await response.json()).user.role, 'admin');
      const cookie = response.headers.get('set-cookie')!.split(';')[0];
      const logout = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie }, body: '{}' });
      assert.equal(logout.status, 204);
    }
    for (const origin of ['http://localhost:5174', 'https://untrusted.example', 'null']) {
      const response = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ email: startupEmail, password: config.SEED_PASSWORD }) });
      assert.equal(response.status, 403);
      assert.equal(response.headers.get('access-control-allow-origin'), null);
    }
    assert.equal(logs.includes(config.SEED_PASSWORD), false, 'Startup never prints the configured password');
    await stop();
    const command = spawnSync(process.execPath, ['--env-file=' + envFile, '--import', 'tsx', 'src/manage.ts', 'startup-admin', '--required'], { cwd: process.cwd(), env, encoding: 'utf8', windowsHide: true });
    assert.equal(command.status, 0);
    assert.equal(command.stdout.includes(config.SEED_PASSWORD), false);
    const incompatible = spawnSync(process.execPath, ['--env-file=' + envFile, '--import', 'tsx', 'src/manage.ts', 'startup-admin', '--required'], { cwd: process.cwd(), env: { ...env, SEED_PASSWORD: 'Different setup password 2026!' }, encoding: 'utf8', windowsHide: true });
    assert.equal(incompatible.status, 1, 'Setup cannot silently claim that a different password was applied');
    assert.match(incompatible.stderr, /does not reset/);
  } finally {
    await stop();
    await pool.query('DELETE FROM users WHERE email=ANY($1::text[])', [emails]);
    await pool.end();
    if (dirname(resolve(directory)) !== resolve(tmpdir()) || !directory.startsWith(join(tmpdir(), 'traffic-startup-admin-'))) throw new Error('Invalid temporary fixture directory.');
    rmSync(directory, { recursive: true, force: true });
  }
});
