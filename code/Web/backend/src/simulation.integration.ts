import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { app } from "./app.js";
import { pool } from "./db.js";
import { digest, newToken } from "./security.js";
import { stopSimulationRuntime } from "./simulation.js";
test("server simulation imports the real submodule files and isolates authenticated administrators", async () => {
  const ids: string[] = [];
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const call = (operation: string, cookie = "", body: unknown = {}) =>
    fetch(`http://127.0.0.1:${address.port}/api/simulation/${operation}`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  try {
    const cookies: string[] = [];
    for (const role of ["admin", "admin", "user"]) {
      const id = randomUUID(),
        token = newToken();
      ids.push(id);
      await pool.query(
        "INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,'Simulation test',$3,'unused')",
        [id, id + "@example.com", role],
      );
      await pool.query(
        "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
        [digest(token), id],
      );
      cookies.push("traffic_session=" + token);
    }
    assert.equal((await call("health")).status, 401);
    assert.equal((await call("health", cookies[2])).status, 403);
    assert.equal(
      (await (await call("health", cookies[0])).json()).available,
      true,
    );
    const fixture = new URL(
      "../../../../submodule/Traffic_Simulation/tests/fixtures/directional-signals/",
      import.meta.url,
    );
    const file = (name: string) => ({
      name,
      data: readFileSync(new URL(name, fixture)).toString("base64"),
    });
    const response = await call("create", cookies[0], {
      map: file("custom-map.png"),
      nodes: file("custom.nodes"),
      signals: file("custom-map.png.signals"),
      settings: { duration: 10, minRate: 1, maxRate: 1 },
    });
    assert.equal(response.status, 200, await response.clone().text());
    const run = await response.json();
    assert.equal(
      (await call("advance", cookies[1], { id: run.id, seconds: 1 })).status,
      404,
    );
    const next = await (
      await call("advance", cookies[0], { id: run.id, seconds: 5 })
    ).json();
    assert.ok(next.state.time > 4.9);
    assert.ok(next.state.vehicles.length > 0);
    assert.equal(
      (await call("advance", cookies[0], { id: run.id, seconds: 6 })).status,
      400,
    );
    assert.equal(
      (await call("export", cookies[0], { id: run.id })).status,
      200,
      "Invalid input must preserve the same run",
    );
    const reset = await (
      await call("reset", cookies[0], { id: run.id })
    ).json();
    assert.equal(reset.state.time, 0);
    assert.equal(
      (await call("release", cookies[0], { id: run.id })).status,
      200,
    );
    assert.equal(
      (await call("advance", cookies[0], { id: run.id, seconds: 1 })).status,
      404,
    );
    const clientId = randomUUID();
    const leased = await (
      await call("create", cookies[0], {
        map: file("custom-map.png"),
        nodes: file("custom.nodes"),
        signals: file("custom-map.png.signals"),
        clientId,
        settings: { duration: 10 },
      })
    ).json();
    assert.equal(
      (await call("heartbeat", cookies[0], { id: leased.id })).status,
      200,
    );
    assert.equal(
      (await call("release-client", cookies[1], { clientId })).status,
      200,
    );
    assert.equal(
      (await call("export", cookies[0], { id: leased.id })).status,
      200,
      "Client cleanup is still owner-scoped",
    );
    assert.equal(
      (await call("release-client", cookies[0], { clientId })).status,
      200,
    );
    assert.equal(
      (await call("export", cookies[0], { id: leased.id })).status,
      404,
    );
    // Android uses these same authenticated server routes and raw 36-input policy.
    const scenario = new URL(
      "../../../../submodule/Traffic_Simulation/Map/",
      import.meta.url,
    );
    const nativeFile = (name: string) => ({
      name,
      data: readFileSync(new URL(name, scenario)).toString("base64"),
    });
    const nativePolicy = {
      name: "traffic_policy.onnx",
      data: readFileSync(
        new URL(
          "../../../Simulation/.runtime/native/traffic_policy.onnx",
          import.meta.url,
        ),
      ).toString("base64"),
    };
    const native = await call("create", cookies[0], {
      map: nativeFile("4_Lanes.png"),
      nodes: nativeFile("4_Lanes.nodes"),
      signals: nativeFile("4_Lanes.nodes.signals"),
      policy: nativePolicy,
      settings: { duration: 10, groups: "0,1,0,1,2,3,2,3" },
    });
    assert.equal(native.status, 200, await native.clone().text());
    const nativeRun = await native.json();
    assert.equal(
      nativeRun.policyContract.config.architecture,
      "native-20261210-v2",
    );
    assert.equal(nativeRun.state.policyObservation.length, 36);
    assert.equal(nativeRun.state.cameraQueueAgeRule, "continuous_nonempty_v1");
    assert.equal(nativeRun.state.cameras.length, 8);
    const nativeNext = await (
      await call("advance", cookies[0], { id: nativeRun.id, seconds: 1 })
    ).json();
    assert.ok(nativeNext.state.time > 0.9);
    assert.equal(
      (await call("release", cookies[0], { id: nativeRun.id })).status,
      200,
    );
    const blocked = await fetch(
      `http://127.0.0.1:${address.port}/api/simulation/create`,
      {
        method: "POST",
        headers: {
          Cookie: cookies[0],
          Origin: "https://untrusted.example",
          "Content-Type": "application/json",
        },
        body: "{}",
      },
    );
    assert.equal(blocked.status, 403);
  } finally {
    await stopSimulationRuntime();
    await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])", [ids]);
    await new Promise<void>((r) => server.close(() => r()));
    await pool.end();
  }
});
