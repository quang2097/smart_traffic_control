import test from 'node:test';
import assert from 'node:assert/strict';
import { browserApiHeaders, requestTimeout } from './request-policy.ts';

test('only ngrok free domains receive the browser API header', () => {
  for (const host of ['test.ngrok-free.dev', 'test.ngrok-free.app']) {
    assert.equal(browserApiHeaders(host)['ngrok-skip-browser-warning'], '1');
  }
  for (const host of ['localhost', 'test.trycloudflare.com', 'test.ngrok-free.dev.example.org']) {
    assert.deepEqual(browserApiHeaders(host), {});
  }
});

test('AI loading includes cold start plus inference runtime, while account calls stay bounded', () => {
  for (const path of ['/api/demo/model', '/api/demo/model-server']) {
    assert.ok(requestTimeout(path) > 120000 + 180000);
  }
  assert.ok(requestTimeout('/api/demo/health') > 120000 + 5000);
  assert.ok(requestTimeout('/api/demo/classify') > 30000);
  assert.equal(requestTimeout('/api/auth/login'), 10000);
  assert.equal(requestTimeout('/api/demo/catalog'), 10000);
});
