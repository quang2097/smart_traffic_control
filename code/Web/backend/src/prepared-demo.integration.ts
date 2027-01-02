import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pool } from './db.js';
import { digest, newToken } from './security.js';
process.env.SERVE_FRONTEND = 'true';
const { app } = await import('./app.js');
const { runtime, stopSimulationRuntime } = await import('./simulation.js');
const { loadExample } = createRequire(import.meta.url)('../../../Simulation/runtime/demo-scenario.cjs');

test('prepared website: one origin, protected example/template access, actual readiness and run lifecycle', async () => {
  const ids: string[] = [];
  let intersectionId: string | undefined;
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const call = (path: string, cookie = '', body?: unknown) => fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: {Cookie: cookie, 'Content-Type':'application/json'}, ...(body === undefined ? {} : {body: JSON.stringify(body)}) });
  try {
    const cookies: string[] = [];
    for (const role of ['admin', 'user']) {
      const id = randomUUID(), token = newToken(); ids.push(id);
      await pool.query("INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,'Prepared demo test',$3,'unused')", [id, `${id}@example.com`, role]);
      await pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')", [digest(token), id]);
      cookies.push('traffic_session=' + token);
    }
    const page = await call('/'); assert.equal(page.status, 200); assert.match(await page.text(), /id="app"/);
    const directives = page.headers.get('content-security-policy')?.split(/;\s*/);
    assert.ok(directives?.includes("media-src 'self' blob:"));
    assert.ok(directives?.includes("connect-src 'self' http://127.0.0.1:8766/simulation/"));
    assert.ok(directives?.includes("default-src 'self'"));
    assert.equal((await call('/api/simulation/example')).status, 401);
    assert.equal((await call('/api/simulation/example', cookies[1])).status, 403);
    const list = '/api/simulation/configurations', load = '/api/simulation/configuration';
    assert.equal((await call(list)).status, 401);
    assert.equal((await call(list, cookies[1])).status, 403);
    assert.equal((await call(load, '', {})).status, 401);
    assert.equal((await call(load, cookies[1], {})).status, 403);
    assert.equal((await call(load, cookies[0], { id: '../config/simulation.traffic' })).status, 404);
    const { files } = await (await call(list, cookies[0])).json();
    assert.ok(files.length > 0, 'Initialize the Traffic_Simulation submodule for this test');
    for (const file of files) {
      assert.deepEqual(Object.keys(file).sort(), ['id', 'name', 'size']);
      assert.match(file.name, /\.traffic$/i);
      assert.match(file.id, /^[a-f0-9]{24}$/);
    }
    const selected = files[0];
    const bundle = await (await call(load, cookies[0], { id: selected.id })).json();
    assert.equal(bundle.name, selected.name);
    const configDir = new URL('../../../../submodule/Traffic_Simulation/configs/', import.meta.url);
    assert.equal(bundle.data, await readFile(new URL(encodeURIComponent(selected.name), configDir), 'base64'));
    assert.equal((await call('/api/embedded/template/sketch.ino')).status, 401);
    assert.equal((await call('/api/embedded/template/sketch.ino', cookies[1])).status, 403);
    const template = await (await call('/api/embedded/template/MirrorController.h', cookies[0])).json();
    assert.equal(template.content, await readFile(new URL('../../../Embedded/MirrorController.h', import.meta.url), 'utf8'));
    assert.equal((await call('/api/embedded/template/no-secret.env', cookies[0])).status, 404);
    const example = await (await call('/api/simulation/example', cookies[0])).json();
    assert.equal(example.scenario.version, '1.0.0'); assert.equal(example.input.policy, undefined);
    assert.deepEqual(example.input, (await loadExample('')).input);
    const check = await call('/api/simulation/example-check', cookies[0], {});
    assert.equal(check.status, 200); assert.deepEqual(await check.json(), {ready:true, policyInference:false, scenario:example.scenario});
    const response = await call('/api/simulation/create', cookies[0], {...example.input, settings:{...example.input.settings, duration:10}});
    assert.equal(response.status, 200); const run = await response.json();
    assert.equal(run.state.group_count, 4); assert.equal(run.policy, null);
    const unauthorized = await call('/api/simulation/inspect', cookies[1], {id:run.id}); assert.equal(unauthorized.status, 403);
    const enrolled = await call('/api/embedded/systems', cookies[0], { name: 'Wokwi prepared example', location: 'Isolated integration fixture', controllerMode: 'simulation_mirror' });
    assert.equal(enrolled.status, 201);
    const board = await enrolled.json(); intersectionId = board.intersectionId;
    const linkPath = `/api/embedded/devices/${board.deviceId}/link`;
    const linkBody = { runId: run.id, source: 'server', groups: [0, 1, 2, 3] };
    assert.equal((await call(linkPath, cookies[1], linkBody)).status, 403);
    assert.equal((await call(linkPath, cookies[0], { ...linkBody, groups: [0, 0] })).status, 400);
    const connected = await call(linkPath, cookies[0], linkBody);
    assert.equal(connected.status, 201, 'The prepared fixed-timing example can drive Wokwi');
    const { link } = await connected.json();
    const saved = await pool.query('SELECT run_id,groups FROM embedded_simulation_links WHERE device_id=$1', [board.deviceId]);
    assert.deepEqual(saved.rows[0], { run_id: run.id, groups: [0, 1, 2, 3] });
    assert.equal((await call(linkPath, cookies[0], linkBody)).status, 409, 'Existing bindings cannot be replaced silently');
    const { mirrorPacket } = await import('./simulation-mirror.js');
    assert.equal(mirrorPacket(board.deviceId, link.id).snapshot, null, 'Paused simulation holds the board red');
    for (let i=0; i<2; i++) assert.equal((await call('/api/simulation/advance', cookies[0], {id:run.id,seconds:5})).status, 200);
    const result = await (await call('/api/simulation/export', cookies[0], {id:run.id})).json();
    assert.equal(result.state.done, true); assert.equal(result.demandProof.count, result.state.requested);
    assert.equal(result.demandProof.sha256.length, 64);
    const reset = await (await call('/api/simulation/reset', cookies[0], {id:run.id})).json(); assert.equal(reset.state.time, 0);
    await call('/api/simulation/release', cookies[0], {id:run.id});
    assert.equal(runtime.sessions.size, 0);
    assert.equal((await pool.query('SELECT 1 FROM embedded_simulation_links WHERE device_id=$1', [board.deviceId])).rowCount, 0, 'Closing the simulation removes its Wokwi binding');
  } finally {
    await stopSimulationRuntime();
    if (intersectionId) await pool.query('DELETE FROM intersections WHERE id=$1', [intersectionId]);
    await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [ids]);
    server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await pool.end();
  }
});
