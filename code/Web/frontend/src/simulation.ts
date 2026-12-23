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
import { mountInsights } from './simulation-insights';
import { mountComparison } from './simulation-comparison';
import { readTrafficConfiguration, maximumConfigurationBytes } from './traffic-configuration';
import { mountControllerSetup } from './simulation-controller';
import { fixedSignalPlan } from './fixed-signal-plan';
const examplePreview = new URL('./assets/four-way.png', import.meta.url).href;
async function preparePreview(preview: HTMLImageElement) {
  try {
    await preview.decode();
    if (!preview.isConnected) return;
    const display = document.createElement('canvas');
    display.width = preview.naturalWidth; display.height = preview.naturalHeight;
    const context = display.getContext('2d')!; context.drawImage(preview, 0, 0);
    const pixels = context.getImageData(0, 0, display.width, display.height);
    displayMapPixels(pixels.data); context.putImageData(pixels, 0, 0);
    preview.src = display.toDataURL('image/png');
  } catch { /* Keep the labelled source preview if canvas decoding is unavailable. */ }
}
type Frame = {
  nativeRewardProfile?: { reward_version: string; max_wait_scale_s?: number; switch_penalty: number };
  stop_statistics?: { vehicles: number; totalSeconds: number; meanSeconds: number; maxSeconds: number };
  waiting_vehicles?: number;
  cameraQueueAgeRule?: string;
  cameras?: {
    signalId: number;
    group: number;
    queueCode: number;
    queueAge: number;
    queueChangedAt: number;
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
  latestDecision?: { time: number; requestedGroups: number[]; selectedAction: number; cameras: NonNullable<Frame['cameras']> } | null;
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
  if (role !== 'admin') {
    host.innerHTML = `<section class="surface-card demo-introduction"><span class="section-tag">KHÁM PHÁ NÚT GIAO THÔNG MINH</span><h2>Từ hàng chờ đến nhịp đèn AI</h2><p>Camera trong mô phỏng đo hàng chờ. Mô hình chạy trên máy chủ, Native áp dụng thời gian chuyển pha, ESP32 trên Wokwi hiển thị bốn cụm đèn. Kết quả được so sánh với chu kỳ cố định trên cùng nhu cầu giao thông.</p><img class="demo-preview" src="${examplePreview}" alt="Bản xem trước kịch bản nút giao bốn nhóm"><p class="field-help">Bản xem trước · chưa có lần chạy trực tiếp. Quản trị viên chuẩn bị mô hình và liên kết ESP32. Bạn có thể xem các nút giao trong Giám sát.</p><a href="#monitor">Mở giám sát nút giao →</a></section>`;
    void preparePreview(host.querySelector('img')!);
    return;
  }
  const options = [
    ["duration", "Thời lượng mô phỏng (giây)", 600, 10, 7200],
    ["seed", "Mã ngẫu nhiên (Seed)", 42, 0, 4294967295],
    ["scale", "Tỷ lệ bản đồ (mét / pixel)", 1, 0.01, 100],
    ["maxVehicles", "Số xe tối đa trên bản đồ", 300, 1, 1000],
    ["decisionInterval", "Chu kỳ AI ra quyết định (giây)", 5, 0.1, 60],
    ["cameraRange", "Tầm quét camera (m)", 80, 1, 2000],
    ["shortLimit", "Ngưỡng hàng xe ngắn (m)", 20, 0, 2000],
    ["moderateLimit", "Ngưỡng hàng xe trung bình (m)", 60, 1, 2000],
    ["maxRed", "Đèn đỏ tối đa · 0 để tắt (giây)", 60, 0, 3600],
    ["tg", "Độ trễ chuyển pha · Tg (giây)", 0, 0, 120],
    ["speedFactor", "Hệ số tốc độ xe", 1, 0.1, 5],
    ["roadSpeedLimit", "Giới hạn tốc độ · 0 mặc định (m/s)", 0, 0, 50],
    ["openJunctionTimeout", "Tự giải phóng xe kẹt sau (giây)", 3, 1, 3600],
    ["tr", "Đỏ toàn phần khi đổi pha · Tr (giây)", 20, 0.1, 120],
    ["yellow", "Thời gian đèn vàng (giây)", 3, 0.1, 30],
    ["minGreen", "Đèn xanh tối thiểu (giây)", 5, 0, 120],
    ["minRate", "Lưu lượng tối thiểu (xe/giây)", 0.02, 0.001, 10],
    ["maxRate", "Lưu lượng tối đa (xe/giây)", 1.5, 0.001, 10],
  ] as const;
  host.innerHTML = `<div class="sim-heading"><div><span class="ai-kicker">THỬ NGHIỆM · MÔ PHỎNG</span><h3>Mô phỏng từ bản đồ</h3><p>${local ? "Tính toán trên máy tính này" : "Tính toán trên máy chủ đã kết nối"}.</p></div><span class="role">${desktop ? "Desktop · Cục bộ" : local ? "Trình duyệt · Companion cục bộ" : "Android · Máy chủ"}</span></div><p class="simulation-note">Mô phỏng Native. Quản trị viên có thể liên kết demo với ESP32 đã đăng ký. Chọn đúng bộ PNG, .nodes và .signals đã lưu; màn hình này không chỉnh sửa bản đồ.</p>${local && !desktop ? '<details class="sim-companion"><summary>Kết nối runtime trên máy tính</summary><p>Trong thư mục Simulation, chạy <code>npm start</code>, rồi nhập mã kết nối in trong terminal. Trang web từ máy chủ khác cần được thêm vào SIMULATION_WEB_ORIGINS của companion.</p><label>Mã kết nối cục bộ<input id="sim-token" type="password" autocomplete="off"></label><button type="button" id="sim-check">Kiểm tra companion</button><p id="sim-connection" role="status"></p></details>' : ""}${role !== "admin" ? "<p>Bạn cần tài khoản quản trị viên để nạp policy và sử dụng không gian mô phỏng.</p>" : ""}<form id="sim-form"><div class="sim-files"><label>Bản đồ PNG<input id="sim-map" type="file" accept=".png,image/png" required></label><label>Mạng nút .nodes<input id="sim-nodes" type="file" accept=".nodes" required></label><label>Tín hiệu .signals<input id="sim-signals" type="file" accept=".signals" required></label><label>Bộ điều khiển<select id="sim-controller"><option value="saved">Chu kỳ đèn cố định (trong .signals)</option><option value="policy">Mô hình AI điều khiển đèn (.pt / .onnx)</option></select></label><label>Mô hình AI (.pt / .pth / .onnx)<input id="sim-policy" type="file" accept=".pt,.pth,.onnx" disabled></label><label>Tệp thông tin model JSON (tùy chọn)<input id="sim-metadata" type="file" accept=".json,application/json" disabled></label></div><p class="muted">Chỉ nạp checkpoint đáng tin cậy. traffic_policy.pt / traffic_policy.onnx từ notebook mới được nhận dạng tự động. Hợp đồng nhúng và metadata phải khớp; metadata cũ chỉ có chuẩn hóa là thông tin tham khảo. PPO .zip trong Train dùng hợp đồng khác.</p><details><summary>Thông số nâng cao & tương thích mô hình</summary><p class="muted">Chế độ thời gian đã lưu giữ nguyên kế hoạch trong .signals. Policy hỗ trợ 2–64 nhóm, hàng chờ theo camera, lịch sử xanh và quyết định sau Tr. Model mới tự khôi phục thông số điều khiển đã nhúng; model cũ cần cấu hình giống lúc huấn luyện.</p><div class="sim-settings">${options.map(([key, label, value, min, max]) => `<label>${label}<input type="number" name="${key}" value="${value}" min="${min}" max="${max}" step="${["seed", "maxVehicles"].includes(key) ? "1" : "any"}" required></label>`).join("")}<label>Nhóm đèn theo ID (tùy chọn)<input name="groups" placeholder="0,0,1,1" pattern="[0-9]+(,[0-9]+)*"><span class="muted">Nhóm 0–63. Bỏ trống: dùng nhóm trong .signals hoặc hướng OUT.</span></label><label>Thứ tự nhóm<select name="groupOrder"><option value="free">Tự do</option><option value="fixed">Cố định</option></select></label><label class="check"><input type="checkbox" name="removeStoppedOpenJunctions"> Xóa xe dừng kẹt trong nút giao mở</label></div></details><button class="primary" id="sim-load" type="submit" ${role !== "admin" ? "disabled" : ""}>Nạp mô phỏng</button></form><p id="sim-status" role="status" aria-live="polite">Chọn bộ tệp mô phỏng để bắt đầu.</p><div class="sim-toolbar"><button type="button" id="sim-play" disabled>Phát</button><button type="button" id="sim-step" disabled>Tiến 1 giây</button><button type="button" id="sim-reset" title="Đặt lại về 0 giây với cùng mã ngẫu nhiên (seed)" disabled>Chạy lại từ đầu</button><button type="button" id="sim-release" disabled>Đóng mô phỏng</button><label title="Tốc độ cố định 1× khi chạy trên máy chủ hoặc đang kết nối Wokwi">Tốc độ<select id="sim-speed"><option value="1">1×</option><option value="2">2×</option><option value="5">5×</option><option value="10">10×</option></select></label><button type="button" id="sim-export" disabled>Xuất kết quả JSON</button></div><div class="sim-viewport"><canvas id="sim-canvas" width="1000" height="650" aria-label="Bản đồ, nút, phương tiện và tín hiệu từ engine mô phỏng"></canvas><p id="sim-empty">Bản đồ và phương tiện sẽ hiển thị tại đây.</p></div><div class="sim-toolbar"><button type="button" id="sim-zoom-in" aria-label="Phóng to bản đồ">+</button><button type="button" id="sim-zoom-out" aria-label="Thu nhỏ bản đồ">−</button><button type="button" id="sim-fit">Vừa khung</button><label class="check"><input id="sim-show-nodes" type="checkbox" checked> Hiện nút mạng đường</label><span class="muted">Kéo để di chuyển bản đồ · đỏ / vàng / xanh là trạng thái mô phỏng.</span></div><div id="sim-metrics" class="sim-metrics"></div><div id="sim-groups" class="sim-groups"></div>`;
  const setup = document.createElement('details'); setup.id = 'sim-setup'; setup.className = 'surface-card'; setup.open = true;
  setup.innerHTML = '<summary id="sim-scenario-summary">Chuẩn bị kịch bản mô phỏng</summary>';
  host.querySelector('#sim-form')!.before(setup);
  const companion = host.querySelector('.sim-companion'); if (companion) setup.append(companion);
  setup.append(host.querySelector('#sim-form')!);
  host.querySelector('#sim-form')!.insertAdjacentHTML('afterbegin', '<ol class="readiness-steps"><li>1 · Tệp kịch bản</li><li>2 · Bộ điều khiển</li><li>3 · Kiểm tra & mở bản đồ</li></ol><p id="sim-file-summary" class="field-help" role="status">Cần bản đồ PNG, mạng nút .nodes và tín hiệu .signals.</p>');
  const viewer = document.createElement('section'); viewer.className = 'sim-viewer'; viewer.setAttribute('aria-label', 'Bản đồ và điều khiển');
  host.querySelector('.sim-toolbar')!.before(viewer);
  for (const node of [...host.querySelectorAll('.sim-toolbar,.sim-viewport,#sim-metrics')]) viewer.append(node);
  viewer.querySelector('.sim-toolbar')!.insertAdjacentHTML('beforeend', '<button type="button" id="sim-interact" aria-pressed="false" title="Dùng trên màn hình cảm ứng để vuốt kéo bản đồ thay vì cuộn trang">Khóa cuộn (cảm ứng)</button><button type="button" id="sim-expand" aria-pressed="false">Mở rộng bản đồ</button>');
  const groupsDetails = document.createElement('details'); groupsDetails.className = 'sim-group-details'; groupsDetails.innerHTML = '<summary>Chi tiết các nhóm tín hiệu</summary>'; host.querySelector('#sim-groups')!.before(groupsDetails); groupsDetails.append(host.querySelector('#sim-groups')!);
  host.querySelector('.sim-heading h3')!.textContent = 'Mô phỏng giao thông';
  host.querySelector('.ai-kicker')!.textContent = 'MÔ PHỎNG NGÃ TƯ THÔNG MINH';
  const note = host.querySelector<HTMLElement>('.simulation-note')!;
  note.className = 'field-help';
  note.textContent = 'Hàng chờ từ camera mô phỏng → mô hình trên máy chủ → bộ điều khiển Native → bốn cụm đèn ESP32.';
  const architecture = document.createElement('details');
  architecture.innerHTML = '<summary>Nơi tính toán và vòng đời mô phỏng</summary>';
  const computationHelp = host.querySelector<HTMLElement>('.sim-heading p')!; computationHelp.id = 'sim-computation-help';
  architecture.append(note, computationHelp); setup.append(architecture);
  setup.open = false;
  setup.querySelector('summary')!.textContent = 'Thiết lập nâng cao · nhập kịch bản hoặc mô hình riêng';
  viewer.after(setup);
  const entry = document.createElement('section'); entry.className = 'demo-entry';
  entry.innerHTML = '<div><strong>1. Chọn kịch bản</strong><span>Nạp tệp .traffic hoặc mở bản đồ mẫu. Ở bước 2, tự đặt thời gian cố định hoặc nạp mô hình AI riêng.</span></div><button type="button" id="sim-example">Nạp bản đồ mẫu</button><p id="sim-example-status" class="field-help" role="status">Kịch bản gồm bản đồ, mạng đường, đèn và nhóm tín hiệu.</p>';
  viewer.before(entry);
  entry.querySelector('#sim-example')!.insertAdjacentHTML('afterend', '<button type="button" id="sim-config-open">Nhập tệp .traffic</button>');
  const configurationPanel = document.createElement('section');
  configurationPanel.id = 'sim-configuration'; configurationPanel.className = 'surface-card'; configurationPanel.hidden = true;
  configurationPanel.innerHTML = '<h3>Nhập kịch bản từ Traffic Lab</h3><label>Tệp cấu hình .traffic<input id="sim-configuration-file" type="file" accept=".traffic"></label><p class="field-help">Nạp bản đồ, đường/làn, đèn, nhóm tín hiệu và thông số mô phỏng. Chọn mô hình AI riêng hoặc tự đặt thời gian cố định ở bước 2.</p><details><summary>Phạm vi khôi phục</summary><p class="field-help">Giữ nguyên mạng đường và tín hiệu; nạp seed, giới hạn xe, camera và nhu cầu. Mô hình đóng gói, tùy chọn biên tập và thiết lập huấn luyện trong tệp không được nạp. Tệp tối đa 128 MB.</p></details><button type="button" id="sim-configuration-load" disabled>Nạp cấu hình</button><p id="sim-configuration-status" role="status" aria-live="polite"></p>';
  entry.after(configurationPanel);
  const controllerPanel = document.createElement('section'); controllerPanel.id = 'sim-ai-setup';
  configurationPanel.after(controllerPanel);
  viewer.insertAdjacentHTML('afterbegin', '<h3>3. Chạy mô phỏng</h3><p class="field-help">Nhấn Phát để chạy liên tục hoặc Tiến 1 giây để xem từng bước. Trạng thái bên cạnh cho biết đang dùng AI hay chu kỳ cố định.</p>');
  host.querySelector<HTMLElement>('#sim-status')!.hidden = true;
  viewer.querySelector('.sim-viewport')!.insertAdjacentHTML('beforeend', `<img id="sim-preview" class="demo-preview" src="${examplePreview}" alt="Bản xem trước nút giao bốn nhóm · chưa chạy mô phỏng">`);
  void preparePreview(host.querySelector('#sim-preview')!);
  host.querySelector('#sim-empty')!.textContent = 'Bản xem trước · nạp ví dụ để chạy giao thông';
  host.querySelector<HTMLInputElement>('#sim-show-nodes')!.checked = false;
  host.querySelector('#sim-show-nodes')!.closest('label')!.insertAdjacentHTML('beforebegin', '<label class="check"><input id="sim-show-groups" type="checkbox"> Nhãn nhóm đèn</label>');
  const settings = host.querySelector<HTMLElement>('.sim-settings')!;
  settings.insertAdjacentHTML('beforebegin', '<p class="muted">Vạch đậm bên trái đánh dấu thông số được khôi phục từ mô hình hoặc cấu hình.</p>');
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
  let filesValid = false, setupBusy = false, exampleLoading = false, configurationLoading = false;
  let loadedScenario: ExampleInput | undefined;
  const fileSummary = () => {
    const required = ['sim-map','sim-nodes','sim-signals', ...(el<HTMLSelectElement>('sim-controller').value === 'policy' ? ['sim-policy'] : [])];
    const labels: Record<string,string> = { 'sim-map': 'Bản đồ PNG (12 MB)', 'sim-nodes': 'Mạng nút (2 MB)', 'sim-signals': 'Tín hiệu (1 MB)', 'sim-policy': 'Mô hình AI (100 MB)' };
    const limits: Record<string,number> = {'sim-map':12*1024*1024,'sim-nodes':2*1024*1024,'sim-signals':1024*1024,'sim-policy':100*1024*1024};
    filesValid = required.every(id => { const file=el<HTMLInputElement>(id).files?.[0]; return file && file.size>0 && file.size<=limits[id]; });
    el<HTMLButtonElement>('sim-load').disabled = setupBusy || role !== 'admin' || !filesValid;
    el('sim-file-summary').textContent = required.map(id => { const file = el<HTMLInputElement>(id).files?.[0]; return file ? `${file.size > 0 && file.size <= limits[id] ? '✓' : 'Cần thay tệp'} ${file.name} · ${(file.size / 1024).toFixed(1)} KB` : `Còn thiếu: ${labels[id]}`; }).join(' · ');
    const stems = ['sim-map','sim-nodes','sim-signals'].map(id => el<HTMLInputElement>(id).files?.[0]?.name.replace(/(?:\.nodes)?\.signals$|\.nodes$|\.png$/i,''));
    if (stems.every(Boolean) && new Set(stems).size>1) el('sim-file-summary').textContent += ' · Tên tệp khác nhau: hãy kiểm tra cùng kịch bản. Nội dung được engine xác minh khi mở.';
  };
  for (const field of host.querySelectorAll<HTMLInputElement>('.sim-files input')) field.addEventListener('change', fileSummary);
  el('sim-interact').onclick = () => { const active = viewer.classList.toggle('is-interacting'); el('sim-interact').setAttribute('aria-pressed', String(active)); el('sim-interact').textContent = active ? 'Mở khóa cuộn trang' : 'Khóa cuộn (cảm ứng)'; };
  el('sim-expand').onclick = () => { const expanded = viewer.classList.toggle('is-expanded'); el('sim-expand').setAttribute('aria-pressed', String(expanded)); el('sim-expand').textContent = expanded ? 'Thu gọn bản đồ' : 'Mở rộng bản đồ'; };
  fileSummary();
  let serverMode = !desktop;
  el<HTMLSelectElement>("sim-compute").value = serverMode ? "server" : "local";
  if (androidClient)
    el<HTMLSelectElement>("sim-compute").options[0].disabled = true;
  function updateComputation() {
    const companion = host.querySelector<HTMLElement>(".sim-companion");
    if (companion) companion.hidden = serverMode;
    el('sim-computation-help').textContent = serverMode
      ? "Tính toán trên máy chủ. Sau khi nhấn Phát, mô phỏng tiếp tục khi rời màn hình. Chọn Đóng mô phỏng để kết thúc."
      : "Tính toán trên máy tính này. Rời màn hình sẽ tạm dừng; đóng trang hoặc đăng xuất sẽ giải phóng lần chạy cục bộ.";
    host.querySelector(".sim-heading .role")!.textContent = serverMode
      ? "Máy chủ · Native"
      : desktop
        ? "Desktop · Cục bộ"
        : "Trình duyệt · Companion cục bộ";
  }
  updateComputation();
  const canvas = el<HTMLCanvasElement>("sim-canvas"),
    ctx = canvas.getContext("2d")!;
  el("sim-groups").insertAdjacentHTML(
    "afterend",
    `<section id="sim-camera-measurements" class="sim-cameras" hidden><h4>Trạng thái hàng chờ theo camera</h4><p>Đồng hồ đo thời gian từ lần đổi trạng thái gần nhất: không có / ngắn / vừa / dài. Mỗi lần đổi trạng thái đặt lại đồng hồ, kể cả khi hết hàng chờ. Mỗi camera đo riêng theo thời gian mô phỏng.</p><div class="sim-camera-table"><table><caption>Trạng thái và thời gian hàng chờ của từng camera</caption><thead><tr><th scope="col">Camera / đèn</th><th scope="col">Nhóm</th><th scope="col">Hàng chờ</th><th scope="col">Giữ trạng thái</th><th scope="col">Đổi trạng thái lúc</th></tr></thead><tbody id="sim-cameras"></tbody></table></div></section>`,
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
    inspecting = false,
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
    el('sim-status').hidden = false;
    el("sim-status").textContent = message;
    el("sim-status").classList.toggle("traffic-error", error);
  };
  async function call(
    operation: string,
    body: Record<string, unknown> = {},
    keepalive = false,
  ) {
    if (operation === "create" || operation === 'clone') body = { ...body, clientId };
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
            if (busy || comparison.busy()) throw new Error("Đợi thao tác hiện tại hoàn tất.");
            busy = true;
            generation++;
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
              loadedScenario = undefined;
              playing = Boolean(next.playing);
              focusIntersection();
              present();
            } finally {
              busy = false;
              controls();
            }
          },
        })
      : { linked: () => false, dispose: async () => {} };
  const layout = document.createElement('div'); layout.className = 'demo-live-layout';
  viewer.before(layout); layout.append(viewer);
  const insights = mountInsights(layout, { run: () => run, server: () => serverMode, playing: () => playing });
  let hoveredGroup: number | null = null;
  let hoverSource: 'panel' | 'canvas' | null = null;
  const syncHoverCards = () => {
    host.querySelectorAll<HTMLElement>('#demo-lamps .demo-lamp[data-group]').forEach(card => {
      card.classList.toggle('is-highlighted', hoveredGroup !== null && Number(card.dataset.group) === hoveredGroup);
    });
  };
  const setHoveredGroup = (group: number | null, source: 'panel' | 'canvas' | null) => {
    if (hoveredGroup === group && hoverSource === source) return;
    hoveredGroup = group;
    hoverSource = group === null ? null : source;
    syncHoverCards();
    draw();
  };
  const lampPanel = host.querySelector<HTMLElement>('#demo-lamps')!;
  lampPanel.addEventListener('pointerover', (event) => {
    const card = (event.target as HTMLElement).closest<HTMLElement>('.demo-lamp[data-group]');
    if (card) setHoveredGroup(Number(card.dataset.group), 'panel');
  });
  lampPanel.addEventListener('pointerout', (event) => {
    const related = event.relatedTarget as Node | null;
    if (!related || !lampPanel.contains(related)) {
      if (hoverSource === 'panel') setHoveredGroup(null, null);
    }
  });
  host.insertAdjacentHTML('beforeend', '<details class="sim-inspector"><summary>Thông tin kỹ thuật & mã lần chạy</summary><p id="sim-run-details">Chưa có lần chạy.</p><button type="button" id="sim-copy-run">Sao chép mã lần chạy</button></details>');
  el('sim-copy-run').onclick = async () => {
    if (!run) return;
    try { await navigator.clipboard.writeText(run.id); report('Đã sao chép mã lần chạy.'); }
    catch { report('Mã lần chạy: ' + run.id); }
  };
  const comparison = mountComparison(host, { call, run: () => run, server: () => serverMode, onBusyChange: controls });
  const controller = mountControllerSetup(controllerPanel, {
    run: () => run && { ...run, playing },
    scenarioAvailable: () => Boolean(loadedScenario),
    blocked: () => busy || configurationLoading || exampleLoading || comparison.busy(),
    encode,
    load: async (policy, metadata, fixedPlan) => {
      if (!loadedScenario || !run) return { ok: false, message: 'Chọn kịch bản ở bước 1 trước.' };
      let signals = loadedScenario.signals;
      if (fixedPlan) {
        const bytes = Uint8Array.from(atob(signals.data), char => char.charCodeAt(0));
        const membership = run.state.signals.map(signal => ({ id: signal[0], group: signal[6] }));
        const configured = fixedSignalPlan(bytes, membership, fixedPlan);
        signals = { name: 'web-timing.signals', data: await encode(new Blob([new Uint8Array(configured)])) };
      }
      const settings = { ...run.settings, ...(fixedPlan ? { tg: fixedPlan.tg, yellow: fixedPlan.yellow, tr: fixedPlan.allRed, groupOrder: 'fixed' } : {}) };
      return loadSimulation({ ...loadedScenario, signals, settings, policy, metadata });
    },
    onBusyChange: controls,
  });
  el<HTMLSelectElement>("sim-compute").onchange = () => {
    serverMode = el<HTMLSelectElement>("sim-compute").value === "server";
    updateComputation();
    comparison.update(); insights.update();
    report(
      serverMode
        ? "Mô phỏng và suy luận mô hình trên máy chủ."
        : "Tính toán cục bộ.",
    );
  };
  const focusIntersection = () => {
    if (!run || !run.state.signals.length) { zoom = 1; panX = 0; panY = 0; return; }
    const s = run.state;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const l of s.signals) {
      const x1 = l[1] / s.scale, y1 = l[2] / s.scale, x2 = l[3] / s.scale, y2 = l[4] / s.scale;
      minX = Math.min(minX, x1, x2); maxX = Math.max(maxX, x1, x2);
      minY = Math.min(minY, y1, y2); maxY = Math.max(maxY, y1, y2);
    }
    const fit = Math.min(canvas.width / s.width, canvas.height / s.height);
    const span = Math.max(maxX - minX, maxY - minY, 20);
    zoom = Math.max(1, Math.min(4, (Math.min(canvas.width, canvas.height) * 0.28) / (span * fit)));
    const k = fit * zoom;
    const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
    panX = (s.width / 2 - midX) * k;
    panY = (s.height / 2 - midY) * k;
  };
  const pause = () => {
    playing = false;
    el("sim-play").textContent = "Phát";
  };
  function unavailable(
    message = "Không có dữ liệu mô phỏng mới. Nạp lại để tiếp tục.",
  ) {
    generation++;
    pause();
    run = undefined;
    loadedScenario = undefined;
    hoveredGroup = null;
    hoverSource = null;
    insights.update(); comparison.update();
    el('sim-preview').hidden = false;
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
    el('sim-run-details').textContent = 'Chưa có lần chạy.';
    draw();
    controls();
  }
  function controls() {
    setupBusy = busy || configurationLoading || exampleLoading || controller.busy();
    el<HTMLSelectElement>("sim-compute").disabled = setupBusy || Boolean(run);
    if (fleet.linked()) el<HTMLSelectElement>("sim-speed").value = "1";
    el<HTMLSelectElement>("sim-speed").disabled = serverMode || fleet.linked();
    for (const id of ["sim-step", "sim-reset", "sim-release", "sim-export"])
      el<HTMLButtonElement>(id).disabled = !run || setupBusy || comparison.busy();
    el<HTMLButtonElement>("sim-play").disabled = !run || run.state.done || setupBusy || comparison.busy();
    el<HTMLButtonElement>("sim-load").disabled = setupBusy || comparison.busy() || !filesValid;
    el<HTMLButtonElement>('sim-example').disabled = setupBusy || comparison.busy();
    el<HTMLButtonElement>('sim-config-open').disabled = setupBusy || comparison.busy();
    el<HTMLInputElement>('sim-configuration-file').disabled = setupBusy;
    el<HTMLButtonElement>('sim-configuration-load').disabled = setupBusy || comparison.busy() || !el<HTMLInputElement>('sim-configuration-file').files?.length;
    controller.update();
    if (local && !desktop)
      el<HTMLInputElement>("sim-token").disabled = busy || Boolean(run);
    host.classList.toggle('sim-has-run', Boolean(run));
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
    const ox = (canvas.width - s.width * k) / 2 + panX;
    const oy = (canvas.height - s.height * k) / 2 + panY;
    ctx.save();
    ctx.translate(ox, oy);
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
    const phasePalette = ["#e24f42", "#edbb39", "#3cbe6b"];
    for (const light of s.signals) {
      const color = phasePalette[light[5]] || "#94a3b8";
      const active = hoveredGroup !== null && light[6] === hoveredGroup;
      if (active) {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.36;
        ctx.lineWidth = Math.max(10 / k, 2.6 / s.scale);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(light[1] / s.scale, light[2] / s.scale);
        ctx.lineTo(light[3] / s.scale, light[4] / s.scale);
        ctx.stroke();
        ctx.restore();
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = active ? Math.max(4 / k, 1.3 / s.scale) : Math.max(2.5 / k, 0.9 / s.scale);
      ctx.beginPath();
      ctx.moveTo(light[1] / s.scale, light[2] / s.scale);
      ctx.lineTo(light[3] / s.scale, light[4] / s.scale);
      ctx.stroke();
    }
    ctx.restore();
    const showNodes = el<HTMLInputElement>("sim-show-nodes").checked;
    const showGroups = el<HTMLInputElement>('sim-show-groups').checked;
    const sx = (wx: number) => ox + (wx / s.scale) * k;
    const sy = (wy: number) => oy + (wy / s.scale) * k;
    if (showNodes && s.nodes.length) {
      ctx.save();
      ctx.font = '600 10.5px system-ui';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      s.nodes.forEach((n, i) => {
        const px = sx(n[0]), py = sy(n[1]);
        ctx.fillStyle = n[2] ? '#15803d' : n[3] ? '#7c3aed' : '#b45309';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px, py, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        const label = String(i);
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.lineWidth = 3;
        ctx.strokeText(label, px + 7, py);
        ctx.fillStyle = '#0f172a';
        ctx.fillText(label, px + 7, py);
      });
      const items: [string, string][] = [['#15803d', 'Sinh xe'], ['#7c3aed', 'Đích'], ['#b45309', 'Điểm nối']];
      ctx.font = '600 11px system-ui';
      const padX = 9, dotR = 3.5, gap = 12, itemGap = 5;
      const totalW = padX * 2 + items.reduce((sum, [, t], idx) => sum + dotR * 2 + itemGap + ctx.measureText(t).width + (idx ? gap : 0), 0);
      ctx.fillStyle = 'rgba(17, 22, 31, 0.88)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(10, 10, totalW, 26, 6);
      ctx.fill();
      ctx.stroke();
      let lx = 10 + padX;
      for (const [color, text] of items) {
        ctx.fillStyle = color;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(lx + dotR, 23, dotR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        lx += dotR * 2 + itemGap;
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(text, lx, 23.5);
        lx += ctx.measureText(text).width + gap;
      }
      ctx.restore();
    }
    if ((showGroups || hoveredGroup !== null) && s.signals.length) {
      const scx = s.signals.reduce((sum, l) => sum + (sx(l[1]) + sx(l[3])) / 2, 0) / s.signals.length;
      const scy = s.signals.reduce((sum, l) => sum + (sy(l[2]) + sy(l[4])) / 2, 0) / s.signals.length;
      ctx.save();
      ctx.textBaseline = 'middle';
      if (showGroups) {
        let minSx = Infinity, maxSx = -Infinity, minSy = Infinity, maxSy = -Infinity;
        for (const l of s.signals) {
          const x1 = sx(l[1]), y1 = sy(l[2]), x2 = sx(l[3]), y2 = sy(l[4]);
          minSx = Math.min(minSx, x1, x2); maxSx = Math.max(maxSx, x1, x2);
          minSy = Math.min(minSy, y1, y2); maxSy = Math.max(maxSy, y1, y2);
        }
        const junctionSpanPx = Math.max(maxSx - minSx, maxSy - minSy);
        if (junctionSpanPx >= 44) {
          const labeled = new Set<number>();
          const placed: { x: number; y: number }[] = [];
          const r = Math.max(6, Math.min(9.5, junctionSpanPx * 0.085));
          ctx.font = `700 ${Math.round(r * 1.15)}px system-ui`;
          ctx.textAlign = 'center';
          for (const light of s.signals) {
            if (light[6] < 0 || labeled.has(light[6])) continue;
            labeled.add(light[6]);
            const x1 = sx(light[1]), y1 = sy(light[2]), x2 = sx(light[3]), y2 = sy(light[4]);
            const smx = (x1 + x2) / 2, smy = (y1 + y2) / 2;
            const bdx = x2 - x1, bdy = y2 - y1, blen = Math.hypot(bdx, bdy) || 1;
            const tx = bdx / blen, ty = bdy / blen;
            let nx = -bdy / blen, ny = bdx / blen;
            if (nx * (scx - smx) + ny * (scy - smy) < 0) { nx = -nx; ny = -ny; }
            const offset = r + 4;
            const baseX = smx + nx * offset, baseY = smy + ny * offset;
            let cxp = baseX, cyp = baseY;
            const hits = (px: number, py: number) => placed.some(p => Math.hypot(px - p.x, py - p.y) < r * 2 + 2);
            if (hits(cxp, cyp)) {
              for (const shift of [r + 2, -(r + 2), r * 2 + 2, -(r * 2 + 2)]) {
                const candX = baseX + tx * shift, candY = baseY + ty * shift;
                if (!hits(candX, candY)) { cxp = candX; cyp = candY; break; }
              }
            }
            placed.push({ x: cxp, y: cyp });
            const color = phasePalette[light[5]] || '#94a3b8';
            const isHot = hoveredGroup === light[6];
            ctx.fillStyle = isHot ? '#11161f' : 'rgba(17, 22, 31, 0.84)';
            ctx.strokeStyle = color;
            ctx.lineWidth = isHot ? 2.2 : 1.5;
            ctx.beginPath();
            ctx.arc(cxp, cyp, isHot ? r + 1.5 : r, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#f8fafc';
            ctx.fillText(String(light[6] + 1), cxp, cyp + 0.5);
          }
        }
      }
      if (hoveredGroup !== null) {
        const targetLight = s.signals.find(l => l[6] === hoveredGroup);
        if (targetLight) {
          const text = `Nhóm ${hoveredGroup + 1}`;
          const smx = (sx(targetLight[1]) + sx(targetLight[3])) / 2;
          const smy = (sy(targetLight[2]) + sy(targetLight[4])) / 2;
          const dx = scx - smx, dy = scy - smy, dist = Math.hypot(dx, dy);
          const ix = dist > 1e-3 ? dx / dist : 0;
          const iy = dist > 1e-3 ? dy / dist : 1;
          ctx.font = '600 11.5px system-ui';
          ctx.textAlign = 'left';
          const padX = 8, dotGap = 11, h = 22;
          const w = Math.ceil(ctx.measureText(text).width) + padX * 2 + dotGap;
          const shift = showGroups ? 34 : 18;
          const bx = Math.max(6, Math.min(canvas.width - w - 6, smx + ix * shift - w / 2));
          const by = Math.max(6, Math.min(canvas.height - h - 6, smy + iy * shift - h / 2));
          const color = phasePalette[targetLight[5]] || '#94a3b8';
          ctx.fillStyle = '#11161f';
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.roundRect(bx, by, w, h, 5);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(bx + padX + 3, by + h / 2, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#f8fafc';
          ctx.fillText(text, bx + padX + dotGap, by + h / 2);
        }
      }
      ctx.restore();
    }
  }
  function present() {
    if (!run) return;
    const s = run.state;
    el("sim-empty").hidden = true;
    el('sim-preview').hidden = true;
    el('sim-run-details').textContent = `Mã: ${run.id} · ${run.controller} · ${run.policy || 'Không nạp mô hình'} · hạt giống ${run.settings.seed}`;
    if (run.policy && s.nativeRewardProfile) el('sim-run-details').textContent += ` · Reward ${s.nativeRewardProfile.reward_version}${s.nativeRewardProfile.max_wait_scale_s === undefined ? '' : ` · thang chờ ${s.nativeRewardProfile.max_wait_scale_s}s`} · phạt chuyển pha ${s.nativeRewardProfile.switch_penalty}`;
    el('sim-scenario-summary').textContent = `Thiết lập nâng cao · ${serverMode ? 'Máy chủ' : 'Máy tính này'} · ${run.policy ? 'Mô hình AI' : 'Chu kỳ cố định'}`;
    el("sim-metrics").innerHTML = [
      ["Thời gian mô phỏng", s.time.toFixed(1) + 's'],
      ["Chờ trung bình / xe", s.stop_statistics ? s.stop_statistics.meanSeconds.toFixed(1) + 's' : '—'],
      ["Xe đang dừng", s.waiting_vehicles ?? '—'],
      ["Chuyến hoàn tất", s.completed],
      ["Xe chờ vào ngã tư", s.requested - s.inserted],
      ["Xe xử lý kẹt", s.removed_open_junction_vehicles ?? 0],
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
      !cameras.length || s.cameraQueueAgeRule !== "class_age_v1";
    el("sim-cameras").innerHTML = cameras
      .map(
        (camera) =>
          `<tr><th scope="row">${camera.signalId}</th><td data-label="Nhóm">${camera.group + 1}</td><td data-label="Hàng chờ">${["Không có", "Ngắn", "Vừa", "Dài"][camera.queueCode]}</td><td data-label="Giữ trạng thái">${camera.queueAge.toFixed(1)}s</td><td data-label="Đổi trạng thái lúc">${camera.queueChangedAt.toFixed(1)}s</td></tr>`,
      )
      .join("");
    inspect();
    insights.update(); comparison.update();
    syncHoverCards();
    draw();
    controls();
  }
  async function advance(seconds: number) {
    if (!run || busy || run.state.done) return;
    busy = true;
    const current = ++generation;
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
  type InputAsset = {name: string; data: string};
  type ExampleInput = {map: InputAsset; nodes: InputAsset; signals: InputAsset; policy?: InputAsset; metadata?: InputAsset; settings: Record<string, unknown>};
  el<HTMLFormElement>('sim-form').onsubmit = event => { event.preventDefault(); void loadSimulation(); };
  el('sim-example').onclick = async () => {
    if (busy || exampleLoading || comparison.busy()) return;
    exampleLoading = true;
    controls();
    try {
      const example = await fleetApi('/api/simulation/example');
      if (disposed) return;
      const loaded = await loadSimulation({ ...example.input, policy: undefined, metadata: undefined });
      if (!loaded.ok || disposed) { if (!disposed && !loaded.ok) el('sim-example-status').textContent = loaded.message; return; }
      el('sim-example-status').textContent = `Kịch bản ${example.scenario.version} · đã nạp bản đồ. Tự đặt thời gian hoặc chọn mô hình AI riêng ở bước 2.`;
    } catch (error) { report((error as Error).message, true); }
    finally { exampleLoading = false; if (!disposed) controls(); }
  };
  el('sim-config-open').onclick = () => {
    configurationPanel.hidden = false;
    if (!el<HTMLInputElement>('sim-configuration-file').files?.length) el<HTMLInputElement>('sim-configuration-file').click();
    else el<HTMLButtonElement>('sim-configuration-load').focus();
  };
  el('sim-configuration-file').onchange = () => { el('sim-configuration-status').textContent = ''; el('sim-configuration-status').classList.remove('traffic-error'); controls(); };
  el('sim-configuration-load').onclick = async () => {
    const source = el<HTMLInputElement>('sim-configuration-file').files?.[0];
    if (!source || busy || configurationLoading || comparison.busy()) return;
    configurationLoading = true; controls();
    el('sim-configuration-status').textContent = 'Đang kiểm tra tệp cấu hình…';
    el('sim-configuration-status').classList.remove('traffic-error');
    try {
      if (!source.name.toLowerCase().endsWith('.traffic') || source.size > maximumConfigurationBytes) throw new Error('Chọn tệp .traffic tối đa 128 MB.');
      const imported = readTrafficConfiguration(await source.arrayBuffer());
      if (disposed) return;
      const canvas = document.createElement('canvas'); canvas.width = imported.map.width; canvas.height = imported.map.height;
      const context = canvas.getContext('2d')!;
      const pixels = context.createImageData(canvas.width, canvas.height); pixels.data.set(imported.map.pixels); context.putImageData(pixels, 0, 0);
      const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Không tạo được bản đồ từ cấu hình.')), 'image/png'));
      if (png.size > 12 * 1024 * 1024) throw new Error('Bản đồ sau giải mã vượt giới hạn 12 MB.');
      const asset = async (name: string, bytes: Uint8Array) => ({ name, data: await encode(new Blob([new Uint8Array(bytes)])) });
      const input: ExampleInput = { map: { name: 'configuration.png', data: await encode(png) }, nodes: await asset('configuration.nodes', imported.nodes), signals: await asset('configuration.signals', imported.signals), settings: imported.settings };
      if (disposed) return;
      const previousId = run?.id;
      const loaded = await loadSimulation(input);
      if (disposed) return;
      if (!loaded.ok) {
        el('sim-configuration-status').textContent = `${loaded.message}${previousId && run?.id === previousId ? ' Kịch bản trước vẫn được giữ.' : ''}`;
        el('sim-configuration-status').classList.add('traffic-error');
        return;
      }
      const summary = imported.summary;
      el('sim-configuration-status').textContent = `${source.name} · ${imported.map.width} × ${imported.map.height} · ${summary.nodes} nút · ${summary.roads} liên kết đường · ${summary.lights} đèn${summary.groups === undefined ? '' : ` · ${summary.groups} nhóm`}. Đã nạp ở trạng thái tạm dừng. Đặt thời gian cố định hoặc chọn mô hình AI riêng ở bước 2.`;
      el('sim-example-status').textContent = `Cấu hình đang dùng: ${source.name}`;
    } catch (error) { if (!disposed) { el('sim-configuration-status').textContent = (error as Error).message; el('sim-configuration-status').classList.add('traffic-error'); } }
    finally { configurationLoading = false; if (!disposed) controls(); }
  };
  async function loadSimulation(example?: ExampleInput): Promise<{ ok: true } | { ok: false; message: string }> {
    const cancelled = { ok: false as const, message: 'Đã hủy nạp mô phỏng.' };
    if (busy || comparison.busy()) return { ok: false, message: 'Đợi thao tác hiện tại hoàn tất rồi nạp lại.' };
    pause();
    busy = true;
    controls();
    const current = ++generation;
    report("Đang nạp tệp và khởi tạo engine…");
    let pendingUrl = "";
    try {
      let config: Record<string, unknown> = {};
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
      if (example) config = { ...example.settings };
      const source = example ? new Blob([Uint8Array.from(atob(example.map.data), c => c.charCodeAt(0))], {type: 'image/png'}) : el<HTMLInputElement>("sim-map").files![0];
      const [map, nodes, signals] = example ? [example.map, example.nodes, example.signals] : await Promise.all([
        file("sim-map", 12 * 1024 * 1024),
        file("sim-nodes", 2 * 1024 * 1024),
        file("sim-signals", 1024 * 1024),
      ]);
      const policy = example ? example.policy :
        el<HTMLSelectElement>("sim-controller").value === "policy"
          ? await file("sim-policy", 100 * 1024 * 1024)
          : undefined;
      const metadata = example ? example.metadata :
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
      if (disposed || current !== generation) return cancelled;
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
        return cancelled;
      }
      // Keep the current scenario intact until the replacement is valid and ready.
      if (run) await call("release", { id: run.id }).catch(() => {});
      if (disposed || current !== generation) { void call("release", { id: next.id }).catch(() => {}); return cancelled; }
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      imageUrl = url;
      image = display;
      run = next;
      loadedScenario = { map, nodes, signals, settings: { ...next.settings } };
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
      focusIntersection();
      present();
      (next.policy ? viewer : controllerPanel).scrollIntoView({ block: "start" });
      report(
        `Đã nạp · ${next.policy ? "Mô hình AI" : "Chu kỳ cố định"} · nhấn Phát để bắt đầu.`,
      );
      return { ok: true };
    } catch (error) {
      if (disposed || current !== generation) return cancelled;
      const message = (error as Error).message;
      report(message, true);
      if (!run) unavailable();
      return { ok: false, message };
    } finally {
      creation = undefined;
      if (pendingUrl && pendingUrl !== imageUrl)
        URL.revokeObjectURL(pendingUrl);
      busy = false;
      if (!disposed) controls();
    }
  }
  el("sim-play").onclick = async () => {
    if (!run || busy || configurationLoading || comparison.busy()) return;
    if (serverMode && run) {
      busy = true;
      const current = ++generation;
      controls();
      try {
        const next: Run = await call(run.playing ? "pause" : "play", {
          id: run.id,
          persistent: true,
        });
        if (disposed || current !== generation) return;
        run = next;
        playing = Boolean(next.playing);
        el("sim-play").textContent = playing ? "Tạm dừng" : "Phát";
        present();
      } catch (error) {
        if (!disposed && current === generation) report((error as Error).message, true);
      } finally {
        busy = false;
        if (!disposed) controls();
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
    const current = ++generation;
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
    generation++;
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
  el('sim-show-groups').onchange = draw;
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
    if (!drag) {
      if (touches.size === 0 && run && image) {
        const r = canvas.getBoundingClientRect();
        const mx = ((event.clientX - r.left) * canvas.width) / r.width;
        const my = ((event.clientY - r.top) * canvas.height) / r.height;
        const s = run.state, k = Math.min(canvas.width / s.width, canvas.height / s.height) * zoom;
        const ox = (canvas.width - s.width * k) / 2 + panX;
        const oy = (canvas.height - s.height * k) / 2 + panY;
        let bestGroup: number | null = null, bestDist = 14;
        for (const l of s.signals) {
          if (l[6] < 0) continue;
          const x1 = ox + (l[1] / s.scale) * k, y1 = oy + (l[2] / s.scale) * k;
          const x2 = ox + (l[3] / s.scale) * k, y2 = oy + (l[4] / s.scale) * k;
          const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
          const t = len2 > 0 ? Math.max(0, Math.min(1, ((mx - x1) * dx + (my - y1) * dy) / len2)) : 0;
          const d = Math.hypot(mx - (x1 + t * dx), my - (y1 + t * dy));
          if (d < bestDist) { bestDist = d; bestGroup = l[6]; }
        }
        canvas.style.cursor = bestGroup !== null ? 'pointer' : '';
        if (bestGroup !== null) setHoveredGroup(bestGroup, 'canvas');
        else if (hoverSource === 'canvas') setHoveredGroup(null, null);
      }
      return;
    }
    const r = canvas.getBoundingClientRect();
    panX += ((event.clientX - drag.x) * canvas.width) / r.width;
    panY += ((event.clientY - drag.y) * canvas.height) / r.height;
    drag = { x: event.clientX, y: event.clientY };
    draw();
  };
  canvas.onpointerleave = () => {
    canvas.style.cursor = '';
    if (hoverSource === 'canvas') setHoveredGroup(null, null);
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
      !inspecting &&
      !configurationLoading &&
      !document.hidden &&
      !host.closest("[hidden]") &&
      now - lastInspect > 250
    ) {
      lastInspect = now;
      inspecting = true;
      const current = generation, id = run.id;
      // Background reads must neither consume clicks nor overwrite a newer
      // step/reset/load response when their older snapshot arrives late.
      const live = () => !disposed && current === generation && !busy && run?.id === id;
      void call("inspect", { id })
        .then((next) => {
          if (live()) {
            run = next;
            playing = Boolean(next.playing);
            el("sim-play").textContent = playing ? "Tạm dừng" : "Phát";
            present();
          }
        })
        .catch((error) => {
          if (!live()) return;
          report((error as Error).message, true);
          unavailable();
        })
        .finally(() => {
          inspecting = false;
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
    insights.dispose(); comparison.dispose();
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
