// Test a running debug APK's real WebView/native HTTP bridge using an isolated fixture.
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync, mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import parity from '../../scripts/client-parity-checks.cjs';
const sdk = process.env.ANDROID_HOME || `${process.env.LOCALAPPDATA}/Android/Sdk`;
const executable = resolve(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
const serial = process.env.ANDROID_SERIAL || 'emulator-5554';
const adb = (...args) => {
  const result = spawnSync(executable, ['-s', serial, ...args], { encoding: 'utf8', timeout: 10000, windowsHide: true });
  if (result.status !== 0) throw new Error(result.error?.message || result.stderr || result.stdout || `adb ${args.join(' ')} failed (${result.status})`);
  return result.stdout.trim();
};
const user = { id: 'fixture-account', name: 'Điều phối viên', email: 'fixture@example.com', role: 'admin' };
const accounts = parity.accountFixture(user);
const row = { id: 'abcd-1234', name: 'TEST · Nguyễn Huệ – Lê Lợi', location: 'Dữ liệu kiểm thử · Không phải đèn thực', mode: 'automatic', version: 1, north_south_green: 35, east_west_green: 30, yellow: 4, all_red: 3, signals: { northSouth: 'green', eastWest: 'red', remaining: 18 } };
let offline = false;
const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  // Avoid stale keep-alive sockets between rapid emulator fixture requests.
  res.setHeader('Connection', 'close');
  if (offline) { res.statusCode = 503; res.end('{"message":"Fixture offline"}'); return; }
  if (accounts.handle(req, res)) return;
  if (req.url === '/api/auth/login') { res.setHeader('Set-Cookie', 'traffic_session=fixture; HttpOnly; SameSite=Lax; Path=/'); res.end(JSON.stringify({user})); }
  else if (req.url === '/api/auth/forgot-password') { res.setHeader('Set-Cookie', 'traffic_otp=fixture; HttpOnly; SameSite=Lax; Path=/'); res.end('{"challengeId":"fixture"}'); }
  else if (req.url === '/api/auth/verify-otp') { res.statusCode = req.headers.cookie?.includes('traffic_otp=fixture') ? 200 : 401; res.end('{"token":"fixture"}'); }
  else if (req.url === '/api/auth/me') { res.statusCode = req.headers.cookie?.includes('traffic_session=fixture') ? 200 : 401; res.end(JSON.stringify({user})); }
  else if (req.url === '/api/auth/logout') { res.setHeader('Set-Cookie', 'traffic_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'); res.statusCode = 204; res.end(); }
  else if (req.url === '/api/traffic/intersections') res.end(JSON.stringify({ intersections: [row], serverTime: new Date().toISOString(), simulation: true }));
  else res.end('{"status":"ok"}');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
let ws;
let originalBackend;
let evaluate;
let command;
try {
  adb('shell', 'am', 'start', '-n', 'com.smarttraffic.android/.MainActivity');
  // A fresh APK may need a few seconds to start its process and debug WebView.
  let socket;
  const startDeadline = Date.now() + 20000;
  while (!socket && Date.now() < startDeadline) {
    try {
      const pid = adb('shell', 'pidof', 'com.smarttraffic.android');
      const sockets = adb('shell', 'cat', '/proc/net/unix');
      socket = sockets.match(new RegExp(`@webview_devtools_remote_${pid}\\b`))?.[0].slice(1);
    } catch { /* Retry while the activity starts. */ }
    if (!socket) await new Promise(resolve => setTimeout(resolve, 150));
  }
  if (!socket) throw new Error('No debug WebView socket. Launch the debug APK and retry.');
  adb('forward', 'tcp:9223', `localabstract:${socket}`);
  const targets = await (await fetch('http://127.0.0.1:9223/json')).json();
  const target = targets.find(item => item.type === 'page' && item.url.startsWith('https://localhost'));
  if (!target) throw new Error('Smart Traffic WebView was not found');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let sequence = 0;
  const pending = new Map();
  ws.onmessage = event => {
    const message = JSON.parse(event.data);
    if (!message.id) return;
    const callback = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) callback?.reject(new Error(message.error.message));
    else callback?.resolve(message.result);
  };
  command = (method, params) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const deadline = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, 15000);
    pending.set(id, { resolve: value => { clearTimeout(deadline); resolve(value); }, reject: error => { clearTimeout(deadline); reject(error); } });
    ws.send(JSON.stringify({ id, method, params }));
  });
  evaluate = async expression => {
    const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const wait = async expression => {
    const end = Date.now() + 15000;
    while (Date.now() < end) {
      try { if (await evaluate(expression)) return; } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`Android UI timed out: ${expression}`);
  };
  // A test-only reverse port works on emulators and USB devices, avoiding
  // unrelated host-router/firewall delays while retaining native HTTP/cookies.
  adb('reverse', `tcp:${port}`, `tcp:${port}`);
  const backend = `http://127.0.0.1:${port}`;
  originalBackend = await evaluate(`localStorage.getItem('smart-traffic.backend')`);
  await evaluate(`localStorage.setItem('smart-traffic.backend', ${JSON.stringify(backend)})`);
  await command('Page.reload', {});
  await wait(`!!document.querySelector('#auth-form')`);
  assert.equal(await evaluate(`!!document.querySelector('.connection-panel')`), true);
  await evaluate(`document.querySelector('#email').value='fixture@example.com'; document.querySelector('#password').value='fixture-password'; document.querySelector('#auth-form').requestSubmit()`);
  await wait(`!!document.querySelector('[data-workspace=traffic-dashboard]')`);await evaluate(`document.querySelector('[data-workspace=traffic-dashboard]').click()`);
  await wait(`!!document.querySelector('.signal-color.green')`);
  const native = `window.Capacitor.Plugins.CapacitorHttp`;
  assert.equal(await evaluate(`(async () => (await ${native}.request({url:${JSON.stringify(backend + '/api/auth/me')},method:'GET',connectTimeout:5000,readTimeout:5000})).status)()`), 200);
  await evaluate(`${native}.request({url:${JSON.stringify(backend + '/api/auth/forgot-password')},method:'POST',headers:{'Content-Type':'application/json'},data:{email:'fixture@example.com'},connectTimeout:5000,readTimeout:5000})`);
  assert.equal(await evaluate(`(async () => (await ${native}.request({url:${JSON.stringify(backend + '/api/auth/verify-otp')},method:'POST',headers:{'Content-Type':'application/json'},data:{challengeId:'fixture',code:'123456'},connectTimeout:5000,readTimeout:5000})).status)()`), 200);
  await evaluate(`document.querySelector('[data-route=intersections]').click()`);
  await wait(`document.querySelector('#intersection-management [name=north_south_green]')`);
  await evaluate(`document.querySelector('#intersection-management [name=north_south_green]').value='45'`);
  await new Promise(resolve => setTimeout(resolve, 2300));
  assert.equal(await evaluate(`document.querySelector('#intersection-management [name=north_south_green]').value`), '45');
  const directory = fileURLToPath(new URL('../android/app/build/outputs/', import.meta.url));
  mkdirSync(directory, { recursive: true });
  const screenshot = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  writeFileSync(resolve(directory, 'android-dashboard.png'), Buffer.from(screenshot.data, 'base64'));
  await parity.checkClientParity(evaluate, wait, accounts, async name => {
    const shot = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    writeFileSync(resolve(directory, `android-${name}.png`), Buffer.from(shot.data, 'base64'));
  }, async () => { adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); });
  console.log('PASS Android native account actions, confirmation/Back/retry, and trimmed simulation layout.');
  await evaluate(`document.querySelector('[data-route=monitor]').click()`);
  offline = true;
  await wait(`document.querySelector('#traffic-dashboard [data-signal]')?.textContent === 'Không có dữ liệu'`);
  assert.equal(await evaluate(`document.querySelectorAll('#traffic-dashboard .signal-color.green, #traffic-dashboard .signal-color.red').length`), 0);
  offline = false;
  await evaluate(`document.querySelector('#logout').click()`);
  await wait(`!!document.querySelector('#auth-form')`);
  assert.equal(await evaluate(`(async () => (await ${native}.request({url:${JSON.stringify(backend + '/api/auth/me')},method:'GET',connectTimeout:5000,readTimeout:5000})).status)()`), 401);
  user.role = 'user';
  await evaluate(`document.querySelector('#email').value='fixture@example.com';document.querySelector('#password').value='fixture-password';document.querySelector('#auth-form').requestSubmit()`);
  await wait(`document.querySelector('.app-shell')`);
  assert.equal(await evaluate(`document.querySelector('[data-route=administration],.account-management')`), null, 'Ordinary accounts have no administrative controls');
  await evaluate(`location.hash='#administration'`);
  await wait(`location.hash==='#overview'`);
  await evaluate(`document.querySelector('#logout').click()`);
  await wait(`document.querySelector('#auth-form')`);
  console.log('PASS: Android native HTTP/session and OTP cookies, account lock/unlock/delete and retry, device Back cancellation, role gating, trimmed simulation, responsive layout, drafts, offline state and logout; screenshots saved');
} catch (error) {
  if (evaluate) {
    console.error(await evaluate(`JSON.stringify({route:location.hash,feedback:document.querySelector('#feedback')?.textContent,accounts:document.querySelector('#accounts-status')?.textContent,dialog:document.querySelector('.account-dialog[open]')?.textContent,traffic:document.querySelector('#traffic-dashboard')?.textContent})`).catch(() => 'WebView unavailable'));
    console.error('Fixture account actions:', accounts.mutations);
    try {
      const shot = await command('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      const directory = fileURLToPath(new URL('../android/app/build/outputs/', import.meta.url));
      mkdirSync(directory, { recursive: true });
      writeFileSync(resolve(directory, 'android-parity-failure.png'), Buffer.from(shot.data, 'base64'));
    } catch { /* Preserve the original test failure. */ }
  }
  throw error;
} finally {
  if (evaluate) {
    try {
      await evaluate(`window.Capacitor.Plugins.CapacitorCookies.clearAllCookies()`);
      await evaluate(originalBackend === null ? `localStorage.removeItem('smart-traffic.backend')` : `localStorage.setItem('smart-traffic.backend', ${JSON.stringify(originalBackend)})`);
      await evaluate(`location.reload()`);
    } catch {}
  }
  ws?.close();
  server.closeAllConnections();
  server.close();
  try { adb('forward', '--remove', 'tcp:9223'); } catch {}
  try { adb('reverse', '--remove', `tcp:${port}`); } catch {}
}
