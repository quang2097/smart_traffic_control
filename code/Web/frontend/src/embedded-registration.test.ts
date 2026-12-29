import assert from 'node:assert/strict';
import test from 'node:test';
import { connectionIssue, enrollmentChoices } from './embedded-registration.ts';

test('ESP32 enrollment distinguishes intersections by ID and marks occupied ones', () => {
  const intersections = [
    { id: 'one', name: 'Nút giao', location: 'A' },
    { id: 'two', name: 'Nút giao', location: 'B' },
  ];
  const devices = [{ name: 'ESP32 01', intersection_id: 'one' }];
  const choices = enrollmentChoices(intersections, devices);
  assert.deepEqual(choices.map(({ id, taken }) => [id, taken]), [['two', false], ['one', true]]);
  assert.match(choices[1].label, /ESP32 01/);
  assert.match(choices[0].label, /B/);
  assert.ok(enrollmentChoices(intersections, [...devices, {name: 'ESP32 02', intersection_id: 'two'}]).every(c => c.taken));
  assert.deepEqual(enrollmentChoices([], devices), []);
});

test('registration identifies the field to fix and allows a retry when the tunnel CA arrives', () => {
  const url = 'https://demo.trycloudflare.com';
  for (const server of ['', 'http://localhost:3000', url + '/api', 'http://host.wokwi.internal:3000']) {
    assert.equal(connectionIssue(server, 'test CA', true)?.field, 'server');
  }
  assert.equal(connectionIssue(url, '  ', true)?.field, 'ca');
  assert.equal(connectionIssue(url, 'test CA', true), undefined);
  assert.equal(connectionIssue('http://host.wokwi.internal:3000', '', false), undefined);
});

test('only the active public tunnel can fall back to device HTTPS verification', () => {
  const server = 'https://current.trycloudflare.com';
  const tunnel = { server, useDeviceCa: true };
  assert.equal(connectionIssue(server, '', true, { server })?.field, 'ca');
  assert.equal(connectionIssue(server + '/', ' ', true, tunnel), undefined);
  assert.equal(connectionIssue('https://old.trycloudflare.com', '', true, tunnel)?.field, 'ca');
  assert.equal(connectionIssue(server, '', false, tunnel)?.field, 'ca');
  assert.equal(connectionIssue(server + '/api', '', true, tunnel)?.field, 'server');
});

test('ngrok ESP32 setup accepts the verified root or the active tunnel bundle fallback', () => {
  const server = 'https://demo.ngrok-free.dev';
  const tunnel = { provider: 'ngrok' as const, server };
  assert.equal(connectionIssue(server, '', true, tunnel)?.field, 'ca');
  assert.equal(connectionIssue(server, 'root PEM', true, tunnel), undefined);
  const fallback = { ...tunnel, useDeviceCa: true };
  assert.equal(connectionIssue(server, '', true, fallback), undefined);
  assert.equal(connectionIssue('https://other.ngrok-free.dev', '', true, fallback)?.field, 'ca');
});
