import { spawnSync } from 'node:child_process';
import { mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
const root=fileURLToPath(new URL('..',import.meta.url));
const source=resolve(root,'../../submodule/Traffic_Simulation');
const build=join(root,'.build'),dist=join(root,'dist');
function run(command,args){const r=spawnSync(command,args,{cwd:root,stdio:'inherit',windowsHide:true});if(r.error)throw r.error;if(r.status!==0)process.exit(r.status??1);}
const args=['-S',root,'-B',build,'-DCMAKE_BUILD_TYPE=Release'];
if(process.platform==='win32' && existsSync('C:/msys64/ucrt64/bin/g++.exe'))args.push('-G','Ninja','-DCMAKE_MAKE_PROGRAM=C:/msys64/ucrt64/bin/ninja.exe','-DCMAKE_CXX_COMPILER=C:/msys64/ucrt64/bin/g++.exe');
run('cmake',args);run('cmake',['--build',build,'--target','traffic_simulation','--config','Release','-j','4']);
mkdirSync(dist,{recursive:true});
const executable=process.platform==='win32'?'traffic_simulation.exe':'traffic_simulation';
const binary=existsSync(join(build,executable))?join(build,executable):join(build,'Release',executable);
copyFileSync(binary,join(dist,executable));
copyFileSync(join(source,'scripts/rl_policy_worker.py'),join(dist,'rl_policy_worker.py'));
console.log('Simulation engine and the submodule policy loader are ready in Simulation/dist.');
