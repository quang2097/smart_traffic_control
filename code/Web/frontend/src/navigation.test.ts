import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedDestinations, resolveDestination } from './navigation.ts';

test('first login opens the overview for both roles', () => {
  for (const role of ['admin', 'user'] as const) assert.equal(resolveDestination(role).route, 'overview');
});

test('ordinary users cannot open or restore administration pages', () => {
  for (const route of ['intersections', 'devices', 'administration']) {
    assert.ok(!allowedDestinations('user').some(destination => destination.route === route));
    assert.equal(resolveDestination('user', route).route, 'overview');
    assert.equal(resolveDestination('user', '', route).route, 'overview');
    assert.equal(resolveDestination('admin', route).route, route);
  }
});

test('deep links override startup preferences and preserve existing destinations', () => {
  assert.equal(resolveDestination('admin', 'monitor', 'simulation').route, 'monitor');
  assert.equal(resolveDestination('user', '', 'cameras').route, 'overview');
  assert.equal(resolveDestination('admin', 'missing-page', 'simulation').route, 'overview');
  for (const route of ['simulation', 'monitor', 'ai', 'settings']) assert.equal(resolveDestination('user', route).route, route);
});

test('hardware camera pages are hidden from both roles and old camera links fall back safely', () => {
  for (const role of ['admin', 'user'] as const) {
    assert.ok(!allowedDestinations(role).some(destination => destination.route === 'cameras'));
    assert.equal(resolveDestination(role, 'cameras').route, 'overview');
  }
});
