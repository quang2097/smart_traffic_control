import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { request, type IncomingMessage } from 'node:http';
import type { request as httpsRequest, RequestOptions } from 'node:https';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { rootCertificates, type DetailedPeerCertificate } from 'node:tls';
import { activeTunnel, checkLocalTunnel, prepareCertificate, probeTunnel, quickTunnelUrl, readRoot, rootPem, startQuickTunnel } from './quick-tunnel.js';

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

test('ESP32 tunnel check sends no credentials and requires the device API response over verified TLS', async t => {
  t.mock.method(console, 'log', () => {});
  const root = new X509Certificate(rootCertificates[0]);
  const check = (statusCode: number, body: string) => {
    const send = (options: RequestOptions, callback: (res: IncomingMessage) => void) => {
      assert.equal(options.hostname, host);
      assert.equal(options.family, 4);
      assert.equal(options.servername, host);
      assert.equal(options.rejectUnauthorized, true);
      assert.equal(options.minVersion, 'TLSv1.2');
      assert.equal(options.maxVersion, 'TLSv1.2');
      assert.equal(options.method, 'POST');
      assert.equal(options.path, '/api/embedded/exchange');
      assert.deepEqual(options.headers, { 'Content-Type': 'application/json' });
      const req = new PassThrough();
      req.once('data', chunk => assert.equal(chunk.toString(), '{}'));
      req.once('finish', () => {
        const res = Object.assign(new PassThrough(), {
          socket: { getPeerCertificate: () => root.toLegacyObject() }, statusCode,
        });
        callback(res as unknown as IncomingMessage);
        res.end(body);
      });
      return req;
    };
    return readRoot(host, new AbortController().signal, {
      resolve4: async () => ['192.0.2.1'], send: send as unknown as typeof httpsRequest,
    });
  };
  const pem = await check(401, JSON.stringify({ message: 'Invalid device credential.' }));
  assert.equal(new X509Certificate(pem).fingerprint256, root.fingerprint256);
  await assert.rejects(check(401, 'different service'), /device route/);
  await assert.rejects(check(302, ''), /HTTP 302/);
  await assert.rejects(check(502, ''), /HTTP 502/);
});

test('DNS failures and cancellation never start a public request', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const options = {
    resolve4: async () => { throw new Error('ENOTFOUND'); },
    send: () => assert.fail('unexpected network request'),
  };
  await assert.rejects(probeTunnel(host, new AbortController().signal, options), /DNS lookup failed.*ENOTFOUND/);
  const controller = new AbortController();
  const pending = probeTunnel(host, controller.signal, { ...options, resolve4: () => new Promise(() => {}) });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  const stalled = probeTunnel(host, new AbortController().signal, { ...options, resolve4: () => new Promise(() => {}) });
  t.mock.timers.tick(8000);
  await assert.rejects(stalled, /DNS lookup failed.*timeout/);
});

test('the checker distinguishes TCP, TLS and API deadlines and retries only transport failures', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const resolve4 = async () => ['192.0.2.1', '192.0.2.2'];
  const check = async (events: string[], failure: RegExp, expectedAttempts: number, certificateError = false) => {
    const used: string[] = [];
    const send = (options: RequestOptions) => {
      assert.equal(options.servername, host);
      assert.equal(options.hostname, host);
      options.lookup!(host, { family: 4 }, (_, address) => used.push(String(address)));
      const socket = new EventEmitter();
      const req = Object.assign(new EventEmitter(), {
        destroy(error: Error) { req.emit('error', error); },
        end() {
          req.emit('socket', socket);
          for (const event of events) socket.emit(event);
          if (certificateError) req.destroy(Object.assign(new Error('bad certificate'), { code: 'CERT_HAS_EXPIRED' }));
          t.mock.timers.tick(16000);
        },
      });
      return req;
    };
    await assert.rejects(probeTunnel(host, new AbortController().signal, {
      resolve4, send: send as unknown as typeof httpsRequest,
    }), failure);
    assert.deepEqual(used, (await resolve4()).slice(0, expectedAttempts));
  };
  await check([], /TCP port 443 failed for 192\.0\.2\.2: timeout/, 2);
  await check(['connect'], /TLS 1.2 handshake failed.*timeout/, 2);
  await check(['connect', 'secureConnect'], /Device API failed.*timeout/, 1);
  await check(['connect'], /TLS 1.2 handshake failed.*bad certificate/, 1, true);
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
  const fail = async () => { attempts++; throw new Error('DNS lookup failed'); };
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
  await checkLocalTunnel(origin, address.port);
  await assert.rejects(checkLocalTunnel('https://previous.trycloudflare.com', address.port), /does not match the active demo/);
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
