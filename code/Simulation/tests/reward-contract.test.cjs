const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SimulationRuntime } = require('../runtime/runtime.cjs');
const { loadExample } = require('../runtime/demo-scenario.cjs');
for (const sharedPolicies of [false,true]) for (const format of ['pt','onnx']) {
  const filename = path.resolve(__dirname, `../.runtime/reward-scale6/traffic_policy.${format}`);
  if (process.env.SIMULATION_REQUIRE_FIXTURES === '1') assert.ok(fs.existsSync(filename), 'Generate reward-scale6 fixtures first.');
  test(`6s reward contract: ${format}, ${sharedPolicies ? 'shared' : 'dedicated'} inference preserves committed control and switch cost`, {skip: !fs.existsSync(filename)}, async () => {
    const runtime = new SimulationRuntime({sharedPolicies});
    try {
      const example = await loadExample('');
      let run = await runtime.call('reward-test', 'create', {...example.input,
        settings:{...example.input.settings, duration:30},
        policy:{name:path.basename(filename),data:fs.readFileSync(filename).toString('base64')}});
      assert.equal(run.policyContract.config.reward_profile.max_wait_scale_s, 6);
      assert.equal(run.policyContract.config.controller_mode, 'committed_v1');
      assert.equal(run.settings.switchPenalty, .05);
      assert.equal(run.state.nativeRewardProfile.max_wait_scale_s, 6);
      assert.equal(run.state.nativeRewardProfile.switch_penalty, .05);
      for (let i=0;i<6;i++) run = await runtime.call('reward-test', 'advance', {id:run.id,seconds:5});
      assert.ok(Math.abs(run.state.time - 30) < 1e-6); assert.ok(run.latestDecision);
      assert.equal(run.state.reward_version, 'sum_max_wait_v3');
      assert.equal(run.state.policyObservation.length, 36);
      const exported = await runtime.call('reward-test', 'export', {id:run.id});
      assert.equal(exported.settings.switchPenalty, .05);
      assert.equal(exported.policyContract.config.reward_profile.max_wait_scale_s, 6);
      assert.ok(exported.decisions.length > 0);
    } finally { await runtime.close(); }
  });
}
