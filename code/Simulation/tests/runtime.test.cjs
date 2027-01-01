const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, existsSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const {
  SimulationRuntime,
  settings,
  asset,
} = require("../runtime/runtime.cjs");
const fixture = path.resolve(
  __dirname,
  "../../../submodule/Traffic_Simulation/tests/fixtures/directional-signals",
);
function file(name) {
  return {
    name,
    data: readFileSync(path.join(fixture, name)).toString("base64"),
  };
}
const input = () => ({
  map: file("custom-map.png"),
  nodes: file("custom.nodes"),
  signals: file("custom-map.png.signals"),
  settings: {
    duration: 20,
    maxVehicles: 20,
    minRate: 1,
    maxRate: 1,
    maxRed: 10,
    tr: 2,
    yellow: 1,
    minGreen: 1,
    cameraRange: 80,
  },
});
if (process.env.SIMULATION_REQUIRE_FIXTURES === "1")
  for (const name of [
    "policy.pt",
    "policy.onnx",
    "policy.pth",
    "notebook.pt",
    "notebook.onnx",
    "grouped/traffic_policy.pt",
    "grouped/traffic_policy.onnx",
    "cameras/traffic_policy.pt",
    "cameras/traffic_policy.onnx",
    "native/traffic_policy.pt",
    "native/traffic_policy.onnx",
    "native/model_meta.json",
    "native/training_state.pt",
  ])
    assert.ok(
      existsSync(path.resolve(__dirname, "../.runtime", name)),
      "Missing required fixture: " +
        name +
        "; run tests/make_policy_fixture.py first",
    );

// Use the same stable signal IDs and camera layout as the bundled example.
function fourWayFiles() {
  const load = (name) => ({
    name,
    data: readFileSync(path.resolve(__dirname, "../scenarios/four-way", name)).toString("base64"),
  });
  return { map: load("map.png"), nodes: load("network.nodes"), signals: load("network.signals") };
}
test("bundled four-way map loads eight physical signals and version-9 camera settings", async () => {
  const runtime = new SimulationRuntime();
  try {
    const run = await runtime.call("owner", "create", {
      ...fourWayFiles(),
      settings: { duration: 10, maxVehicles: 20 },
    });
    assert.equal(run.state.signals.length, 8);
    assert.ok(run.state.group_count >= 2);
    const next = await runtime.call("owner", "advance", {
      id: run.id,
      seconds: 1,
    });
    assert.ok(Math.abs(next.state.time - 1) < 1e-6);
  } finally {
    await runtime.close();
  }
});
test("validates files, timing, rates and group overrides before launching a process", () => {
  assert.throws(() =>
    asset(
      { name: "x.nodes", data: Buffer.from("not nodes").toString("base64") },
      "nodes",
      1000,
    ),
  );
  assert.throws(() => settings({ seed: 1.5 }));
  assert.throws(() => settings({ minRate: 2, maxRate: 1 }));
  assert.throws(() => settings({ groups: "0,--file" }));
  assert.throws(() =>
    asset({ name: "policy.zip", data: "YWJj" }, "policy", 1000),
  );
  assert.equal(settings({ tr: 20 }).tr, 20);
  assert.equal(settings({ groups: "0,2,63", maxRed: 0 }).maxRed, 0);
  assert.throws(() => settings({ groups: "64" }));
});

for (const layout of ["grouped", "cameras"])
  for (const extension of ["pt", "onnx"])
    test(
      `current notebook ${layout} ${extension}: embedded contract, three groups, late selection`,
      {
        skip: !existsSync(
          path.resolve(
            __dirname,
            `../.runtime/${layout}/traffic_policy.${extension}`,
          ),
        ),
      },
      async () => {
        const runtime = new SimulationRuntime();
        try {
          const body = input();
          body.settings.groups = "0,1,2";
          body.policy = {
            name: `traffic_policy.${extension}`,
            data: readFileSync(
              path.resolve(
                __dirname,
                `../.runtime/${layout}/traffic_policy.${extension}`,
              ),
            ).toString("base64"),
          };
          let run = await runtime.call("owner", "create", body);
          assert.equal(run.state.group_count, 3);
          assert.equal(run.state.observation.length, 42);
          assert.equal(
            run.state.policyObservation.length,
            layout === "cameras" ? 21 : 18,
          );
          assert.equal(run.settings.tr, 1);
          assert.equal(run.settings.tg, 0.5);
          assert.equal(run.settings.maxRed, 0);
          assert.equal(run.settings.removeStoppedOpenJunctions, true);
          assert.equal(
            run.policyContract.config.controller_mode,
            "late_green_v1",
          );
          assert.ok(run.policyContract.runtime.python);
          assert.ok(run.policyContract.runtime.packages.torch);
          const policy = runtime.sessions.get(run.id).policy,
            original = policy.call.bind(policy);
          let selections = 0;
          policy.call = (message, ...args) => {
            const state = runtime.sessions.get(run.id).state;
            if (state.selectingGreen) {
              selections++;
              assert.equal(state.action_mask.at(-1), 0);
              assert.ok(state.signals.every((s) => s[5] === 0));
            }
            return original(message, ...args);
          };
          for (let i = 0; i < 20; i++) {
            run = await runtime.call("owner", "advance", {
              id: run.id,
              seconds: 1,
            });
            assert.ok(Math.abs(run.state.time - (i + 1)) < 1e-6);
            assert.ok(
              new Set(
                run.state.signals.filter((s) => s[5] === 2).map((s) => s[6]),
              ).size <= 1,
            );
          }
          assert.ok(
            selections > 0,
            "Real clearance must trigger a separate masked green-selection inference",
          );
          const reset = await runtime.call("owner", "reset", { id: run.id });
          assert.equal(reset.state.time, 0);
        } finally {
          await runtime.close();
        }
      },
    );

test(
  "camera policies reject changed physical signal bindings",
  {
    skip: !existsSync(
      path.resolve(__dirname, "../.runtime/cameras/traffic_policy.pt"),
    ),
  },
  async () => {
    const runtime = new SimulationRuntime();
    try {
      const body = input();
      body.settings.groups = "0,2,1";
      body.policy = {
        name: "traffic_policy.pt",
        data: readFileSync(
          path.resolve(__dirname, "../.runtime/cameras/traffic_policy.pt"),
        ).toString("base64"),
      };
      await assert.rejects(runtime.call("owner", "create", body), /camera/i);
      assert.equal(runtime.sessions.size, 0);
    } finally {
      await runtime.close();
    }
  },
);
test("real submodule engine: map/nodes/signals, vehicle motion, ownership, reset replay and cleanup", async () => {
  const runtime = new SimulationRuntime();
  let run;
  try {
    assert.equal(runtime.health().available, true, "Build Simulation first");
    run = await runtime.call("owner", "create", input());
    assert.equal(run.state.time, 0);
    assert.equal(run.state.observation.length, 28);
    assert.ok(run.state.signals.length >= 2);
    assert.ok(run.state.nodes.length > 0);
    const initial = run.state;
    for (const seconds of [undefined, 0, -1, 6, NaN, Infinity, "1"])
      await assert.rejects(
        runtime.call("owner", "advance", { id: run.id, seconds }),
        { status: 400 },
      );
    assert.equal(runtime.sessions.size, 1);
    assert.equal(
      (await runtime.call("owner", "export", { id: run.id })).state.time,
      0,
    );
    await assert.rejects(
      runtime.call("another-user", "advance", { id: run.id, seconds: 1 }),
      { status: 404 },
    );
    const first = await runtime.call("owner", "advance", {
      id: run.id,
      seconds: 5,
    });
    assert.ok(Math.abs(first.state.time - 5) < 1e-6);
    assert.ok(first.state.requested > 0);
    assert.ok(first.state.vehicles.length > 0);
    await runtime.call("owner", "reset", { id: run.id });
    const replay = await runtime.call("owner", "advance", {
      id: run.id,
      seconds: 5,
    });
    assert.deepEqual(replay.state, first.state);
    const exported = await runtime.call("owner", "export", { id: run.id });
    assert.equal(exported.files.map, "custom-map.png");
    assert.ok(exported.history.length > 0);
    const directory = runtime.sessions.get(run.id).directory;
    await runtime.call("owner", "release", { id: run.id });
    assert.equal(existsSync(directory), false);
    assert.equal(runtime.sessions.size, 0);
  } finally {
    await runtime.close();
  }
});

test("readiness reports a dead native engine and its run is cleaned on the next operation", async () => {
  const runtime = new SimulationRuntime();
  try {
    assert.equal((await runtime.call("owner", "health")).status, "ready");
    const run = await runtime.call("owner", "create", input()),
      engine = runtime.sessions.get(run.id).engine;
    const exited = new Promise((resolve) =>
      engine.process.once("exit", resolve),
    );
    engine.process.kill();
    await exited;
    const health = await runtime.call("owner", "health");
    assert.equal(health.status, "degraded");
    assert.equal(health.failedSessions, 1);
    assert.equal(health.available, false);
    await assert.rejects(
      runtime.call("owner", "advance", { id: run.id, seconds: 1 }),
    );
    assert.equal(runtime.sessions.size, 0);
    assert.equal(runtime.allocations.size, 0);
  } finally {
    await runtime.close();
  }
});
for (const name of ["policy.pt", "policy.onnx", "notebook.pt", "notebook.onnx"])
  test(
    "notebook export " +
      name +
      " uses actual 28-feature policy and signal guards",
    { skip: !existsSync(path.resolve(__dirname, "../.runtime/" + name)) },
    async () => {
      const runtime = new SimulationRuntime();
      try {
        const body = input();
        body.policy = {
          name,
          data: readFileSync(
            path.resolve(__dirname, "../.runtime/" + name),
          ).toString("base64"),
        };
        const run = await runtime.call("owner", "create", body);
        assert.match(run.policy, /DuelingDQN|DQN/);
        for (let i = 0; i < 3; i++) {
          const next = await runtime.call("owner", "advance", {
            id: run.id,
            seconds: 5,
          });
          const green = new Set(
            next.state.signals.filter((s) => s[5] === 2).map((s) => s[6]),
          );
          assert.ok(
            green.size <= 1,
            "Opposing groups cannot be green together",
          );
        }
      } finally {
        await runtime.close();
      }
    },
  );
test(
  "raw training checkpoints are rejected with export instructions",
  { skip: !existsSync(path.resolve(__dirname, "../.runtime/policy.pth")) },
  async () => {
    const runtime = new SimulationRuntime();
    try {
      const body = input();
      body.policy = {
        name: "raw.pth",
        data: readFileSync(
          path.resolve(__dirname, "../.runtime/policy.pth"),
        ).toString("base64"),
      };
      await assert.rejects(
        runtime.call("owner", "create", body),
        /raw state_dict|original architecture/i,
      );
      assert.equal(runtime.sessions.size, 0);
    } finally {
      await runtime.close();
    }
  },
);
test("saved-signal mode accepts more physical lights than the two-group policy contract", async () => {
  const runtime = new SimulationRuntime();
  try {
    const body = input();
    const lines = Buffer.from(body.signals.data, "base64")
      .toString()
      .trim()
      .split(/\r?\n/);
    const original = lines.slice(1),
      count = original.length * 2;
    lines[0] = lines[0].replace(/\d+\s*$/, String(count));
    body.signals.data = Buffer.from(
      [
        ...lines,
        ...original.map((line) =>
          line.replace(/^\d+/, (id) => String(+id + 100)),
        ),
      ].join("\n") + "\n",
    ).toString("base64");
    const run = await runtime.call("owner", "create", body);
    assert.equal(run.state.signals.length, count);
    assert.ok(count > 4);
    assert.equal(run.controller, "saved signal timings");
    await runtime.call("owner", "advance", { id: run.id, seconds: 1 });
  } finally {
    await runtime.close();
  }
});
test(
  "render polling does not increase the configured policy decision frequency",
  { skip: !existsSync(path.resolve(__dirname, "../.runtime/notebook.pt")) },
  async () => {
    const runtime = new SimulationRuntime();
    try {
      const body = input();
      body.policy = {
        name: "traffic_policy.pt",
        data: readFileSync(
          path.resolve(__dirname, "../.runtime/notebook.pt"),
        ).toString("base64"),
      };
      const run = await runtime.call("owner", "create", body),
        policy = runtime.sessions.get(run.id).policy,
        original = policy.call.bind(policy);
      let decisions = 0;
      policy.call = (...args) => {
        decisions++;
        return original(...args);
      };
      await runtime.call("owner", "advance", { id: run.id, seconds: 0.5 });
      await runtime.call("owner", "advance", { id: run.id, seconds: 0.5 });
      await runtime.call("owner", "advance", { id: run.id, seconds: 4 });
      assert.equal(decisions, 1);
      await runtime.call("owner", "advance", { id: run.id, seconds: 0.5 });
      assert.equal(decisions, 2);
    } finally {
      await runtime.close();
    }
  },
);

function nativeInput(extension, metadata = false) {
  const policyName = "traffic_policy." + extension;
  return {
    ...fourWayFiles(),
    policy: {
      name: policyName,
      data: readFileSync(
        path.resolve(__dirname, "../.runtime/native", policyName),
      ).toString("base64"),
    },
    ...(metadata
      ? {
          metadata: {
            name: "model_meta.json",
            data: readFileSync(
              path.resolve(__dirname, "../.runtime/native/model_meta.json"),
            ).toString("base64"),
          },
        }
      : {}),
    settings: {
      duration: 30,
      maxVehicles: 30,
      minRate: 1,
      maxRate: 1,
      groups: "0,1,0,1,2,3,2,3",
    },
  };
}
test("late selection accepts the notebook's elapsed-time cap and rejects unsigned timer formats", {
  skip: !existsSync(path.resolve(__dirname, "../.runtime/native/model_meta.json")),
}, async () => {
  const runtime = new SimulationRuntime();
  try {
    const result = spawnSync(runtime.python, ["-c", `
import json, sys
from rl_policy_worker import Policy
contract = json.load(sys.stdin)["contract"]
for mode in ("signed_timers_v1", "clamped_signed_timers_v1", "clamped_timers_v1", "unknown", None):
    policy = Policy.__new__(Policy)
    policy.config = dict(contract, input_preprocessing=mode, max_elapsed_timer_s=120)
    try:
        policy.configure_contract()
    except ValueError as error:
        if mode in ("signed_timers_v1", "clamped_signed_timers_v1") or "signed controller timer" not in str(error):
            raise
    else:
        if not policy.late_selection or mode not in ("signed_timers_v1", "clamped_signed_timers_v1"):
            raise AssertionError(mode)
`], {
      cwd: path.join(runtime.directory, "policy"),
      input: readFileSync(path.resolve(__dirname, "../.runtime/native/model_meta.json")),
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.error?.message || result.stderr);
  } finally {
    await runtime.close();
  }
});
test("a scenario can switch controllers without re-uploading its files or inheriting model settings", {
  skip: !["pt", "onnx"].every(ext => existsSync(path.resolve(__dirname, "../.runtime/native/traffic_policy." + ext))),
}, async () => {
  const runtime = new SimulationRuntime();
  try {
    const { policy, metadata, ...scenario } = nativeInput("pt", true);
    scenario.settings.seed = 123;
    scenario.settings.decisionInterval = 4;
    const original = await runtime.call("owner", "create", scenario);
    const sourceId = original.id;
    await assert.rejects(runtime.call("other", "create", { sourceId, policy }), { status: 404 });
    await assert.rejects(runtime.call("owner", "create", { sourceId, ...scenario }), { status: 400 });
    await assert.rejects(runtime.call("owner", "create", {
      sourceId, policy, metadata: { name: "bad.json", data: "AA==" },
    }), /JSON/);
    assert.equal(runtime.sessions.size, 1);
    const pt = await runtime.call("owner", "create", { sourceId, policy, metadata });
    assert.equal(pt.policyFile, "traffic_policy.pt");
    assert.equal(pt.settings.decisionInterval, 0.5);
    assert.equal(pt.settings.seed, 123);
    assert.equal((await runtime.call("owner", "map", { id: pt.id })).data, scenario.map.data);
    assert.equal((await runtime.call("owner", "inspect", { id: sourceId })).policy, null);
    await runtime.call("owner", "release", { id: sourceId });
    assert.ok((await runtime.call("owner", "advance", { id: pt.id, seconds: 2 })).latestDecision);
    const onnx = await runtime.call("owner", "create", {
      sourceId: pt.id, policy: nativeInput("onnx").policy,
    });
    assert.equal(onnx.policyFile, "traffic_policy.onnx");
    assert.equal(onnx.state.time, 0);
    assert.equal(runtime.sessions.get(onnx.id).files.metadata, undefined);
    await runtime.call("owner", "release", { id: pt.id });
    assert.ok((await runtime.call("owner", "advance", { id: onnx.id, seconds: 2 })).latestDecision);
    const fixed = await runtime.call("owner", "create", { sourceId: onnx.id });
    assert.equal(fixed.policyFile, null);
    assert.equal(fixed.policy, null);
    assert.deepEqual(fixed.settings, original.settings);
  } finally {
    await runtime.close();
  }
});
for (const extension of ["pt", "onnx"])
  test(
    `fresh Native trainer ${extension}: 36 raw inputs, current camera clocks, inference, wrapped metadata and reset`,
    {
      skip: !existsSync(
        path.resolve(
          __dirname,
          "../.runtime/native/traffic_policy." + extension,
        ),
      ),
    },
    async () => {
      const runtime = new SimulationRuntime();
      try {
        const run = await runtime.call(
          "owner",
          "create",
          nativeInput(extension, true),
        );
        assert.equal(
          run.policyContract.config.architecture,
          "native-20261210-v2",
        );
        assert.match(run.policy, /native-20261210-v2/);
        assert.equal(run.state.policyObservation.length, 36);
        assert.equal(run.state.group_count, 4);
        assert.equal(run.state.cameras.length, 8);
        assert.equal(run.state.cameraQueueAgeRule, "class_age_v1");
        assert.equal(run.settings.tg, 0.5);
        assert.equal(run.settings.tr, 1);
        assert.equal(run.settings.minGreen, 1);
        const policy = runtime.sessions.get(run.id).policy,
          original = policy.call.bind(policy);
        let decisions = 0,
          positiveAges = 0;
        policy.call = (message, ...args) => {
          const frame = runtime.sessions.get(run.id).state,
            input = JSON.parse(message);
          assert.deepEqual(
            input.observation.slice(0, 8),
            frame.cameras.map((c) => c.queueCode),
          );
          assert.deepEqual(
            input.observation.slice(8, 16),
            frame.cameras.map((c) => c.queueAge),
          );
          assert.deepEqual(input.mask, frame.action_mask);
          decisions++;
          return original(message, ...args);
        };
        const frames = [];
        for (let step = 0; step < 30; step++) {
          const frame = (
            await runtime.call("owner", "advance", { id: run.id, seconds: 1 })
          ).state;
          frames.push(frame);
          assert.ok(Math.abs(frame.time - step - 1) < 1e-6);
          assert.ok(
            new Set(frame.signals.filter((s) => s[5] === 2).map((s) => s[6]))
              .size <= 1,
          );
          for (const camera of frame.cameras) {
            assert.ok(camera.queueAge >= 0);
            assert.ok(Math.abs(camera.queueAge - (frame.time - camera.queueChangedAt)) < 1e-6);
            if (camera.queueAge > 0) positiveAges++;
          }
        }
        assert.ok(decisions > 0);
        assert.ok(
          positiveAges > 0,
          "Camera classes must exercise nonzero timers",
        );
        const exported = await runtime.call("owner", "export", { id: run.id });
        assert.deepEqual(
          exported.history.at(-1).cameras,
          frames.at(-1).cameras,
        );
        assert.equal(
          exported.history.at(-1).cameraQueueAgeRule,
          "class_age_v1",
        );
        await runtime.call("owner", "reset", { id: run.id });
        const replay = (
          await runtime.call("owner", "advance", { id: run.id, seconds: 1 })
        ).state;
        assert.deepEqual(replay, frames[0]);
      } finally {
        await runtime.close();
      }
    },
  );
test(
  "fresh Native metadata and raw training checkpoints cannot silently override deployment inputs",
  {
    skip: !existsSync(
      path.resolve(__dirname, "../.runtime/native/traffic_policy.pt"),
    ),
  },
  async () => {
    const runtime = new SimulationRuntime();
    try {
      const body = nativeInput("pt", true),
        meta = JSON.parse(Buffer.from(body.metadata.data, "base64").toString());
      meta.contract.camera_layout[0].group = 1;
      body.metadata.data = Buffer.from(JSON.stringify(meta)).toString("base64");
      await assert.rejects(runtime.call("owner", "create", body), /conflicts/i);
      assert.equal(runtime.sessions.size, 0);
      const checkpoint = nativeInput("pt");
      checkpoint.policy = {
        name: "training_state.pt",
        data: readFileSync(
          path.resolve(__dirname, "../.runtime/native/training_state.pt"),
        ).toString("base64"),
      };
      await assert.rejects(
        runtime.call("owner", "create", checkpoint),
        /raw state_dict|original architecture/i,
      );
      assert.equal(runtime.sessions.size, 0);
      const mapping = nativeInput("pt");
      mapping.settings.groups = "1,0,0,1,2,3,2,3";
      await assert.rejects(runtime.call("owner", "create", mapping), /camera/i);
      assert.equal(runtime.sessions.size, 0);
    } finally {
      await runtime.close();
    }
  },
);

test(
  "camera clocks and controller state wait for inference without accumulating wall-clock time",
  {
    skip: !existsSync(
      path.resolve(__dirname, "../.runtime/native/traffic_policy.onnx"),
    ),
  },
  async () => {
    const runtime = new SimulationRuntime();
    let unblock = () => {},
      pending;
    try {
      const run = await runtime.call("owner", "create", nativeInput("onnx"));
      const session = runtime.sessions.get(run.id),
        policy = session.policy,
        original = policy.call.bind(policy);
      let enter,
        delayed = false;
      const entered = new Promise((resolve) => {
          enter = resolve;
        }),
        gate = new Promise((resolve) => {
          unblock = resolve;
        });
      policy.call = async (...args) => {
        if (!delayed) {
          delayed = true;
          enter();
          await gate;
        }
        return original(...args);
      };
      pending = runtime.call("owner", "advance", { id: run.id, seconds: 5 });
      await entered;
      const frozen = structuredClone(session.state);
      await new Promise((resolve) => setTimeout(resolve, 75));
      assert.deepEqual(session.state, frozen);
      unblock();
      const slow = await pending;
      policy.call = original;
      await runtime.call("owner", "reset", { id: run.id });
      const normal = await runtime.call("owner", "advance", {
        id: run.id,
        seconds: 5,
      });
      assert.deepEqual(slow.state, normal.state);
    } finally {
      unblock();
      if (pending) await Promise.allSettled([pending]);
      await runtime.close();
    }
  },
);
