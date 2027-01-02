const {
  app,
  BrowserWindow,
  ipcMain,
  protocol,
  session,
  net,
  Menu,
  dialog,
  shell,
  screen,
} = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const { writeFile } = require("node:fs/promises");
const { validateRequest, assetPath } = require("./policy.cjs");
const { videoMedia } = require("./video-media.cjs");
const { cameraMedia } = require("./camera-media.cjs");
const { SimulationRuntime } = require(
  app.isPackaged
    ? path.join(process.resourcesPath, "simulation/runtime/runtime.cjs")
    : "../../Simulation/runtime/runtime.cjs",
);
let simulations;
let simulationCleanup = Promise.resolve(),
  simulationClosed = false,
  quitting = false;
protocol.registerSchemesAsPrivileged([
  {
    scheme: "traffic",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
]);
let window;
const trusted = (event) => {
  if (!window || event.sender !== window.webContents)
    throw new Error("Untrusted request");
  const frame = event.senderFrame;
  if (
    frame !== window.webContents.mainFrame ||
    !frame?.url.startsWith("traffic://app/")
  )
    throw new Error("Untrusted request");
  return { sender: event.sender, frame };
};
app.whenReady().then(() => {
  simulations = new SimulationRuntime(
    app.isPackaged
      ? { directory: path.join(process.resourcesPath, "simulation") }
      : {},
  );
  const releaseRenderer = () => {
    const runtime = simulations;
    simulationCleanup = simulationCleanup.then(() =>
      runtime.releaseOwner("desktop-window"),
    );
    return simulationCleanup;
  };
  ipcMain.handle("traffic:simulation", async (event, operation, body) => {
    const { sender, frame } = trusted(event);
    await simulationCleanup;
    // Capture the IPC frame before awaiting: Electron invalidates senderFrame
    // when its renderer navigates. Never let old queued creates enter a new page.
    if (
      !window ||
      sender.isDestroyed() ||
      window.webContents !== sender ||
      sender.mainFrame !== frame
    ) {
      if (["release", "release-client"].includes(operation))
        return { released: true };
      throw new Error("Simulation renderer has closed.");
    }
    return simulations.call("desktop-window", operation, body);
  });
  const apiSession = session.fromPartition("persist:smart-traffic-api");
  const probeSession = session.fromPartition("smart-traffic-health-probe");
  ipcMain.handle("traffic:probe-backend", async (event, base) => {
    trusted(event);
    const { url } = validateRequest(base, '/api/health');
    const response = await probeSession.fetch(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000) });
    return { status: response.status, data: await response.json().catch(() => ({})) };
  });
  let lastExport;
  ipcMain.handle('traffic:save-file', async (event, name, data) => {
    trusted(event);
    if (!['traffic-classification.png','traffic-demo.json','traffic-simulation.json','traffic-comparison.json','sketch.ino','StrictController.h','MirrorController.h','diagram.json','libraries.txt'].includes(name) || typeof data !== 'string' || data.length > 12 * 1024 * 1024 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) throw new Error('Dữ liệu xuất không hợp lệ hoặc quá lớn.');
    const result = await dialog.showSaveDialog(window, { title: 'Lưu tệp Smart Traffic', defaultPath: path.join(app.getPath('downloads'), name), filters: [{ name: name.endsWith('.png') ? 'Ảnh PNG' : 'Cấu hình / kết quả JSON', extensions: [path.extname(name).slice(1)] }] });
    if (result.canceled || !result.filePath) return { saved: false };
    await writeFile(result.filePath, Buffer.from(data, 'base64'));
    lastExport = result.filePath;
    return { saved: true, path: result.filePath };
  });
  ipcMain.handle('traffic:reveal-export', event => { trusted(event); if (lastExport) shell.showItemInFolder(lastExport); });
  let backendOrigin;
  const videos = videoMedia(apiSession, () => backendOrigin);
  const media = cameraMedia(apiSession, () => backendOrigin);
  ipcMain.handle("traffic:request", async (event, base, route, body) => {
    trusted(event);
    const { url, payload, timeout } = validateRequest(base, route, body);
    const nextOrigin = new URL(url).origin;
    if (nextOrigin !== backendOrigin) {
      media.cancelAll();
      videos.cancelAll();
      await releaseRenderer();
      backendOrigin = nextOrigin;
    }
    const response = await apiSession.fetch(url, {
      method: payload === undefined ? "GET" : "POST",
      credentials: "include",
      redirect: "error",
      headers:
        payload === undefined ? {} : { "Content-Type": "application/json" },
      ...(payload === undefined ? {} : { body: payload }),
      signal: AbortSignal.timeout(timeout),
    });
    const data =
      response.status === 204
        ? {}
        : await response.json().catch(() => ({
            message: "Máy chủ trả về phản hồi không hợp lệ.",
          }));
    return { status: response.status, data };
  });
  ipcMain.handle("traffic:clear-session", async (event) => {
    trusted(event);
    media.cancelAll();
    videos.cancelAll();
    backendOrigin = undefined;
    await releaseRenderer();
    await apiSession.clearStorageData({ storages: ["cookies"] });
  });
  ipcMain.handle("traffic:stop-camera", (event) => {
    trusted(event);
    media.cancelAll();
  });
  const root = path.resolve(__dirname, "../ui");
  protocol.handle("traffic", async (request) => {
    try {
      const url = new URL(request.url);
      if (url.host !== "app") return new Response("", { status: 403 });
      if (url.pathname.startsWith("/api/demo/videos/"))
        return videos.handle(request);
      if (url.pathname.startsWith("/api/cameras/"))
        return media.handle(request);
      let file = assetPath(root, url.pathname);
      if (url.pathname === "/" || !path.extname(file))
        file = path.join(root, "index.html");
      if (!existsSync(file)) return new Response("", { status: 404 });
      const response = await net.fetch(pathToFileURL(file).toString());
      const headers = new Headers(response.headers);
      headers.set(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-src 'none'",
      );
      return new Response(response.body, { status: response.status, headers });
    } catch {
      return new Response("", { status: 400 });
    }
  });
  const createWindow = () => {
    if (simulationClosed) {
      simulations = new SimulationRuntime(
        app.isPackaged
          ? { directory: path.join(process.resourcesPath, "simulation") }
          : {},
      );
      simulationClosed = false;
    }
    const testing = app.commandLine.hasSwitch("smoke-test");
    const geometryFile = path.join(app.getPath('userData'), 'window-geometry.json');
    let geometry = {};
    if (!testing) {
      try {
        const saved = JSON.parse(readFileSync(geometryFile, 'utf8'));
        if (Number.isFinite(saved.width) && Number.isFinite(saved.height)) {
          const area = screen.getDisplayMatching({ x: saved.x || 0, y: saved.y || 0, width: saved.width, height: saved.height }).workArea;
          geometry = { width: Math.max(360, Math.min(saved.width, area.width)), height: Math.max(640, Math.min(saved.height, area.height)), x: Math.max(area.x, Math.min(saved.x || area.x, area.x + area.width - Math.max(360, Math.min(saved.width, area.width)))), y: Math.max(area.y, Math.min(saved.y || area.y, area.y + area.height - Math.max(640, Math.min(saved.height, area.height)))) };
          geometry.maximized = saved.maximized === true;
        }
      } catch { /* First launch uses the default window. */ }
    }
    const { maximized, ...bounds } = geometry;
    window = new BrowserWindow({
      show: !testing,
      width: 1360,
      height: 900,
      minWidth: 360,
      minHeight: 640,
      backgroundColor: "#f9faf6",
      title: "Smart Traffic",
      ...bounds,
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        offscreen: testing,
        backgroundThrottling: !testing,
      },
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event, url) => {
      if (!url.startsWith("traffic://app/")) event.preventDefault();
    });
    window.webContents.session.setPermissionRequestHandler(
      (_contents, _permission, callback) => callback(false),
    );
    const pauseMedia = () => {
      media.cancelAll();
      videos.cancelAll();
      if (!window.webContents.isDestroyed())
        window.webContents.send("traffic:pause-ai");
    };
    window.on("minimize", pauseMedia);
    window.on("hide", pauseMedia);
    window.webContents.on(
      "did-start-navigation",
      (_event, _url, isInPlace, isMainFrame) => {
        if (isMainFrame && !isInPlace) {
          media.cancelAll();
          videos.cancelAll();
          void releaseRenderer();
        }
      },
    );
    window.webContents.on("render-process-gone", () => {
      void releaseRenderer();
    });
    if (maximized) window.maximize();
    window.on('close', () => {
      if (!testing) try { writeFileSync(geometryFile, JSON.stringify({ ...window.getNormalBounds(), maximized: window.isMaximized() })); } catch { /* Appearance state must not block closing. */ }
    });
    window.loadURL("traffic://app/");
    window.on("closed", () => {
      media.cancelAll();
      videos.cancelAll();
      simulationClosed = true;
      simulationCleanup = simulations.close();
      window = null;
    });
  };
  // Match the web workspaces. Renderer navigation owns role checks, history,
  // and Alt+number shortcuts so menu accelerators cannot select another page.
  const workspaceMenu = [
    ['Tổng quan', 'overview'], ['Giám sát tín hiệu', 'monitor'],
    ['Nút giao & chu kỳ', 'intersections'], ['Bộ điều khiển ESP32', 'devices'],
    ['Tài khoản & truy cập', 'administration'], ['Mô phỏng giao thông', 'simulation'],
    ['Phân tích video', 'ai'], ['Cài đặt', 'settings'],
  ].map(([label, route]) => ({ label, click: () => {
    if (window) void window.webContents.executeJavaScript(`document.querySelector('[data-route="${route}"]')?.click()`);
  } }));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Smart Traffic', submenu: [{ role: 'quit', label: 'Thoát' }] },
    { label: 'Chỉnh sửa', submenu: [{ role: 'undo', label: 'Hoàn tác' }, { role: 'redo', label: 'Làm lại' }, { type: 'separator' }, { role: 'cut', label: 'Cắt' }, { role: 'copy', label: 'Sao chép' }, { role: 'paste', label: 'Dán' }, { role: 'selectAll', label: 'Chọn tất cả' }] },
    { label: 'Hiển thị', submenu: [{ role: 'reload', label: 'Tải lại' }, { type: 'separator' }, { role: 'zoomIn', label: 'Phóng to' }, { role: 'zoomOut', label: 'Thu nhỏ' }, { role: 'resetZoom', label: 'Kích thước thực' }, { type: 'separator' }, { role: 'togglefullscreen', label: 'Toàn màn hình' }] },
    { label: 'Không gian làm việc', submenu: workspaceMenu },
  ]));
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
app.on("before-quit", (event) => {
  if (quitting) return;
  event.preventDefault();
  quitting = true;
  void Promise.all([simulationCleanup, simulations?.close()]).finally(() =>
    app.quit(),
  );
});
