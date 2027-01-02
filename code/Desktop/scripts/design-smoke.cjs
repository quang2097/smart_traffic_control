// Responsive product checks against synthetic data, with the actual native bridge
// or ordinary browser fetch. Never connects to a deployed account or device.
const { app, BrowserWindow, dialog } = require('electron');
const { createServer } = require('node:http');
const { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } = require('node:fs');
const { join, resolve, extname } = require('node:path');
const { tmpdir } = require('node:os');
const assert = require('node:assert/strict');
const { accountFixture, checkClientParity } = require('../../scripts/client-parity-checks.cjs');
const web = process.argv.includes('--web-design-test');
const temporary = mkdtempSync(join(tmpdir(), 'traffic-design-'));
app.setPath('userData', temporary);
let signedIn = false, offline = false, window, server, origin;
const user = { id: '00000000-0000-4000-8000-000000000001', name: 'Điều phối viên', email: 'fixture@example.com', role: 'admin' };
const accounts = accountFixture(user);
const intersection = { id: '00000000-0000-4000-8000-000000000002', name: 'Nguyễn Huệ – Lê Lợi', location: 'Quận 1 · Dữ liệu kiểm thử', mode: 'automatic', version: 1, north_south_green: 35, east_west_green: 30, yellow: 4, all_red: 3, signals: { northSouth: 'green', eastWest: 'red', remaining: 18 } };
const device = { id: '00000000-0000-4000-8000-000000000003', name: 'ESP32 thử nghiệm', intersection_name: intersection.name, enabled: true, online: false, last_seen: null, reported: null, nextRedAxis: 'north_south', controller_mode: 'simulation_mirror', simulation_link: null, commands: [] };
const created = new Promise(resolve => app.once('browser-window-created', (_event, instance) => resolve(instance)));
const deadline = setTimeout(() => { console.error('Design smoke timed out'); app.exit(1); }, 120000);
const staticRoot = resolve(__dirname, '../../Web/frontend/dist');
server = createServer((req, res) => {
  if (!req.url.startsWith('/api/')) {
    const pathname = decodeURIComponent(new URL(req.url, 'http://fixture').pathname);
    const file = pathname.startsWith('/assets/') ? resolve(staticRoot, '.' + pathname) : join(staticRoot, 'index.html');
    if (!file.startsWith(staticRoot) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' })[extname(file)] || 'application/octet-stream');
    res.end(readFileSync(file)); return;
  }
  res.setHeader('Content-Type', 'application/json');
  const json = (data, code = 200) => { res.statusCode = code; res.end(JSON.stringify(data)); };
  if (offline) { json({ message: 'Máy chủ thử nghiệm ngoại tuyến' }, 503); return; }
  if (accounts.handle(req, res)) return;
  if (req.url === '/api/auth/me') return json({ user }, signedIn ? 200 : 401);
  if (req.url === '/api/auth/login') { signedIn = true; return json({ user }); }
  if (req.url === '/api/auth/logout') { signedIn = false; res.statusCode = 204; return res.end(); }
  if (req.url === '/api/health') return json({ status: 'ok' });
  if (req.url === '/api/traffic/intersections') return json({ intersections: [intersection], serverTime: new Date().toISOString() });
  if (/\/configure$/.test(req.url)) { intersection.version++; return json({ message: 'Đã lưu' }); }
  if (/\/history$/.test(req.url)) return json({ changes: [], events: [] });
  if (req.url === '/api/embedded/devices') return json({ devices: [device] });
  if (req.url === '/api/demo/catalog') return json({ videos: [], models: [{ id:'a'.repeat(24),name:'SYNTHETIC UI fixture.pt',size:100 }], policies: [] });
  if (req.url === '/api/demo/model-server') return json({ modelId:'fixture-model',width:224,height:224,classes:3 });
  if (req.url === '/api/demo/classify') return json({ predictions:[{classId:0,label:'SYNTHETIC UI result',confidence:.9}],inferenceMs:10 });
  if (req.url === '/api/demo/release') return json({ released:true });
  if (req.url === '/api/simulation/list') return json({ sessions: [] });
  if (req.url === '/api/auth/recovery-requests') return json({ requests: [] });
  if (req.url === '/api/cameras/roads') return json({ roads: [{ id: 'demo-road', name: 'Tuyến đường thử nghiệm' }] });
  if (req.url === '/api/cameras/roads/demo-road/cameras') return json({ road: { name: 'Tuyến đường thử nghiệm' }, cameras: [{ id: 'demo', name: 'Camera thử nghiệm', source: 'Hình minh họa', kind: 'demo', mediaPath: '/api/cameras/demo/snapshot', refreshSeconds: 30 }] });
  if (req.url.startsWith('/api/cameras/demo/snapshot')) { res.setHeader('Content-Type', 'image/jpeg'); return res.end(readFileSync(resolve(__dirname, '../../Web/backend/src/testing/camera-frame.jpg'))); }
  return json({});
});

app.whenReady().then(async () => {
  let code = 0;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    if (web) window = new BrowserWindow({ show: false, width: 1360, height: 900, webPreferences: { sandbox: true, contextIsolation: true, offscreen: true, backgroundThrottling: false } });
    else window = await created;
    window.setMinimumSize(0, 0);
    const evaluate = expression => window.webContents.executeJavaScript(expression);
    const wait = expression => evaluate(`new Promise((resolve,reject)=>{const end=Date.now()+10000;const check=()=>{if(${expression})resolve();else if(Date.now()>end)reject(new Error('Timed out: '+${JSON.stringify(expression)}));else setTimeout(check,40)};check()})`);
    const url = web ? origin : 'traffic://app/';
    await window.loadURL(url);
    await evaluate(`localStorage.setItem('smart-traffic.backend',${JSON.stringify(origin)});localStorage.setItem('smart-traffic.theme','light')`);
    await window.loadURL(url);
    await wait(`document.querySelector('#auth-form')`);
    const screenshots = resolve(__dirname, '../release/screenshots'); mkdirSync(screenshots, { recursive: true });
    const capture = async name => { await new Promise(resolve => setTimeout(resolve, 120)); try { writeFileSync(join(screenshots, `${web ? 'web' : 'desktop'}-design-${name}.png`), (await window.webContents.capturePage()).toPNG()); } catch(error) { if (!String(error).includes('UnknownVizError')) throw error; console.warn('Screenshot unavailable from the offscreen renderer: '+name); } };
    for (const width of [320, 390, 768]) {
      window.setContentSize(width, width === 768 ? 1024 : 844);
      await new Promise(resolve => setTimeout(resolve, 100));
      const metrics = await evaluate(`({width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,label:parseFloat(getComputedStyle(document.querySelector('label')).fontSize),password:document.querySelector('#password').getBoundingClientRect().bottom,reveal:document.querySelector('.reveal').getBoundingClientRect().height})`);
      assert.equal(metrics.overflow, false, `Auth overflow at ${width}`); assert.ok(metrics.label >= 14); assert.ok(metrics.reveal >= 44); assert.ok(metrics.password < 700);
      await capture(`login-${width}`);
    }
    await evaluate(`document.querySelector('#email').value='fixture@example.com';document.querySelector('#password').value='fixture-password';document.querySelector('#auth-form').requestSubmit()`);
    await wait(`document.querySelector('#overview-total')?.textContent==='1'`);
    assert.equal(await evaluate('location.hash'), '#overview');
    assert.equal(await evaluate(`document.querySelector('[data-route=cameras]')`), null);
    assert.equal(await evaluate(`document.querySelector('a[href="#cameras"]')`), null);
    assert.equal(await evaluate(`document.querySelector('#overview-devices').textContent`), '0');
    assert.equal(await evaluate(`document.querySelectorAll('[data-route][aria-current]').length`), 1);
    await evaluate(`document.querySelector('[data-route=simulation]').click()`);
    await wait(`document.querySelector('#sim-example')`);
    assert.equal(await evaluate(`document.querySelector('#sim-setup').open`), false);
    assert.equal(await evaluate(`document.querySelector('#sim-preview').hidden`), false);
    if (web) assert.equal(await evaluate(`document.querySelector('#sim-compute').value`), 'server');
    for (const width of [320, 390, 600, 768, 1024, 1360]) {
      window.setContentSize(width, width === 768 ? 1024 : 844);
      await new Promise(resolve => setTimeout(resolve, 80));
      for (const route of ['overview', 'monitor', 'intersections', 'devices', 'administration', 'simulation', 'ai', 'settings']) {
        await evaluate(`if(getComputedStyle(document.querySelector('#navigation-toggle')).display!=='none')document.querySelector('#navigation-toggle').click();document.querySelector('[data-route="${route}"]').click()`);
        assert.equal(await evaluate(`document.querySelector('#navigation-toggle').getAttribute('aria-expanded')`), 'false');
        await wait(`location.hash==='#${route}'`);
        if (route === 'devices') await wait(`document.querySelector('#embedded-devices [data-telemetry]')`);
        const result = await evaluate(`({overflow:document.documentElement.scrollWidth>innerWidth,badTargets:[...document.querySelectorAll('button,summary')].filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&r.height<43.9}).map(el=>[el.id,el.textContent.trim(),el.getBoundingClientRect().height])})`);
        assert.equal(result.overflow, false, `${route} overflow at ${width}`);
        assert.deepEqual(result.badTargets, [], `${route} small targets at ${width}`);
        if (width === 390 && route === 'monitor') {
          const bottom = await evaluate(`document.querySelector('[data-signal]').getBoundingClientRect().bottom`);
          assert.ok(bottom < 844, `First signal below initial viewport: ${bottom}`);
          await capture('monitor-390');
        }
        if (width === 390 && ['ai','simulation','devices'].includes(route)) await capture(`${route}-390`);
        if (width === 390 && route === 'simulation') {
          assert.ok(await evaluate(`document.querySelector('#sim-preview').getBoundingClientRect().bottom < innerHeight`), 'Prepared scenario preview fits in the first viewport with drawer navigation');
          await evaluate(`document.querySelector('#sim-configuration').hidden=false`);
          assert.equal(await evaluate(`document.documentElement.scrollWidth>innerWidth`), false, 'Configuration import has no mobile overflow');
          await capture('simulation-import-390');
          await evaluate(`document.querySelector('#sim-configuration').hidden=true`);
        }
        if (width === 1360 && route === 'simulation') await capture('simulation-1360');
        if (width === 1360 && route === 'monitor') await capture('monitor-1360');
        if ([390,1360].includes(width) && ['overview','intersections','settings','administration'].includes(route)) await capture(`${route}-${width}`);
        if (width === 390 && route === 'overview') {
          await evaluate(`document.querySelector('#navigation-toggle').click()`);
          assert.equal(await evaluate(`document.querySelector('.workspace-nav').inert`), false);
          await capture('navigation-390');
          await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);
          assert.equal(await evaluate(`document.activeElement.id`), 'navigation-toggle');
          await evaluate(`document.querySelector('#navigation-toggle').click()`);
          assert.equal(await evaluate(`window.dispatchEvent(new Event('traffic-back',{cancelable:true}))`), false, 'Device Back closes the navigation first');
          assert.equal(await evaluate(`document.querySelector('#navigation-toggle').getAttribute('aria-expanded')`), 'false');
        }
        assert.deepEqual(await evaluate(`(()=>{const ids=[...document.querySelectorAll('[id]')].map(el=>el.id);return ids.filter((id,index)=>ids.indexOf(id)!==index)})()`), [], 'No duplicate IDs across mounted pages');
      }
    }
    await evaluate(`document.querySelector('.skip-link').click()`);
    assert.equal(await evaluate('location.hash'), '#settings', 'Skip link preserves the current page');
    assert.equal(await evaluate('document.activeElement.id'), 'workspace-title');
    for (const factor of [2, 4]) {
      window.webContents.setZoomFactor(factor);
      await new Promise(resolve => setTimeout(resolve, 100));
      for (const route of ['overview','monitor','intersections','devices','administration','simulation','ai','settings']) {
        await evaluate(`if(getComputedStyle(document.querySelector('#navigation-toggle')).display!=='none')document.querySelector('#navigation-toggle').click();document.querySelector('[data-route="${route}"]').click()`);
        assert.equal(await evaluate(`document.querySelector('#navigation-toggle').getAttribute('aria-expanded')`), 'false');
        assert.equal(await evaluate(`document.documentElement.scrollWidth>innerWidth`), false, `Overflow at ${factor * 100}% zoom in ${route}`);
      }
    }
    window.webContents.setZoomFactor(1);
    for (const width of [390, 1360]) {
      window.setContentSize(width, 900);
      // Reset only synthetic fixture state between viewport checks.
      const fixture = accountFixture(user);
      accounts.users.splice(0, accounts.users.length, ...fixture.users);
      accounts.mutations.length = 0;
      await evaluate(`document.querySelector('[data-route=administration]').click();document.querySelector('#accounts-refresh')?.click()`);
      await checkClientParity(evaluate, wait, accounts, name => capture(`${name}-${width}`));
    }
    await evaluate(`document.querySelector('[data-route=intersections]').click();document.querySelector('[data-configure]').closest('details').open=true;const field=document.querySelector('[name=north_south_green]');field.value='45';field.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#management-refresh-traffic').click()`);
    await wait(`document.querySelector('.timing-preview').dataset.dirty==='true'`);
    assert.equal(await evaluate(`document.querySelector('[name=north_south_green]').value`), '45');
    await evaluate(`document.querySelector('[data-route=settings]').click();history.back()`);
    await wait(`location.hash==='#intersections' && !document.querySelector('#intersection-management').hidden`);
    assert.equal(await evaluate(`document.querySelector('[name=north_south_green]').value`), '45');
    assert.equal(await evaluate(`document.querySelector('#traffic-dashboard [data-configure]')`), null, 'Monitoring has no configuration controls');
    intersection.version++;
    intersection.north_south_green = 40;
    await evaluate(`document.querySelector('[data-route=monitor]').click()`);
    await wait(`document.querySelector('#traffic-dashboard .plan-summary').textContent.includes('40s')`);
    await evaluate(`document.querySelector('[data-route=intersections]').click()`);
    assert.equal(await evaluate(`document.querySelector('[name=north_south_green]').value`), '45', 'Monitoring refresh leaves management draft intact');
    await evaluate(`document.querySelector('#appearance').value='dark';document.querySelector('#appearance').dispatchEvent(new Event('change'))`);
    assert.equal(await evaluate(`document.documentElement.dataset.theme`), 'dark'); await capture('dark');
    await evaluate(`document.querySelector('#appearance').value='light';document.querySelector('#appearance').dispatchEvent(new Event('change'))`);
    // Exercise the actual native C++ engine using saved signal timings (no Python policy).
    if (!web) {
      await evaluate(`document.querySelector('[data-route=simulation]').click()`);
      window.webContents.debugger.attach('1.3');
      const directory=resolve(__dirname,'../../Simulation/scenarios/four-way');
      for(const [selector,name] of [['#sim-map','map.png'],['#sim-nodes','network.nodes'],['#sim-signals','network.signals']]) {
        const {root}=await window.webContents.debugger.sendCommand('DOM.getDocument');
        const {nodeId}=await window.webContents.debugger.sendCommand('DOM.querySelector',{nodeId:root.nodeId,selector});
        await window.webContents.debugger.sendCommand('DOM.setFileInputFiles',{nodeId,files:[join(directory,name)]});
      }
      await evaluate(`document.querySelector('#sim-form').requestSubmit()`);
      await wait(`!document.querySelector('#sim-play').disabled`);
      assert.equal(await evaluate(`document.querySelector('#sim-setup').open`),false);
      await evaluate(`document.querySelector('#sim-step').click()`);
      await wait(`document.querySelector('#sim-metrics strong')?.textContent==='1.0s'`);
      await evaluate(`document.querySelector('#sim-reset').click();document.querySelector('dialog[open] .danger').click()`);
      await wait(`document.querySelector('#sim-metrics strong')?.textContent==='0.0s'`);
      await evaluate(`document.querySelector('#sim-release').click();document.querySelector('dialog[open] .danger').click()`);
      await wait(`document.querySelector('#sim-play').disabled`);
      window.webContents.debugger.detach();
      await evaluate(`document.querySelector('[data-route=monitor]').click()`);
    }
    await evaluate(`document.querySelector('[data-route=monitor]').click()`);
    offline = true;
    await evaluate(`document.querySelector('#refresh-traffic').click()`);
    await wait(`document.querySelector('#traffic-dashboard [data-signal]').textContent==='Không có dữ liệu'`);
    assert.equal(await evaluate(`document.querySelectorAll('#traffic-dashboard .signal-color.green,#traffic-dashboard .signal-color.red').length`), 0);
    await evaluate(`document.querySelector('[data-route=overview]').click();document.querySelector('#refresh-overview').click()`);
    await wait(`document.querySelector('#overview-total').textContent==='—'`);
    assert.equal(await evaluate(`document.querySelector('#overview-devices').textContent`), '—', 'Unavailable connectivity is not shown as zero');
    offline = false;
    await evaluate(`document.querySelector('#refresh-overview').click()`);
    await wait(`document.querySelector('#overview-total').textContent==='1'`);
    await evaluate(`history.replaceState({workspaceDepth:0},'', '#settings');window.dispatchEvent(new HashChangeEvent('hashchange'));window.dispatchEvent(new Event('traffic-back',{cancelable:true}))`);
    await wait(`location.hash==='#overview' && !document.querySelector('#system-overview').hidden`);
    if (!web) {
      const probe = await evaluate(`window.desktopTraffic.probeBackend(${JSON.stringify(origin)})`); assert.equal(probe.data.status, 'ok');
      dialog.showSaveDialog = async () => ({ canceled: true });
      assert.deepEqual(await evaluate(`window.desktopTraffic.saveFile('traffic-demo.json','e30=')`), { saved: false });
      const destination = join(temporary, 'traffic-demo.json');
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination });
      const saved = await evaluate(`window.desktopTraffic.saveFile('traffic-demo.json','e30=')`); assert.equal(saved.saved, true); assert.equal(readFileSync(destination, 'utf8'), '{}');
    }
    console.log(`PASS ${web ? 'browser' : 'native desktop'}: account lock/unlock/delete, confirmation/cancel/retry, trimmed simulation, auth and eight management pages at 320/390/600/768/1024/1360, touch targets, 200/400% zoom, first signal, drafts, history, theme, offline state${web ? '' : ', actual C++ load/step/reset/release, candidate probe and save/cancel'}`);
  } catch (error) {
    console.error(error);
    if (window && !window.isDestroyed()) {
      console.error(await window.webContents.executeJavaScript(`JSON.stringify([...document.querySelectorAll('body *')].filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&(r.right>innerWidth+1||r.left< -1)}).map(el=>({tag:el.tagName,id:el.id,cls:el.className,width:el.getBoundingClientRect().width,right:el.getBoundingClientRect().right})).slice(0,30))`));
      const directory=resolve(__dirname,'../release/screenshots');mkdirSync(directory,{recursive:true});writeFileSync(join(directory,'design-failure.png'),(await window.webContents.capturePage()).toPNG());
    }
    code = 1;
  }
  clearTimeout(deadline); server.closeAllConnections(); server.close(); window?.destroy(); app.exit(code);
});

if (!web) require('../src/main.cjs');
