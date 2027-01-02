import test from 'node:test';
import assert from 'node:assert/strict';
import { planWokwiConnection, freshWokwiReport, type WokwiDevice } from './wokwi-connection.ts';
const now = Date.parse('2026-01-01T12:00:00Z');
const run = { id: 'current-run', policy: null, state: { group_count: 4, done: false } };
const device: WokwiDevice = { id: 'board', enabled: true, online: true, last_seen: new Date(now - 1000).toISOString(), controller_mode: 'simulation_mirror' };
const plan = (board = device, groups = [0, 1, 2, 3]) => planWokwiConnection(run, true, board, groups, now);

test('a fixed-timing scenario can connect to a fresh Wokwi board', () => {
  assert.equal(plan().state, 'ready');
});
test('connecting before Wokwi starts waits for its first fresh report', () => {
  assert.equal(plan({ ...device, online: false, last_seen: null }).state, 'waiting');
  assert.equal(plan({ ...device, last_seen: new Date(now - 10000).toISOString() }).state, 'waiting');
  assert.equal(freshWokwiReport({ ...device, last_seen: 'invalid' }, now), false);
});
test('disabled boards, conflicting mappings and other run bindings are blocked', () => {
  assert.equal(plan({ ...device, enabled: false }).state, 'blocked');
  for (const groups of [[0, 0], [0, 4], [0, 1.5], []]) assert.equal(plan(device, groups).state, 'blocked');
  assert.equal(planWokwiConnection(run, true, { ...device, simulation_link: { runId: 'another-run', source: 'server' } }, [0, 1, 2, 3], now).state, 'blocked');
  assert.equal(planWokwiConnection(run, true, { ...device, simulation_link: { runId: run.id, source: 'server' } }, [0, 1, 2, 3], now).state, 'linked');
});
test('local simulations can publish with a client link, and server runs cannot take one over', () => {
  assert.equal(planWokwiConnection(run, false, device, [0, 1], now).state, 'ready');
  const local = { ...device, simulation_link: { runId: run.id, source: 'client' } };
  assert.equal(planWokwiConnection(run, false, local, [0, 1], now).state, 'linked');
  assert.equal(plan(local).state, 'blocked');
});
test('a queue board must report live support, have two outputs and finish manual commands first', () => {
  const old = { ...device, controller_mode: 'queue' };
  const live = { ...old, reported: { liveCapable: true } };
  assert.equal(plan(old, [0,1]).state, 'blocked');
  assert.equal(plan(live, [0,1]).state, 'ready');
  assert.equal(plan(live).state, 'blocked');
  assert.equal(plan({ ...live, reported: { ...live.reported, activeId: 9 } }, [0,1]).state, 'blocked');
  for (const status of ['queued','offered','started'])
    assert.equal(plan({ ...live, commands: [{ status }] }, [0,1]).state, 'blocked');
});
test('missing and finished runs cannot start automatic server linking', () => {
  assert.equal(planWokwiConnection(undefined, true, device, [0, 1], now).state, 'blocked');
  assert.equal(planWokwiConnection({ ...run, state: { ...run.state, done: true } }, true, device, [0, 1], now).state, 'blocked');
});
