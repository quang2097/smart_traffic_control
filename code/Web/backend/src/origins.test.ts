import test from "node:test";
import assert from "node:assert/strict";
import { allowedOrigins } from "./origins.js";

test("development permits loopback aliases only on the configured protocol and port", () => {
  const origins = allowedOrigins(new URL("http://localhost:5173"), false);
  for (const origin of [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://[::1]:5173",
  ]) {
    assert.equal(origins.has(origin), true);
  }
  for (const origin of [
    "http://127.0.0.1:5174",
    "https://localhost:5173",
    "http://localhost.evil.example:5173",
    "null",
  ]) {
    assert.equal(origins.has(origin), false);
  }
});

test("production and non-loopback APP_URL retain an exact origin allowlist", () => {
  assert.deepEqual(
    [...allowedOrigins(new URL("https://localhost:5173"), true)],
    ["https://localhost:5173"],
  );
  assert.deepEqual(
    [...allowedOrigins(new URL("https://parking.example"), false)],
    ["https://parking.example"],
  );
  assert.equal(
    allowedOrigins(new URL("http://127.0.0.1:5173"), false).has(
      "http://localhost:5173",
    ),
    true,
  );
});

test('the one-origin launcher also permits the explicit local Vite frontend', () => {
  const origins = allowedOrigins(new URL('http://localhost:3000'), false);
  for (const origin of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://[::1]:5173']) assert.equal(origins.has(origin), true);
  for (const origin of ['http://localhost:5174', 'https://localhost:5173', 'http://localhost.evil.example:5173', 'null']) assert.equal(origins.has(origin), false);
});

test('custom local development origin remains explicit and cannot expand production access', () => {
  const app = new URL('http://localhost:3000'), development = new URL('http://localhost:5175');
  const origins = allowedOrigins(app, false, development);
  assert.equal(origins.has('http://127.0.0.1:5175'), true);
  assert.equal(origins.has('http://localhost:5173'), false);
  assert.deepEqual([...allowedOrigins(new URL('https://traffic.example'), true, development)], ['https://traffic.example']);
  assert.equal(allowedOrigins(app, false, new URL('http://untrusted.example:5173')).has('http://untrusted.example:5173'), false);
});
