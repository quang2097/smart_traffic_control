const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadExample } = require('../runtime/demo-scenario.cjs');
const { SimulationRuntime } = require('../runtime/runtime.cjs');
const { readFileSync, existsSync } = require('node:fs');
const path = require('node:path');
test('two-group example loads four cameras in training order without a bundled model', async () => {
  const {twoGroupInput} = await loadExample('');
  assert.ok(twoGroupInput, 'Expected simulation_4_way_2_lane in the submodule');
  assert.equal(twoGroupInput.policy, undefined);
  const runtime = new SimulationRuntime();
  try {
    const run = await runtime.call('demo-test', 'create', twoGroupInput);
    assert.equal(run.state.group_count, 2);
    assert.deepEqual(run.state.cameraLayout, [[1,0],[2,1],[3,0],[4,1]]);
    assert.equal(run.settings.scale, 0.08);
  } finally { await runtime.close(); }
});
test('packaged example loads without submodule file picking, proves offered demand, and resets cleanly', async () => {
  const example = await loadExample('');
  assert.equal(example.scenario.version, '1.0.0'); assert.equal(example.input.policy, undefined);
  assert.equal(example.scenario.policyReview, null);
  const runtime = new SimulationRuntime();
  try {
    const source = await runtime.call('demo-test', 'create', {...example.input, settings: {...example.input.settings, duration: 10}});
    assert.equal(source.state.group_count, 4); assert.equal(source.state.signals.length, 8);
    const proof = async () => {
      let next;
      for (let i = 0; i < 2; i++) next = await runtime.call('demo-test', 'advance', {id: source.id, seconds: 5});
      assert.equal(next.state.done, true);
      const result = await runtime.call('demo-test', 'export', {id: source.id});
      assert.equal(result.demandProof.count, result.state.requested);
      assert.equal(result.demandProof.sha256.length, 64);
      const stats = result.state.stop_statistics;
      assert.ok(stats.vehicles > 0); assert.ok(stats.totalSeconds >= 0);
      assert.ok(Math.abs(stats.meanSeconds - stats.totalSeconds/stats.vehicles) < 1e-9);
      return result.demandProof;
    };
    const first = await proof();
    await runtime.call('demo-test', 'reset', {id: source.id});
    assert.deepEqual(await proof(), first);
    const viewer = '00000000-0000-4000-8000-000000000001';
    const fixed = await runtime.call('demo-test', 'clone', {id: source.id, controller:'saved', seed: 42, duration:10, clientId:viewer});
    assert.equal(runtime.sessions.get(fixed.id).clientId, viewer, 'Evaluation clones keep their own viewer cleanup lease');
    assert.equal(fixed.policy, null); assert.equal(fixed.settings.seed, 42);
    await runtime.call('demo-test', 'release', {id: fixed.id});
    await assert.rejects(runtime.call('other-owner', 'clone', {id: source.id}), /không tồn tại/);
    await assert.rejects(runtime.call('demo-test', 'clone', {id: source.id, controller:'unknown'}), /không hợp lệ/);
  } finally { await runtime.close(); }
});

const policyFixture = path.resolve(__dirname, '../.runtime/native/traffic_policy.onnx');
test('untrained ONNX fixture verifies paired demand accounting and exported decisions, without performance claims', {skip: !existsSync(policyFixture)}, async () => {
  const example = await loadExample(''), runtime = new SimulationRuntime();
  try {
    const source = await runtime.call('evaluation-test', 'create', {...example.input,
      settings: {...example.input.settings, duration:10}, policy:{name:'traffic_policy.onnx', data:readFileSync(policyFixture).toString('base64')}});
    const fixed = await runtime.call('evaluation-test', 'clone', {id:source.id, controller:'saved', duration:10});
    assert.equal(fixed.policy, null);
    const complete = async id => {
      let next;
      for (let i=0; i<2; i++) next = await runtime.call('evaluation-test', 'advance', {id, seconds:5});
      assert.equal(next.state.done, true);
      return runtime.call('evaluation-test', 'export', {id});
    };
    const a = await complete(source.id), b = await complete(fixed.id);
    assert.deepEqual(a.demandProof, b.demandProof);
    assert.ok(a.decisions.length > 0); assert.ok(a.decisions[0].cameras.length === 8);
    assert.deepEqual(a.settings, b.settings);
  } finally { await runtime.close(); }
});
