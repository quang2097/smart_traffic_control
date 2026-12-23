import express from "express";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { pool } from "../db.js";
import { hashPassword } from "../security.js";
import { browserSecurityHeaders } from '../security-headers.js';
const id = randomUUID(),
  email = `simulation-${id}@example.com`,
  password = "Simulation fixture password!";
const gateway = express(),
  server = createServer(gateway);
// Server-backed website tests use the same page policy as localhost:3000.
// The other fixture modes exercise the Vite/local-companion and IPC clients.
if (process.env.SIMULATION_UI_SERVED_WEB === '1') gateway.use(browserSecurityHeaders);
const polls = { traffic: 0, devices: 0 };
gateway.use((req, _res, next) => {
  if (req.path === "/api/traffic/intersections") polls.traffic++;
  if (req.path === "/api/embedded/devices") polls.devices++;
  next();
});
gateway.get("/test/polls", (_req, res) => {
  res.json(polls);
});
gateway.post("/test/revoke-session", async (_req, res) => {
  await pool.query("DELETE FROM sessions WHERE user_id=$1", [id]);
  res.json({ revoked: true });
});
let api: (typeof import("../app.js"))["app"];
let count = () => 0;
let stopRuntime = async () => {};
let stopping = false;
gateway.get("/test/simulation-count", (_req, res) =>
  res.json({ sessions: count() }),
);
gateway.use((req, res, next) => {
  if (req.path.startsWith("/api/"))
    api ? api(req, res, next) : res.sendStatus(503);
  else next();
});
gateway.use(
  express.static(
    fileURLToPath(new URL("../../../frontend/dist/", import.meta.url)),
  ),
);
async function stop() {
  if (stopping) return;
  stopping = true;
  try {
    await stopRuntime();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await pool.query("DELETE FROM intersections WHERE id IN (SELECT intersection_id FROM signal_changes WHERE actor_id=$1 AND action='created')",[id]);
    await pool.query("DELETE FROM users WHERE id=$1", [id]);
  } finally {
    await pool.end();
    process.exit();
  }
}
process.on("message", (m) => {
  if (m === "stop") void stop();
});
process.on("disconnect", () => void stop());
try {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("No fixture port");
  const origin = `http://127.0.0.1:${address.port}`;
  process.env.NODE_ENV = "development";
  process.env.APP_URL = origin;
  await pool.query(
    "INSERT INTO users(id,email,name,role,password_hash) VALUES($1,$2,'Simulation fixture','admin',$3)",
    [id, email, await hashPassword(password)],
  );
  api = (await import("../app.js")).app;
  const simulation = await import("../simulation.js");
  count = simulation.simulationSessionCount;
  stopRuntime = simulation.stopSimulationRuntime;
  process.send?.({ origin, email, password });
} catch (error) {
  process.send?.({ error: (error as Error).message });
  await stop();
}
