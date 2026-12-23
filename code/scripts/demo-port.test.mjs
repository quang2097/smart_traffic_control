import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { demoAlreadyRunning, demoPortStatus } from './demo-port.mjs';

async function withServer(handler, verify) {
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, resolve));
  const port = server.address().port;
  try { await verify(port); }
  finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
const healthy = (_req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ status: 'ok', components: { database: { status: 'ready' }, simulation: { engine: 'Traffic_Simulation Native' } } }));
};

test('an available port allows normal startup', async () => {
  let freePort;
  await withServer(healthy, async port => { freePort = port; });
  assert.equal(await demoPortStatus(freePort), 'free');
  assert.equal(await demoAlreadyRunning({ port: freePort }), false);
});
test('a second normal launch reuses the healthy website, while setup requires the first instance to stop', async () => {
  await withServer(healthy, async port => {
    assert.equal(await demoPortStatus(port), 'running');
    assert.equal(await demoAlreadyRunning({ port }), true);
    await assert.rejects(demoAlreadyRunning({ port, setup: true }), /Stop it in its original terminal.*-Setup/);
  });
});
test('an unrelated or unhealthy server is identified without stopping it', async () => {
  for (const handler of [(_req, res) => res.end('another application'), (_req, res) => { res.statusCode = 503; res.end('unavailable'); }, (_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end('null'); }]) {
    await withServer(handler, async port => {
      assert.equal(await demoPortStatus(port), 'occupied');
      await assert.rejects(demoAlreadyRunning({ port }), /already in use.*healthy Smart Traffic server was not found/);
      assert.ok((await fetch(`http://localhost:${port}`)).status >= 200, 'The original service still responds');
    });
  }
});
test('an unresponsive listener is checked within the request timeout', async () => {
  await withServer(() => {}, async port => {
    assert.equal(await demoPortStatus(port, 100), 'occupied');
  });
});
