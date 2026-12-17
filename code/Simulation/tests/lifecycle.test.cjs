const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { SimulationRuntime } = require("../runtime/runtime.cjs");

function loader(limit = 2) {
  const runtime = new SimulationRuntime({ limit });
  runtime.cleanup = async () => {};
  const waiting = [];
  runtime.create = async (owner, body, allocation) => {
    const s = {
      id: randomUUID(),
      owner,
      clientId: body.clientId,
      allocation,
      touched: Date.now(),
      busy: true,
    };
    runtime.sessions.set(s.id, s);
    try {
      await new Promise((resolve) => waiting.push(resolve));
      if (body.fail || allocation.cancelled)
        throw new Error("Load failed or cancelled");
      s.busy = false;
      return { id: s.id };
    } catch (error) {
      await runtime.release(s.id);
      throw error;
    }
  };
  return { runtime, finish: () => waiting.shift()() };
}

test("loading sessions consume capacity once for both different owners and the same owner", async () => {
  for (const sameOwner of [false, true]) {
    const { runtime, finish } = loader();
    try {
      const first = runtime.call("a", "create");
      const second = runtime.call(sameOwner ? "a" : "b", "create");
      assert.equal(runtime.sessions.size, 2);
      await assert.rejects(runtime.call("c", "create"), { status: 429 });
      finish();
      finish();
      await Promise.all([first, second]);
      assert.equal(runtime.allocations.size, 2);
      await runtime.releaseOwner("a");
      assert.equal(runtime.allocations.size, sameOwner ? 0 : 1);
    } finally {
      await runtime.close();
    }
  }
});

test("failed loads release their reservation without over-admitting concurrent requests", async () => {
  const { runtime, finish } = loader(4);
  try {
    const first = runtime.call("a", "create", { fail: true });
    const rejected = assert.rejects(first, /Load failed/);
    const second = runtime.call("a", "create");
    await assert.rejects(runtime.call("a", "create"), { status: 429 });
    finish();
    await rejected;
    const replacement = runtime.call("a", "create");
    finish();
    finish();
    await Promise.all([second, replacement]);
    assert.equal(runtime.allocations.size, 2);
  } finally {
    await runtime.close();
  }
});

test("client cleanup cancels in-flight loads and is scoped to owner and client", async () => {
  const { runtime, finish } = loader(4),
    clientId = randomUUID();
  try {
    const pending = runtime.call("a", "create", { clientId });
    const rejected = assert.rejects(pending, /cancelled/);
    const other = runtime.call("b", "create", { clientId });
    const cleanup = runtime.call("a", "release-client", { clientId });
    finish();
    finish();
    await Promise.all([rejected, other, cleanup]);
    assert.equal(runtime.sessions.size, 1);
    assert.equal(runtime.allocations.size, 1);
    assert.equal([...runtime.sessions.values()][0].owner, "b");
  } finally {
    await runtime.close();
  }
});

test("leases expire abandoned clients while heartbeat keeps paused runs alive", async () => {
  const { runtime, finish } = loader(),
    clientId = randomUUID();
  try {
    const pending = runtime.call("a", "create", { clientId });
    finish();
    const run = await pending,
      session = runtime.sessions.get(run.id);
    session.touched = Date.now() - runtime.leaseMs - 1;
    await runtime.call("a", "heartbeat", { id: run.id });
    await runtime.sweep();
    assert.equal(runtime.sessions.size, 1);
    session.touched -= runtime.leaseMs + 1;
    await runtime.sweep();
    assert.equal(runtime.sessions.size, 0);
    assert.equal(runtime.allocations.size, 0);
  } finally {
    await runtime.close();
  }
});

test("server pause and reset wait for an in-flight Native tick and leave the driver stopped", async () => {
  for (const operation of ["pause", "reset"]) {
    const runtime = new SimulationRuntime();
    runtime.cleanup = async () => {};
    let unblock;
    const gate = new Promise((resolve) => {
      unblock = resolve;
    });
    const id = randomUUID(),
      allocation = { owner: "admin" };
    const state = () => ({
      time: 0,
      done: false,
      group_count: 2,
      observation: Array(28).fill(0),
    });
    const session = {
      id,
      owner: "admin",
      allocation,
      busy: false,
      settings: { duration: 10, seed: 42 },
      state: state(),
      history: [],
      action: 2,
    };
    runtime.sessions.set(id, session);
    runtime.allocations.add(allocation);
    runtime.engine = async (s, message) => {
      if (message.startsWith("RESET")) return state();
      await gate;
      return { ...s.state, time: s.state.time + 0.1 };
    };
    try {
      await runtime.call("admin", "play", { id, persistent: true });
      await new Promise((resolve) => setTimeout(resolve, 150));
      assert.equal(session.busy, true);
      let settled = false;
      const action = runtime.call("admin", operation, { id }).then((result) => {
        settled = true;
        return result;
      });
      await Promise.resolve();
      assert.equal(settled, false);
      assert.equal(Boolean(session.driver), false);
      unblock();
      const result = await action;
      assert.equal(result.state.time, operation === "reset" ? 0 : 0.1);
      assert.equal(result.playing, false);
      assert.equal(session.busy, false);
    } finally {
      unblock();
      await runtime.close();
    }
  }
});
