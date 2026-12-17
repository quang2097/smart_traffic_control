import { confirmAction as confirmSimulationAction } from "./dialogs";
import { exportFile } from "./export-file";
import {
  androidClient,
  request,
  onBackendChange,
} from "./connection";
import "./simulation.css";
import { mountSimulationFleet, fleetApi } from "./simulation-fleet";
import { displayMapPixels } from "./simulation-map";
type Frame = {
  cameraQueueAgeRule?: string;
  cameras?: {
    signalId: number;
    group: number;
    queueCode: number;
    queueAge: number;
    queueStartedAt: number | null;
  }[];
  group_count: number;
  removed_open_junction_vehicles: number;
  time: number;
  done: boolean;
  active: number;
  completed: number;
  requested: number;
  inserted: number;
  width: number;
  height: number;
  scale: number;
  observation: number[];
  vehicles: number[][];
  signals: number[][];
  nodes: number[][];
};
type Run = {
  id: string;
  controller: string;
  policy: string | null;
  settings: Record<string, unknown>;
  state: Frame;
  playing?: boolean;
  persistent?: boolean;
};
let dispose: () => void | Promise<unknown> = () => {};
export function stopSimulation() {
  const previous = dispose;
  dispose = () => {};
  return Promise.resolve(previous());
}
onBackendChange(stopSimulation);
const encode = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error("Không đọc được tệp."));
    reader.readAsDataURL(file);
  });
export function mountSimulation(host: HTMLElement, role: "admin" | "user") {
  stopSimulation();
  const desktop = Boolean(window.desktopTraffic?.simulation),
    local = !androidClient;
  const options = [
    ["duration", "Thời lượng (giây)", 600, 10, 7200],
    ["seed", "Seed", 42, 0, 4294967295],
    ["scale", "Mét / pixel", 1, 0.01, 100],
    ["maxVehicles", "Giới hạn xe", 300, 1, 1000],
    ["decisionInterval", "Khoảng quyết định (giây)", 5, 0.1, 60],
    ["cameraRange", "Tầm camera (m)", 80, 1, 2000],
    ["shortLimit", "Ngưỡng ngắn (m)", 20, 0, 2000],
    ["moderateLimit", "Ngưỡng vừa (m)", 60, 1, 2000],
    ["maxRed", "Đỏ tối đa · 0 để tắt (giây)", 60, 0, 3600],
    ["tg", "Tg trước chuyển pha (giây)", 0, 0, 120],
    ["speedFactor", "Hệ số tốc độ xe", 1, 0.1, 5],
    ["roadSpeedLimit", "Giới hạn tốc độ · 0 mặc định (m/s)", 0, 0, 50],
    ["openJunctionTimeout", "Thời gian xóa xe kẹt (giây)", 3, 1, 3600],
    ["tr", "Tr · đỏ toàn phần (giây)", 20, 0.1, 120],
    ["yellow", "Vàng (giây)", 3, 0.1, 30],
    ["minGreen", "Xanh tối thiểu (giây)", 5, 0, 120],
    ["minRate", "Sinh xe tối thiểu / giây", 0.02, 0.001, 10],
    ["maxRate", "Sinh xe tối đa / giây", 1.5, 0.001, 10],
  ] as const;
  host.innerHTML = `<div class="sim-heading"><div><span class="ai-kicker">THỬ NGHIỆM · MÔ PHỎNG</span><h3>Mô phỏng từ bản đồ</h3><p>${local ? "Tính toán trên máy tính này" : "Tính toán trên máy chủ đã kết nối"}.</p></div><span class="role">${desktop ? "Desktop · Cục bộ" : local ? "Trình duyệt · Companion cục bộ" : "Android · Máy chủ"}</span></div><p class="simulation-note">Mô phỏng Native. Quản trị viên có thể liên kết demo với ESP32 đã đăng ký. Chọn đúng bộ PNG, .nodes và .signals đã lưu; màn hình này không chỉnh sửa bản đồ.</p>${local && !desktop ? '<details class="sim-companion"><summary>Kết nối runtime trên máy tính</summary><p>Trong thư mục Simulation, chạy <code>npm start</code>, rồi nhập mã kết nối in trong terminal. Trang web từ máy chủ khác cần được thêm vào SIMULATION_WEB_ORIGINS của companion.</p><label>Mã kết nối cục bộ<input id="sim-token" type="password" autocomplete="off"></label><button type="button" id="sim-check">Kiểm tra companion</button><p id="sim-connection" role="status"></p></details>' : ""}${role !== "admin" ? "<p>Bạn cần tài khoản quản trị viên để nạp policy và sử dụng không gian mô phỏng.</p>" : ""}<form id="sim-form"><div class="sim-files"><label>Bản đồ PNG<input id="sim-map" type="file" accept=".png,image/png" required></label><label>Mạng nút .nodes<input id="sim-nodes" type="file" accept=".nodes" required></label><label>Tín hiệu .signals<input id="sim-signals" type="file" accept=".signals" required></label><label>Bộ điều khiển<select id="sim-controller"><option value="saved">Thời gian đèn đã lưu trong .signals</option><option value="policy">Chính sách điều khiển bản đồ tương thích</option></select></label><label>Policy .pt / .pth / .onnx<input id="sim-policy" type="file" accept=".pt,.pth,.onnx" disabled></label><label>Metadata (tùy chọn)<input id="sim-metadata" type="file" accept=".json,application/json" disabled></label></div><p class="muted">Chỉ nạp checkpoint đáng tin cậy. traffic_policy.pt / traffic_policy.onnx từ notebook mới được nhận dạng tự động. Hợp đồng nhúng và metadata phải khớp; metadata cũ chỉ có chuẩn hóa là thông tin tham khảo. PPO .zip trong Train dùng hợp đồng khác.</p><details><summary>Thông số nâng cao & tương thích mô hình</summary><p class="muted">Chế độ thời gian đã lưu giữ nguyên kế hoạch trong .signals. Policy hỗ trợ 2–64 nhóm, hàng chờ theo camera, lịch sử xanh và quyết định sau Tr. Model mới tự khôi phục thông số điều khiển đã nhúng; model cũ cần cấu hình giống lúc huấn luyện.</p><div class="sim-settings">${options.map(([key, label, value, min, max]) => `<label>${label}<input type="number" name="${key}" value="${value}" min="${min}" max="${max}" step="${["seed", "maxVehicles"].includes(key) ? "1" : "any"}" required></label>`).join("")}<label>Nhóm đèn theo ID (tùy chọn)<input name="groups" placeholder="0,0,1,1" pattern="[0-9]+(,[0-9]+)*"><span class="muted">Nhóm 0–63. Bỏ trống: dùng nhóm trong .signals hoặc hướng OUT.</span></label><label>Thứ tự nhóm<select name="groupOrder"><option value="free">Tự do</option><option value="fixed">Cố định</option></select></label><label class="check"><input type="checkbox" name="removeStoppedOpenJunctions"> Xóa xe dừng kẹt trong nút giao mở</label></div></details><button class="primary" id="sim-load" type="submit" ${role !== "admin" ? "disabled" : ""}>Nạp mô phỏng · bắt đầu ở trạng thái tạm dừng</button></form><p id="sim-status" role="status" aria-live="polite">Chọn bộ tệp mô phỏng để bắt đầu.</p><div class="sim-toolbar"><button type="button" id="sim-play" disabled>Phát</button><button type="button" id="sim-step" disabled>Tiến 1 giây</button><button type="button" id="sim-reset" disabled>Đặt lại cùng seed</button><button type="button" id="sim-release" disabled>Đóng mô phỏng</button><label>Tốc độ<select id="sim-speed"><option value="1">1×</option><option value="2">2×</option><option value="5">5×</option><option value="10">10×</option></select></label><button type="button" id="sim-export" disabled>Xuất kết quả JSON</button></div><div class="sim-viewport"><canvas id="sim-canvas" width="1000" height="650" aria-label="Bản đồ, nút, phương tiện và tín hiệu từ engine mô phỏng"></canvas><p id="sim-empty">Bản đồ và phương tiện sẽ hiển thị tại đây.</p></div><div class="sim-toolbar"><button type="button" id="sim-zoom-in" aria-label="Phóng to bản đồ">+</button><button type="button" id="sim-zoom-out" aria-label="Thu nhỏ bản đồ">−</button><button type="button" id="sim-fit">Vừa khung</button><label class="check"><input id="sim-show-nodes" type="checkbox" checked> Hiện nút</label><span class="muted">Kéo để di chuyển bản đồ · đỏ / vàng / xanh là trạng thái mô phỏng.</span></div><div id="sim-metrics" class="sim-metrics"></div><div id="sim-groups" class="sim-groups"></div>`;
  const setup = document.createElement('details'); setup.id = 'sim-setup'; setup.className = 'surface-card'; setup.open = true;
  setup.innerHTML = '<summary id="sim-scenario-summary">Chuẩn bị kịch bản mô phỏng</summary>';
  host.querySelector('#sim-form')!.before(setup);
  const companion = host.querySelector('.sim-companion'); if (companion) setup.append(companion);
  setup.append(host.querySelector('#sim-form')!);
  host.querySelector('#sim-form')!.insertAdjacentHTML('afterbegin', '<ol class="readiness-steps"><li>1 · Tệp kịch bản</li><li>2 · Bộ điều khiển</li><li>3 · Kiểm tra & mở bản đồ</li></ol><p id="sim-file-summary" class="field-help" role="status">Cần bản đồ PNG, mạng nút .nodes và tín hiệu .signals.</p>');
  const viewer = document.createElement('section'); viewer.className = 'sim-viewer'; viewer.setAttribute('aria-label', 'Bản đồ và điều khiển');
  host.querySelector('.sim-toolbar')!.before(viewer);
  for (const node of [...host.querySelectorAll('.sim-toolbar,.sim-viewport,#sim-metrics')]) viewer.append(node);
  viewer.querySelector('.sim-toolbar')!.insertAdjacentHTML('beforeend', '<button type="button" id="sim-interact" aria-pressed="false">Tương tác bản đồ</button><button type="button" id="sim-expand" aria-pressed="false">Mở rộng bản đồ</button>');
  const groupsDetails = document.createElement('details'); groupsDetails.className = 'sim-group-details'; groupsDetails.innerHTML = '<summary>Chi tiết các nhóm tín hiệu</summary>'; host.querySelector('#sim-groups')!.before(groupsDetails); groupsDetails.append(host.querySelector('#sim-groups')!);
  const settings = host.querySelector<HTMLElement>('.sim-settings')!;
  settings.insertAdjacentHTML('beforebegin', '<p class="muted">Viền xanh đánh dấu thông số engine trả về sau khi nạp. Đặt lại từng nhóm khi cần thử cấu hình khác.</p>');
  for (const [title, keys] of [
    ['Kịch bản & sinh xe', ['duration','seed','scale','maxVehicles','minRate','maxRate']],
    ['Tín hiệu & thời gian', ['decisionInterval','maxRed','tg','tr','yellow','minGreen']],
    ['Camera & di chuyển', ['cameraRange','shortLimit','moderateLimit','speedFactor','roadSpeedLimit','openJunctionTimeout']],
  ] as const) {
    const group = document.createElement('fieldset'); group.innerHTML = `<legend>${title}</legend>`;
    for (const key of keys) group.append(settings.querySelector(`[name="${key}"]`)!.closest('label')!);
    const reset = document.createElement('button'); reset.type = 'button'; reset.textContent = 'Đặt lại nhóm thông số';
    reset.onclick = () => { for (const key of keys) { const field = group.querySelector<HTMLInputElement>(`[name="${key}"]`)!; field.value = String(options.find(option => option[0] === key)![2]); delete field.dataset.restored; } };
    group.append(reset); settings.append(group);
  }
  const el = <T extends HTMLElement = HTMLElement>(id: string) =>
    host.querySelector<T>("#" + id)!;
  host
    .querySelector("#sim-form")!
    .insertAdjacentHTML(
      "beforebegin",
      '<label>Tính toán mô phỏng<select id="sim-compute"><option value="local">Máy tính này · xử lý cục bộ</option><option value="server">Máy chủ · xử lý từ xa</option></select></label>',
    );
  let filesValid = false, setupBusy = false;
  const fileSummary = () => {
    const required = ['sim-map','sim-nodes','sim-signals', ...(el<HTMLSelectElement>('sim-controller').value === 'policy' ? ['sim-policy'] : [])];
    const labels: Record<string,string> = { 'sim-map': 'Bản đồ PNG (12 MB)', 'sim-nodes': 'Mạng nút (2 MB)', 'sim-signals': 'Tín hiệu (1 MB)', 'sim-policy': 'Chính sách (100 MB)' };
    const limits: Record<string,number> = {'sim-map':12*1024*1024,'sim-nodes':2*1024*1024,'sim-signals':1024*1024,'sim-policy':100*1024*1024};
    filesValid = required.every(id => { const file=el<HTMLInputElement>(id).files?.[0]; return file && file.size>0 && file.size<=limits[id]; });
    el<HTMLButtonElement>('sim-load').disabled = setupBusy || role !== 'admin' || !filesValid;
    el('sim-file-summary').textContent = required.map(id => { const file = el<HTMLInputElement>(id).files?.[0]; return file ? `${file.size > 0 && file.size <= limits[id] ? '✓' : 'Cần thay tệp'} ${file.name} · ${(file.size / 1024).toFixed(1)} KB` : `Còn thiếu: ${labels[id]}`; }).join(' · ');
    const stems = ['sim-map','sim-nodes','sim-signals'].map(id => el<HTMLInputElement>(id).files?.[0]?.name.replace(/(?:\.nodes)?\.signals$|\.nodes$|\.png$/i,''));
    if (stems.every(Boolean) && new Set(stems).size>1) el('sim-file-summary').textContent += ' · Tên tệp khác nhau: hãy kiểm tra cùng kịch bản. Nội dung được engine xác minh khi mở.';
  };
  for (const field of host.querySelectorAll<HTMLInputElement>('.sim-files input')) field.addEventListener('change', fileSummary);
  el('sim-interact').onclick = () => { const active = viewer.classList.toggle('is-interacting'); el('sim-interact').setAttribute('aria-pressed', String(active)); el('sim-interact').textContent = active ? 'Xong tương tác · cuộn trang' : 'Tương tác bản đồ'; };
  el('sim-expand').onclick = () => { const expanded = viewer.classList.toggle('is-expanded'); el('sim-expand').setAttribute('aria-pressed', String(expanded)); el('sim-expand').textContent = expanded ? 'Thu gọn bản đồ' : 'Mở rộng bản đồ'; };
  fileSummary();
  let serverMode = androidClient;
  el<HTMLSelectElement>("sim-compute").value = serverMode ? "server" : "local";
  if (androidClient)
    el<HTMLSelectElement>("sim-compute").options[0].disabled = true;
  function updateComputation() {
    const companion = host.querySelector<HTMLElement>(".sim-companion");
    if (companion) companion.hidden = serverMode;
    host.querySelector(".sim-heading p")!.textContent = serverMode
      ? "Tính toán trên máy chủ đã kết nối. Lần chạy bền vững tiếp tục trên máy chủ khi rời màn hình."
      : "Tính toán trên máy tính này. Lần chạy bền vững tiếp tục trên máy chủ khi rời màn hình.";
    host.querySelector(".sim-heading .role")!.textContent = serverMode
      ? "Máy chủ · tối đa 50 run"
      : desktop
        ? "Desktop · Cục bộ"
        : "Trình duyệt · Companion cục bộ";
  }
  updateComputation();
  const canvas = el<HTMLCanvasElement>("sim-canvas"),
    ctx = canvas.getContext("2d")!;
  el("sim-groups").insertAdjacentHTML(
    "afterend",
    `<section id="sim-camera-measurements" class="sim-cameras" hidden><h4>Hàng chờ liên tục theo camera</h4><p>Đồng hồ chạy khi camera có hàng chờ. Đổi ngắn / vừa / dài giữ nguyên đồng hồ; hết hàng chờ đặt về 0. Mỗi camera đo riêng theo thời gian mô phỏng.</p><div class="sim-camera-table"><table><caption>Trạng thái và thời gian hàng chờ của từng camera</caption><thead><tr><th scope="col">Camera / đèn</th><th scope="col">Nhóm</th><th scope="col">Hàng chờ</th><th scope="col">Liên tục có hàng chờ</th><th scope="col">Bắt đầu lúc</th></tr></thead><tbody id="sim-cameras"></tbody></table></div></section>`,
  );
  canvas.tabIndex = 0;
  canvas.setAttribute("aria-describedby", "sim-keyboard-help");
  canvas.textContent =
    "Bản đồ mô phỏng. Dùng bảng kiểm tra đối tượng bên dưới để đọc trạng thái.";
  host.insertAdjacentHTML(
    "beforeend",
    `<p id="sim-keyboard-help" class="muted">Bàn phím trên bản đồ: phím mũi tên để di chuyển, + / − để thu phóng, Home để vừa khung. Kiểm tra đối tượng bằng các trường bên dưới.</p><details><summary>Kiểm tra nút, đèn và phương tiện bằng văn bản</summary><div class="sim-toolbar"><label>Loại đối tượng<select id="sim-entity-kind"><option value="signals">Tín hiệu</option><option value="nodes">Nút mạng</option><option value="vehicles">Phương tiện</option></select></label><label>Số thứ tự<input id="sim-entity-index" type="number" min="1" value="1" step="1"></label><button type="button" id="sim-entity-prev">Đối tượng trước</button><button type="button" id="sim-entity-next">Đối tượng sau</button></div><p id="sim-entities"></p></details>`,
  );
  let run: Run | undefined,
    disposed = false,
    playing = false,
    busy = false,
    zoom = 1,
    panX = 0,
    panY = 0,
    drag: { x: number; y: number } | undefined,
    image: HTMLCanvasElement | undefined,
    imageUrl = "",
    generation = 0;
  let clock = performance.now();
  let creation: Promise<Run> | undefined;
  const clientId = crypto.randomUUID();
  const report = (message: string, error = false) => {
    if (disposed) return;
    el("sim-status").textContent = message;
    el("sim-status").classList.toggle("traffic-error", error);
  };
  async function call(
    operation: string,
    body: Record<string, unknown> = {},
    keepalive = false,
  ) {
    if (operation === "create") body = { ...body, clientId };
    if (serverMode) return fleetApi("/api/simulation/" + operation, body);
    if (desktop) return window.desktopTraffic!.simulation!(operation, body);
    if (androidClient) {
      const r = await request("/api/simulation/" + operation, body);
      if (r.status < 200 || r.status >= 300)
        throw new Error(r.data?.message || "Không chạy được mô phỏng.");
      return r.data;
    }
    const token = el<HTMLInputElement>("sim-token").value.trim();
    if (!token) throw new Error("Nhập mã kết nối của companion trên máy tính.");
    const r = await fetch("http://127.0.0.1:8766/simulation/" + operation, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
      keepalive,
      signal: AbortSignal.timeout(operation === "create" ? 180000 : 65000),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.message || "Companion không phản hồi.");
    return data;
  }
  const fleet =
    role === "admin"
      ? mountSimulationFleet(host, {
          run: () => run,
          server: () => serverMode,
          playing: () => playing,
          adopt: async (id) => {
            if (busy) throw new Error("Đợi thao tác hiện tại hoàn tất.");
            busy = true;
            try {
              await call("release-client", { clientId });
              serverMode = true;
              el<HTMLSelectElement>("sim-compute").value = "server";
              updateComputation();
              const next = await call("inspect", { id });
              const source = await call("map", { id });
              const bitmap = new Image();
              bitmap.src = "data:image/png;base64," + source.data;
              await bitmap.decode();
              const display = document.createElement("canvas");
              display.width = bitmap.naturalWidth;
              display.height = bitmap.naturalHeight;
              const c = display.getContext("2d")!;
              c.drawImage(bitmap, 0, 0);
              const pixels = c.getImageData(
                0,
                0,
                display.width,
                display.height,
              );
              displayMapPixels(pixels.data);
              c.putImageData(pixels, 0, 0);
              image = display;
              run = next;
              playing = Boolean(next.playing);
              present();
            } finally {
              busy = false;
              controls();
            }
          },
        })
      : { linked: () => false, dispose: async () => {} };
  el<HTMLSelectElement>("sim-compute").onchange = () => {
    serverMode = el<HTMLSelectElement>("sim-compute").value === "server";
    updateComputation();
    report(
      serverMode
        ? "Máy chủ: tối đa 50 run độc lập, dùng chung worker inference."
        : "Tính toán cục bộ.",
    );
  };
  const pause = () => {
    playing = false;
    el("sim-play").textContent = "Phát";
  };
  function unavailable(
    message = "Không có dữ liệu mô phỏng mới. Nạp lại để tiếp tục.",
  ) {
    pause();
    run = undefined;
    image = undefined;
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = "";
    el("sim-empty").hidden = false;
    el("sim-empty").textContent = message;
    el("sim-metrics").replaceChildren();
    el("sim-groups").replaceChildren();
    el("sim-cameras").replaceChildren();
    el("sim-camera-measurements").hidden = true;
    el("sim-entities").replaceChildren();
    draw();
    controls();
  }
  function controls() {
    setupBusy = busy;
    el<HTMLSelectElement>("sim-compute").disabled = busy || Boolean(run);
    if (fleet.linked()) el<HTMLSelectElement>("sim-speed").value = "1";
    el<HTMLSelectElement>("sim-speed").disabled = serverMode || fleet.linked();
    for (const id of ["sim-step", "sim-reset", "sim-release", "sim-export"])
      el<HTMLButtonElement>(id).disabled = !run || busy;
    el<HTMLButtonElement>("sim-play").disabled = !run || run.state.done;
    el<HTMLButtonElement>("sim-load").disabled = busy || role !== "admin" || !filesValid;
    if (local && !desktop)
      el<HTMLInputElement>("sim-token").disabled = busy || Boolean(run);
    host.classList.toggle('sim-has-run', Boolean(run));
    if (!run) setup.open = true;
    if (run?.state.done || fleet.linked() || (serverMode && run?.playing))
      el<HTMLButtonElement>("sim-step").disabled = true;
  }
  function draw() {
    ctx.fillStyle = "#152e28";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (!run || !image) return;
    const s = run.state,
      fit = Math.min(canvas.width / s.width, canvas.height / s.height),
      k = fit * zoom;
    ctx.save();
    ctx.translate(
      (canvas.width - s.width * k) / 2 + panX,
      (canvas.height - s.height * k) / 2 + panY,
    );
    ctx.scale(k, k);
    ctx.drawImage(image, 0, 0, s.width, s.height);
    for (const v of s.vehicles) {
      ctx.save();
      ctx.translate(v[1] / s.scale, v[2] / s.scale);
      ctx.rotate(v[3]);
      ctx.fillStyle =
        ["#6d87ed", "#edb454", "#469bda", "#a477bd", "#e87878"][v[6]] ||
        "#efefef";
      ctx.fillRect(
        -v[4] / s.scale / 2,
        -v[5] / s.scale / 2,
        v[4] / s.scale,
        v[5] / s.scale,
      );
      ctx.strokeStyle = "#142e28";
      ctx.lineWidth = 0.5 / k;
      ctx.strokeRect(
        -v[4] / s.scale / 2,
        -v[5] / s.scale / 2,
        v[4] / s.scale,
        v[5] / s.scale,
      );
      ctx.restore();
    }
    for (const light of s.signals) {
      ctx.strokeStyle = ["#e24f42", "#edbb39", "#3cbe6b"][light[5]];
      ctx.lineWidth = Math.max(2 / k, 0.8 / s.scale);
      ctx.beginPath();
      ctx.moveTo(light[1] / s.scale, light[2] / s.scale);
      ctx.lineTo(light[3] / s.scale, light[4] / s.scale);
      ctx.stroke();
    }
    if (el<HTMLInputElement>("sim-show-nodes").checked)
      s.nodes.forEach((n, i) => {
        ctx.fillStyle = n[2] ? "#86db9b" : n[3] ? "#be9dee" : "#f9e8af";
        ctx.beginPath();
        ctx.arc(n[0] / s.scale, n[1] / s.scale, 3 / k, 0, 2 * Math.PI);
        ctx.fill();
        ctx.font = `${11 / k}px Arial`;
        ctx.fillText(String(i), n[0] / s.scale + 4 / k, n[1] / s.scale - 4 / k);
      });
    ctx.restore();
  }
  function present() {
    if (!run) return;
    const s = run.state;
    el("sim-empty").hidden = true;
    el('sim-scenario-summary').textContent = `${serverMode ? 'Máy chủ' : 'Máy tính này'} · ${run.policy || 'Thời gian đã lưu'} · lần chạy ${run.id.slice(0, 8)}`;
    el("sim-metrics").innerHTML = [
      ["Thời gian", s.time.toFixed(1) + "s"],
      ["Xe đang chạy", s.active],
      ["Chuyến hoàn tất", s.completed],
      ["Yêu cầu sinh xe", s.requested],
      ["Đã đưa vào mạng", s.inserted],
      ["Xe kẹt đã xóa", s.removed_open_junction_vehicles ?? 0],
    ]
      .map(
        ([label, value]) =>
          `<div><span>${label}</span><strong>${value}</strong></div>`,
      )
      .join("");
    el("sim-groups").innerHTML = Array.from(
      { length: s.group_count },
      (_, group) => {
        const v = s.observation.slice(group * 14, group * 14 + 14);
        const phase =
          ({ 0: "Đỏ", 1: "Vàng", 2: "Xanh" } as Record<number, string>)[v[4]] ||
          "Hỗn hợp";
        return `<article><h4>Nhóm ${group + 1} · ${phase}</h4><p>Hàng chờ ${v[1].toFixed(1)}m · ${v[2]} xe · mật độ ${(v[13] * 100).toFixed(1)}%</p><p>Tuổi pha ${v[5].toFixed(1)}s · tuổi đỏ ${v[6].toFixed(1)}s · Tr ${v[7] < 0 ? "—" : v[7].toFixed(1) + "s"}</p><p>Chờ trung bình ${v[12].toFixed(1)}s · tối đa ${v[10].toFixed(1)}s · ${v[8]} mẫu</p></article>`;
      },
    ).join("");
    const cameras = s.cameras ?? [];
    el("sim-camera-measurements").hidden =
      !cameras.length || s.cameraQueueAgeRule !== "continuous_nonempty_v1";
    el("sim-cameras").innerHTML = cameras
      .map(
        (camera) =>
          `<tr><th scope="row">${camera.signalId}</th><td data-label="Nhóm">${camera.group + 1}</td><td data-label="Hàng chờ">${["Không có", "Ngắn", "Vừa", "Dài"][camera.queueCode]}</td><td data-label="Liên tục có hàng chờ">${camera.queueAge.toFixed(1)}s</td><td data-label="Bắt đầu lúc">${camera.queueStartedAt === null ? "—" : camera.queueStartedAt.toFixed(1) + "s"}</td></tr>`,
      )
      .join("");
    inspect();
    draw();
    controls();
  }
  async function advance(seconds: number) {
    if (!run || busy || run.state.done) return;
    busy = true;
    const current = generation;
    controls();
    try {
      const next: Run = await call("advance", { id: run.id, seconds });
      if (disposed || current !== generation) return;
      run = next;
      present();
      if (run.state.done) {
        pause();
        report(
          "Mô phỏng hoàn tất. Có thể xuất kết quả hoặc đặt lại cùng seed.",
        );
      }
    } catch (error) {
      if (disposed || current !== generation) return;
      report((error as Error).message, true);
      unavailable();
      void call("release-client", { clientId }).catch(() => {});
    } finally {
      busy = false;
      if (!disposed) controls();
    }
  }
  async function file(id: string, max: number) {
    const value = el<HTMLInputElement>(id).files?.[0];
    if (!value) throw new Error("Chọn đủ bản đồ, mạng nút và tín hiệu.");
    if (!value.size || value.size > max)
      throw new Error("Tệp " + value.name + " rỗng hoặc vượt quá giới hạn.");
    return { name: value.name, data: await encode(value) };
  }
  el<HTMLSelectElement>("sim-controller").onchange = () => {
    const enabled = el<HTMLSelectElement>("sim-controller").value === "policy";
    el<HTMLInputElement>("sim-policy").disabled = !enabled;
    el<HTMLInputElement>("sim-policy").required = enabled;
    el<HTMLInputElement>("sim-metadata").disabled = !enabled;
    fileSummary();
  };
  el<HTMLFormElement>("sim-form").onsubmit = async (event) => {
    event.preventDefault();
    if (busy) return;
    pause();
    busy = true;
    controls();
    const current = ++generation;
    report("Đang nạp tệp và khởi tạo engine…");
    let pendingUrl = "";
    try {
      const config: Record<string, unknown> = {};
      for (const [key] of options)
        config[key] = Number(
          host.querySelector<HTMLInputElement>(`[name="${key}"]`)!.value,
        );
      config.groupOrder =
        host.querySelector<HTMLSelectElement>("[name=groupOrder]")!.value;
      config.removeStoppedOpenJunctions = host.querySelector<HTMLInputElement>(
        "[name=removeStoppedOpenJunctions]",
      )!.checked;
      config.groups = host
        .querySelector<HTMLInputElement>("[name=groups]")!
        .value.trim();
      const source = el<HTMLInputElement>("sim-map").files![0];
      const [map, nodes, signals] = await Promise.all([
        file("sim-map", 12 * 1024 * 1024),
        file("sim-nodes", 2 * 1024 * 1024),
        file("sim-signals", 1024 * 1024),
      ]);
      const policy =
        el<HTMLSelectElement>("sim-controller").value === "policy"
          ? await file("sim-policy", 100 * 1024 * 1024)
          : undefined;
      const metadata =
        policy && el<HTMLInputElement>("sim-metadata").files?.length
          ? await file("sim-metadata", 70000)
          : undefined;
      const url = URL.createObjectURL(source),
        nextImage = new Image();
      pendingUrl = url;
      nextImage.src = url;
      try {
        await nextImage.decode();
      } catch {
        throw new Error("Không đọc được bản đồ PNG.");
      }
      const display = document.createElement("canvas");
      display.width = nextImage.naturalWidth;
      display.height = nextImage.naturalHeight;
      const context = display.getContext("2d")!;
      context.drawImage(nextImage, 0, 0);
      const pixels = context.getImageData(0, 0, display.width, display.height);
      displayMapPixels(pixels.data);
      context.putImageData(pixels, 0, 0);
      if (disposed || current !== generation) return;
      if (run) {
        await call("release", { id: run.id }).catch(() => {});
        unavailable();
      }
      if (disposed || current !== generation) return;
      creation = call("create", {
        map,
        nodes,
        signals,
        policy,
        metadata,
        settings: config,
      });
      const next: Run = await creation;
      if (disposed || current !== generation) {
        URL.revokeObjectURL(url);
        void call("release", { id: next.id }).catch(() => {});
        return;
      }
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      imageUrl = url;
      image = display;
      run = next;
      setup.open = false;
      for (const [key, value] of Object.entries(next.settings)) {
        const field = host.querySelector<HTMLInputElement | HTMLSelectElement>(
          `[name="${key}"]`,
        );
        if (field) {
          field.dataset.restored = "true";
          if (field instanceof HTMLInputElement && field.type === "checkbox")
            field.checked = Boolean(value);
          else field.value = String(value);
        }
      }
      zoom = 1;
      panX = panY = 0;
      present();
      viewer.scrollIntoView({ block: "start" });
      report(
        `Đã nạp · ${next.policy || "Giữ nguyên kế hoạch .signals"} · đang tạm dừng.`,
      );
    } catch (error) {
      if (disposed || current !== generation) return;
      report((error as Error).message, true);
      if (!run) unavailable();
    } finally {
      creation = undefined;
      if (pendingUrl && pendingUrl !== imageUrl)
        URL.revokeObjectURL(pendingUrl);
      busy = false;
      if (!disposed) controls();
    }
  };
  el("sim-play").onclick = async () => {
    if (serverMode && run) {
      try {
        const next: Run = await call(run.playing ? "pause" : "play", {
          id: run.id,
          persistent: true,
        });
        run = next;
        playing = Boolean(next.playing);
        el("sim-play").textContent = playing ? "Tạm dừng" : "Phát";
        controls();
      } catch (error) {
        report((error as Error).message, true);
      }
      return;
    }
    if (playing) {
      pause();
      return;
    }
    playing = true;
    clock = performance.now();
    el("sim-play").textContent = "Tạm dừng";
  };
  el("sim-step").onclick = () => {
    pause();
    void advance(1);
  };
  el("sim-reset").onclick = async () => {
    if (!run || busy) return;
    if (!await confirmSimulationAction("Đặt lại mô phỏng?", "Thời gian và kết quả hiện tại sẽ bị thay thế. Có thể xuất JSON trước khi đặt lại cùng seed.", "Đặt lại")) return;
    if (disposed || !run || busy) return;
    pause();
    busy = true;
    controls();
    const current = generation;
    try {
      const next = await call("reset", { id: run.id });
      if (disposed || current !== generation) return;
      run = next;
      present();
      report("Đã đặt lại với cùng tệp, cấu hình và seed.");
    } catch (error) {
      if (disposed || current !== generation) return;
      report((error as Error).message, true);
      unavailable();
      void call("release-client", { clientId }).catch(() => {});
    } finally {
      busy = false;
      if (!disposed) controls();
    }
  };
  el("sim-release").onclick = async () => {
    if (!run || busy) return;
    if (!await confirmSimulationAction("Đóng mô phỏng?", "Giải phóng lần chạy và gỡ liên kết thiết bị. Xuất JSON trước nếu cần giữ kết quả.", "Đóng mô phỏng")) return;
    if (disposed || !run || busy) return;
    pause();
    busy = true;
    controls();
    try {
      await call("release", { id: run.id });
      if (disposed) return;
      unavailable("Mô phỏng đã đóng. Chọn tệp để nạp lại.");
      report("Đã đóng mô phỏng và giải phóng runtime.");
    } catch (error) {
      report((error as Error).message, true);
    } finally {
      busy = false;
      controls();
    }
  };
  el("sim-export").onclick = async () => {
    if (!run || busy) return;
    pause();
    busy = true;
    controls();
    try {
      const data = JSON.stringify(
        await call("export", { id: run.id }),
        null,
        2,
      );
      report(await exportFile(new Blob([data], { type: 'application/json' }), 'traffic-simulation.json'));
    } catch (error) {
      report((error as Error).message, true);
    } finally {
      busy = false;
      controls();
    }
  };
  if (local && !desktop)
    el("sim-check").onclick = async () => {
      try {
        const h = await call("health");
        el("sim-connection").textContent = h.available
          ? "Đã kết nối engine cục bộ."
          : "Companion đã chạy; cần npm run build trong Simulation.";
      } catch (error) {
        el("sim-connection").textContent = (error as Error).message;
      }
    };
  el("sim-zoom-in").onclick = () => {
    zoom = Math.min(zoom * 1.3, 16);
    draw();
  };
  el("sim-zoom-out").onclick = () => {
    zoom = Math.max(zoom / 1.3, 0.5);
    draw();
  };
  el("sim-fit").onclick = () => {
    zoom = 1;
    panX = panY = 0;
    draw();
  };
  el("sim-show-nodes").onchange = draw;
  const touches = new Map<number, {x: number; y: number}>();
  let pinchDistance = 0;
  canvas.onpointerdown = (event) => {
    if (event.pointerType === "touch" && !viewer.classList.contains("is-interacting")) return;
    if (event.pointerType === "touch") touches.set(event.pointerId, {x:event.clientX,y:event.clientY});
    if (touches.size === 2) { const [a,b]=[...touches.values()]; pinchDistance=Math.hypot(a.x-b.x,a.y-b.y); drag=undefined; } else drag = { x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
  };
  canvas.onpointermove = (event) => {
    if (touches.has(event.pointerId)) touches.set(event.pointerId, {x:event.clientX,y:event.clientY});
    if (touches.size === 2) {
      const [a,b]=[...touches.values()], distance=Math.hypot(a.x-b.x,a.y-b.y);
      if (pinchDistance > 0) zoom=Math.max(.5,Math.min(16,zoom*distance/pinchDistance));
      pinchDistance=distance; draw(); return;
    }
    if (!drag) return;
    const r = canvas.getBoundingClientRect();
    panX += ((event.clientX - drag.x) * canvas.width) / r.width;
    panY += ((event.clientY - drag.y) * canvas.height) / r.height;
    drag = { x: event.clientX, y: event.clientY };
    draw();
  };
  canvas.onpointerup = canvas.onpointercancel = (event) => {
    touches.delete(event.pointerId); pinchDistance=0;
    drag = undefined;
  };
  canvas.onkeydown = (event) => {
    const amount = event.shiftKey ? 100 : 30;
    switch (event.key) {
      case "ArrowLeft":
        panX += amount;
        break;
      case "ArrowRight":
        panX -= amount;
        break;
      case "ArrowUp":
        panY += amount;
        break;
      case "ArrowDown":
        panY -= amount;
        break;
      case "+":
      case "=":
        zoom = Math.min(zoom * 1.3, 16);
        break;
      case "-":
      case "−":
        zoom = Math.max(zoom / 1.3, 0.5);
        break;
      case "Home":
        zoom = 1;
        panX = panY = 0;
        break;
      default:
        return;
    }
    event.preventDefault();
    draw();
  };
  function inspect() {
    if (!run) {
      el("sim-entities").textContent = "Chưa có mô phỏng.";
      return;
    }
    const kind = el<HTMLSelectElement>("sim-entity-kind").value as
      "signals" | "nodes" | "vehicles";
    const items = run.state[kind],
      field = el<HTMLInputElement>("sim-entity-index");
    const index = Math.max(
      0,
      Math.min(items.length - 1, Math.trunc(Number(field.value) || 1) - 1),
    );
    field.max = String(Math.max(1, items.length));
    field.value = String(index + 1);
    const item = items[index],
      point = (x: number, y: number) =>
        `x=${x.toFixed(1)}m, y=${y.toFixed(1)}m`;
    el("sim-entities").textContent = !item
      ? "Không có đối tượng."
      : `${index + 1} / ${items.length} · ` +
        (kind === "signals"
          ? `Đèn ID ${item[0]} · nhóm ${item[6] + 1} · ${["Đỏ", "Vàng", "Xanh"][item[5]]} · ${point(item[1], item[2])} đến ${point(item[3], item[4])}`
          : kind === "nodes"
            ? `Nút ${index} · ${point(item[0], item[1])} · sinh xe: ${item[2] ? "có" : "không"} · đích: ${item[3] ? "có" : "không"}`
            : `Xe ID ${item[0]} · ${point(item[1], item[2])} · tốc độ ${item[7].toFixed(1)}m/s`);
  }
  el("sim-entity-kind").onchange = () => {
    el<HTMLInputElement>("sim-entity-index").value = "1";
    inspect();
  };
  el("sim-entity-index").oninput = inspect;
  for (const [id, step] of [
    ["sim-entity-prev", -1],
    ["sim-entity-next", 1],
  ] as const)
    el(id).onclick = () => {
      const field = el<HTMLInputElement>("sim-entity-index");
      field.value = String(Number(field.value) + step);
      inspect();
    };
  let lastInspect = 0;
  const timer = setInterval(() => {
    const now = performance.now(),
      dt = Math.min((now - clock) / 1000, 0.5);
    clock = now;
    if (
      serverMode &&
      run &&
      !busy &&
      !document.hidden &&
      !host.closest("[hidden]") &&
      now - lastInspect > 250
    ) {
      lastInspect = now;
      busy = true;
      void call("inspect", { id: run.id })
        .then((next) => {
          if (!disposed) {
            run = next;
            playing = Boolean(next.playing);
            el("sim-play").textContent = playing ? "Tạm dừng" : "Phát";
            present();
          }
        })
        .catch((error) => {
          report((error as Error).message, true);
          unavailable();
        })
        .finally(() => {
          busy = false;
          controls();
        });
    } else if (!serverMode && playing && !busy)
      void advance(
        fleet.linked()
          ? 0.1
          : Math.min(5, dt * Number(el<HTMLSelectElement>("sim-speed").value)),
      );
  }, 100);
  const backgroundPause = () => {
    const active = playing; pause();
    if (run?.persistent) report('Đã rời chế độ xem. Lần chạy bền vững tiếp tục trên máy chủ; mở lại để kiểm tra trạng thái.');
    else if (active && !serverMode) report('Đã tạm dừng mô phỏng cục bộ. Nhấn Phát để tiếp tục.');
  };
  const visibility = () => { if (document.hidden) backgroundPause(); };
  document.addEventListener("visibilitychange", visibility);
  host.addEventListener("simulation-pause", backgroundPause);
  window.addEventListener("traffic-ai-paused", backgroundPause);
  const off = window.desktopTraffic?.onAiPause?.(backgroundPause);
  let heartbeatBusy = false;
  const heartbeat = setInterval(() => {
    if (disposed || !run || heartbeatBusy) return;
    heartbeatBusy = true;
    void call("heartbeat", { id: run.id })
      .catch((error) => {
        if (!disposed) {
          report((error as Error).message, true);
          unavailable();
        }
      })
      .finally(() => {
        heartbeatBusy = false;
      });
  }, 15000);
  const pageExit = () => {
    void stopSimulation();
  };
  window.addEventListener("pagehide", pageExit);
  dispose = () => {
    disposed = true;
    generation++;
    pause();
    clearInterval(timer);
    clearInterval(heartbeat);
    window.removeEventListener("pagehide", pageExit);
    document.removeEventListener("visibilitychange", visibility);
    host.removeEventListener("simulation-pause", backgroundPause);
    window.removeEventListener("traffic-ai-paused", backgroundPause);
    off?.();
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    return Promise.all([
      fleet.dispose(),
      call("release-client", { clientId }, true).catch(() => {}),
    ]);
  };
}
