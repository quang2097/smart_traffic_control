import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { ngrokOrigin, servesDemo, startNgrokTunnel } from './ngrok.js';
import { activeTunnel } from './quick-tunnel.js';

const host = 'demo-fixture.ngrok-free.dev';
const origin = 'https://' + host;
const listing = (port: number) => ({ endpoints: [{ url: origin, upstream: { url: `http://localhost:${port}` } }] });

test('accepts a bare HTTPS ngrok dev domain and confirms the exact local upstream', () => {
  assert.equal(ngrokOrigin(origin + '/'), origin);
  assert.equal(ngrokOrigin('https://demo.ngrok-free.app'), 'https://demo.ngrok-free.app');
  for (const candidate of ['http://' + host, origin + '/api', origin + ':8443', origin + '.example',
    'https://name@' + host, origin + '?url=localhost', 'https://localhost']) {
    assert.throws(() => ngrokOrigin(candidate));
  }
  assert.ok(servesDemo(listing(3000), origin, 3000));
  assert.ok(servesDemo({ tunnels: [{ public_url: origin, config: { addr: '127.0.0.1:3000' } }] }, origin, 3000));
  assert.equal(servesDemo(listing(3000), 'https://another.ngrok-free.dev', 3000), false);
  assert.equal(servesDemo(listing(3001), origin, 3000), false);
  assert.equal(servesDemo({ tunnels: [{ public_url: origin, config: { addr: 'http://remote:3000' } }] }, origin, 3000), false);
});

test('managed ngrok waits for forwarding, discovers the HTTPS root and stops its own agent', async t => {
  t.mock.method(console, 'log', () => {});
  const connector = spawn(process.execPath, ['-e', 'setInterval(()=>{}, 1000)'], { windowsHide: true });
  t.after(() => { connector.kill(); });
  let checks = 0;
  const errors: string[] = [];
  const stop = startNgrokTunnel(3000, origin, message => errors.push(message), {
    launch(port, server) {
      assert.equal(port, 3000);
      assert.equal(server, origin);
      return connector;
    },
    agentListing: async () => ++checks === 1 ? undefined : listing(3000),
    readRoot: async hostname => { assert.equal(hostname, host); return 'test CA'; },
  });
  t.after(stop);
  assert.ok(!Boolean(activeTunnel));
  for (let i = 0; i < 200 && !activeTunnel?.ca; i++) await delay(25);
  assert.deepEqual(activeTunnel, { provider: 'ngrok', server: origin, ca: 'test CA' });
  const closed = once(connector, 'close');
  stop();
  await closed;
  assert.equal(activeTunnel, undefined);
  assert.deepEqual(errors, []);
});

test('a mismatched running agent is left alone and its domain is never authorized', async () => {
  const errors: string[] = [];
  const stop = startNgrokTunnel(3000, origin, message => errors.push(message), {
    launch: () => assert.fail('unexpected launch'),
    agentListing: async () => listing(9000),
    readRoot: async () => assert.fail('unexpected certificate lookup'),
  });
  await delay(0);
  stop();
  assert.match(errors[0], /localhost:3000/);
  assert.equal(activeTunnel, undefined);
});

test('existing ngrok agent supports same-origin login, secure cookies and ESP32 authentication', async t => {
  t.mock.method(console, 'log', () => {});
  process.env.DATABASE_URL = 'postgresql://localhost/unused';
  process.env.APP_URL = 'http://localhost:3000';
  process.env.NODE_ENV = 'development';
  process.env.SERVE_FRONTEND = 'true';
  const { app } = await import('./app.js');
  const server = app.listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const { port } = address;
  function post(from?: string, path = '/api/auth/login') {
    return new Promise<{ code?: number; cookie?: string; origin?: string }>((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port, path, method: 'POST',
        headers: { Host: host, 'Content-Type': 'application/json', ...(from ? { Origin: from } : {}) } }, res => {
        res.resume();
        resolve({ code: res.statusCode, cookie: res.headers['set-cookie']?.[0], origin: res.headers['access-control-allow-origin'] });
      });
      req.on('error', reject);
      req.end('{}');
    });
  }
  assert.equal((await post(origin)).code, 403);
  const stop = startNgrokTunnel(port, origin, message => assert.fail(message), {
    launch: () => assert.fail('must reuse existing agent'),
    agentListing: async () => listing(port),
    readRoot: async () => 'test CA',
  });
  t.after(stop);
  await delay(0);
  const login = await post(origin);
  assert.equal(login.code, 400);
  assert.equal(login.origin, origin);
  assert.equal((await post('https://unrelated.ngrok-free.dev')).code, 403);
  assert.equal((await post('http://localhost:3000')).code, 403);
  assert.match((await post(origin, '/api/auth/logout')).cookie ?? '', /; Secure/);
  assert.equal((await post(undefined, '/api/embedded/exchange')).code, 401);
  stop();
  assert.equal((await post(origin)).code, 403);
});
