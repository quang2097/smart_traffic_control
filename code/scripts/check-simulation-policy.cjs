// Read-only policy diagnosis; simulation files live in an automatically released
// temporary run. Never rewrites, converts or retrains the supplied weights.
const fs = require('node:fs/promises');
const path = require('node:path');
const { SimulationRuntime } = require('../Simulation/runtime/runtime.cjs');
const { loadExample } = require('../Simulation/runtime/demo-scenario.cjs');

async function main() {
  const filename = process.argv[2];
  if (!filename) throw new Error('Usage: node scripts/check-simulation-policy.cjs <traffic_policy.pt|traffic_policy.onnx> [--shared]');
  const runtime = new SimulationRuntime({sharedPolicies: process.argv.includes('--shared')});
  try {
    const example = await loadExample('');
    let run = await runtime.call('policy-diagnosis', 'create', {
      ...example.input,
      settings: {...example.input.settings, duration:30},
      policy: {name: path.basename(filename), data: (await fs.readFile(filename)).toString('base64')},
    });
    for (let i=0; i<6; i++) run = await runtime.call('policy-diagnosis', 'advance', {id:run.id, seconds:5});
    const contract = run.policyContract;
    console.log(JSON.stringify({
      loaded: true, policy: path.resolve(filename), computation: process.argv.includes('--shared') ? 'shared server worker' : 'dedicated worker',
      observationSchema: contract.schema, groups: contract.groups, cameraCount: contract.cameraLayout.length,
      trainedRewardProfile: contract.config.reward_profile, effectiveNativeRewardProfile: run.state.nativeRewardProfile,
      controllerMode: contract.config.controller_mode, settings: run.settings,
      simulationTime: run.state.time, latestDecision: run.latestDecision,
    }, null, 2));
  } finally { await runtime.close(); }
}
main().catch(error => {console.error(error.message); process.exitCode=1;});
