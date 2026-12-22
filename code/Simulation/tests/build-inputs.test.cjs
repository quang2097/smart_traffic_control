const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } = require('node:fs');
const { join, dirname } = require('node:path');
const { tmpdir } = require('node:os');

test('Native build freshness includes network formats, headers, Python helpers and the app bridge', async () => {
  const { runtimeBuildFingerprint, runtimeBuildIsCurrent } = await import('../scripts/build-inputs.mjs');
  const directory = mkdtempSync(join(tmpdir(), 'traffic-build-inputs-'));
  const root = join(directory, 'Simulation'), source = join(directory, 'Traffic_Simulation');
  function file(base, name, content = 'original') { const path = join(base, name); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, content); return path; }
  try {
    for (const name of ['CMakeLists.txt', 'src/NodeGraph.cpp', 'src/TrainingRunner.cpp', 'include/traffic/NodeGraph.hpp', 'scripts/rl_policy_worker.py']) file(source, name);
    for (const name of ['CMakeLists.txt', 'native/Bridge.cpp', 'scripts/build.mjs', 'scripts/build-inputs.mjs', 'tests/CameraClockTests.cpp', 'runtime/policy_bridge.py', 'runtime/shared_policy_bridge.py', 'runtime/deployment_reward_profile.py']) file(root, name);
    file(root, `dist/traffic_simulation${process.platform === 'win32' ? '.exe' : ''}`);
    file(root, 'dist/runtime-manifest.json', JSON.stringify({ trainingRunnerSHA256: 'legacy-manifest' }));
    assert.equal(runtimeBuildIsCurrent(root, source), false, 'Old manifests do not imply format compatibility');
    file(root, 'dist/runtime-manifest.json', 'null');
    assert.equal(runtimeBuildIsCurrent(root, source), false, 'Invalid manifests require rebuilding');
    const fingerprint = runtimeBuildFingerprint(root, source);
    file(root, 'dist/runtime-manifest.json', JSON.stringify({ buildInputsFingerprint: fingerprint }));
    assert.equal(runtimeBuildIsCurrent(root, source), true);
    utimesSync(join(source, 'src/NodeGraph.cpp'), new Date(0), new Date(0));
    assert.equal(runtimeBuildIsCurrent(root, source), true, 'Content, rather than timestamp, determines freshness');
    for (const [base, name] of [[source, 'src/NodeGraph.cpp'], [source, 'include/traffic/NodeGraph.hpp'], [source, 'scripts/rl_policy_worker.py'], [root, 'native/Bridge.cpp'], [root, 'CMakeLists.txt']]) {
      file(base, name, 'changed');
      assert.equal(runtimeBuildIsCurrent(root, source), false, `${name} requires rebuilding`);
      file(base, name); assert.equal(runtimeBuildIsCurrent(root, source), true);
    }
    file(source, 'src/README.md', 'documentation');
    assert.equal(runtimeBuildIsCurrent(root, source), true);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
