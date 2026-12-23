import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import express from 'express';
import { browserSecurityHeaders } from './security-headers.js';

test('served pages allow local map Blob images while retaining the default script and object policy', async () => {
  const app = express();
  app.use(browserSecurityHeaders);
  app.get('/', (_req, res) => res.send('configuration import'));
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const response = await fetch(`http://127.0.0.1:${address.port}/`);
    const policy = new Map((response.headers.get('content-security-policy') || '').split(';').map(directive => {
      const [name, ...values] = directive.trim().split(/\s+/); return [name, values] as const;
    }));
    assert.deepEqual(policy.get('img-src'), ["'self'", 'data:', 'blob:']);
    assert.deepEqual(policy.get('default-src'), ["'self'"]);
    assert.deepEqual(policy.get('script-src'), ["'self'"]);
    assert.deepEqual(policy.get('object-src'), ["'none'"]);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
