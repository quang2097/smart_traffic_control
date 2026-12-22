import { spawnSync } from 'node:child_process';
import { mkdirSync, copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { runtimeBuildFingerprint } from './build-inputs.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
const source=resolve(root,'../../submodule/Traffic_Simulation');
const build=join(root,'.build'),dist=join(root,'dist');
const buildInputsFingerprint=runtimeBuildFingerprint(root,source);
function run(command,args){const r=spawnSync(command,args,{cwd:root,stdio:'inherit',windowsHide:true});if(r.error)throw r.error;if(r.status!==0)process.exit(r.status??1);}
const args=['-S',root,'-B',build,'-DCMAKE_BUILD_TYPE=Release'];
if(process.platform==='win32' && existsSync('C:/msys64/ucrt64/bin/g++.exe'))args.push('-G','Ninja','-DCMAKE_MAKE_PROGRAM=C:/msys64/ucrt64/bin/ninja.exe','-DCMAKE_CXX_COMPILER=C:/msys64/ucrt64/bin/g++.exe');
run('cmake',args);run('cmake',['--build',build,'--target','traffic_simulation','camera_clock_tests','--config','Release','-j','4']);
const clockTest=process.platform==='win32'?'camera_clock_tests.exe':'camera_clock_tests';
run(existsSync(join(build,clockTest))?join(build,clockTest):join(build,'Release',clockTest),[]);
mkdirSync(dist,{recursive:true});
const executable=process.platform==='win32'?'traffic_simulation.exe':'traffic_simulation';
const binary=existsSync(join(build,executable))?join(build,executable):join(build,'Release',executable);
copyFileSync(binary,join(dist,executable));
const loader = readFileSync(join(source,'scripts/rl_policy_worker.py'),'utf8');
const rewardImport = 'from export_notebook_weights import training_reward_profile';
if(loader.split(rewardImport).length!==2)throw new Error('Policy loader changed; review the deployment reward validation adapter.');
const stagedLoader=loader.replace(rewardImport,'from deployment_reward_profile import training_reward_profile');
writeFileSync(join(dist,'rl_policy_worker.py'),stagedLoader);
// The upstream loader now imports camera/contract/export helpers. Keep its
// Python module set together so packaged apps do not need the source checkout.
mkdirSync(join(dist,'policy'),{recursive:true});
for(const file of readdirSync(join(source,'scripts')).filter(file=>file.endsWith('.py')))copyFileSync(join(source,'scripts',file),join(dist,'policy',file));
// Keep the trained graph and all upstream compatibility checks. Only the stale
// reward-scale validator is replaced; scales are recorded model parameters.
writeFileSync(join(dist,'policy/rl_policy_worker.py'),stagedLoader);
for(const directory of [dist,join(dist,'policy')])copyFileSync(join(root,'runtime/deployment_reward_profile.py'),join(directory,'deployment_reward_profile.py'));
copyFileSync(join(root,'runtime/policy_bridge.py'),join(dist,'policy_bridge.py'));
copyFileSync(join(root,'runtime/shared_policy_bridge.py'),join(dist,'shared_policy_bridge.py'));
const revision=spawnSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8',windowsHide:true});
const hash=file=>createHash('sha256').update(readFileSync(join(source,file))).digest('hex');
if(buildInputsFingerprint!==runtimeBuildFingerprint(root,source))throw new Error('Native source changed during the build. Run the build again before starting the application.');
writeFileSync(join(dist,'runtime-manifest.json'),JSON.stringify({buildInputsFingerprint,sourceRevision:revision.status===0?revision.stdout.trim():null,trainingRunnerSHA256:hash('src/TrainingRunner.cpp'),policyLoaderSHA256:hash('scripts/rl_policy_worker.py'),stagedPolicyLoaderSHA256:createHash('sha256').update(stagedLoader).digest('hex'),deploymentRewardValidatorSHA256:createHash('sha256').update(readFileSync(join(root,'runtime/deployment_reward_profile.py'))).digest('hex'),trainingHeaderSHA256:hash('include/traffic/TrainingData.hpp'),cameraMeasurementsSHA256:hash('src/TrainingData.cpp'),nativeTrainerSHA256:hash('scripts/native_training_20261210.py'),cameraQueueAgeRule:'class_age_v1'},null,2));
console.log('Simulation engine, policy bridge and upstream Python helpers are ready in Simulation/dist.');
