import assert from 'node:assert/strict';
import test from 'node:test';
import { X509Certificate } from 'node:crypto';
import { rootCertificates } from 'node:tls';
import { connectionIssue, connectionJson, enrollmentChoices, localGatewaySelected, rootPemForSerial, savedCredentials, wokwiLocalServer } from './embedded-registration.ts';

const root = new X509Certificate(rootCertificates[0]).toString().trim();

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
  assert.equal(connectionIssue(url, root, true), undefined);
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
  assert.equal(connectionIssue(server, root, true, tunnel), undefined);
  const fallback = { ...tunnel, useDeviceCa: true };
  assert.equal(connectionIssue(server, '', true, fallback), undefined);
  assert.equal(connectionIssue('https://other.ngrok-free.dev', '', true, fallback)?.field, 'ca');
});

test('serial JSON carries a single normalized PEM with escaped newlines', () => {
  const url = 'https://current.trycloudflare.com';
  for (const certificate of rootCertificates) {
    const pem = rootPemForSerial(certificate);
    assert.equal(new X509Certificate(pem).fingerprint256, new X509Certificate(certificate).fingerprint256);
  }
  for (const value of [root, root.replaceAll('\n', '\r\n'), JSON.stringify(root), '\ufeff' + root.replaceAll('\n', '\\n')]) {
    const line = connectionJson(url, { deviceId: 'test', token: 'test' }, value);
    assert.doesNotMatch(line, /[\r\n]/);
    assert.equal(JSON.parse(line).ca, root);
  }
  for (const value of ['undefined', '-----BEGIN CERTIFICATE-----', root + '\n' + root,
    root.replace('\n', '\n' + 'a'.repeat(4000))]) {
    assert.equal(rootPemForSerial(value), '');
    assert.equal(connectionIssue(url, value, true)?.field, 'ca');
    assert.throws(() => connectionJson(url, { deviceId: 'test', token: 'test' }, value));
  }
});

test('only the local Wokwi gateway can reuse a tunnel credential for the local HTTP demo', () => {
  const deviceId = '01234567-0123-4321-9123-0123456789ab', token = 'b'.repeat(64);
  const previous = JSON.stringify({ deviceId, token, mode: 'queue', server: 'https://old.trycloudflare.com', ca: root });
  const data = savedCredentials(previous, [{ id: deviceId, controller_mode: 'queue' }]);
  assert.equal(localGatewaySelected('private', wokwiLocalServer + '/'), true);
  assert.equal(localGatewaySelected('public', wokwiLocalServer), false);
  for (const address of [wokwiLocalServer + '@example.com', wokwiLocalServer + '/path', 'http://host.wokwi.internal:3001']) {
    assert.equal(localGatewaySelected('private', address), false);
  }
  assert.equal(connectionIssue(wokwiLocalServer, '', false), undefined);
  assert.equal(connectionIssue(wokwiLocalServer, '', true)?.field, 'server');
  assert.deepEqual(JSON.parse(connectionJson(wokwiLocalServer, data, root)),
    { server: 'http://host.wokwi.internal:3000', deviceId, token, mode: 'queue' });
});

test('Wokwi can reuse a token locally with a fresh tunnel and switch CA formats', () => {
  const server = 'https://new.trycloudflare.com';
  const deviceId = '01234567-0123-4321-9123-0123456789ab', token = '1'.repeat(64);
  const saved = JSON.stringify({ deviceId, token, server: 'https://old.ngrok-free.dev', mode: 'queue', ca: 'broken CA' });
  const devices = [{ id: deviceId, controller_mode: 'simulation_mirror' }];
  const data = savedCredentials(saved, devices);
  const config = { server, deviceId, token, mode: 'simulation_mirror' };
  assert.deepEqual(JSON.parse(connectionJson(server, data, '')), config);
  assert.deepEqual(JSON.parse(connectionJson(server, data, root)), { ...config, ca: root });
  assert.equal(connectionIssue(server, '', true, { server, ca: root }, true), undefined);
  assert.equal(connectionIssue(server, '', true, { server, ca: root }, false)?.field, 'ca');
  assert.equal(connectionIssue('https://other.example', '', true, { server }, true)?.field, 'ca');
  for (const src of [saved, '{', saved.replace(token, 'broken')]) {
    assert.throws(() => savedCredentials(src, src === saved ? [] : devices), (e: Error) => !e.message.includes(token));
  }
});
