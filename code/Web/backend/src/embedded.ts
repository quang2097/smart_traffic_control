import { Router, type Request } from "express";
import { randomUUID } from "node:crypto";
import { pool } from "./db.js";
import { digest, newToken } from "./security.js";
import { embeddedMirrorAdmin, mirrorExchange } from "./embedded-mirror.js";
import { forgetMirror, mirrorPacket, validPhases } from "./simulation-mirror.js";
import { activeTunnel } from "./quick-tunnel.js";
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const phases = ["waiting", "green", "yellow", "clearance"];
const command = (row: any) =>
  row
    ? {
        id: row.id,
        redAxis: row.red_axis,
        redSeconds: row.red_seconds,
        yellowSeconds: row.yellow_seconds,
        clearanceSeconds: row.clearance_seconds,
      }
    : null;
export function embeddedRouter(sessionToken: (req: Request) => string) {
  const router = Router();
  router.post("/mirror/exchange", mirrorExchange);
  // Devices use a dedicated credential, never a browser login or an admin password.
  router.post("/exchange", async (req, res) => {
    const body = req.body ?? {},
      bearer = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (!bearer || !uuid.test(body.deviceId || "")) {
      res.status(401).json({ message: "Invalid device credential." });
      return;
    }
    // The default timer also runs online between commands. A local cycle
    // never acknowledges a command on the server.
    const local = body.fallback;
    const liveCapable = body.liveCapable === true;
    const livePhases = body.livePhases;
    if (livePhases !== undefined && (!liveCapable || local !== undefined ||
        body.phase !== "waiting" || !Array.isArray(livePhases) ||
        livePhases.length !== 2 || !validPhases(livePhases))) {
      res.status(400).json({ message: "Invalid live lamp report." });
      return;
    }
    if (local !== undefined && (
      !local || body.phase !== "waiting" || body.activeId !== null || body.remainingMs !== 0 ||
      !["green", "yellow", "clearance"].includes(local.phase) ||
      !["north_south", "east_west"].includes(local.redAxis) ||
      !Number.isInteger(local.remainingMs) || local.remainingMs < 0 ||
      local.remainingMs > (local.phase === "green" ? 180000 : local.phase === "yellow" ? 3000 : 2000)
    )) {
      res.status(400).json({ message: "Invalid local timer report." });
      return;
    }
    if (
      typeof body.bootId !== "string" ||
      !/^[a-f0-9]{32}$/.test(body.bootId) ||
      !phases.includes(body.phase) ||
      !Number.isInteger(body.completedId) ||
      body.completedId < 0 ||
      !Number.isInteger(body.remainingMs) ||
      body.remainingMs < 0 ||
      body.remainingMs > 180000 ||
      (body.activeId !== null &&
        (!Number.isInteger(body.activeId) || body.activeId < 1))
    ) {
      res.status(400).json({ message: "Invalid device report." });
      return;
    }
    if (
      (body.phase === "waiting" && body.activeId !== null) ||
      (body.phase !== "waiting" && body.activeId === null) ||
      (body.phase === "yellow" && body.remainingMs > 3000) ||
      (body.phase === "clearance" && body.remainingMs > 2000)
    ) {
      res.status(400).json({ message: "Inconsistent phase report." });
      return;
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const device = (
        await client.query(
          "SELECT * FROM embedded_devices WHERE id=$1 AND token_hash=$2 AND enabled=true AND controller_mode='queue' FOR UPDATE",
          [body.deviceId, digest(bearer)],
        )
      ).rows[0];
      if (!device) {
        await client.query("ROLLBACK");
        res.status(401).json({ message: "Invalid device credential." });
        return;
      }
      if (device.boot_id && device.boot_id !== body.bootId) {
        await client.query(
          "UPDATE embedded_commands SET status='aborted',completed_at=now() WHERE device_id=$1 AND status IN ('queued','offered','started')",
          [device.id],
        );
      }
      if (body.completedId) {
        const completed = (
          await client.query(
            "SELECT * FROM embedded_commands WHERE device_id=$1 AND id=$2",
            [device.id, body.completedId],
          )
        ).rows[0];
        if (
          !completed ||
          !["offered", "started", "completed"].includes(completed.status) ||
          (
            await client.query(
              "SELECT 1 FROM embedded_commands WHERE device_id=$1 AND id<$2 AND status='queued' LIMIT 1",
              [device.id, body.completedId],
            )
          ).rowCount
        ) {
          await client.query("ROLLBACK");
          res
            .status(409)
            .json({ message: "Unknown or out-of-order completed command." });
          return;
        }
        await client.query(
          "UPDATE embedded_commands SET status='completed',completed_at=now() WHERE device_id=$1 AND id<=$2 AND status IN ('offered','started')",
          [device.id, body.completedId],
        );
      }
      if (body.activeId !== null) {
        const active = (
          await client.query(
            "SELECT * FROM embedded_commands WHERE device_id=$1 AND id=$2",
            [device.id, body.activeId],
          )
        ).rows[0];
        if (
          !active ||
          !["offered", "started"].includes(active.status) ||
          body.activeId <= body.completedId
        ) {
          await client.query("ROLLBACK");
          res.status(409).json({ message: "Unknown active command." });
          return;
        }
        await client.query(
          "UPDATE embedded_commands SET status='started',started_at=coalesce(started_at,now()) WHERE device_id=$1 AND id=$2",
          [device.id, body.activeId],
        );
      }
      const link = liveCapable
        ? (await client.query("SELECT id FROM embedded_simulation_links WHERE device_id=$1", [device.id])).rows[0]
        : undefined;
      const next = link ? undefined : (
        await client.query(
          "SELECT * FROM embedded_commands WHERE device_id=$1 AND status IN ('queued','offered') AND ($2::integer IS NULL OR id<>$2) ORDER BY id LIMIT 1",
          [device.id, body.activeId],
        )
      ).rows[0];
      if (next)
        await client.query(
          "UPDATE embedded_commands SET status='offered' WHERE id=$1",
          [next.id],
        );
      await client.query(
        "UPDATE embedded_devices SET boot_id=$2,last_seen=now(),reported=$3 WHERE id=$1",
        [
          device.id,
          body.bootId,
          JSON.stringify({
            phase: body.phase,
            activeId: body.activeId,
            completedId: body.completedId,
            remainingMs: body.remainingMs,
            ...(liveCapable && { liveCapable: true }),
            ...(livePhases && { phases: livePhases }),
            ...(local && { fallback: {
              phase: local.phase, redAxis: local.redAxis, remainingMs: local.remainingMs,
            } }),
          }),
        ],
      );
      await client.query("COMMIT");
      // A linked but paused or stale source still owns the lamps. Its null
      // snapshot means all-red, whereas an absent live field resumes the queue.
      res.json(link
        ? { protocol: 1, next: null, pollMs: 250, live: mirrorPacket(device.id, link.id) }
        : { protocol: 1, next: command(next), pollMs: 1000 });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  });
  router.use(async (req, res, next) => {
    const token = sessionToken(req);
    const { rows } = await pool.query(
      "SELECT u.id,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.active=true",
      [digest(token)],
    );
    if (!token || !rows[0]) {
      res.status(401).json({ message: "Vui lòng đăng nhập." });
      return;
    }
    if (rows[0].role !== "admin") {
      res
        .status(403)
        .json({ message: "Chỉ quản trị viên được cấu hình ESP32." });
      return;
    }
    res.locals.actor = rows[0];
    next();
  });
  router.use(embeddedMirrorAdmin());
  router.get('/template/:name', async (req, res) => {
    const names = ['sketch.ino', 'StrictController.h', 'MirrorController.h', 'diagram.json', 'libraries.txt'];
    if (!names.includes(String(req.params.name))) { res.sendStatus(404); return; }
    res.json({ name: req.params.name, content: await readFile(fileURLToPath(new URL(`../../../Embedded/${req.params.name}`, import.meta.url)), 'utf8') });
  });
  router.get("/devices", async (_req, res) => {
    const devices = (
      await pool.query(
        `SELECT d.id,d.name,d.intersection_id,d.enabled,d.boot_id,d.last_seen,d.reported,d.controller_mode,
          CASE WHEN l.id IS NULL THEN NULL ELSE json_build_object('id',l.id,'runId',l.run_id,'source',l.source,'groups',l.groups) END AS simulation_link,
          i.name AS intersection_name,coalesce(history.commands,'[]'::json) AS commands,last.red_axis AS last_red_axis
         FROM embedded_devices d JOIN intersections i ON i.id=d.intersection_id
         LEFT JOIN embedded_simulation_links l ON l.device_id=d.id
         LEFT JOIN LATERAL (
           SELECT json_agg(c ORDER BY c.id) AS commands FROM (
             SELECT id,red_axis,red_seconds,status,created_at,started_at,completed_at
             FROM embedded_commands WHERE device_id=d.id ORDER BY id DESC LIMIT 20
           ) c
         ) history ON true
         LEFT JOIN LATERAL (
           SELECT red_axis FROM embedded_commands WHERE device_id=d.id AND status<>'aborted' ORDER BY id DESC LIMIT 1
         ) last ON true ORDER BY d.created_at`,
      )
    ).rows;
    for (const device of devices) {
      device.online = Boolean(
        device.enabled &&
        device.last_seen &&
        Date.now() - new Date(device.last_seen).getTime() < 10000,
      );
      device.nextRedAxis =
        device.last_red_axis === "north_south" ? "east_west" : "north_south";
      delete device.last_red_axis;
    }
    res.json({ devices, simulation: true, serverTime: new Date(), tunnel: activeTunnel });
  });
  router.post("/devices", async (req, res) => {
    const { intersectionId, name, controllerMode = "queue" } = req.body ?? {};
    if (
      !uuid.test(intersectionId || "") ||
      typeof name !== "string" ||
      !name.trim() ||
      name.trim().length > 120 ||
      !["queue", "simulation_mirror"].includes(controllerMode)
    ) {
      res
        .status(400)
        .json({ message: "Chọn nút giao và tên thiết bị hợp lệ." });
      return;
    }
    const token = newToken(),
      id = randomUUID();
    const result = await pool.query(
      `WITH created AS (
        INSERT INTO embedded_devices(id,intersection_id,name,token_hash,controller_mode)
        SELECT $1,id,$3,$4,$6 FROM intersections WHERE id=$2 ON CONFLICT(intersection_id) DO NOTHING RETURNING id
       ) INSERT INTO embedded_device_events(device_id,actor_id,action)
       SELECT id,$5,'registered' FROM created RETURNING device_id AS id`,
      [
        id,
        intersectionId,
        name.trim(),
        digest(token),
        res.locals.actor.id,
        controllerMode,
      ],
    );
    if (!result.rows[0]) {
      res
        .status(409)
        .json({ message: "Nút giao không tồn tại hoặc đã có ESP32." });
      return;
    }
    res.status(201).json({
      deviceId: id,
      token,
      controllerMode,
      message:
        "Lưu thông tin này để nhập qua Serial. Token chỉ hiển thị một lần.",
    });
  });
  router.post("/devices/:id/delete", async (req, res) => {
    const id = req.params.id;
    if (!uuid.test(id) || req.body?.deviceId !== id) {
      res.status(400).json({ message: "Kiểm tra lại mã thiết bị cần xóa." });
      return;
    }
    // One atomic delete cascades to commands, device events and the simulation
    // link. The parent intersection and its timing history stay intact.
    const { rows } = await pool.query(
      "DELETE FROM embedded_devices WHERE id=$1 RETURNING id",
      [id],
    );
    if (!rows.length) {
      res.status(404).json({ message: "Thiết bị không còn tồn tại." });
      return;
    }
    forgetMirror(rows[0].id);
    res.json({ deleted: true, deviceId: rows[0].id });
  });
  router.post("/devices/:id/credential", async (req, res) => {
    if (!uuid.test(String(req.params.id))) {
      res.status(400).json({ message: "ID không hợp lệ." });
      return;
    }
    const token = newToken();
    const result = await pool.query(
      `WITH changed AS (UPDATE embedded_devices SET token_hash=$2 WHERE id=$1 RETURNING id)
       INSERT INTO embedded_device_events(device_id,actor_id,action)
       SELECT id,$3,'credential_rotated' FROM changed RETURNING device_id AS id`,
      [req.params.id, digest(token), res.locals.actor.id],
    );
    if (!result.rows[0]) {
      res.status(404).json({ message: "Không tìm thấy thiết bị." });
      return;
    }
    forgetMirror(String(req.params.id));
    await pool.query(
      "DELETE FROM embedded_simulation_links WHERE device_id=$1",
      [req.params.id],
    );
    const device = (
      await pool.query(
        "SELECT controller_mode FROM embedded_devices WHERE id=$1",
        [req.params.id],
      )
    ).rows[0];
    res.json({
      deviceId: req.params.id,
      token,
      controllerMode: device.controller_mode,
    });
  });
  // Only commands never offered to firmware can be safely withdrawn. Offered
  // commands may already be latched on an offline board and must stay immutable.
  for (const operation of ["enabled", "cancel-queued"] as const)
    router.post("/devices/:id/" + operation, async (req, res) => {
      if (
        !uuid.test(String(req.params.id)) ||
        (operation === "enabled" && typeof req.body?.enabled !== "boolean")
      ) {
        res
          .status(400)
          .json({ message: "ID hoặc trạng thái thiết bị không hợp lệ." });
        return;
      }
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const device = (
          await client.query(
            "SELECT id,enabled FROM embedded_devices WHERE id=$1 FOR UPDATE",
            [req.params.id],
          )
        ).rows[0];
        if (!device) {
          await client.query("ROLLBACK");
          res.status(404).json({ message: "Không tìm thấy thiết bị." });
          return;
        }
        const enabled =
          operation === "enabled" ? req.body.enabled : device.enabled;
        if (operation === "enabled")
          await client.query(
            "UPDATE embedded_devices SET enabled=$2 WHERE id=$1",
            [device.id, enabled],
          );
        if (!enabled)
          await client.query(
            "DELETE FROM embedded_simulation_links WHERE device_id=$1",
            [device.id],
          );
        const cancelled =
          operation === "cancel-queued" || !enabled
            ? (
                await client.query(
                  "UPDATE embedded_commands SET status='aborted',completed_at=now() WHERE device_id=$1 AND status='queued' RETURNING id",
                  [device.id],
                )
              ).rows.map((row) => row.id)
            : [];
        await client.query(
          "INSERT INTO embedded_device_events(device_id,actor_id,action,details) VALUES($1,$2,$3,$4)",
          [
            device.id,
            res.locals.actor.id,
            operation === "enabled"
              ? enabled
                ? "enabled"
                : "disabled"
              : "queue_cancelled",
            JSON.stringify({ cancelled }),
          ],
        );
        await client.query("COMMIT");
        if (!enabled) forgetMirror(device.id);
        res.json({ deviceId: device.id, enabled, cancelled });
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    });
  router.get("/devices/:id/history", async (req, res) => {
    if (!uuid.test(String(req.params.id))) {
      res.status(400).json({ message: "ID không hợp lệ." });
      return;
    }
    const events = (
      await pool.query(
        "SELECT e.id,e.action,e.details,e.created_at,u.name AS actor_name FROM embedded_device_events e LEFT JOIN users u ON u.id=e.actor_id WHERE device_id=$1 ORDER BY e.id DESC LIMIT 50",
        [req.params.id],
      )
    ).rows;
    res.json({ events });
  });
  router.post("/devices/:id/queue", async (req, res) => {
    const { redAxis, redSeconds, requestId } = req.body ?? {};
    if (
      !uuid.test(String(req.params.id)) ||
      !uuid.test(requestId || "") ||
      !["north_south", "east_west"].includes(redAxis) ||
      !Number.isInteger(redSeconds) ||
      redSeconds < 10 ||
      redSeconds > 180
    ) {
      res.status(400).json({
        message:
          "Thời gian giữ phải là số nguyên 10–180 giây; hướng đỏ và requestId phải hợp lệ.",
      });
      return;
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const device = (
        await client.query(
          "SELECT id FROM embedded_devices WHERE id=$1 AND enabled=true AND controller_mode='queue' FOR UPDATE",
          [req.params.id],
        )
      ).rows[0];
      if (!device) {
        await client.query("ROLLBACK");
        res.status(404).json({ message: "Không tìm thấy thiết bị." });
        return;
      }
      const existing = (
        await client.query(
          "SELECT * FROM embedded_commands WHERE request_id=$1",
          [requestId],
        )
      ).rows[0];
      if (existing) {
        await client.query("ROLLBACK");
        if (
          existing.device_id !== device.id ||
          existing.red_axis !== redAxis ||
          existing.red_seconds !== redSeconds
        ) {
          res.status(409).json({ message: "requestId đã dùng cho lệnh khác." });
          return;
        }
        if (existing.status === "aborted") {
          res.status(409).json({ message: "Lệnh đã hủy; dùng requestId mới." });
          return;
        }
        res.json({ command: command(existing), duplicate: true });
        return;
      }
      if ((await client.query("SELECT 1 FROM embedded_simulation_links WHERE device_id=$1", [device.id])).rowCount) {
        await client.query("ROLLBACK");
        res.status(409).json({ message: "Ngắt phát trực tiếp từ mô phỏng trước khi gửi lệnh thủ công." });
        return;
      }
      const last = (
        await client.query(
          "SELECT red_axis FROM embedded_commands WHERE device_id=$1 AND status<>'aborted' ORDER BY id DESC LIMIT 1",
          [device.id],
        )
      ).rows[0];
      if (last?.red_axis === redAxis) {
        await client.query("ROLLBACK");
        res
          .status(409)
          .json({ message: "Lệnh kế tiếp phải đổi sang hướng đỏ đối diện." });
        return;
      }
      const count = (
        await client.query(
          "SELECT count(*)::int AS count FROM embedded_commands WHERE device_id=$1 AND status IN ('queued','offered')",
          [device.id],
        )
      ).rows[0].count;
      if (count >= 8) {
        await client.query("ROLLBACK");
        res
          .status(409)
          .json({ message: "Hàng đợi đã có 8 lệnh. Chờ ESP32 thực hiện." });
        return;
      }
      const created = (
        await client.query(
          "INSERT INTO embedded_commands(device_id,red_axis,red_seconds,request_id,actor_id) VALUES($1,$2,$3,$4,$5) RETURNING *",
          [device.id, redAxis, redSeconds, requestId, res.locals.actor.id],
        )
      ).rows[0];
      await client.query("COMMIT");
      res.status(201).json({ command: command(created) });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  });
  return router;
}
