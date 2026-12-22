const path = require("node:path");
const { randomUUID } = require("node:crypto");

// Python's model loader is expensive. Serialize inference through one worker,
// sharing immutable weights while Native engines keep all mutable traffic state.
class SharedPolicyPool {
  constructor({ Lines, python, directory }) {
    Object.assign(this, { Lines, python, directory });
    this.handles = new Set();
    this.tail = Promise.resolve();
  }
  acquire(filename, algorithm) {
    if (!this.worker || this.worker.closed) {
      if (this.handles.size)
        throw new Error(
          "Shared policy worker stopped; release affected simulations first.",
        );
      this.worker = new this.Lines(this.python, [
        path.join(this.directory, "shared_policy_bridge.py"),
      ]);
    }
    const pool = this,
      worker = this.worker,
      id = randomUUID();
    const handle = {
      shared: true,
      process: worker.process,
      released: false,
      get closed() {
        return this.released || worker.closed;
      },
      call(message, timeout = 30000) {
        if (message === null) return this.ready.then(JSON.stringify);
        if (this.closed)
          return Promise.reject(new Error("Shared policy worker unavailable."));
        return pool
          .request(
            worker,
            { ...JSON.parse(message), operation: "predict", id },
            timeout,
          )
          .then(JSON.stringify);
      },
      async close() {
        if (this.released) return;
        this.released = true;
        try {
          if (!worker.closed)
            await pool.request(worker, { operation: "release", id }, 10000);
        } finally {
          pool.handles.delete(this);
          if (!pool.handles.size) {
            worker.close();
            if (pool.worker === worker) pool.worker = null;
          }
        }
      },
    };
    this.handles.add(handle);
    handle.ready = this.request(
      worker,
      { operation: "load", id, filename, algorithm },
      120000,
    );
    return handle;
  }
  request(worker, body, timeout) {
    const task = this.tail.then(async () => {
      const reply = JSON.parse(
        await worker.call(JSON.stringify(body), timeout),
      );
      if (reply.error) throw new Error(reply.error);
      return reply;
    });
    this.tail = task.catch(() => {});
    return task;
  }
  async close() {
    await Promise.allSettled([...this.handles].map((handle) => handle.close()));
    this.worker?.close();
  }
}
module.exports = { SharedPolicyPool };
