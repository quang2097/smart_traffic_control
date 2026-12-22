import test from 'node:test';
import assert from 'node:assert/strict';
import { compareEvaluations, signalName, type Evaluation } from './simulation-results.ts';
const evaluation = (total = 100, vehicles = 10): Evaluation => ({ settings: {seed: 42, duration: 60},
  state: {done: true, time: 60, requested: 20, inserted: 10, completed: 5, active: 5, removed_open_junction_vehicles: 0,
    stop_statistics: {totalSeconds: total, vehicles, meanSeconds: 999, maxSeconds: 50}},
  demandProof: {schema: 'native-offered-demand-v1', count: 20, sha256: 'a'.repeat(64)} });
test('comparison uses actual vehicle totals, and includes every requested arrival in matching', () => {
  const result = compareEvaluations(evaluation(200, 10), evaluation(100, 20));
  assert.equal(result.matched, true); assert.equal(result.fixedMean, 20); assert.equal(result.policyMean, 5);
  assert.equal(result.waitingChangePercent, 75);
});
test('equal arrival counts alone cannot justify an AI gain', () => {
  for (const change of [
    (e: Evaluation) => { e.demandProof!.sha256 = 'b'.repeat(64); },
    (e: Evaluation) => { e.demandProof = null; },
    (e: Evaluation) => { e.state.done = false; },
    (e: Evaluation) => { e.settings.seed = 43; },
    (e: Evaluation) => { e.state.requested++; },
    (e: Evaluation) => { e.settings.removeStoppedOpenJunctions = true; },
  ]) { const policy = evaluation(50); change(policy); const result = compareEvaluations(evaluation(), policy); assert.equal(result.matched, false); assert.equal(result.waitingChangePercent, null); }
});
test('no percentage is invented for empty or zero-wait traffic', () => {
  assert.equal(compareEvaluations(evaluation(0), evaluation(0)).waitingChangePercent, null);
  assert.equal(compareEvaluations(evaluation(0, 0), evaluation(0)).waitingChangePercent, null);
});
test('lamp names keep unknown output distinct from an observed red light', () => {
  assert.deepEqual([0,1,2,null,undefined].map(signalName), ['Đỏ','Vàng','Xanh','Chưa có dữ liệu','Chưa có dữ liệu']);
});
