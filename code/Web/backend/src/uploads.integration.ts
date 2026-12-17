import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { once } from "node:events";
import { app } from "./app.js";
import { pool } from "./db.js";
import { digest, newToken } from "./security.js";
import { stopSimulationRuntime } from "./simulation.js";

test("maximum-size simulation buffering rejects concurrent uploads while account/device endpoints respond", async () => {
  const ids: string[] = [],
    cookies: string[] = [];
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const total = 180 * 1024 * 1024,
    baseline = process.memoryUsage().rss;
  let pending: ReturnType<typeof httpRequest> | undefined;
  try {
    for (let i = 0; i < 2; i++) {
      const id = randomUUID(),
        token = newToken();
      ids.push(id);
      cookies.push("traffic_session=" + token);
      await pool.query(
        "INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,'Upload test','admin','unused')",
        [id, id + "@example.com"],
      );
      await pool.query(
        "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
        [digest(token), id],
      );
    }
    const originalQuery = pool.query;
    let authenticated!: () => void;
    const admitted = new Promise<void>((r) => {
      authenticated = r;
    });
    pool.query = (async (...args: any[]) => {
      const result = await (originalQuery as any).apply(pool, args);
      if (String(args[0]).includes("FROM sessions s JOIN users"))
        setImmediate(authenticated);
      return result;
    }) as typeof pool.query;
    pending = httpRequest(base + "/api/simulation/create", {
      method: "POST",
      headers: {
        Cookie: cookies[0],
        "Content-Type": "application/json",
        "Content-Length": total,
      },
    });
    const response = new Promise<number>((resolve, reject) => {
      pending!.on("error", reject);
      pending!.on("response", (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode!));
      });
    });
    const prefix = '{"padding":"',
      suffix = '"}';
    pending.write(prefix);
    try {
      await admitted;
    } finally {
      pool.query = originalQuery;
    }
    const rejected = (path: string, cookie: string, length: number) =>
      new Promise<number>((resolve, reject) => {
        const request = httpRequest(
          base + path,
          {
            method: "POST",
            headers: {
              Cookie: cookie,
              "Content-Type": "application/json",
              "Content-Length": length,
            },
          },
          (res) => {
            res.resume();
            res.on("end", () => {
              resolve(res.statusCode!);
              request.destroy();
            });
          },
        );
        request.on("error", reject);
        request.flushHeaders();
      });
    const overload = await Promise.all([
      rejected("/api/simulation/create", cookies[1], total),
      rejected("/api/demo/model", cookies[1], 135 * 1024 * 1024),
      rejected("/api/simulation/create", cookies[0], total),
    ]);
    assert.deepEqual(overload, [429, 429, 429]);
    assert.equal(
      (await fetch(base + "/api/auth/me", { headers: { Cookie: cookies[1] } }))
        .status,
      200,
    );
    assert.equal(
      (
        await fetch(base + "/api/embedded/devices", {
          headers: { Cookie: cookies[1] },
        })
      ).status,
      200,
    );
    const chunk = Buffer.alloc(64 * 1024, "x");
    let remaining =
      total - Buffer.byteLength(prefix) - Buffer.byteLength(suffix);
    while (remaining) {
      const size = Math.min(remaining, chunk.length);
      if (!pending.write(chunk.subarray(0, size))) await once(pending, "drain");
      remaining -= size;
    }
    pending.end(suffix);
    assert.equal(
      await response,
      400,
      "Full-size JSON should reach validation and reject missing scenario assets",
    );
    assert.equal((await fetch(base + "/api/health")).status, 200);
    console.log(
      `Upload stress: 180 MiB accepted, 3 overloads rejected before buffering; baseline RSS ${(baseline / 1024 / 1024).toFixed(1)} MiB, peak RSS ${(process.resourceUsage().maxRSS / 1024).toFixed(1)} MiB`,
    );
  } finally {
    pending?.destroy();
    await stopSimulationRuntime();
    await pool.query("DELETE FROM users WHERE id=ANY($1::uuid[])", [ids]);
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await pool.end();
  }
});
