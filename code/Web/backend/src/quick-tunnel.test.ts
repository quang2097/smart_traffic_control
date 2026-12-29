import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { request } from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { rootCertificates, type DetailedPeerCertificate } from 'node:tls';
import { activeTunnel, prepareCertificate, quickTunnelUrl, rootPem, startQuickTunnel } from './quick-tunnel.js';

const host = 'test-only-temporary-link.trycloudflare.com';
const origin = 'https://' + host;

test('recognizes only a standalone HTTPS Quick Tunnel origin in cloudflared output', () => {
  assert.equal(quickTunnelUrl(`2026-12-30 INF |  ${origin}    |`), origin);
  assert.equal(quickTunnelUrl(origin + '/'), origin);
  for (const value of [`http://${host}`, origin + '.example', origin + ':8443', origin + '/path',
    origin + '@example.com', 'https://api.trycloudflare.com/tunnel', 'https://trycloudflare.com']) {
    assert.equal(quickTunnelUrl(value), undefined);
  }
});

test('exports the CA at the top of the verified TLS chain in PEM format', () => {
  const root = new X509Certificate(rootCertificates[0]).toLegacyObject() as DetailedPeerCertificate;
  root.issuerCertificate = root;
  const pem = rootPem({ issuerCertificate: root } as DetailedPeerCertificate);
  assert.equal(new X509Certificate(pem).fingerprint256, root.fingerprint256);
});

test('CA lookup waits for DNS and uses the recovered root before offering the device bundle', async t => {
  t.mock.method(console, 'log', () => {});
  const warnings = t.mock.method(console, 'warn', () => {});
  const tunnel = { server: origin };
  let attempts = 0;
  await prepareCertificate(tunnel, new AbortController().signal, async hostname => {
    assert.equal(hostname, host);
    if (++attempts === 1) throw new Error('ENOTFOUND');
    return 'test CA';
  }, [0, 0]);
  assert.equal(attempts, 2);
  assert.match(warnings.mock.calls[0].arguments.join(' '), /ENOTFOUND/);
  assert.deepEqual(tunnel, { server: origin, ca: 'test CA' });
});

test('the device bundle is offered after repeated lookup failures and never on shutdown', async t => {
  t.mock.method(console, 'warn', () => {});
  let attempts = 0;
  const fail = async () => { attempts++; throw new Error('DNS/TLS timeout'); };
  const tunnel = { server: origin };
  const controller = new AbortController();
  await prepareCertificate(tunnel, controller.signal, fail, [0, 0, 0]);
  assert.equal(attempts, 3);
  assert.deepEqual(tunnel, { server: origin, useDeviceCa: true });
  const closing = { server: origin };
  controller.abort();
  await prepareCertificate(closing, controller.signal, fail, [0]);
  assert.equal(attempts, 3);
  assert.deepEqual(closing, { server: origin });
});

test('tunnel startup, same-origin browser access, device API authentication and shutdown', async t => {
  // Keep the fixture URL out of the launcher's offline check output.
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
  const post = (hostname: string, from: string | undefined, path = '/api/auth/login') =>
    new Promise<{ code?: number; cookie?: string; cors?: string }>((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port: address.port, path, method: 'POST',
        headers: { Host: hostname, 'Content-Type': 'application/json', ...(from ? { Origin: from } : {}) } }, res => {
        res.resume();
        resolve({ code: res.statusCode, cookie: res.headers['set-cookie']?.[0], cors: res.headers['access-control-allow-origin'] });
      });
      req.on('error', reject);
      req.end('{}');
    });
  assert.equal((await post(host, origin)).code, 403);
  const errors: string[] = [];
  // Simulate the connector without starting cloudflared or contacting a public host.
  const connector = spawn(process.execPath, ['-e', `console.error('INF | ${origin} |'); setInterval(()=>{}, 1000)`],
    { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const stop = startQuickTunnel(address.port, message => errors.push(message), {
    launch: () => connector,
    readRoot: async hostname => { assert.equal(hostname, host); return 'test CA'; },
  });
  t.after(stop);
  for (let i = 0; i < 200 && !activeTunnel?.ca; i++) await delay(25);
  assert.deepEqual(activeTunnel, { server: origin, ca: 'test CA' });
  // An empty form reaches input validation (400) only after passing the origin check.
  const login = await post(host, origin);
  assert.equal(login.code, 400);
  assert.equal(login.cors, origin);
  assert.equal((await post('localhost:3000', 'http://localhost:3000')).code, 400);
  assert.equal((await post('localhost:3000', origin)).code, 403);
  assert.equal((await post(host, 'https://unrelated.trycloudflare.com')).code, 403);
  assert.equal((await post(host, undefined, '/api/embedded/exchange')).code, 401);
  assert.match((await post(host, origin, '/api/auth/logout')).cookie ?? '', /; Secure/);
  const closed = once(connector, 'close');
  stop();
  await closed;
  assert.equal(activeTunnel, undefined);
  assert.equal((await post(host, origin)).code, 403);
  assert.deepEqual(errors, []);
});
