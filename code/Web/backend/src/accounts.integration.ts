import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { app } from './app.js';
import { pool } from './db.js';
import { digest, newToken, hashPassword } from './security.js';

test('administrator account lock, unlock and permanent deletion', async () => {
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  const tokens = ids.map(() => newToken());
  const password = 'Disposable account password 2027!';
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const call = (path: string, actor = 0, body?: unknown, origin = 'http://localhost:5173') => fetch(`http://127.0.0.1:${address.port}/api/auth/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Cookie: actor < 0 ? '' : `traffic_session=${tokens[actor]}`, Origin: origin, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  try {
    const hash = await hashPassword(password);
    for (const [i, id] of ids.entries()) {
      await pool.query('INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,$3,$4,$5)', [id, `${id}@example.com`, 'Disposable test', i === 1 ? 'user' : 'admin', hash]);
      await pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [digest(tokens[i]), id]);
    }
    assert.equal((await call('users', -1)).status, 401);
    assert.equal((await call('users', 1)).status, 403);
    const list = await (await call('users')).json();
    assert.equal(list.users.find((u: any) => u.id === ids[1]).password_hash, undefined);
    assert.equal((await call(`users/${ids[0]}/lock`, 0, {})).status, 409);
    assert.equal((await call(`users/${ids[0]}/delete`, 0, { email: `${ids[0]}@example.com` })).status, 409);
    assert.equal((await call('users/not-a-uuid/lock', 0, {})).status, 400);
    assert.equal((await call(`users/${randomUUID()}/lock`, 0, {})).status, 404);
    assert.equal((await call(`users/${ids[1]}/lock`, 1, {})).status, 403);
    assert.equal((await call(`users/${ids[1]}/lock`, 0, {}, 'https://untrusted.example')).status, 403);
    for (const table of ['password_resets', 'email_otps']) {
      if (table === 'email_otps') await pool.query("INSERT INTO email_otps(challenge_hash,user_id,code_hash,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')", [digest(newToken()), ids[1], digest('test')]);
      else await pool.query("INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [digest(newToken()), ids[1]]);
    }
    assert.equal((await call(`users/${ids[1]}/lock`, 0, {})).status, 200);
    for (const table of ['sessions', 'email_otps', 'password_resets']) assert.equal((await pool.query(`SELECT 1 FROM ${table} WHERE user_id=$1`, [ids[1]])).rowCount, 0);
    assert.equal((await call('me', 1)).status, 401);
    assert.equal((await call('login', -1, { email: `${ids[1]}@example.com`, password })).status, 401);
    assert.equal((await call(`users/${ids[1]}/unlock`, 0, {})).status, 200);
    assert.equal((await call('me', 1)).status, 401); // Unlock never restores revoked sessions.
    assert.equal((await call('login', -1, { email: `${ids[1]}@example.com`, password })).status, 200);
    assert.equal((await call(`users/${ids[1]}/delete`, 0, { email: 'wrong@example.com' })).status, 400);
    assert.equal((await call(`users/${ids[1]}/delete`, 0, { email: `${ids[1]}@example.com` })).status, 200);
    assert.equal((await pool.query('SELECT 1 FROM users WHERE id=$1', [ids[1]])).rowCount, 0);
    const competing = await Promise.all([
      call(`users/${ids[2]}/lock`, 0, {}), call(`users/${ids[0]}/lock`, 2, {}),
    ]);
    assert.deepEqual(competing.map(r => r.status).sort(), [200, 401]);
    assert.equal((await pool.query('SELECT 1 FROM users WHERE id=ANY($1::uuid[]) AND active AND role=\'admin\'', [ids])).rowCount, 1);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [ids]);
    await pool.end();
  }
});
