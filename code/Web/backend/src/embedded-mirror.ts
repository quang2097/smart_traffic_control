import { Router, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { pool } from "./db.js";
import { digest, newToken } from "./security.js";
import { runtime } from "./simulation.js";
import {
  bindMirror,
  forgetMirror,
  mirrorPacket,
  publishMirror,
  publishServerMirror,
  validMirrorFrame,
  cachedMirrorCredential,
  rememberMirrorCredential,
} from "./simulation-mirror.js";
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export async function mirrorExchange(req: Request, res: Response) {
  const token = req.headers.authorization?.match(
      /^Bearer ([a-f0-9]{64})$/,
    )?.[1],
    body = req.body ?? {};
  if (!token || typeof body.deviceId !== "string" || !uuid.test(body.deviceId)) {
    res.status(401).json({ message: "Invalid device credential." });
    return;
  }
  if (
    !/^[a-f0-9]{32}$/.test(body.bootId || "") ||
    !Array.isArray(body.phases) ||
    body.phases.length !== 4 ||
    !body.phases.every((p: number) => [0, 1, 2].includes(p))
  ) {
    res.status(400).json({ message: "Invalid mirror report." });
    return;
  }
  // PostgreSQL returns lowercase UUIDs when revoking a device's cached access.
  const deviceId = body.deviceId.toLowerCase();
  const hash = digest(token),
    cached = cachedMirrorCredential(deviceId, hash);
  if (cached) {
    res.json(mirrorPacket(deviceId, cached.linkId));
    return;
  }
  const result = await pool.query(
    `WITH device AS (
    UPDATE embedded_devices SET boot_id=$3,last_seen=now(),reported=$4
    WHERE id=$1 AND token_hash=$2 AND enabled=true AND controller_mode='simulation_mirror' RETURNING id
  ) SELECT d.id,l.id AS link_id FROM device d LEFT JOIN embedded_simulation_links l ON l.device_id=d.id`,
    [
      deviceId,
      hash,
      body.bootId,
      JSON.stringify({ phase: "simulation_mirror", phases: body.phases }),
    ],
  );
  if (!result.rows[0]) {
    res
      .status(401)
      .json({ message: "Invalid device credential or controller mode." });
    return;
  }
  // Bound database writes to one per device per second while serving 100ms
  // phase snapshots. Enrollment changes and unlink invalidate this cache.
  rememberMirrorCredential(deviceId, hash, result.rows[0].link_id);
  res.json(mirrorPacket(deviceId, result.rows[0].link_id));
}

// Mounted after the parent router's admin authentication.
export function embeddedMirrorAdmin() {
  const router = Router();
  router.post("/systems", async (req, res) => {
    const {
      name,
      location,
      controllerMode = "simulation_mirror",
    } = req.body ?? {};
    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.trim().length > 120 ||
      typeof location !== "string" ||
      !location.trim() ||
      location.length > 240 ||
      !["queue", "simulation_mirror"].includes(controllerMode)
    ) {
      res
        .status(400)
        .json({ message: "Invalid system name, location or controller mode." });
      return;
    }
    const intersectionId = randomUUID(),
      deviceId = randomUUID(),
      token = newToken();
    await pool.query(
      `WITH intersection AS (
      INSERT INTO intersections(id,name,location) VALUES($1,$2,$3) RETURNING *
    ), device AS (
      INSERT INTO embedded_devices(id,intersection_id,name,token_hash,controller_mode)
      SELECT $4,id,$2,$5,$6 FROM intersection RETURNING id
    ), change AS (
      INSERT INTO signal_changes(id,intersection_id,actor_id,action,configuration)
      SELECT $8,id,$7,'created',to_jsonb(intersection) FROM intersection
    ) INSERT INTO embedded_device_events(device_id,actor_id,action,details)
      SELECT id,$7,'registered',jsonb_build_object('controllerMode',$6::text) FROM device`,
      [
        intersectionId,
        name.trim(),
        location.trim(),
        deviceId,
        digest(token),
        controllerMode,
        res.locals.actor.id,
        randomUUID(),
      ],
    );
    res.status(201).json({ intersectionId, deviceId, token, controllerMode });
  });
  router.post("/devices/:id/link", async (req, res) => {
    const deviceId = String(req.params.id).toLowerCase(),
      { runId, source, groups } = req.body ?? {};
    if (
      !uuid.test(deviceId) ||
      !uuid.test(runId || "") ||
      !["client", "server"].includes(source) ||
      !Array.isArray(groups) ||
      groups.length < 1 ||
      groups.length > 4 ||
      new Set(groups).size !== groups.length ||
      groups.some((g) => !Number.isInteger(g) || g < 0 || g > 63)
    ) {
      res.status(400).json({
        message:
          "Choose one simulation, one device, and 1–4 distinct Native groups.",
      });
      return;
    }
    let session: any;
    if (source === "server") {
      session = runtime.sessions.get(runId);
      if (
        !session ||
        session.owner !== res.locals.actor.id ||
        !validMirrorFrame(session.state) ||
        groups.some((g) => g >= session.state.group_count)
      ) {
        res.status(404).json({
          message: "Choose your simulation with valid signal groups.",
        });
        return;
      }
    } else if (
      !validMirrorFrame(req.body.frame) ||
      groups.some((g) => g >= req.body.frame.group_count)
    ) {
      res
        .status(400)
        .json({ message: "A current Native model frame is required." });
      return;
    }
    const client = await pool.connect(),
      link = {
        id: randomUUID(),
        device_id: deviceId,
        run_id: runId,
        actor_id: res.locals.actor.id,
        source,
        groups,
      };
    try {
      await client.query("BEGIN");
      const device = (
        await client.query(
          "SELECT id,controller_mode,reported,last_seen FROM embedded_devices WHERE id=$1 AND enabled=true FOR UPDATE",
          [deviceId],
        )
      ).rows[0];
      if (!device) {
        await client.query("ROLLBACK");
        res
          .status(409)
          .json({ message: "Choose an enabled simulation mirror device." });
        return;
      }
      // Queue firmware must explicitly support the live protocol. Lock the same
      // device row used by enqueue and exchange before checking pending commands.
      if (device.controller_mode === "queue") {
        if (req.body.queueLive !== true || device.reported?.liveCapable !== true ||
            !device.last_seen || Date.now() - new Date(device.last_seen).getTime() >= 10000 ||
            groups.length !== 2) {
          await client.query("ROLLBACK");
          res.status(409).json({ message: "Cần ESP32 trực tuyến có firmware hỗ trợ phát trực tiếp và hai nhóm đèn." });
          return;
        }
        const queued = await client.query(
          "SELECT 1 FROM embedded_commands WHERE device_id=$1 AND status IN ('queued','offered','started') LIMIT 1",
          [deviceId],
        );
        if (queued.rowCount || device.reported.phase !== "waiting" || device.reported.activeId != null) {
          await client.query("ROLLBACK");
          res.status(409).json({ message: "Đợi ESP32 hoàn tất các lệnh trong hàng đợi trước khi phát trực tiếp." });
          return;
        }
      }
      if (session && (runtime.sessions.get(runId) !== session || session.state.done)) {
        await client.query("ROLLBACK");
        res.status(409).json({ message: "Lần chạy đã đóng hoặc kết thúc." });
        return;
      }
      // Explicitly unlink before replacing a binding. Prevent two admin tabs from
      // silently taking over a device or linking the same run to multiple boards.
      await client.query(
        "INSERT INTO embedded_simulation_links(device_id,id,run_id,actor_id,source,groups) VALUES($1,$2,$3,$4,$5,$6)",
        [deviceId, link.id, runId, link.actor_id, source, groups],
      );
      await client.query("COMMIT");
      bindMirror(link);
      if (session) publishServerMirror(session);
      else
        publishMirror(
          link.id,
          runId,
          req.body.frame,
          Boolean(req.body.playing),
        );
      res.status(201).json({ link });
    } catch (error) {
      await client.query("ROLLBACK");
      if ((error as { code?: string }).code === "23505") {
        res.status(409).json({
          message:
            "This device or simulation already has a link. Unlink it first.",
        });
        return;
      }
      throw error;
    } finally {
      client.release();
    }
  });
  router.post("/devices/:id/frame", async (req, res) => {
    const { linkId, runId, frame, playing } = req.body ?? {};
    if (
      !uuid.test(String(req.params.id)) ||
      !uuid.test(linkId || "") ||
      !uuid.test(runId || "") ||
      !validMirrorFrame(frame) ||
      typeof playing !== "boolean"
    ) {
      res.status(400).json({ message: "Invalid simulation snapshot." });
      return;
    }
    const link = (
      await pool.query(
        "SELECT id FROM embedded_simulation_links WHERE device_id=$1 AND id=$2 AND run_id=$3 AND actor_id=$4 AND source='client'",
        [req.params.id, linkId, runId, res.locals.actor.id],
      )
    ).rows[0];
    if (!link) {
      res.status(409).json({ message: "Simulation link has been removed." });
      return;
    }
    try {
      publishMirror(linkId, runId, frame, playing);
      res.json({ published: true });
    } catch (error) {
      res.status(409).json({ message: (error as Error).message });
    }
  });
  router.post("/devices/:id/unlink", async (req, res) => {
    if (
      !uuid.test(String(req.params.id)) ||
      !uuid.test(req.body?.linkId || "")
    ) {
      res.status(400).json({ message: "Device and link ID required." });
      return;
    }
    const removed = await pool.query(
      "DELETE FROM embedded_simulation_links WHERE device_id=$1 AND id=$2 RETURNING id",
      [req.params.id, req.body.linkId],
    );
    if (removed.rowCount) forgetMirror(String(req.params.id), req.body.linkId);
    res.json({ unlinked: Boolean(removed.rowCount) });
  });
  return router;
}
