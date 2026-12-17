const { app, BrowserWindow } = require("electron");
const { fork } = require("node:child_process");
const { resolve, join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { mkdtempSync, mkdirSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const assert = require("node:assert/strict");
const web = process.argv.includes("--web-simulation-test");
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
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      silent: true,
    });
    child.stderr.on("data", (d) => process.stderr.write(d));
    const details = await new Promise((r, j) => {
      child.once("message", r);
      child.once("exit", (c) => j(new Error("Fixture exit " + c)));
    });
    if ('error' in details) throw new Error(details.error || 'Backend fixture unavailable. Check the local PostgreSQL service and test configuration.');
    if (web) {
      companion = require("../../Simulation/runtime/companion.cjs").companion({
        origins: [details.origin],
      });
      companion.server.listen(8766, "127.0.0.1");
      await new Promise((r) => companion.server.once("listening", r));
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
    const evaluate = (code) => window.webContents.executeJavaScript(code);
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
    if (web)
      await evaluate(
        `document.querySelector('#sim-token').value=${JSON.stringify(companion.token)}`,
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
        `document.querySelector('#sim-status').textContent.includes('native-20261210-v2')`,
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
        `document.querySelector('#sim-${operation === "advance" ? "step" : "reset"}').click()`,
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
    assert.deepEqual(
      await polls(),
      baseline,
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
