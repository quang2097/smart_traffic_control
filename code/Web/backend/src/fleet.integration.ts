import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { app } from "./app.js";
import { pool } from "./db.js";
import { digest, newToken } from "./security.js";
import { runtime, stopSimulationRuntime } from "./simulation.js";
import { mirrorPacket } from "./simulation-mirror.js";

test(
  "50 enrolled controllers and 50 independent Native model runs share weights, isolate links and fail closed",
  { timeout: 240000 },
  async () => {
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.once("listening", r));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const base = `http://127.0.0.1:${address.port}`;
    const users: string[] = [],
      systems: any[] = [],
      cookies: string[] = [];
    const call = (path: string, body?: unknown, cookie = cookies[0]) =>
      fetch(base + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { Cookie: cookie || "", "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const ok = async (path: string, body?: unknown) => {
      const response = await call(path, body);
      assert.ok(
        response.ok,
        `${path}: ${response.status} ${await response.clone().text()}`,
      );
      return response.json();
    };
    const sim = (op: string, body: unknown = {}) =>
      ok("/api/simulation/" + op, body);
    const exchange = (system: any, token = system.token) =>
      fetch(base + "/api/embedded/mirror/exchange", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          deviceId: system.deviceId,
          bootId: "a".repeat(32),
          phases: [0, 0, 0, 0],
        }),
      });
    try {
      for (const role of ["admin", "admin", "user"]) {
        const id = randomUUID(),
          token = newToken();
        users.push(id);
        await pool.query(
          "INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,'Fleet test',$3,'unused')",
          [id, id + "@example.com", role],
        );
        await pool.query(
          "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
          [digest(token), id],
        );
        cookies.push("traffic_session=" + token);
      }
      assert.equal(
        (
          await call(
            "/api/embedded/systems",
            { name: "Denied", location: "Test" },
            cookies[2],
          )
        ).status,
        403,
      );
      for (let i = 0; i < 50; i++)
        systems.push(
          await ok("/api/embedded/systems", {
            name: "Fleet " + i,
            location: "Demo " + i,
            controllerMode: "simulation_mirror",
          }),
        );
      assert.equal(new Set(systems.map((s) => s.deviceId)).size, 50);
      assert.equal(new Set(systems.map((s) => s.token)).size, 50);
      const history = await ok(
        `/api/traffic/intersections/${systems[0].intersectionId}/history`,
      );
      assert.equal(history.changes[0].configuration.mode, "all_red");
      assert.equal(history.changes[0].configuration.north_south_green, 30);
      assert.equal((await exchange(systems[0], systems[1].token)).status, 401);
      assert.equal(
        (
          await call(`/api/embedded/devices/${systems[0].deviceId}/queue`, {
            redAxis: "north_south",
            redSeconds: 10,
            requestId: randomUUID(),
          })
        ).status,
        404,
      );
      const frame = {
        group_count: 4,
        time: 1,
        done: false,
        observation: Array(56).fill(0),
      };
      frame.observation[2 * 14 + 4] = 2;
      const clientRun = randomUUID(),
        prefix = `/api/embedded/devices/${systems[0].deviceId}`;
      const linked = await ok(prefix + "/link", {
        runId: clientRun,
        source: "client",
        groups: [2, 0, 1, 3],
        frame,
        playing: true,
      });
      assert.deepEqual(
        (await (await exchange(systems[0])).json()).snapshot.phases,
        [2, 0, 0, 0],
      );
      assert.equal(
        mirrorPacket(systems[0].deviceId, linked.link.id, Date.now() + 6000)
          .snapshot,
        null,
        "Stale model data must not renew green",
      );
      assert.equal(
        (
          await call(`/api/embedded/devices/${systems[1].deviceId}/link`, {
            runId: clientRun,
            source: "client",
            groups: [0],
            frame,
            playing: true,
          })
        ).status,
        409,
        "One run cannot broadcast to multiple boards",
      );
      assert.equal(
        (
          await call(
            prefix + "/frame",
            { linkId: linked.link.id, runId: clientRun, frame, playing: true },
            cookies[1],
          )
        ).status,
        409,
        "Only the linking admin may publish client frames",
      );
      await ok(prefix + "/unlink", { linkId: linked.link.id });
      assert.equal((await (await exchange(systems[0])).json()).snapshot, null);
      assert.equal(
        (
          await call(prefix + "/frame", {
            linkId: linked.link.id,
            runId: clientRun,
            frame,
            playing: true,
          })
        ).status,
        409,
      );
      const mapDirectory = new URL(
        "../../../../submodule/Traffic_Simulation/Map/",
        import.meta.url,
      );
      const file = (name: string) => ({
        name,
        data: readFileSync(new URL(name, mapDirectory)).toString("base64"),
      });
      const model = new URL(
        "../../../Simulation/.runtime/native/traffic_policy.onnx",
        import.meta.url,
      );
      const template = await sim("create", {
        map: file("4_Lanes.png"),
        nodes: file("4_Lanes.nodes"),
        signals: file("4_Lanes.nodes.signals"),
        policy: {
          name: "traffic_policy.onnx",
          data: readFileSync(model).toString("base64"),
        },
        settings: {
          duration: 30,
          maxVehicles: 5,
          minRate: 1,
          maxRate: 1,
          groups: "0,1,0,1,2,3,2,3",
        },
      });
      const runs = [template];
      for (let i = 1; i < 50; i++)
        runs.push(await sim("clone", { id: template.id, seed: 100 + i }));
      assert.equal(runtime.sessions.size, 50);
      assert.equal(runtime.allocations.size, 50);
      assert.equal(
        new Set(
          [...runtime.sessions.values()].map(
            (s: any) => s.contract.sharedModelKey,
          ),
        ).size,
        1,
        "Identical exports must share one cached model, including template and clones",
      );
      assert.ok(
        [...runtime.sessions.values()].every(
          (s: any) => typeof s.contract.sharedModelKey === "string",
        ),
      );
      const policies = [...runtime.sessions.values()].map((s: any) => s.policy);
      assert.equal(
        new Set(policies.map((p: any) => p.process.pid)).size,
        1,
        "All 50 runs must share one Python inference process",
      );
      assert.equal(
        new Set(
          [...runtime.sessions.values()].map((s: any) => s.engine.process.pid),
        ).size,
        50,
      );
      assert.equal(
        (await call("/api/simulation/clone", { id: template.id, seed: 200 }))
          .status,
        429,
      );
      assert.equal(
        (await call("/api/simulation/inspect", { id: template.id }, cookies[1]))
          .status,
        404,
      );
      for (let i = 0; i < 50; i++)
        await ok(`/api/embedded/devices/${systems[i].deviceId}/link`, {
          runId: runs[i].id,
          source: "server",
          groups: [0, 1, 2, 3],
        });
      await Promise.all(
        runs.map((r) => sim("play", { id: r.id, persistent: true })),
      );
      await sim("release-client", { clientId: randomUUID() });
      assert.equal(
        runtime.sessions.size,
        50,
        "Detached runs continue without a browser client",
      );
      for (let retry = 0; retry < 100; retry++) {
        if (
          [...runtime.sessions.values()].every(
            (s: any) => s.state.time >= 0.5 && !s.busy,
          )
        )
          break;
        await delay(100);
      }
      assert.ok(
        [...runtime.sessions.values()].every((s: any) => s.state.time >= 0.5),
        "All 50 independent models must advance",
      );
      const times: number[] = [];
      for (let round = 0; round < 5; round++) {
        const start = performance.now();
        const packets = await Promise.all(
          systems.map((s) =>
            exchange(s).then(async (r) => {
              assert.equal(r.status, 200);
              return r.json();
            }),
          ),
        );
        times.push(performance.now() - start);
        for (let i = 0; i < 50; i++) {
          assert.equal(packets[i].snapshot.runId, runs[i].id);
          assert.equal(packets[i].snapshot.phases.length, 4);
          assert.ok(
            packets[i].snapshot.phases.filter((p: number) => p !== 0).length <=
              1,
          );
        }
      }
      console.log(
        "50 concurrent device exchanges, slowest batch (ms):",
        Math.ceil(Math.max(...times)),
      );
      const listed = await sim("list");
      assert.equal(listed.sessions.length, 50);
      assert.ok(listed.sessions.every((s: any) => s.persistent));
      await Promise.all(runs.map((r) => sim("pause", { id: r.id })));
      while ([...runtime.sessions.values()].some((s: any) => s.busy))
        await delay(20);
      const otherTime = runtime.sessions.get(runs[1].id).state.time;
      await sim("reset", { id: runs[0].id });
      assert.equal(runtime.sessions.get(runs[0].id).state.time, 0);
      assert.equal(
        runtime.sessions.get(runs[1].id).state.time,
        otherTime,
        "Resetting one run cannot change another run",
      );
      assert.equal(
        (await (await exchange(systems[1])).json()).snapshot,
        null,
        "Paused model holds all red",
      );
      await sim("release", { id: runs[0].id });
      assert.equal(runtime.sessions.size, 49);
      assert.equal(
        policies[1].closed,
        false,
        "Releasing one handle cannot kill other policies",
      );
      assert.equal(
        (
          await pool.query(
            "SELECT 1 FROM embedded_simulation_links WHERE device_id=$1",
            [systems[0].deviceId],
          )
        ).rowCount,
        0,
      );
      await sim("play", { id: runs[1].id, persistent: true });
      await delay(200);
      await ok(`/api/embedded/devices/${systems[1].deviceId}/enabled`, {
        enabled: false,
      });
      assert.equal((await exchange(systems[1])).status, 401);
      const oldQuery = pool.query;
      let queries = 0;
      pool.query = ((...args: any[]) => {
        queries++;
        return (oldQuery as any).apply(pool, args);
      }) as typeof pool.query;
      try {
        const all = await ok("/api/embedded/devices");
        assert.ok(all.devices.length >= 50);
        assert.equal(
          queries,
          2,
          "Fleet list stays one batched query plus authentication",
        );
        assert.ok(all.devices.every((d: any) => !d.token && !d.token_hash));
      } finally {
        pool.query = oldQuery;
      }
    } finally {
      await stopSimulationRuntime();
      assert.equal(runtime.allocations.size, 0);
      if (systems.length)
        await pool.query("DELETE FROM intersections WHERE id=ANY($1::uuid[])", [
          systems.map((s) => s.intersectionId),
        ]);
      if (users.length)
        await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])", [users]);
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
      await pool.end();
    }
  },
);
