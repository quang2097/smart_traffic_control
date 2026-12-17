import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { request as httpRequest } from "node:http";
import { once } from "node:events";
import { UploadBudget } from "./upload-budget.js";

test("upload admission rejects aggregate/per-account overload before parsing and frees aborted readers", async () => {
  const app = express(),
    budget = new UploadBudget(180, 2);
  let entered!: () => void, closed!: () => void;
  const admitted = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const released = new Promise<void>((resolve) => {
    closed = resolve;
  });
  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });
  for (const [path, bytes] of [
    ["/simulation", 180],
    ["/model", 135],
  ] as const)
    app.post(
      path,
      (req, res, next) => {
        res.locals.owner = req.headers["x-owner"];
        next();
      },
      budget.admit(bytes, (locals) => locals.owner),
      (_req, res, next) => {
        entered();
        res.once("close", closed);
        next();
      },
      express.json({ limit: bytes }),
      (_req, res) => {
        res.json({ ok: true });
      },
    );
  app.use(((error, _req, res, _next) => {
    if (!res.destroyed) res.status(error.status || 400).end();
  }) as express.ErrorRequestHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const upload = (
    owner: string,
    path = "/simulation",
    body = "{}",
    headers = {},
  ) =>
    fetch(base + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-owner": owner,
        ...headers,
      },
      body,
    });
  const pending = httpRequest(base + "/simulation", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-owner": "a" },
  });
  pending.on("error", () => {});
  try {
    pending.write('{"data":');
    await admitted;
    assert.equal((await upload("a")).status, 429);
    assert.equal(
      (await upload("b", "/model")).status,
      429,
      "Model and simulation must share one byte budget",
    );
    assert.equal((await fetch(base + "/health")).status, 200);
    pending.destroy();
    await released;
    assert.equal((await upload("b", "/model")).status, 200);
    assert.equal((await upload("b", "/model", "x".repeat(136))).status, 413);
    assert.equal(
      (await upload("b", "/model", "{}", { "Content-Encoding": "gzip" }))
        .status,
      415,
    );
    assert.equal((await upload("b", "/model", "{")).status, 400);
    assert.equal(
      (await upload("b", "/model")).status,
      200,
      "Parser failures must release capacity",
    );
  } finally {
    pending.destroy();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("a disconnected upload retains admission while its handler still holds the body", async () => {
  const app = express(),
    budget = new UploadBudget(100, 2);
  let enter!: () => void, finish!: () => void, finished!: () => void;
  const entered = new Promise<void>((r) => {
      enter = r;
    }),
    gate = new Promise<void>((r) => {
      finish = r;
    }),
    done = new Promise<void>((r) => {
      finished = r;
    });
  app.post(
    "/",
    budget.admit(100, () => "owner"),
    express.json(),
    async (_req, res) => {
      res.locals.uploadProcessing = true;
      enter();
      await gate;
      res.locals.releaseUpload();
      finished();
      if (!res.destroyed) res.end();
    },
  );
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`;
  const pending = httpRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  });
  pending.on("error", () => {});
  try {
    pending.end("{}");
    await entered;
    pending.destroy();
    assert.equal(
      (
        await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        })
      ).status,
      429,
    );
    finish();
    await done;
    assert.equal(
      (
        await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        })
      ).status,
      200,
    );
  } finally {
    finish();
    pending.destroy();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
