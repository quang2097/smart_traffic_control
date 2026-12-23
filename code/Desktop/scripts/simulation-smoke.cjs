const { app, BrowserWindow } = require("electron");
const { fork } = require("node:child_process");
const { resolve, join, basename } = require("node:path");
const { pathToFileURL } = require("node:url");
const { mkdtempSync, mkdirSync, writeFileSync, readdirSync } = require("node:fs");
const { tmpdir } = require("node:os");
const assert = require("node:assert/strict");
const wokwiOnly = process.argv.includes('--wokwi-test');
const web = wokwiOnly || process.argv.includes("--web-simulation-test");
app.setPath("userData", mkdtempSync(join(tmpdir(), "traffic-simulation-ui-")));
let child, window, companion;
const { SimulationRuntime } = require("../../Simulation/runtime/runtime.cjs");
const originalCall = SimulationRuntime.prototype.call,
  runtimes = new Set(),
  processes = new Set();
let failOperation;
SimulationRuntime.prototype.call = async function (owner, operation, body) {
  runtimes.add(this);
  if (operation === failOperation) {
    failOperation = undefined;
    throw new Error("Injected simulation failure");
  }
  const result = await originalCall.call(this, owner, operation, body);
  for (const session of this.sessions.values())
    for (const child of [session.engine, session.policy])
      if (child) processes.add(child.process);
  return result;
};
async function noLocalRuns() {
  const deadline = Date.now() + 10000;
  while ([...runtimes].some((runtime) => runtime.allocations.size)) {
    if (Date.now() > deadline)
      throw new Error("Renderer lifecycle stranded a local simulation");
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(
    [...processes].every(
      (child) => child.exitCode !== null || child.signalCode !== null,
    ),
    "Every released engine/policy process must exit",
  );
}
const created = new Promise((r) =>
  app.once("browser-window-created", (_e, w) => r(w)),
);
const deadline = setTimeout(() => {
  console.error("Simulation UI test timed out");
  child?.send("stop");
  app.exit(1);
}, 300000);
app.whenReady().then(async () => {
  let code = 0;
  try {
    const backend = resolve(__dirname, "../../Web/backend");
    child = fork(resolve(backend, "src/testing/simulation-ui-fixture.ts"), [], {
      cwd: backend,
      execPath: process.execPath,
      execArgv: [
        "--import",
        pathToFileURL(resolve(backend, "node_modules/tsx/dist/loader.mjs"))
          .href,
      ],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", SIMULATION_UI_SERVED_WEB: wokwiOnly ? '1' : '' },
      silent: true,
    });
    child.stderr.on("data", (d) => process.stderr.write(d));
    const details = await new Promise((r, j) => {
      child.once("message", r);
      child.once("exit", (c) => j(new Error("Fixture exit " + c)));
    });
    if ('error' in details) throw new Error(details.error || 'Backend fixture unavailable. Check the local PostgreSQL service and test configuration.');
    if (web) {
      if (!wokwiOnly) {
        companion = require("../../Simulation/runtime/companion.cjs").companion({
          origins: [details.origin],
        });
        companion.server.listen(8766, "127.0.0.1");
        await new Promise((r) => companion.server.once("listening", r));
      }
      window = new BrowserWindow({
        show: false,
        width: 1360,
        height: 1000,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          offscreen: true,
          backgroundThrottling: false,
        },
      });
    } else window = await created;
    await window.loadURL(web ? details.origin : "traffic://app/");
    const evaluate = (code) => window.webContents.executeJavaScript(code).catch(error => { console.error('Renderer check failed:', code.slice(0, 300)); throw error; });
    if (!web) {
      await evaluate(
        `localStorage.setItem('smart-traffic.backend',${JSON.stringify(details.origin)})`,
      );
      await window.loadURL("traffic://app/");
    }
    const wait = (expression) =>
      evaluate(
        `new Promise((r,j)=>{const end=Date.now()+60000;const check=()=>{if(${expression})r(true);else if(Date.now()>end)j(new Error('UI timeout: '+${JSON.stringify(expression)}));else setTimeout(check,50)};check()})`,
      );
    await wait(`document.querySelector('#auth-form')`);
    await evaluate(
      `document.querySelector('#email').value=${JSON.stringify(details.email)};document.querySelector('#password').value=${JSON.stringify(details.password)};document.querySelector('#auth-form').requestSubmit()`,
    );
    await wait(`document.querySelector('[data-workspace=traffic-simulation]')`);
    await evaluate(
      `document.querySelector('[data-workspace=traffic-simulation]').click()`,
    );
    // Exercise the prepared path before the advanced local-policy regression.
    assert.equal(await evaluate(`document.querySelector('#sim-compute').value`), web ? 'server' : 'local');
    await evaluate(`document.querySelector('#sim-example').click()`);
    await wait(`!document.querySelector('#sim-play').disabled && document.querySelector('#sim-status').textContent.includes('Đã nạp')`);
    assert.equal(await evaluate(`document.querySelectorAll('#demo-lamps .demo-lamp').length`), 4);
    assert.ok(await evaluate(`document.querySelector('#demo-controller').textContent.includes('Chu kỳ cố định')`));
    if (web) {
      const board = await evaluate(`(async()=>{const response=await fetch('/api/embedded/systems',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Wokwi connection fixture',location:'Isolated UI test',controllerMode:'simulation_mirror'})});if(!response.ok)throw new Error('Cannot enroll fixture board');return response.json()})()`);
      await evaluate(`document.querySelector('#demo-refresh').click()`);
      await wait(`document.querySelector('#demo-device').value===${JSON.stringify(board.deviceId)} && !document.querySelector('#demo-link').disabled`);
      await evaluate(`document.querySelector('#demo-link').click()`);
      assert.equal(await evaluate(`document.querySelector('#demo-cancel').hidden`), false, 'Connect can wait for Wokwi before its first report');
      await evaluate(`document.querySelector('#demo-cancel').click()`);
      assert.equal(await evaluate(`document.querySelector('#demo-cancel').hidden`), true, 'Waiting is cancellable');
      await evaluate(`document.querySelector('#demo-link').click()`);
      const report = await fetch(details.origin + '/api/embedded/mirror/exchange', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${board.token}` },
        body: JSON.stringify({ deviceId: board.deviceId, bootId: '1'.repeat(32), phases: [0,0,0,0] }),
      });
      assert.equal(report.status, 200);
      assert.equal((await report.json()).snapshot, null, 'An unlinked board remains red');
      await wait(`!document.querySelector('#demo-unlink').hidden && document.querySelector('#demo-cancel').hidden`);
      const link = await evaluate(`(async()=>{const data=await(await fetch('/api/embedded/devices')).json();return data.devices.find(device=>device.id===${JSON.stringify(board.deviceId)}).simulation_link})()`);
      assert.equal(link.source, 'server');
      assert.deepEqual(link.groups, [0,1,2,3]);
      await evaluate(`document.querySelector('#demo-unlink').click()`);
      await wait(`document.querySelector('#demo-unlink').hidden && !document.querySelector('#demo-link').disabled`);
      await evaluate(`document.querySelector('#demo-refresh').click()`);
      await new Promise(resolve => setTimeout(resolve, 2200));
      assert.equal(await evaluate(`document.querySelector('#demo-unlink').hidden`), true, 'Disconnect does not automatically reconnect');
      await evaluate(`document.querySelector('#demo-link').click()`);
      await wait(`!document.querySelector('#demo-unlink').hidden`);
      console.log('PASS Wokwi UX: fixed-timing example, wait/cancel, authenticated first report, automatic link and explicit disconnect');
    }
    await evaluate(`document.querySelector('#sim-step').click()`);
    await wait(`document.querySelector('#sim-metrics strong').textContent==='1.0s'`);
    await evaluate(`document.querySelector('#sim-release').click();document.querySelector('dialog[open] .danger').click()`);
    await wait(`document.querySelector('#sim-play').disabled && !document.querySelector('#sim-metrics').children.length`);
    if (wokwiOnly) {
      const devices = await evaluate(`(async()=> (await(await fetch('/api/embedded/devices')).json()).devices)()`);
      assert.equal(devices.find(device => device.name === 'Wokwi connection fixture').simulation_link, null, 'Closing the run removes the Wokwi connection');
      assert.equal(await evaluate(`document.querySelector('[data-route=cameras]')`), null, 'Hardware cameras are hidden');
      const configDir = mkdtempSync(join(tmpdir(), 'traffic-config-ui-'));
      const configFile = join(configDir, 'portable.traffic');
      const { configurationFixture } = require('./configuration-fixture.cjs');
      const archive = configurationFixture(resolve(__dirname, '../..'));
      writeFileSync(configFile, archive);
      window.webContents.debugger.attach('1.3');
      async function selectConfiguration(file) {
        const { root } = await window.webContents.debugger.sendCommand('DOM.getDocument');
        const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: '#sim-configuration-file' });
        await window.webContents.debugger.sendCommand('DOM.setFileInputFiles', { nodeId, files: [file] });
      }
      await selectConfiguration(configFile);
      await evaluate(`document.querySelector('#sim-config-open').click();document.querySelector('#sim-configuration-load').click()`);
      await wait(`document.querySelector('#sim-configuration-status').textContent.includes('Đã nạp ở trạng thái tạm dừng')`);
      assert.equal(await evaluate(`document.querySelector('[name=seed]').value`), '123');
      assert.deepEqual(await evaluate(`[...document.querySelectorAll('#sim-cameras td[data-label="Nhóm"]')].map(cell=>Number(cell.textContent))`), [3,4,3,4,1,2,1,2]);
      assert.equal(await evaluate(`document.querySelector('#sim-metrics strong').textContent`), '0.0s');
      const currentRun = await evaluate(`(async()=> (await(await fetch('/api/simulation/list',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).json()).sessions[0].id)()`);
      const damaged = Buffer.from(archive); damaged[damaged.length-1] ^= 1;
      const badFile = join(configDir, 'damaged.traffic'); writeFileSync(badFile, damaged);
      await selectConfiguration(badFile);
      await evaluate(`document.querySelector('#sim-configuration-load').click()`);
      await wait(`document.querySelector('#sim-configuration-status').textContent.includes('checksum')`);
      assert.equal(await evaluate(`document.querySelector('#sim-play').disabled`), false, 'Bad archive preserves the loaded scene');
      const badNetwork = join(configDir, 'bad-network.traffic'); writeFileSync(badNetwork, configurationFixture(resolve(__dirname, '../..'), true));
      await selectConfiguration(badNetwork);
      await evaluate(`document.querySelector('#sim-configuration-load').click()`);
      await wait(`document.querySelector('#sim-configuration-status').textContent.includes('Kịch bản trước vẫn được giữ')`);
      assert.ok(await evaluate(`document.querySelector('#sim-configuration-status').textContent.startsWith(document.querySelector('#sim-status').textContent)`), 'The import panel shows the actual Native error');
      const activeRuns = await evaluate(`(async()=> (await(await fetch('/api/simulation/list',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).json()).sessions)()`);
      assert.deepEqual(activeRuns.map(run=>run.id), [currentRun], 'Invalid Native geometry does not replace or strand the previous scene');
      await evaluate(`(()=>{const original=window.fetch;window.fetch=async(...args)=>{const response=await original(...args);if(String(args[0]).endsWith('/api/simulation/inspect')){window.fetch=original;return new Promise(resolve=>{window.__configurationInspectRelease=()=>resolve(response)})}return response}})()`);
      await wait(`window.__configurationInspectRelease`);
      await wait(`!document.querySelector('#sim-step').disabled`);
      await evaluate(`document.querySelector('#sim-step').click()`);
      await wait(`document.querySelector('#sim-metrics strong').textContent==='1.0s'`);
      await evaluate(`window.__configurationMetricTimes=[];window.__configurationMetricObserver=new MutationObserver(()=>window.__configurationMetricTimes.push(document.querySelector('#sim-metrics strong')?.textContent));window.__configurationMetricObserver.observe(document.querySelector('#sim-metrics'),{childList:true,subtree:true});window.__configurationInspectRelease()`);
      await new Promise(resolve=>setTimeout(resolve,500));
      assert.ok(!(await evaluate(`window.__configurationMetricTimes`)).includes('0.0s'), 'A late background read must not overwrite the completed step');
      await evaluate(`window.__configurationMetricObserver.disconnect()`);
      await wait(`!document.querySelector('#sim-release').disabled`);
      await evaluate(`document.querySelector('#sim-release').click();document.querySelector('dialog[open] .danger').click()`);
      await wait(`document.querySelector('#sim-play').disabled`);
      const configurationsDirectory = resolve(__dirname, '../../../submodule/Traffic_Simulation/configs');
      const configurations = process.env.TRAFFIC_TEST_CONFIGURATION ? [resolve(process.env.TRAFFIC_TEST_CONFIGURATION)] : readdirSync(configurationsDirectory).filter(file => file.endsWith('.traffic')).map(file => join(configurationsDirectory, file));
      assert.ok(configurations.length, 'Submodule configuration fixtures must be present');
      for (const configuration of configurations) {
        await wait(`!document.querySelector('#sim-config-open').disabled && !document.querySelector('dialog[open]')`);
        await selectConfiguration(configuration);
        await evaluate(`document.querySelector('#sim-configuration-load').click()`);
        await wait(`!document.querySelector('#sim-configuration-load').disabled`);
        const message = await evaluate(`document.querySelector('#sim-configuration-status').textContent`);
        assert.ok(message.includes('Đã nạp ở trạng thái tạm dừng'), message + ' / ' + await evaluate(`document.querySelector('#sim-status').textContent`));
        assert.equal(await evaluate(`document.querySelector('#sim-metrics strong').textContent`), '0.0s');
        if (basename(configuration) === 'simulation.traffic') {
          assert.equal(await evaluate(`document.querySelector('#sim-configuration-policy')`), null, 'Scenario import has no model-loading toggle');
          assert.equal(await evaluate(`document.querySelector('#sim-control-mode').value`), 'fixed');
          assert.ok(await evaluate(`document.querySelector('#sim-ai-state').textContent.includes('chu kỳ cố định')`));
          const fixture = require('./configuration-fixture.cjs').separateModelFixture(configuration);
          const modelFile = join(configDir, 'separate-model.onnx'), metadataFile = join(configDir, 'separate-model.json');
          writeFileSync(modelFile, fixture.model); writeFileSync(metadataFile, fixture.metadata);
          await evaluate(`document.querySelector('#sim-control-mode').value='ai';document.querySelector('#sim-control-mode').dispatchEvent(new Event('change'))`);
          for (const [selector, file] of [['#sim-ai-file',modelFile],['#sim-ai-json',metadataFile]]) {
            const { root } = await window.webContents.debugger.sendCommand('DOM.getDocument');
            const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector });
            await window.webContents.debugger.sendCommand('DOM.setFileInputFiles', { nodeId, files: [file] });
          }
          await evaluate(`document.querySelector('#sim-ai-apply').click()`);
          await wait(`!document.querySelector('#sim-ai-apply').disabled`);
          assert.ok(await evaluate(`document.querySelector('#sim-ai-feedback').textContent.includes('AI đã sẵn sàng')`), await evaluate(`document.querySelector('#sim-ai-feedback').textContent`));
          assert.ok(await evaluate(`document.querySelector('#demo-controller').textContent.includes('Mô hình AI')`));
          assert.equal(await evaluate(`document.querySelector('#demo-ai-decisions').open`), true);
          assert.equal(await evaluate(`document.querySelector('#demo-wokwi').open`), false, 'Wokwi is optional for AI on the map');
          for (const width of [320, 1360]) {
            window.setContentSize(width, 1000);
            await new Promise(resolve => setTimeout(resolve,100));
            assert.equal(await evaluate(`document.documentElement.scrollWidth > innerWidth`), false, `AI controls do not overflow at ${width}`);
          }
        }
        for (let step = 1; step <= 3; step++) {
          await wait(`!document.querySelector('#sim-step').disabled`);
          await evaluate(`document.querySelector('#sim-step').click()`);
          await wait(`document.querySelector('#sim-metrics strong').textContent==='${step}.0s'`);
        }
        if (basename(configuration) === 'simulation.traffic') {
          // The model must wait through Native's initial all-red safety period.
          for (let step = 4; step <= 20 && !await evaluate(`!!document.querySelector('#demo-decision .ai-decision-row')`); step++) {
            await wait(`!document.querySelector('#sim-step').disabled`);
            await evaluate(`document.querySelector('#sim-step').click()`);
            await wait(`document.querySelector('#sim-metrics strong').textContent==='${step}.0s'`);
          }
          assert.ok(await evaluate(`document.querySelector('#demo-decision .ai-decision-row')`), 'The separate model produces real decisions');
          await evaluate(`document.querySelector('#sim-control-mode').value='fixed';document.querySelector('#sim-control-mode').dispatchEvent(new Event('change'));[4,5,6,7].forEach((seconds,group)=>{document.querySelector('[data-fixed-green="'+group+'"]').value=seconds});document.querySelector('#sim-fixed-tg').value='1';document.querySelector('#sim-fixed-yellow').value='1';document.querySelector('#sim-fixed-red').value='1';document.querySelector('#sim-fixed-red').dispatchEvent(new Event('input'));document.querySelector('#sim-fixed-apply').click()`);
          await wait(`document.querySelector('dialog[open] .danger')`);
          await evaluate(`document.querySelector('dialog[open] .danger').click()`);
          await wait(`document.querySelector('#sim-ai-state').textContent.includes('thời gian bạn đặt trên web') && !document.querySelector('#sim-step').disabled`);
          assert.equal(await evaluate(`document.querySelector('#sim-metrics strong').textContent`), '0.0s');
          assert.ok(await evaluate(`document.querySelector('#demo-controller').textContent.includes('Chu kỳ cố định')`));
          assert.deepEqual(await evaluate(`[...document.querySelectorAll('#demo-lamps .demo-lamp')].map(lamp=>lamp.dataset.phase)`), ['0','0','0','0'], 'Manual timing starts in all-red clearance');
          for (let second = 1; second <= 2; second++) {
            await evaluate(`document.querySelector('#sim-step').click()`);
            await wait(`document.querySelector('#sim-metrics strong').textContent==='${second}.0s' && !document.querySelector('#sim-step').disabled`);
          }
          assert.deepEqual(await evaluate(`[...document.querySelectorAll('#demo-lamps .demo-lamp')].map(lamp=>lamp.dataset.phase)`), ['2','0','0','0'], 'The manually configured first group turns green');
          console.log('PASS controllers: scenario-only import, separate AI file, real inference, manual website timers and Native clearance');
        }
        await wait(`!document.querySelector('#sim-release').disabled`);
        await evaluate(`document.querySelector('#sim-release').click();document.querySelector('dialog[open] .danger').click()`);
        await wait(`document.querySelector('#sim-play').disabled`);
        console.log(`PASS ${basename(configuration)}: imported with served page security headers, paused, stepped through Native and released`);
      }
      window.webContents.debugger.detach();
      const junctionId = devices.find(device => device.name === 'Wokwi connection fixture').intersection_id;
      await evaluate(`document.querySelector('[data-route=monitor]').click()`);
      await wait(`document.querySelector('#traffic-dashboard [data-delete-intersection="${junctionId}"]')`);
      await evaluate(`document.querySelector('#traffic-dashboard [data-delete-intersection="${junctionId}"]').click()`);
      await evaluate(`document.querySelector('dialog[open] button:not(.danger)').click()`);
      assert.equal(await evaluate(`!!document.querySelector('#traffic-dashboard [data-delete-intersection="${junctionId}"]')`), true, 'Cancel keeps the junction');
      await wait(`!document.querySelector('dialog[open]') && !document.querySelector('#traffic-dashboard [data-delete-intersection="${junctionId}"]').disabled`);
      await evaluate(`document.querySelector('#traffic-dashboard [data-delete-intersection="${junctionId}"]').click()`);
      await wait(`document.querySelector('dialog[open] .danger')`);
      await evaluate(`document.querySelector('dialog[open] .danger').click()`);
      await wait(`!document.querySelector('#traffic-dashboard [data-delete-intersection="${junctionId}"]')`);
      await evaluate(`document.querySelector('[data-route=overview]').click()`);
      await wait(`document.querySelector('#overview-total').textContent==='0'`);
      console.log('PASS configuration import: native archive, map/network/group restoration, paused load, corruption and Native rejection preserve the scene; monitor delete/cancel refreshes overview');
      return;
    }
    if (web)
      await evaluate(
        `document.querySelector('#sim-compute').value='local';document.querySelector('#sim-compute').dispatchEvent(new Event('change'));document.querySelector('#sim-token').value=${JSON.stringify(companion.token)}`,
      );
    window.webContents.debugger.attach("1.3");
    async function choose(selector, file) {
      const { root } =
        await window.webContents.debugger.sendCommand("DOM.getDocument");
      const { nodeId } = await window.webContents.debugger.sendCommand(
        "DOM.querySelector",
        { nodeId: root.nodeId, selector },
      );
      await window.webContents.debugger.sendCommand("DOM.setFileInputFiles", {
        nodeId,
        files: [file],
      });
    }
    const fixture = resolve(
      __dirname,
      "../../../submodule/Traffic_Simulation/Map",
    );
    await choose("#sim-map", join(fixture, "4_Lanes.png"));
    await choose("#sim-nodes", join(fixture, "4_Lanes.nodes"));
    await choose("#sim-signals", join(fixture, "4_Lanes.nodes.signals"));
    await evaluate(
      `document.querySelector('#sim-controller').value='policy';document.querySelector('#sim-controller').dispatchEvent(new Event('change'))`,
    );
    await choose(
      "#sim-policy",
      resolve(__dirname, "../../Simulation/.runtime/native/traffic_policy.pt"),
    );
    await evaluate(
      `document.querySelector('[name=groups]').value='0,1,0,1,2,3,2,3';document.querySelector('[name=minRate]').value='1';document.querySelector('[name=maxRate]').value='1';document.querySelector('#sim-form').requestSubmit()`,
    );
    await wait(
      `document.querySelector('#sim-status').textContent.includes('Đã nạp')`,
    );
    assert.equal(
      await evaluate(`document.querySelector('#sim-cameras').rows.length`),
      8,
    );
    assert.ok(
      await evaluate(
        `document.querySelector('#demo-controller').textContent.includes('Mô hình AI')`,
      ),
    );
    assert.equal(
      await evaluate(
        `document.querySelector('#sim-camera-measurements').hidden`,
      ),
      false,
    );
    assert.equal(
      (await (await fetch(details.origin + "/test/simulation-count")).json())
        .sessions,
      0,
      "Desktop/browser must not run simulation on the account server",
    );
    await evaluate(`document.querySelector('#sim-step').click()`);
    await wait(
      `document.querySelector('#sim-metrics strong').textContent==='1.0s'`,
    );
    await evaluate(`document.querySelector('#sim-play').click()`);
    await wait(
      `parseFloat(document.querySelector('#sim-metrics strong').textContent)>=3`,
    );
    await evaluate(
      `document.querySelector('[data-workspace=traffic-dashboard]').click()`,
    );
    await wait(`!document.querySelector('#sim-step').disabled`);
    const paused = await evaluate(
      `document.querySelector('#sim-metrics strong').textContent`,
    );
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(
      await evaluate(
        `document.querySelector('#sim-metrics strong').textContent`,
      ),
      paused,
    );
    await evaluate(
      `document.querySelector('[data-workspace=traffic-simulation]').click();document.querySelector('#sim-reset').click();document.querySelector('dialog[open] .danger').click()`,
    );
    await wait(
      `document.querySelector('#sim-metrics strong').textContent==='0.0s'`,
    );
    assert.ok(
      await evaluate(
        `Array.from(document.querySelectorAll('#sim-cameras tr td:nth-of-type(3)')).every(cell=>cell.textContent==='0.0s')`,
      ),
    );
    await evaluate(
      `document.querySelector('#sim-canvas').scrollIntoView({block:'center'})`,
    );
    const screenshots = resolve(__dirname, "../release/screenshots");
    mkdirSync(screenshots, { recursive: true });
    writeFileSync(
      join(screenshots, web ? "web-simulation.png" : "desktop-simulation.png"),
      (await window.webContents.capturePage()).toPNG(),
    );
    // Exercise actual admin enrollment and a local Native -> backend -> device
    // exchange. No fake timing command is substituted for the model phases.
    await evaluate(
      `document.querySelector('[data-workspace=device-workspace]').click();document.querySelector('.embedded-panel details').open=true`,
    );
    await evaluate(`document.querySelector('#embedded-network').value='private';document.querySelector('#embedded-network').dispatchEvent(new Event('change'))`);
    const demoDevices = [];
    for (let i = 0; i < 2; i++) {
      await evaluate(
        `document.querySelector('#embedded-system [name=name]').value='UI demo ${i}';document.querySelector('#embedded-system [name=location]').value='Test lab';document.querySelector('#embedded-json').value='';document.querySelector('#embedded-system').requestSubmit()`,
      );
      await wait(
        `document.querySelector('#embedded-json').value.includes('simulation_mirror')`,
      );
      demoDevices.push(
        await evaluate(
          `JSON.parse(document.querySelector('#embedded-json').value)`,
        ),
      );
    }
    await evaluate(
      `document.querySelector('[data-workspace=traffic-simulation]').click();document.querySelector('#sim-fleet').open=true;document.querySelector('#fleet-refresh').click()`,
    );
    await wait(`!document.querySelector('#fleet-refresh').disabled && document.querySelector('#fleet-devices').options.length>=2`);
    await evaluate(
      `document.querySelector('#fleet-devices').value=${JSON.stringify(demoDevices[0].deviceId)};document.querySelector('#fleet-link').click()`,
    );
    await wait(
      `!document.querySelector('#fleet-link').disabled && document.querySelector('#fleet-status').textContent.length>0`,
    );
    assert.ok(
      await evaluate(
        `document.querySelector('#fleet-status').textContent.includes('Đã liên kết')`,
      ),
      await evaluate(`document.querySelector('#fleet-status').textContent`),
    );
    await evaluate(`document.querySelector('#sim-play').click()`);
    const devicePacket = async () => {
      const response = await fetch(
        details.origin + "/api/embedded/mirror/exchange",
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + demoDevices[0].token,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            deviceId: demoDevices[0].deviceId,
            bootId: "c".repeat(32),
            phases: [0, 0, 0, 0],
          }),
        },
      );
      assert.equal(response.status, 200);
      return response.json();
    };
    let packet;
    for (let i = 0; i < 40; i++) {
      packet = await devicePacket();
      if (packet.snapshot) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(
      packet.snapshot,
      "A playing local model must publish its mapped phases",
    );
    assert.equal(packet.snapshot.phases.length, 4);
    await evaluate(`document.querySelector('#sim-play').click()`);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal((await devicePacket()).snapshot, null);
    await evaluate(`document.querySelector('#fleet-unlink').click()`);
    await wait(
      `document.querySelector('#fleet-status').textContent.includes('Đã gỡ')`,
    );
    await evaluate(`document.querySelector('#sim-release').click();document.querySelector('dialog[open] .danger').click()`);
    await wait(
      `document.querySelector('#sim-status').textContent.includes('Đã đóng')`,
    );
    assert.equal(
      await evaluate(`document.querySelector('#sim-play').disabled`),
      true,
    );
    await noLocalRuns();
    const loadAgain = async () => {
      await evaluate(`document.querySelector('#sim-form').requestSubmit()`);
      await wait(
        `!document.querySelector('#sim-play').disabled && document.querySelector('#sim-status').textContent.includes('Đã nạp')`,
      );
    };
    for (const operation of ["advance", "reset"]) {
      await loadAgain();
      failOperation = operation;
      await evaluate(
        `document.querySelector('#sim-${operation === "advance" ? "step" : "reset"}').click();${operation === 'reset' ? "document.querySelector('dialog[open] .danger').click()" : ''}`,
      );
      await wait(
        `document.querySelector('#sim-play').disabled && !document.querySelector('#sim-metrics').children.length && !document.querySelector('#sim-groups').children.length && !document.querySelector('#sim-cameras').children.length && document.querySelector('#sim-camera-measurements').hidden && !document.querySelector('#sim-empty').hidden`,
      );
      await noLocalRuns();
    }
    await loadAgain();
    assert.equal(
      await evaluate(`document.querySelector('#sim-canvas').tabIndex`),
      0,
    );
    assert.ok(
      await evaluate(
        `document.querySelector('#sim-entities').textContent.includes('Đèn ID')`,
      ),
    );
    const beforePan = await evaluate(
      `document.querySelector('#sim-canvas').toDataURL()`,
    );
    await evaluate(
      `document.querySelector('#sim-canvas').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))`,
    );
    assert.notEqual(
      await evaluate(`document.querySelector('#sim-canvas').toDataURL()`),
      beforePan,
    );
    await evaluate(
      `document.querySelector('#sim-canvas').dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}))`,
    );
    assert.equal(
      await evaluate(`document.querySelector('#sim-canvas').toDataURL()`),
      beforePan,
    );
    const polls = async () =>
      await (await fetch(details.origin + "/test/polls")).json();
    await new Promise((r) => setTimeout(r, 300));
    const baseline = await polls();
    await new Promise((r) => setTimeout(r, 2300));
    assert.equal(
      (await polls()).traffic,
      baseline.traffic,
      "Hidden dashboard must stop polling",
    );
    await evaluate(
      `document.querySelector('[data-workspace=traffic-dashboard]').click()`,
    );
    await new Promise((r) => setTimeout(r, 500));
    assert.ok(
      (await polls()).traffic > baseline.traffic,
      "Returning to dashboard must immediately refresh",
    );
    await evaluate(
      `document.querySelector('[data-workspace=traffic-simulation]').click();document.querySelector('#sim-release').click();document.querySelector('dialog[open] .danger').click()`,
    );
    await wait(`document.querySelector('#sim-play').disabled`);
    await noLocalRuns();
    await evaluate(
      `document.querySelector('#sim-compute').value='server';document.querySelector('#sim-compute').dispatchEvent(new Event('change'))`,
    );
    await loadAgain();
    await evaluate(`document.querySelector('#compare-duration').value='60';document.querySelector('#compare-start').click()`);
    await wait(`document.querySelector('#compare-status').textContent.includes('Đã hoàn tất đánh giá')`);
    assert.ok(await evaluate(`document.querySelector('#compare-results').textContent.includes('Nhu cầu khớp')`));
    assert.ok(await evaluate(`document.querySelectorAll('#compare-results tbody tr').length >= 9`));
    assert.equal((await (await fetch(details.origin + '/test/simulation-count')).json()).sessions, 1, 'Evaluation clones are released while the visible run is preserved');
    await evaluate(`document.querySelector('#fleet-refresh').click()`);
    await wait(`!document.querySelector('#fleet-refresh').disabled && document.querySelector('#fleet-devices').options.length>=2`);
    await evaluate(
      `for(const option of document.querySelector('#fleet-devices').options)option.selected=${JSON.stringify(demoDevices.map(d=>d.deviceId))}.includes(option.value);document.querySelector('#fleet-deploy').click()`,
    );
    await wait(
      `document.querySelector('#fleet-status').textContent.includes('Đã phát 2')`,
    );
    assert.equal(
      (await (await fetch(details.origin + "/test/simulation-count")).json())
        .sessions,
      2,
    );
    await evaluate(
      `document.querySelector('[data-workspace=traffic-dashboard]').click()`,
    );
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(
      (await (await fetch(details.origin + "/test/simulation-count")).json())
        .sessions,
      2,
      "Independent server runs must continue outside the viewer",
    );
    await evaluate(
      `document.querySelector('[data-workspace=traffic-simulation]').click()`,
    );
    for (let i = 0; i < 2; i++) {
      await wait(
        `document.querySelector('#fleet-runs').options.length===${2 - i}`,
      );
      await evaluate(`document.querySelector('#fleet-release').click();document.querySelector('dialog[open] .danger').click()`);
      await wait(
        `document.querySelector('#fleet-runs').options.length===${1 - i}`,
      );
    }
    assert.equal(
      (await (await fetch(details.origin + "/test/simulation-count")).json())
        .sessions,
      0,
    );
    await window.loadURL(web ? details.origin : "traffic://app/");
    await noLocalRuns();
    await wait(`document.querySelector('[data-workspace=traffic-simulation]')`);
    await evaluate(
      `document.querySelector('[data-workspace=traffic-simulation]').click()`,
    );
    if (web)
      await evaluate(
        `document.querySelector('#sim-token').value=${JSON.stringify(companion.token)}`,
      );
    await choose("#sim-map", join(fixture, "4_Lanes.png"));
    await choose("#sim-nodes", join(fixture, "4_Lanes.nodes"));
    await choose("#sim-signals", join(fixture, "4_Lanes.nodes.signals"));
    await loadAgain();
    if (!web) {
      await evaluate(`window.desktopTraffic.clearSession()`);
      await noLocalRuns();
      await window.loadURL("traffic://app/");
      await wait(`document.querySelector('#auth-form')`);
      await evaluate(
        `document.querySelector('#email').value=${JSON.stringify(details.email)};document.querySelector('#password').value=${JSON.stringify(details.password)};document.querySelector('#auth-form').requestSubmit()`,
      );
      await wait(
        `document.querySelector('[data-workspace=traffic-simulation]')`,
      );
      await evaluate(
        `document.querySelector('[data-workspace=traffic-simulation]').click()`,
      );
      await choose("#sim-map", join(fixture, "4_Lanes.png"));
      await choose("#sim-nodes", join(fixture, "4_Lanes.nodes"));
      await choose("#sim-signals", join(fixture, "4_Lanes.nodes.signals"));
      await loadAgain();
    }
    await fetch(details.origin + "/test/revoke-session", { method: "POST" });
    await evaluate(`document.dispatchEvent(new Event('visibilitychange'))`);
    await wait(
      `document.querySelector('#auth-form') && document.querySelector('#feedback').textContent.includes('hết hạn')`,
    );
    await noLocalRuns();
    console.log(
      "PASS simulation failure rendering, keyboard inspection, hidden polling, reload, session clearing/expiry and process cleanup",
    );
    console.log(
      "PASS admin system enrollment, local model-to-device link, pause/unlink, independent server cohort deployment and release",
    );
    console.log(
      `PASS ${web ? "browser local companion" : "desktop local IPC"}: actual Native trainer policy, 8 camera clocks, step/play/pause/reset/release; zero simulation sessions on remote account server`,
    );
  } catch (error) {
    console.error(error);
    if (window && !window.isDestroyed())
      console.error(
        await window.webContents
          .executeJavaScript(
            `JSON.stringify({page:document.body.innerText.slice(0,1200),url:location.href,simulation:document.querySelector('#sim-status')?.textContent,fleet:document.querySelector('#fleet-status')?.textContent,groups:document.querySelector('#fleet-groups')?.value,selected:[...document.querySelectorAll('#fleet-devices option:checked')].map(o=>o.textContent)})`,
          )
          .catch(() => ""),
      );
    code = 1;
  } finally {
    clearTimeout(deadline);
    if (companion) {
      companion.server.closeAllConnections();
      companion.server.close();
      await companion.runtime.close();
    }
    if (child?.connected) {
      const ended = new Promise((r) => child.once("exit", r));
      child.send("stop");
      await ended;
    }
    window?.destroy();
    app.exit(code);
  }
});
if (!web) require("../src/main.cjs");
