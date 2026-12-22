const { createServer } = require("node:http");
const { randomBytes, timingSafeEqual } = require("node:crypto");
const { SimulationRuntime, LIMIT } = require("./runtime.cjs");
function companion(options = {}) {
  const runtime = options.runtime || new SimulationRuntime({ limit: 2 }),
    token = options.token || randomBytes(32).toString("hex");
  const origins = new Set(
    options.origins ||
      (
        process.env.SIMULATION_WEB_ORIGINS ||
        "http://localhost:5173,http://127.0.0.1:5173"
      )
        .split(",")
        .map((s) => new URL(s.trim()).origin),
  );
  let uploading = false;
  const server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const origin = req.headers.origin;
    if (origin && !origins.has(origin)) {
      res
        .writeHead(403)
        .end(
          JSON.stringify({ message: "Nguồn trình duyệt chưa được cho phép." }),
        );
      return;
    }
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Authorization,Content-Type",
      );
      res.setHeader("Access-Control-Allow-Methods", "POST,OPTIONS");
      res.setHeader("Access-Control-Allow-Private-Network", "true");
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }
    const auth = Buffer.from(req.headers.authorization || ""),
      expected = Buffer.from("Bearer " + token);
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
      res
        .writeHead(401)
        .end(
          JSON.stringify({ message: "Nhập mã kết nối của companion cục bộ." }),
        );
      return;
    }
    const match = req.url?.match(
      /^\/simulation\/(health|create|advance|reset|release|release-client|heartbeat|export)$/,
    );
    if (req.method !== "POST" || !match) {
      res
        .writeHead(404)
        .end(JSON.stringify({ message: "Không tìm thấy chức năng." }));
      return;
    }
    const isUpload = match[1] === "create",
      limit = isUpload ? LIMIT : 2048;
    if (
      req.headers["content-encoding"] &&
      req.headers["content-encoding"] !== "identity"
    ) {
      res
        .writeHead(415)
        .end(JSON.stringify({ message: "Gửi JSON không nén." }));
      return;
    }
    if (Number(req.headers["content-length"]) > limit) {
      res
        .writeHead(413)
        .end(JSON.stringify({ message: "Tệp vượt quá giới hạn." }));
      return;
    }
    if (isUpload && uploading) {
      res.setHeader("Retry-After", "5");
      res
        .writeHead(429)
        .end(JSON.stringify({ message: "Companion đang nạp tệp khác." }));
      return;
    }
    if (isUpload) uploading = true;
    try {
      const buffers = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > limit) {
          res
            .writeHead(413)
            .end(JSON.stringify({ message: "Tệp vượt quá giới hạn." }));
          return;
        }
        buffers.push(chunk);
      }
      const data = JSON.parse(Buffer.concat(buffers).toString() || "{}");
      res.end(
        JSON.stringify(await runtime.call("local-browser", match[1], data)),
      );
    } catch (error) {
      if (!res.headersSent)
        res
          .writeHead(error.status || 400)
          .end(JSON.stringify({ message: error.message }));
    } finally {
      if (isUpload) uploading = false;
    }
  });
  server.requestTimeout = 180000;
  server.headersTimeout = 15000;
  server.on("close", () => void runtime.close());
  return { server, runtime, token };
}
if (require.main === module) {
  const app = companion();
  app.server.listen(
    Number(process.env.SIMULATION_PORT || 8766),
    "127.0.0.1",
    () => {
      console.log(
        "Local simulation companion: http://127.0.0.1:" +
          app.server.address().port,
      );
      console.log(
        "Connection code (paste in the simulation panel): " + app.token,
      );
    },
  );
  const stop = () => {
    app.server.closeAllConnections();
    app.server.close();
    void app.runtime.close().then(() => process.exit());
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
module.exports = { companion };
