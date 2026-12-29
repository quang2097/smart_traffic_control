import express, { Router, type Request } from "express";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { pool } from "./db.js";
import { libraryEntries, libraryFile } from "./demo-library.js";
import { digest } from "./security.js";
import { uploadBudget } from "./upload-budget.js";
import {
  publishServerMirror,
  releaseServerMirror,
} from "./simulation-mirror.js";
const require = createRequire(import.meta.url);
const {
  SimulationRuntime,
} = require("../../../Simulation/runtime/runtime.cjs");
const { loadExample } = require("../../../Simulation/runtime/demo-scenario.cjs");
export const runtime = new SimulationRuntime({
  limit: 50,
  perOwnerLimit: 50,
  sharedPolicies: true,
  onState: publishServerMirror,
  onRelease: async (session: any) => {
    releaseServerMirror(session);
    await pool.query(
      "DELETE FROM embedded_simulation_links WHERE run_id=$1 AND source='server'",
      [session.id],
    );
  },
});
export async function stopSimulationRuntime() {
  await runtime.close();
}
export function simulationSessionCount() {
  return runtime.sessions.size;
}
export function simulationHealth() {
  return runtime.call("health-monitor", "health");
}
process.once("exit", () => {
  runtime.sharedPolicies?.worker?.close();
  for (const session of runtime.sessions.values()) {
    session.engine?.close();
    session.policy?.close();
  }
});
export function simulationRouter(sessionToken: (req: Request) => string) {
  const router = Router();
  router.use(async (req, res, next) => {
    const token = sessionToken(req);
    if (!token) {
      res.status(401).json({ message: "Vui lòng đăng nhập." });
      return;
    }
    const { rows } = await pool.query(
      "SELECT u.id,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active=true",
      [digest(token)],
    );
    if (!rows[0]) {
      res.status(401).json({ message: "Phiên đăng nhập đã hết hạn." });
      return;
    }
    if (rows[0].role !== "admin") {
      res.status(403).json({
        message:
          "Chỉ quản trị viên được chạy mô phỏng và nạp policy trên máy chủ.",
      });
      return;
    }
    res.locals.simulationOwner = rows[0].id;
    next();
  });
  router.get('/configurations', async (_req, res) => {
    const files = await libraryEntries('configs');
    res.json({ files: files.map(({ id, name, size }) => ({ id, name, size })) });
  });
  router.post('/configuration',
    uploadBudget.admit(180 * 1024 * 1024, locals => locals.simulationOwner),
    express.json({ limit: '1kb' }),
    async (req, res) => {
      const entry = await libraryFile('configs', req.body?.id);
      if (!entry) {
        res.status(404).json({ message: 'Không tìm thấy cấu hình trong Traffic_Simulation. Hãy tải lại danh sách.' });
        return;
      }
      const data = await readFile(entry.path, 'base64');
      res.json({ name: entry.name, data });
    },
  );
  router.get('/example', async (_req, res) => {
    try { res.json(await loadExample()); }
    catch (error) { res.status(503).json({ message: (error as Error).message }); }
  });
  router.post('/example-check', express.json({ limit: '2kb' }), async (_req, res) => {
    let id: string | undefined;
    try {
      const example = await loadExample();
      const run = await runtime.call(res.locals.simulationOwner, 'create', example.input);
      id = run.id;
      const next = await runtime.call(res.locals.simulationOwner, 'advance', { id, seconds: 0.1 });
      res.json({ ready: true, policyInference: Boolean(next.policy && next.latestDecision), scenario: example.scenario });
    } catch (error) { res.status(503).json({ message: (error as Error).message }); }
    finally { if (id) await runtime.call(res.locals.simulationOwner, 'release', { id }).catch(() => {}); }
  });
  for (const operation of [
    "health",
    "create",
    "advance",
    "reset",
    "release",
    "export",
    "heartbeat",
    "release-client",
    "list",
    "inspect",
    "clone",
    "play",
    "pause",
    "map",
  ])
    router.post(
      "/" + operation,
      ...(operation === "create"
        ? [
            uploadBudget.admit(
              180 * 1024 * 1024,
              (locals) => locals.simulationOwner,
            ),
          ]
        : []),
      express.json({ limit: operation === "create" ? "180mb" : "2kb" }),
      async (req, res) => {
        res.locals.uploadProcessing = true;
        try {
          res.json(
            await runtime.call(
              res.locals.simulationOwner,
              operation,
              req.body ?? {},
            ),
          );
        } catch (error) {
          res
            .status((error as { status?: number }).status || 400)
            .json({ message: (error as Error).message });
        } finally {
          res.locals.releaseUpload?.();
        }
      },
    );
  return router;
}
