import { fork, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const backendDir = fileURLToPath(new URL('../../Web/backend/', import.meta.url));
const child = fork(resolve(backendDir, 'src/testing/simulation-ui-fixture.ts'), [], {
  cwd: backendDir, execArgv: ['--import', pathToFileURL(resolve(backendDir, 'node_modules/tsx/dist/loader.mjs')).href], silent: true,
});
child.stderr.on('data', data => process.stderr.write(data));
const sdk = process.env.ANDROID_HOME || `${process.env.LOCALAPPDATA}/Android/Sdk`;
const serial = process.env.ANDROID_SERIAL || 'emulator-5554';
const executable = resolve(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
const adb = (...args) => {
  const result = spawnSync(executable, ['-s', serial, ...args], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stderr || result.stdout);
  return result.stdout.trim();
};
let ws, evaluate, originalBackend, port;
try {
  const details = await new Promise((resolve, reject) => { child.once('message', resolve); child.once('exit', code => reject(new Error(`AI backend exited: ${code}`))); });
  if (details.error) throw new Error(details.error);
  port = new URL(details.origin).port;
  adb('reverse', `tcp:${port}`, `tcp:${port}`);
  adb('shell', 'am', 'start', '-n', 'com.smarttraffic.android/.MainActivity');
  let socket;
  for (let i=0; i<50 && !socket; i++) {
    let pid;
    try { pid = adb('shell', 'pidof', 'com.smarttraffic.android'); }
    catch { await new Promise(resolve=>setTimeout(resolve,100)); continue; }
    socket = adb('shell', 'cat', '/proc/net/unix').match(new RegExp(`@webview_devtools_remote_${pid}\\b`))?.[0].slice(1);
    if (!socket) await new Promise(resolve=>setTimeout(resolve,100));
  }
  if (!socket) throw new Error('Debug WebView not found; install and launch the current debug APK.');
  adb('forward', 'tcp:9223', `localabstract:${socket}`);
  const targets = await (await fetch('http://127.0.0.1:9223/json')).json();
  const target = targets.find(item => item.type==='page' && item.url.startsWith('https://localhost'));
  if (!target) throw new Error('App WebView not found');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});
  let sequence=0; const pending=new Map();
  ws.onmessage = event => { const message=JSON.parse(event.data);
    const callback=pending.get(message.id); if(callback){pending.delete(message.id);if(message.error)callback.reject(new Error(message.error.message));else callback.resolve(message.result)} };
  const command=(method,params)=>new Promise((resolve,reject)=>{
    const id=++sequence;const deadline=setTimeout(()=>{pending.delete(id);reject(new Error(`${method} timed out`))},15000);
    pending.set(id,{resolve:value=>{clearTimeout(deadline);resolve(value)},reject:error=>{clearTimeout(deadline);reject(error)}});ws.send(JSON.stringify({id,method,params}));
  });
  evaluate=async expression=>{const result=await command('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(result.exceptionDetails)throw new Error(JSON.stringify(result.exceptionDetails));return result.result.value};
  const wait=async (expression,timeout=60000)=>{const end=Date.now()+timeout;while(Date.now()<end){try{if(await evaluate(expression))return}catch{}await new Promise(resolve=>setTimeout(resolve,100))}throw new Error(`Android simulation UI timed out: ${expression}`)};
  originalBackend=await evaluate(`localStorage.getItem('smart-traffic.backend')`);
  await evaluate(`localStorage.setItem('smart-traffic.backend',${JSON.stringify(`http://127.0.0.1:${port}`)})`);
  await command('Page.reload',{});await wait(`!!document.querySelector('#auth-form')`);
  await evaluate(`document.querySelector('#email').value=${JSON.stringify(details.email)};document.querySelector('#password').value=${JSON.stringify(details.password)};document.querySelector('#auth-form').requestSubmit()`);
  await wait(`document.querySelector('[data-workspace=traffic-simulation]')`);await evaluate(`document.querySelector('[data-workspace=traffic-simulation]').click()`);
  assert.equal(await evaluate(`!!document.querySelector('#sim-token')`),false,'Android must not offer a local companion');
  const fixture=fileURLToPath(new URL('../../../submodule/Traffic_Simulation/tests/fixtures/directional-signals/',import.meta.url));
  async function choose(selector,filename,name){const data=readFileSync(filename).toString('base64');await evaluate(`(()=>{const bytes=Uint8Array.from(atob(${JSON.stringify(data)}),c=>c.charCodeAt(0));const transfer=new DataTransfer();transfer.items.add(new File([bytes],${JSON.stringify(name)}));const input=document.querySelector(${JSON.stringify(selector)});input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);}
  await choose('#sim-map',resolve(fixture,'custom-map.png'),'custom-map.png');await choose('#sim-nodes',resolve(fixture,'custom.nodes'),'custom.nodes');await choose('#sim-signals',resolve(fixture,'custom-map.png.signals'),'custom-map.png.signals');
  await evaluate(`document.querySelector('#sim-controller').value='policy';document.querySelector('#sim-controller').dispatchEvent(new Event('change'))`);
  await choose('#sim-policy',fileURLToPath(new URL('../../Simulation/.runtime/notebook.pt',import.meta.url)),'traffic_policy.pt');
  await evaluate(`document.querySelector('[name=minRate]').value='1';document.querySelector('[name=maxRate]').value='1';document.querySelector('#sim-form').requestSubmit()`);
  await wait(`document.querySelector('#sim-status').textContent.includes('Đã nạp')`);
  assert.equal((await(await fetch(details.origin+'/test/simulation-count')).json()).sessions,1,'Android must execute its simulation on the server');
  await evaluate(`document.querySelector('#sim-step').click()`);await wait(`document.querySelector('#sim-metrics strong').textContent==='1.0s'`);
  await evaluate(`document.querySelector('#sim-play').click()`);await wait(`parseFloat(document.querySelector('#sim-metrics strong').textContent)>=3`);
  adb('shell','input','keyevent','KEYCODE_HOME');await wait(`document.querySelector('#sim-play').textContent==='Phát' && !document.querySelector('#sim-step').disabled`);
  const paused=await evaluate(`document.querySelector('#sim-metrics strong').textContent`);await new Promise(r=>setTimeout(r,800));assert.equal(await evaluate(`document.querySelector('#sim-metrics strong').textContent`),paused);
  adb('shell','am','start','-n','com.smarttraffic.android/.MainActivity');await wait(`!document.hidden`);
  await evaluate(`document.querySelector('#sim-reset').click();document.querySelector('dialog[open] .danger').click()`);await wait(`document.querySelector('#sim-metrics strong').textContent==='0.0s'`);
  await evaluate(`document.querySelector('#sim-canvas').scrollIntoView({block:'center'})`);
  const output=fileURLToPath(new URL('../android/app/build/outputs/',import.meta.url));mkdirSync(output,{recursive:true});adb('shell','screencap','-p','/data/local/tmp/traffic-simulation.png');adb('pull','/data/local/tmp/traffic-simulation.png',resolve(output,'android-simulation.png'));
  assert.equal(await evaluate(`document.documentElement.scrollWidth<=window.innerWidth`),true);
  await evaluate(`document.querySelector('#logout').click()`);await wait(`!!document.querySelector('#auth-form')`);
  assert.equal((await(await fetch(details.origin+'/test/simulation-count')).json()).sessions,0,'Logout must release the server simulation before revoking the cookie');
  console.log('PASS Android simulation: actual native cookies, map/nodes/signals and notebook policy uploaded to server, server execution, step/play/background pause/reset, mobile layout, logout cleanup');
} finally {
  if(evaluate){try{await evaluate(`window.Capacitor.Plugins.CapacitorCookies.clearAllCookies()`);await evaluate(originalBackend===null?`localStorage.removeItem('smart-traffic.backend')`:`localStorage.setItem('smart-traffic.backend',${JSON.stringify(originalBackend)})`);await evaluate(`location.reload()`)}catch{}}
  ws?.close();try{adb('forward','--remove','tcp:9223');if(port)adb('reverse','--remove',`tcp:${port}`)}catch{}
  if(child.connected){const stopped=new Promise(resolve=>child.once('exit',resolve));child.send('stop');await stopped;}
}
