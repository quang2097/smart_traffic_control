import { spawnSync } from 'node:child_process';
import { mkdirSync, copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
const root=fileURLToPath(new URL('..',import.meta.url));
const source=resolve(root,'../../submodule/Traffic_Simulation');
const build=join(root,'.build'),dist=join(root,'dist');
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
copyFileSync(join(source,'scripts/rl_policy_worker.py'),join(dist,'rl_policy_worker.py'));
// The upstream loader now imports camera/contract/export helpers. Keep its
// Python module set together so packaged apps do not need the source checkout.
mkdirSync(join(dist,'policy'),{recursive:true});
for(const file of readdirSync(join(source,'scripts')).filter(file=>file.endsWith('.py')))copyFileSync(join(source,'scripts',file),join(dist,'policy',file));
copyFileSync(join(root,'runtime/policy_bridge.py'),join(dist,'policy_bridge.py'));
copyFileSync(join(root,'runtime/shared_policy_bridge.py'),join(dist,'shared_policy_bridge.py'));
const revision=spawnSync('git',['-C',source,'rev-parse','HEAD'],{encoding:'utf8',windowsHide:true});
const hash=file=>createHash('sha256').update(readFileSync(join(source,file))).digest('hex');
writeFileSync(join(dist,'runtime-manifest.json'),JSON.stringify({sourceRevision:revision.status===0?revision.stdout.trim():null,trainingRunnerSHA256:hash('src/TrainingRunner.cpp'),policyLoaderSHA256:hash('scripts/rl_policy_worker.py'),cameraMeasurementsSHA256:hash('src/TrainingData.cpp'),nativeTrainerSHA256:hash('scripts/native_training_20261210.py'),cameraQueueAgeRule:'continuous_nonempty_v1'},null,2));
console.log('Simulation engine, policy bridge and upstream Python helpers are ready in Simulation/dist.');
