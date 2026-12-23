const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SimulationRuntime } = require('../runtime/runtime.cjs');
const { loadExample } = require('../runtime/demo-scenario.cjs');

test('website timings drive actual Native green/Tg/yellow/all-red phases in group order', async () => {
  const { fixedSignalPlan } = await import('../../Web/frontend/src/fixed-signal-plan.ts');
  const example = await loadExample(''), runtime = new SimulationRuntime();
  try {
    const initial = await runtime.call('manual-timing', 'create', example.input);
    const memberships = initial.state.signals.map(signal => ({ id: signal[0], group: signal[6] }));
    const plan = { greens: [4,5,6,7], yellow: 1, allRed: 1, tg: 1 };
    const signals = fixedSignalPlan(Buffer.from(example.input.signals.data, 'base64'), memberships, plan);
    await runtime.call('manual-timing', 'release', {id: initial.id});
    let run = await runtime.call('manual-timing', 'create', { ...example.input, signals: { name: 'website.signals', data: Buffer.from(signals).toString('base64') }, settings: {...example.input.settings,duration:40} });
    assert.equal(run.policy, null);
    const samples = [[0,-1,0], [1.1,0,2], [4.1,0,2], [5.1,0,1], [6.1,-1,0], [7.1,1,2], [12.1,1,1], [13.1,-1,0], [14.1,2,2], [20.1,2,1], [21.1,-1,0], [22.1,3,2], [29.1,3,1], [30.1,-1,0], [31.1,0,2]];
    for (const [time, group, phase] of samples) {
      while (run.state.time < time - 1e-8) run = await runtime.call('manual-timing', 'advance', { id: run.id, seconds: Math.min(5,time-run.state.time) });
      for (const signal of run.state.signals) assert.equal(signal[5], signal[6] === group ? phase : 0, `Signal ${signal[0]} at ${time}s follows the website plan`);
      assert.ok(new Set(run.state.signals.filter(signal => signal[5] === 2).map(signal => signal[6])).size <= 1);
    }
  } finally { await runtime.close(); }
});
