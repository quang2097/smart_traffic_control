import { confirmAction } from "./dialogs";
import { pollWhileVisible } from "./visible-polling";
import { request } from './connection';
import { exportFile } from './export-file';
import { signalName } from './simulation-results';
import { connectionIssue, connectionJson, enrollmentChoices, localGatewaySelected, savedCredentials, wokwiLocalServer, type DeviceCredentials, type Intersection, type PublicTunnel } from './embedded-registration';
type Api = (path: string, body?: unknown) => Promise<any>;
type Device = {
  id: string;
  name: string;
  intersection_id: string;
  intersection_name: string;
  enabled: boolean;
  online: boolean;
  last_seen: string | null;
  nextRedAxis: string;
  reported: {
    phase: string;
    remainingMs: number;
    activeId: number | null;
    fallback?: { phase: string; redAxis: string; remainingMs: number };
  } | null;
  controller_mode?: string;
  simulation_link?: {
    id: string;
    runId: string;
    source: string;
    groups: number[];
  } | null;
  commands: {
    id: number;
    red_axis: string;
    red_seconds: number;
    status: string;
  }[];
};
let dispose = () => {};
export function stopEmbedded() {
  dispose();
  dispose = () => {};
}
const safe = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
const axisNames: Record<string, string> = {
  north_south: "Đỏ Bắc–Nam / xanh Đông–Tây",
  east_west: "Đỏ Đông–Tây / xanh Bắc–Nam",
};
export function mountEmbedded(parent: HTMLElement, api: Api) {
  stopEmbedded();
  const host = document.createElement("section");
  host.className = "embedded-panel";
  parent.append(host);
  host.innerHTML = `<details open><summary>ESP32 · Bộ điều khiển Wokwi</summary><p>Ở chế độ Hàng đợi, khi không có lệnh, ESP32 tự luân phiên hai hướng. Mỗi hướng xanh 30 giây, vàng 3 giây, sau đó cả hai hướng đỏ 2 giây. Lệnh mới bắt đầu sau khi kết thúc pha đỏ toàn phần. Khi hết lệnh, đèn tự quay lại chu kỳ mặc định. Nếu mất liên lạc 10 giây, mạch vẫn hoàn tất lệnh đang chạy rồi dùng chu kỳ mặc định.</p><p class="muted">Dữ liệu bên dưới do thiết bị báo cáo, không phải cảm biến xác nhận đèn. Đăng ký chế độ demo để liên kết một model simulation với một ESP32 trong không gian Mô phỏng. Demo có 4 nhóm đèn và dùng pha Native; mất nguồn mô phỏng sẽ giữ đỏ.</p><label for="embedded-server">Địa chỉ backend mà Wokwi truy cập được<input id="embedded-server" type="url" value="http://host.wokwi.internal:3000"></label><label for="embedded-ca">CA gốc cho HTTPS (để trống khi dùng bộ chứng chỉ tích hợp hoặc HTTP)<textarea id="embedded-ca" rows="2" placeholder="-----BEGIN CERTIFICATE-----"></textarea></label><form id="embedded-enroll"><label for="embedded-intersection">Nút giao<select id="embedded-intersection" name="intersectionId" required><option value="">Đang tải…</option></select></label><label for="embedded-name">Tên ESP32<input id="embedded-name" name="name" required maxlength="120" placeholder="ESP32 Wokwi 01"></label><button type="submit">Đăng ký ESP32</button></form><form id="embedded-system"><h3>Đăng ký hệ thống đèn mới · quản trị viên</h3><label>Tên hệ thống<input name="name" required maxlength="120"></label><label>Vị trí<input name="location" required maxlength="240"></label><label>Chế độ ESP32<select name="controllerMode"><option value="simulation_mirror">Mô phỏng Wokwi · theo pha mô phỏng</option><option value="queue">Hàng đợi timer cục bộ</option></select></label><button type="submit">Tạo nút giao và ESP32</button></form><div id="embedded-credentials" hidden><p>Thông tin kết nối chỉ hiện một lần. Dán JSON một dòng này vào Serial Monitor của ESP32 khi hai hướng đang đỏ. Không đưa token vào mã nguồn Wokwi.</p><textarea id="embedded-json" readonly rows="5" aria-label="Cấu hình Serial ESP32"></textarea></div><div class="dashboard-heading"><h3>Thiết bị & hàng đợi pha</h3><button type="button" id="embedded-refresh">Tải lại thiết bị</button></div><p id="embedded-message" role="status" aria-live="polite"></p><label>Tìm thiết bị<input id="embedded-search" type="search"></label><p id="embedded-count"></p><button type="button" id="embedded-prev">Trang trước</button><button type="button" id="embedded-next">Trang sau</button><div id="embedded-devices"></div></details>`;
  const outer = host.querySelector<HTMLDetailsElement>('details')!;
  const guide = document.createElement('details'); guide.className = 'wokwi-guide';
  guide.innerHTML = `<summary>Hướng dẫn từng bước kết nối mạch ESP32 trên Wokwi (5 bước)</summary><ol><li><strong>Chọn mạng trước khi tạo cấu hình.</strong>Mở Đăng ký thiết bị và chọn đường kết nối.</li><li><strong>Chọn thiết bị.</strong> Dùng mã đã lưu cho ESP32 hiện có và cập nhật địa chỉ máy chủ và CA khi chuyển giữa ngrok và Cloudflare. Nếu mất mã, chọn “Tạo lại mã kết nối”. Với thiết bị mới, chọn Demo để theo dõi tối đa 4 nhóm đèn hoặc Hàng đợi để chuyển giữa 2 nhóm đèn trực tiếp và lệnh thủ công.</li><li><a href="https://wokwi.com/projects/new/esp32" target="_blank" rel="noopener noreferrer">Mở dự án ESP32 trên Wokwi</a>. Dùng các tệp được duy trì cùng phiên bản ứng dụng:<div id="embedded-template-files">${['sketch.ino','StrictController.h','MirrorController.h','diagram.json','libraries.txt'].map(name => `<button type="button" data-template="${name}">Tải ${name}</button>`).join('')}</div></li><li>Dán cấu hình JSON trên một dòng vào Serial Monitor (115200 baud) rồi nhấn Enter. Sau khi khởi động lại, chờ <code>Wi-Fi connected</code>, tiếp theo là <code>ESP32 connected</code>. Trang này sẽ hiện <strong>Có báo cáo mới</strong>. Giữ kín token và không dán vào mã nguồn công khai.</li><li><a href="#simulation">Mở Mô phỏng giao thông</a>, nạp kịch bản hoặc mô hình AI rồi chọn thiết bị ở <strong>Đầu ra ESP32</strong>. Nhấn <strong>Gửi trực tiếp đến ESP32</strong> rồi <strong>Phát</strong>. Với chế độ Hàng đợi, chờ hết chu kỳ mặc định. Nhấn <strong>Ngắt liên kết</strong> để dùng lại lệnh thủ công.</li></ol><p>Kết nối chưa thành công: kiểm tra gateway đã bật, địa chỉ backend có thể truy cập, CA HTTPS và cấu hình Serial. Nút Tải lại thiết bị kiểm tra báo cáo thật từ ESP32.</p><a href="https://docs.wokwi.com/guides/esp32-wifi" target="_blank" rel="noopener noreferrer">Hướng dẫn mạng chính thức của Wokwi</a>`;
  outer.querySelector('summary')!.after(guide);
  const registration = document.createElement('details'); registration.className = 'embedded-registration';
  registration.innerHTML = `<summary>+ Đăng ký thiết bị</summary>
    <label>Đường kết nối<select id="embedded-network"><option value="public">Backend công khai · Public Gateway</option><option value="private">Backend trên máy này · Wokwi VS Code / Private Gateway</option></select></label><p id="embedded-network-help"></p>`;
  const advanced = document.createElement('details'); advanced.innerHTML = '<summary>Kết nối Wokwi & HTTPS nâng cao</summary>';
  for (const label of [...outer.querySelectorAll(':scope > label')]) if (label.querySelector('#embedded-server,#embedded-ca')) advanced.append(label);
  for (const [id, title] of [['embedded-enroll','Đăng ký cho nút giao hiện có'], ['embedded-system','Tạo nút giao và thiết bị mới']]) {
    const step = document.createElement('details'); step.innerHTML = `<summary>${title}</summary>`; step.append(host.querySelector(`#${id}`)!); registration.append(step);
  }
  registration.append(advanced, host.querySelector('#embedded-credentials')!);
  guide.after(registration);
  advanced.open = true;
  const network = host.querySelector<HTMLSelectElement>('#embedded-network')!;
  const serverField = host.querySelector<HTMLInputElement>('#embedded-server')!;
  const caField = host.querySelector<HTMLTextAreaElement>('#embedded-ca')!;
  const caLabel = caField.closest('label')!;
  caLabel.insertAdjacentHTML('beforebegin', `<label hidden id="embedded-tls-label">Xác minh HTTPS
    <select id="embedded-tls"><option value="bundle">JSON ngắn · Bộ chứng chỉ ESP32</option>
    <option value="pem">CA PEM · Gửi chứng chỉ gốc</option></select></label>`);
  advanced.insertAdjacentHTML('beforeend', `<details hidden id="embedded-reuse"><summary>Cập nhật JSON đã lưu</summary>
    <p>Dán JSON Wokwi cũ để giữ ID và token. Trình duyệt cập nhật địa chỉ và CA theo đường kết nối đã chọn. JSON cũ chỉ được xử lý trên máy này.</p>
    <label>JSON cũ<input id="embedded-old-json" type="password" autocomplete="off" spellcheck="false"></label>
    <button id="embedded-rebuild" type="button">Cập nhật JSON</button>
    <p id="embedded-reuse-status" role="status"></p></details>`);
  const tls = host.querySelector<HTMLSelectElement>('#embedded-tls')!;
  const tlsLabel = host.querySelector<HTMLElement>('#embedded-tls-label')!;
  const reuse = host.querySelector<HTMLDetailsElement>('#embedded-reuse')!;
  const oldJson = host.querySelector<HTMLInputElement>('#embedded-old-json')!;
  const reuseStatus = host.querySelector<HTMLElement>('#embedded-reuse-status')!;
  const networkHint = host.querySelector<HTMLElement>('#embedded-network-help')!;
  const enroll = host.querySelector<HTMLFormElement>('#embedded-enroll')!;
  const intersection = host.querySelector<HTMLSelectElement>('#embedded-intersection')!;
  const enrollButton = enroll.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const availability = document.createElement('p');
  availability.setAttribute('role', 'status');
  intersection.parentElement!.after(availability);
  enrollButton.disabled = true;
  const feedback = document.createElement('p');
  feedback.className = 'embedded-feedback';
  feedback.setAttribute('role', 'status');
  feedback.hidden = true;
  function registrationFeedback(form: HTMLFormElement, message: string, error = false) {
    form.append(feedback);
    delete feedback.dataset.connection;
    feedback.textContent = message;
    feedback.hidden = !message;
    feedback.classList.toggle('error', error);
  }
  function managedTunnel() {
    return network.value === 'public' && !!tunnel && serverField.value.trim().replace(/\/$/, '') === tunnel.server;
  }
  function validateConnection(form?: HTMLFormElement) {
    const server = serverField.value.trim();
    const bundle = managedTunnel() && tls.value === 'bundle';
    const ca = bundle ? '' : caField.value.trim();
    const issue = connectionIssue(server, ca, network.value === 'public', tunnel, bundle);
    if (!issue) return { server: new URL(server).origin, ca };
    if (form) {
      registrationFeedback(form, issue.message, true);
      feedback.dataset.connection = issue.field;
    }
    else report(issue.message);
    registration.open = advanced.open = true;
    const field = issue.field === 'ca' ? caField : serverField;
    field.setAttribute('aria-invalid', 'true');
    field.setCustomValidity(issue.message);
    field.focus();
    field.reportValidity();
    return undefined;
  }
  function clearConnectionIssue() {
    if (feedback.dataset.connection) feedback.hidden = true;
    for (const field of [serverField, caField]) {
      field.removeAttribute('aria-invalid');
      field.setCustomValidity('');
    }
  }
  advanced.addEventListener('input', clearConnectionIssue);
  let tunnel: PublicTunnel | undefined;
  function syncTunnel() {
    if (network.value === 'public' && tunnel && !serverField.value) serverField.value = tunnel.server;
    const managed = managedTunnel();
    const local = localGatewaySelected(network.value, serverField.value);
    tlsLabel.hidden = !managed;
    reuse.hidden = !managed && !local;
    caLabel.hidden = local || (managed && tls.value === 'bundle');
    if (!managed || !tunnel) {
      if (!local) oldJson.value = '';
      return;
    }
    if (!caField.value && tunnel.ca) caField.value = tunnel.ca;
    if (tls.value === 'bundle' || caField.value) {
      clearConnectionIssue();
      if (feedback.dataset.connection === 'ca') {
        delete feedback.dataset.connection;
        feedback.hidden = false;
        feedback.textContent = 'Đã sẵn sàng kết nối HTTPS. Nhấn đăng ký lại để lấy cấu hình ESP32.';
        feedback.classList.remove('error');
      }
    }
    const provider = tunnel.provider === 'ngrok' ? 'ngrok' : 'Cloudflare';
    networkHint.textContent = tls.value === 'bundle'
      ? `${provider} · JSON ngắn dùng bộ chứng chỉ có sẵn trên ESP32. Nếu mạch yêu cầu CA, chọn CA PEM rồi sao chép lại JSON.`
      : caField.value
      ? `Đã có địa chỉ ${provider} và CA HTTPS. Nếu đổi đường hầm, hãy cập nhật địa chỉ và CA trên ESP32.`
      : tunnel.useDeviceCa
      ? 'Không tải được CA. Chọn JSON ngắn nếu ESP32 có bộ chứng chỉ tích hợp hoặc nhập CA gốc đã xác minh.'
      : `Đã có địa chỉ ${provider}. Chờ máy chủ lấy CA HTTPS hoặc nhập chứng chỉ gốc trong phần kết nối nâng cao.`;
  }
  const networkHelp = () => {
    clearConnectionIssue();
    const privateGateway = network.value === 'private';
    serverField.value = privateGateway ? wokwiLocalServer : (location.protocol === 'https:' ? location.origin : '');
    serverField.placeholder = privateGateway ? wokwiLocalServer : 'https://backend.example.com';
    oldJson.value = reuseStatus.textContent = '';
    if (privateGateway) caField.value = '';
    networkHint.textContent = privateGateway
      ? 'Chạy Start-Wokwi-Local.ps1 rồi mở mô phỏng trong VS Code (cần bản dùng thử hoặc giấy phép). Trong Wokwi Terminal, dán JSON một dòng rồi nhấn Enter. Bản chạy cục bộ hiển thị cả token nên hãy giữ kín nội dung cửa sổ này. Nếu dùng trình duyệt, cần bật Private IoT Gateway của gói trả phí. Chọn Cập nhật JSON đã lưu để giữ mã thiết bị.'
      : 'Public Gateway không truy cập localhost hoặc mạng nội bộ. Nhập địa chỉ backend HTTPS công khai. Với HTTPS, điền CA chứng thực trong phần kết nối bên dưới.';
    syncTunnel();
  };
  serverField.oninput = () => {
    if (network.value === 'private') { syncTunnel(); return; }
    if (!tunnel || network.value !== 'public') return;
    if (!managedTunnel()) {
      if (caField.value === tunnel.ca) caField.value = '';
      networkHint.textContent = 'Nhập địa chỉ backend công khai và CA tương ứng nếu dùng HTTPS.';
    }
    syncTunnel();
  };
  network.onchange = networkHelp; networkHelp();
  guide.querySelector('#embedded-template-files')!.addEventListener('click', async event => {
    const name = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-template]')?.dataset.template;
    if (!name) return;
    // Use the shared client bridge on Desktop/Android, so authenticated downloads
    // work for every supported client rather than opening a different cookie jar.
    try {
      const result = await request('/api/embedded/template/' + name);
      if (result.status !== 200) throw new Error('Không tải được tệp mẫu.');
      const content = result.data.content;
      if (typeof content !== 'string') throw new Error('Tệp mẫu không hợp lệ.');
      report(await exportFile(new Blob([content], {type: 'text/plain'}), name));
    } catch (error) { report((error as Error).message); }
  });
  const help = document.createElement('details'); help.innerHTML = '<summary>Cách hoạt động của pha và nguồn dữ liệu</summary>';
  for (const text of [...outer.querySelectorAll(':scope > p')].slice(0, 2)) help.append(text);
  outer.append(help);
  host.querySelector('#embedded-credentials')!.insertAdjacentHTML('beforeend', '<button type="button" id="embedded-copy">Sao chép cấu hình</button><button type="button" id="embedded-done">Đã lưu · ẩn thông tin kết nối</button>');
  host.querySelector<HTMLButtonElement>('#embedded-copy')!.onclick = async () => {
    try { await navigator.clipboard.writeText(host.querySelector<HTMLTextAreaElement>('#embedded-json')!.value); report('Đã sao chép cấu hình. Giữ kín mã kết nối.'); }
    catch { host.querySelector<HTMLTextAreaElement>('#embedded-json')!.select(); report('Chọn Sao chép trong trình đơn của thiết bị.'); }
  };
  let credentialDeviceId: string | undefined;
  function clearCredentials() {
    credentialDeviceId = undefined;
    oldJson.value = '';
    reuseStatus.textContent = '';
    host.querySelector<HTMLTextAreaElement>('#embedded-json')!.value = '';
    host.querySelector<HTMLElement>('#embedded-credentials')!.hidden = true;
    feedback.hidden = true;
  }
  host.querySelector<HTMLButtonElement>('#embedded-done')!.onclick = () => {
    clearCredentials();
    registration.open = false;
  };
  let devices: Device[] = [],
    busy = false,
    refreshPending = false,
    disposed = false;
  let junctions: Intersection[] | undefined;
  let devicesReady = false;
  function refreshChoices() {
    if (!junctions || !devicesReady) return;
    const previous = intersection.value;
    const choices = enrollmentChoices(junctions, devices);
    const available = choices.filter(choice => !choice.taken);
    intersection.replaceChildren(
      new Option(available.length ? 'Chọn nút giao' : 'Không có nút giao trống', ''),
      ...choices.map(choice => {
        const option = new Option(choice.label, choice.id);
        option.disabled = choice.taken;
        return option;
      }),
    );
    intersection.value = available.some(choice => choice.id === previous) ? previous : '';
    availability.textContent = !choices.length
      ? 'Chưa có nút giao. Chọn “Tạo nút giao và thiết bị mới” bên dưới.'
      : !available.length
        ? 'Tất cả nút giao đã có ESP32. Mở “Điều khiển & quản lý thiết bị” để tạo lại mã kết nối hoặc xóa thiết bị cũ.'
        : 'Mỗi nút giao chỉ đăng ký được một ESP32. Các nút giao đã có thiết bị được đánh dấu trong danh sách.';
    enrollButton.disabled = !available.length || enroll.dataset.submitting === 'true';
  }
  let page = 0;
  const matches = (d: Device) =>
    `${d.name} ${d.intersection_name} ${d.id}`
      .toLowerCase()
      .includes(
        host
          .querySelector<HTMLInputElement>("#embedded-search")!
          .value.toLowerCase(),
      );
  const editedDirections = new Set<string>();
  host.addEventListener("change", (event) => {
    const field = event.target as HTMLSelectElement;
    if (field.name === "redAxis")
      editedDirections.add(
        field.closest<HTMLFormElement>("form")!.dataset.enqueue!,
      );
  });
  const report = (message: string) => {
    host.querySelector("#embedded-message")!.textContent = message;
  };
  const output = host.querySelector<HTMLTextAreaElement>('#embedded-json')!;
  const credentials = (data: DeviceCredentials, target: { server: string; ca: string }) => {
    output.value = connectionJson(target.server, data, target.ca);
    credentialDeviceId = data.deviceId;
    try { sessionStorage.setItem('smart-traffic.wokwi-device', data.deviceId); } catch { /* Keep the JSON visible. */ }
    registration.open = true;
    host.querySelector<HTMLElement>("#embedded-credentials")!.hidden = false;
    host.querySelector<HTMLElement>("#embedded-credentials")!.scrollIntoView({ block: "center" });
    report("Sao chép và lưu cấu hình ở nơi riêng tư, sau đó ẩn thông tin.");
  };
  // Changing the certificate format never requests another device token.
  function refreshFormat() {
    if (!credentialDeviceId || !output.value || !managedTunnel()) return;
    const current = JSON.parse(output.value);
    if (current.server !== tunnel?.server) return;
    const target = validateConnection();
    if (!target) return;
    output.value = connectionJson(target.server, { ...current, controllerMode: current.mode }, target.ca);
  }
  tls.onchange = () => { syncTunnel(); refreshFormat(); };
  caField.onchange = refreshFormat;
  host.querySelector<HTMLButtonElement>('#embedded-rebuild')!.onclick = () => {
    reuseStatus.textContent = '';
    if (!managedTunnel() && !localGatewaySelected(network.value, serverField.value)) return;
    const target = validateConnection();
    if (!target) return;
    try {
      const data = savedCredentials(oldJson.value, devices);
      credentials(data, target);
      reuseStatus.textContent = 'Đã cập nhật JSON bên dưới. Token không thay đổi.';
    } catch (error) {
      reuseStatus.textContent = (error as Error).message;
    } finally {
      oldJson.value = '';
    }
  };
  function updateTelemetry() {
    for (const device of devices) {
      const card = host.querySelector<HTMLElement>(`[data-esp="${device.id}"]`);
      if (!card) continue;
      const state = device.reported;
      const mirror = device.controller_mode === "simulation_mirror";
      card.querySelector<HTMLFormElement>("[data-enqueue]")!.hidden = mirror || Boolean(device.simulation_link);
      card.querySelector<HTMLElement>("[data-unlink]")!.hidden =
        !device.simulation_link;
      const phaseNames: Record<string, string> = {
        waiting: "Giữ đỏ toàn phần",
        green: "Pha đỏ/xanh đang khóa",
        yellow: "Chuyển vàng 3s",
        clearance: "Đỏ toàn phần 2s",
      };
      const local = state?.fallback;
      const moving = local?.redAxis === 'east_west' ? 'Bắc–Nam' : 'Đông–Tây';
      const localPhase = local?.phase === 'clearance' ? 'Đỏ toàn phần'
        : `${moving} ${local?.phase === 'yellow' ? 'vàng' : 'xanh'}`;
      const waiting = device.commands.find(c => c.status === 'offered' || c.status === 'queued');
      card.querySelector("[data-telemetry]")!.textContent = device.simulation_link && !mirror
        ? `Đã liên kết với mô phỏng · ${!device.online ? 'ngoại tuyến' : local ? 'đang hoàn tất chu kỳ mặc định' : 'nhận pha đèn trực tiếp'}. Ngắt liên kết để gửi lệnh thủ công.`
        : mirror
        ? `Demo Native · ${device.enabled ? (device.online ? "có báo cáo mới" : "báo cáo cũ / ngoại tuyến") : "đã tắt"} · ${device.simulation_link ? "đã liên kết · nhóm " + device.simulation_link.groups.map((g) => g + 1).join(", ") : "chưa liên kết mô phỏng"} · ${((state as any)?.phases || []).map((phase: number, i: number) => `Cụm ${'ABCD'[i]}: ${signalName(phase)}`).join(' · ') || "chưa có báo cáo đèn"}`
        : !device.enabled
          ? "Thiết bị đã tắt trên máy chủ. Pha đã nhận vẫn hoàn tất theo timer cục bộ."
          : device.online && local
            ? `Chu kỳ mặc định · ${localPhase} · còn ${Math.ceil(local.remainingMs / 1000)} giây khi báo cáo. ${waiting ? `Lệnh #${waiting.id} chờ hết pha đỏ toàn phần.` : 'Hai hướng tự luân phiên.'}`
          : device.online
            ? `${phaseNames[state?.phase || ""] || "Đang kết nối"} · còn ${Math.ceil((state?.remainingMs || 0) / 1000)}s tại lần báo cáo cuối · lệnh ${state?.activeId || "—"}`
            : "Chưa có báo cáo mới. ESP32 đã cấu hình có thể đang chạy chu kỳ dự phòng. Xem đèn và Serial Monitor trên Wokwi.";
      card.querySelector("[data-seen]")!.textContent = device.last_seen
        ? `Thiết bị báo cáo: ${new Date(device.last_seen).toLocaleString("vi-VN")} · ${device.online ? "Có báo cáo mới" : "Dữ liệu cũ / ngoại tuyến"}`
        : "Chưa kết nối lần nào.";
      card.querySelector("[data-commands]")!.innerHTML = device.commands.length
        ? device.commands
            .map(
              (command) =>
                `<li>#${command.id} · ${axisNames[command.red_axis]} · ${command.red_seconds}s · ${safe(({queued:"Chờ gửi",offered:"Đã gửi",started:"Đang chạy",completed:"Hoàn tất",aborted:"Đã hủy"} as Record<string,string>)[command.status] || command.status)}</li>`,
            )
            .join("")
        : "<li>Chưa có lệnh từ máy chủ.</li>";
      const select = card.querySelector<HTMLSelectElement>("[name=redAxis]")!;
      const submitting =
        card.querySelector<HTMLFormElement>("[data-enqueue]")!.dataset
          .submitting === "true";
      card
        .querySelectorAll<
          HTMLButtonElement | HTMLInputElement | HTMLSelectElement
        >("[data-enqueue] input,[data-enqueue] select,[data-enqueue] button")
        .forEach((field) => {
          field.disabled = !device.enabled || submitting;
        });
      const toggle = card.querySelector<HTMLButtonElement>("[data-enabled]")!;
      toggle.textContent = device.enabled
        ? "Tắt thiết bị trên máy chủ"
        : "Bật lại thiết bị";
      card.querySelector<HTMLButtonElement>("[data-cancel]")!.disabled =
        !device.commands.some((command) => command.status === "queued");
      if (!editedDirections.has(device.id) && document.activeElement !== select)
        select.value = device.nextRedAxis;
    }
  }
  async function load(redraw = false): Promise<void> {
    if (busy) {
      // A poll started before registration may still return the old device list.
      if (redraw) refreshPending = true;
      return;
    }
    busy = true;
    try {
      const result = await api("/api/embedded/devices");
      if (disposed || !host.isConnected) return;
      if (result.tunnel?.server !== tunnel?.server || result.tunnel?.ca !== tunnel?.ca || result.tunnel?.useDeviceCa !== tunnel?.useDeviceCa) {
        if (managedTunnel() && tunnel?.server !== result.tunnel?.server) {
          serverField.value = '';
          caField.value = '';
        }
        tunnel = result.tunnel;
        syncTunnel();
        if (tls.value === 'pem' && tunnel?.ca) refreshFormat();
      }
      const changed =
        !devicesReady || devices.length !== result.devices.length ||
        devices.some((device, index) => device.id !== result.devices[index].id);
      devices = result.devices;
      devicesReady = true;
      if (changed) refreshChoices();
      const filtered = devices.filter(matches);
      page = Math.min(page, Math.max(0, Math.ceil(filtered.length / 10) - 1));
      host.querySelector("#embedded-count")!.textContent =
        `${devices.length} hệ thống · trang ${page + 1}/${Math.max(1, Math.ceil(filtered.length / 10))}`;
      host.querySelector<HTMLButtonElement>("#embedded-prev")!.disabled =
        page === 0;
      host.querySelector<HTMLButtonElement>("#embedded-next")!.disabled =
        (page + 1) * 10 >= filtered.length;
      if (redraw || changed) editedDirections.clear();
      if (redraw || changed)
        host.querySelector("#embedded-devices")!.innerHTML =
          devices
            .filter(matches)
            .slice(page * 10, (page + 1) * 10)
            .map(
              (device) =>
                `<article class="intersection-card" data-esp="${device.id}"><h3>${safe(device.name)} · ${safe(device.intersection_name)}</h3><p class="muted">ID: ${device.id}</p><p data-telemetry></p><p data-seen class="muted"></p><details class="device-controls"><summary>Điều khiển & quản lý thiết bị</summary><form data-enqueue="${device.id}"><label>Hướng đỏ cho pha tiếp theo<select name="redAxis"><option value="north_south">${axisNames.north_south}</option><option value="east_west">${axisNames.east_west}</option></select></label><label>Thời gian giữ pha (giây)<input type="number" name="redSeconds" min="10" max="180" value="30" required></label><button type="submit">Thêm pha kế tiếp · không đổi timer hiện tại</button></form><ol data-commands></ol><button type="button" data-rotate="${device.id}">Tạo lại mã kết nối</button></details></article>`,
            )
            .join("") || "<p>Chưa đăng ký ESP32.</p>";
      if (redraw || changed)
        for (const device of devices
          .filter(matches)
          .slice(page * 10, (page + 1) * 10))
          host
            .querySelector(`[data-esp="${device.id}"] .device-controls`)!
            .insertAdjacentHTML(
              "beforeend",
              `<button type="button" data-live-device="${device.id}">Chọn cho mô phỏng</button><button type="button" data-unlink="${device.id}" hidden>Gỡ liên kết mô phỏng</button><button type="button" data-enabled="${device.id}"></button><button type="button" data-cancel="${device.id}">Hủy các pha chưa gửi đến ESP32</button><button type="button" data-device-history="${device.id}">Lịch sử quản lý thiết bị</button><p class="muted">Hủy chỉ áp dụng cho lệnh chưa gửi. Pha đã gửi, timer đang chạy, vàng và đỏ toàn phần giữ nguyên.</p><ol data-device-events></ol>
              <button type="button" class="danger" data-delete-device="${device.id}">Xóa thiết bị</button>`,
            );
      updateTelemetry();
    } catch (error) {
      if (!disposed && host.isConnected) {
        if (!devicesReady) availability.textContent = 'Không tải được danh sách ESP32. ' + (error as Error).message;
        report((error as Error).message);
        host.querySelectorAll("[data-telemetry]").forEach((node) => {
          node.textContent = "Không có dữ liệu mới · mất kết nối máy chủ.";
        });
      }
    } finally {
      busy = false;
      if (refreshPending && !disposed) {
        refreshPending = false;
        await load(true);
      }
    }
  }
  host.addEventListener("submit", async (event) => {
    event.preventDefault();
    event.stopPropagation();
    const form = event.target as HTMLFormElement,
      button = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    if (form.dataset.submitting === 'true') return;
    const registering = form.id === 'embedded-system' || form === enroll;
    button.disabled = true;
    const data = new FormData(form);
    form.dataset.submitting = "true";
    try {
      const target = registering ? validateConnection(form) : undefined;
      if (registering) {
        if (!target) return;
        if (!String(data.get('name') ?? '').trim()) throw new Error('Nhập tên hợp lệ, không chỉ gồm khoảng trắng.');
        registrationFeedback(form, 'Đang đăng ký ESP32…');
      }
      if (target && form.id === "embedded-system") {
        credentials(
          await api("/api/embedded/systems", {
            name: data.get("name"),
            location: data.get("location"),
            controllerMode: data.get("controllerMode"),
          }),
          target,
        );
      } else if (target && form.id === "embedded-enroll") {
        credentials(
          await api("/api/embedded/devices", {
            intersectionId: data.get("intersectionId"),
            name: data.get("name"),
          }),
          target,
        );
      } else {
        await api(`/api/embedded/devices/${form.dataset.enqueue}/queue`, {
          redAxis: data.get("redAxis"),
          redSeconds: Number(data.get("redSeconds")),
          requestId: crypto.randomUUID(),
        });
        editedDirections.delete(form.dataset.enqueue!);
        report(
          "Đã xếp hàng pha mới. Timer đang chạy trên ESP32 không thay đổi.",
        );
        await load();
      }
      if (registering) {
        registrationFeedback(form, 'Đã đăng ký ESP32. Sao chép cấu hình Serial bên dưới trước khi rời trang.');
        form.reset();
        await load(true);
        if (form.id === 'embedded-system') await intersections();
      }
    } catch (error) {
      if (registering) {
        registrationFeedback(form, (error as Error).message, true);
        if ((error as { status?: number }).status === 409) await Promise.all([load(true), intersections()]);
      } else report((error as Error).message);
    } finally {
      delete form.dataset.submitting;
      if (!disposed && form.dataset.enqueue) updateTelemetry();
      else if (form === enroll) refreshChoices();
      else button.disabled = false;
    }
  });
  async function deleteDevice(device: Device, button: HTMLButtonElement) {
    const confirmed = await confirmAction(
      `Xóa thiết bị “${device.name}”?`,
      `Nút giao “${device.intersection_name}” và chu kỳ đèn sẽ được giữ lại. Mã kết nối sẽ hết hiệu lực. Hàng đợi, lịch sử thiết bị và liên kết mô phỏng sẽ bị xóa vĩnh viễn. Lệnh đã nhận trên ESP32 vẫn có thể chạy.`,
      'Xóa thiết bị',
    );
    if (!confirmed || disposed) return;
    button.disabled = true;
    const status = host.querySelector<HTMLElement>('#embedded-message')!;
    try {
      await api(`/api/embedded/devices/${device.id}/delete`, { deviceId: device.id });
      editedDirections.delete(device.id);
      if (credentialDeviceId === device.id) clearCredentials();
      try {
        const key = 'smart-traffic.wokwi-device';
        if (sessionStorage.getItem(key) === device.id) sessionStorage.removeItem(key);
      } catch { /* Storage is optional. */ }
      if (disposed) return;
      report(`Đã xóa thiết bị “${device.name}”. Bạn có thể đăng ký ESP32 mới cho nút giao “${device.intersection_name}”.`);
      await Promise.all([load(true), intersections()]);
    } catch (error) {
      if (disposed) return;
      report((error as Error).message);
      if ((error as { status?: number }).status === 404) await load(true);
    } finally {
      button.disabled = false;
      if (!disposed) {
        status.tabIndex = -1;
        status.focus();
      }
    }
  }
  host.addEventListener("click", async (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
      "[data-rotate],[data-enabled],[data-cancel],[data-device-history],[data-live-device],[data-unlink],[data-delete-device]",
    );
    if (!button) return;
    if (button.dataset.liveDevice) {
      const selected = devices.find(d => d.id === button.dataset.liveDevice);
      if (!selected?.enabled) { report('Hãy bật thiết bị trước khi chọn.'); return; }
      sessionStorage.setItem('smart-traffic.wokwi-device', selected.id);
      window.dispatchEvent(new CustomEvent('traffic-device-selected', { detail: selected.id }));
      report(`Đã chọn ${selected.name}. Trong Mô phỏng giao thông, nhấn “Gửi trực tiếp đến ESP32” để liên kết.`);
      return;
    }
    if (button.dataset.deleteDevice) {
      const device = devices.find(d => d.id === button.dataset.deleteDevice);
      if (device) await deleteDevice(device, button);
      return;
    }
    const target = button.dataset.rotate ? validateConnection() : undefined;
    if (button.dataset.rotate && !target) return;
    if (button.dataset.rotate && !await confirmAction('Tạo lại mã kết nối?', 'Mã hiện tại sẽ hết hiệu lực. Bạn cần cập nhật cấu hình trên ESP32 bằng mã mới được hiển thị một lần.', 'Tạo lại mã')) return;
    if (button.dataset.unlink && !await confirmAction('Gỡ liên kết mô phỏng?', 'Thiết bị sẽ ngừng nhận pha mô phỏng. Chế độ Demo giữ đỏ và chế độ Hàng đợi trở về chu kỳ mặc định.', 'Gỡ liên kết')) return;
    if (disposed) return;
    button.disabled = true;
    try {
      if (button.dataset.unlink) {
        const device = devices.find((d) => d.id === button.dataset.unlink)!;
        await api(`/api/embedded/devices/${device.id}/unlink`, {
          linkId: device.simulation_link!.id,
        });
        await load();
      } else if (button.dataset.rotate && target)
        credentials(
          await api(
            `/api/embedded/devices/${button.dataset.rotate}/credential`,
            {},
          ),
          target,
        );
      else if (button.dataset.deviceHistory) {
        const result = await api(
          `/api/embedded/devices/${button.dataset.deviceHistory}/history`,
        );
        if (disposed) return;
        button
          .closest("[data-esp]")!
          .querySelector("[data-device-events]")!.innerHTML =
          result.events
            .map(
              (entry: {
                action: string;
                actor_name: string | null;
                created_at: string;
              }) =>
                `<li>${safe(entry.action)} · ${safe(entry.actor_name || "Tài khoản đã xóa")} · ${safe(new Date(entry.created_at).toLocaleString("vi-VN"))}</li>`,
            )
            .join("") || "<li>Chưa có lịch sử.</li>";
      } else {
        const id = button.dataset.enabled || button.dataset.cancel!;
        const device = devices.find((device) => device.id === id)!;
        const result = await api(
          `/api/embedded/devices/${id}/${button.dataset.enabled ? "enabled" : "cancel-queued"}`,
          button.dataset.enabled ? { enabled: !device.enabled } : {},
        );
        if (disposed) return;
        report(
          `Đã cập nhật thiết bị · hủy ${result.cancelled.length} pha chưa gửi. Pha đã nhận trên ESP32 giữ nguyên timer.`,
        );
        editedDirections.delete(id);
        await load();
      }
    } catch (error) {
      report((error as Error).message);
    } finally {
      button.disabled = false;
    }
  });
  host.querySelector("#embedded-refresh")!.addEventListener("click", () => {
    void load(true);
    void intersections();
  });
  async function intersections() {
    try {
      const result = await api("/api/traffic/intersections");
      if (disposed || !host.isConnected) return;
      junctions = result.intersections;
      refreshChoices();
    } catch (error) {
      availability.textContent = 'Không tải được các nút giao. Nhấn “Tải lại thiết bị” để thử lại. ' + (error as Error).message;
      report((error as Error).message);
    }
  }
  const enrollStep = enroll.closest('details')!;
  enrollStep.addEventListener('toggle', () => { if (enrollStep.open) void intersections(); });
  host.querySelector("#embedded-search")!.addEventListener("input", () => {
    page = 0;
    void load(true);
  });
  host.querySelector("#embedded-prev")!.addEventListener("click", () => {
    page = Math.max(0, page - 1);
    void load(true);
  });
  host.querySelector("#embedded-next")!.addEventListener("click", () => {
    page++;
    void load(true);
  });
  void load(true);
  void intersections();
  const stopPolling = pollWhileVisible(host, () => {
    void load();
  });
  dispose = () => {
    disposed = true;
    stopPolling();
    host.remove();
  };
}
