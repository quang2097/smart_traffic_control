import {spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const root=fileURLToPath(new URL('..',import.meta.url));
const python=join(root,process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python');
const locked=process.platform==='win32' && process.arch==='x64';
function run(args){const result=spawnSync('uv',args,{cwd:root,stdio:'inherit',windowsHide:true});if(result.error)throw result.error;if(result.status!==0)process.exit(result.status??1);}
if(!existsSync(python))run(['venv','--python','3.12','.venv']);
if(locked)run(['pip','sync','--require-hashes','--python',python,'requirements-windows-cpu.lock']);
else run(['pip','install','--python',python,'-r','requirements.txt']);
console.log('Policy runtime ready. TRAFFIC_SIM_PYTHON can override the interpreter.');
