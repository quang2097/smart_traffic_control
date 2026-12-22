import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Include the network/signal loaders and physics, not just TrainingRunner.cpp.
// A changed submodule can otherwise leave a healthy but incompatible executable.
export function runtimeBuildFingerprint(root = defaultRoot, source = resolve(root, '../../submodule/Traffic_Simulation')) {
  const hash = createHash('sha256');
  function add(base, name) {
    const entries = readdirSync(join(base, name), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'));
    for (const entry of entries) {
      const child = join(name, entry.name);
      if (entry.isDirectory()) add(base, child);
      else if (entry.isFile() && /\.(?:cpp|c|cc|cxx|hpp|h|py|cmake)$/.test(entry.name)) file(base, child);
    }
  }
  function file(base, name) {
    const bytes = readFileSync(join(base, name));
    hash.update(`${relative(root, base).replaceAll('\\', '/')}/${name.replaceAll('\\', '/')}\0${bytes.length}\0`);
    hash.update(bytes);
  }
  file(source, 'CMakeLists.txt');
  for (const directory of ['src', 'include', 'scripts']) add(source, directory);
  file(root, 'CMakeLists.txt');
  add(root, 'native');
  for (const name of ['scripts/build.mjs', 'scripts/build-inputs.mjs', 'tests/CameraClockTests.cpp', 'runtime/policy_bridge.py', 'runtime/shared_policy_bridge.py', 'runtime/deployment_reward_profile.py']) file(root, name);
  return hash.digest('hex');
}

export function runtimeBuildIsCurrent(root = defaultRoot, source) {
  if (!existsSync(join(root, 'dist', process.platform === 'win32' ? 'traffic_simulation.exe' : 'traffic_simulation'))) return false;
  let manifest;
  try { manifest = JSON.parse(readFileSync(join(root, 'dist/runtime-manifest.json'), 'utf8')); }
  catch { return false; }
  return typeof manifest?.buildInputsFingerprint === 'string' && manifest.buildInputsFingerprint === runtimeBuildFingerprint(root, source);
}
