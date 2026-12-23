import { confirmAction } from "./dialogs";
import { pollWhileVisible } from "./visible-polling";
import { request } from './connection';
import { exportFile } from './export-file';
import { signalName } from './simulation-results';
type Api = (path: string, body?: unknown) => Promise<any>;
type Device = {
  id: string;
  name: string;
  intersection_name: string;
  enabled: boolean;
  online: boolean;
  last_seen: string | null;
  nextRedAxis: string;
  reported: {
    phase: string;
    remainingMs: number;
    activeId: number | null;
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
  host.innerHTML = `<details open><summary>ESP32 · Bộ điều khiển Wokwi</summary><p>Thời gian hiện tại được khóa trên ESP32. Chỉ thêm lệnh cho pha kế tiếp; không chỉnh sửa pha đang chạy. Sau mỗi pha có vàng 3s và đỏ toàn phần 2s. Chưa có lệnh mới hoặc mất kết nối: giữ đỏ toàn phần sau khi hoàn thành pha hiện tại.</p><p class="muted">Dữ liệu bên dưới do thiết bị báo cáo, không phải cảm biến xác nhận đèn. Đăng ký chế độ demo để liên kết một model simulation với một ESP32 trong không gian Mô phỏng. Demo có 4 nhóm đèn và dùng pha Native; mất nguồn mô phỏng sẽ giữ đỏ.</p><label for="embedded-server">Địa chỉ backend mà Wokwi truy cập được<input id="embedded-server" type="url" value="http://host.wokwi.internal:3000"></label><label for="embedded-ca">CA cho HTTPS (để trống nếu dùng HTTP qua private gateway)<textarea id="embedded-ca" rows="2" placeholder="-----BEGIN CERTIFICATE-----"></textarea></label><form id="embedded-enroll"><label for="embedded-intersection">Nút giao<select id="embedded-intersection" name="intersectionId" required><option value="">Đang tải…</option></select></label><label for="embedded-name">Tên ESP32<input id="embedded-name" name="name" required maxlength="120" placeholder="ESP32 Wokwi 01"></label><button type="submit">Đăng ký ESP32</button></form><form id="embedded-system"><h3>Đăng ký hệ thống đèn mới · quản trị viên</h3><label>Tên hệ thống<input name="name" required maxlength="120"></label><label>Vị trí<input name="location" required maxlength="240"></label><label>Chế độ ESP32<select name="controllerMode"><option value="simulation_mirror">Mô phỏng Wokwi · theo pha mô phỏng</option><option value="queue">Hàng đợi timer cục bộ</option></select></label><button type="submit">Tạo nút giao và ESP32</button></form><div id="embedded-credentials" hidden><p>Thông tin kết nối chỉ hiện một lần. Dán JSON một dòng này vào Serial Monitor của ESP32 khi hai hướng đang đỏ. Không đưa token vào mã nguồn Wokwi.</p><textarea id="embedded-json" readonly rows="5" aria-label="Cấu hình Serial ESP32"></textarea></div><div class="dashboard-heading"><h3>Thiết bị & hàng đợi pha</h3><button type="button" id="embedded-refresh">Tải lại thiết bị</button></div><p id="embedded-message" role="status" aria-live="polite"></p><label>Tìm thiết bị<input id="embedded-search" type="search"></label><p id="embedded-count"></p><button type="button" id="embedded-prev">Trang trước</button><button type="button" id="embedded-next">Trang sau</button><div id="embedded-devices"></div></details>`;
  const outer = host.querySelector<HTMLDetailsElement>('details')!;
  const guide = document.createElement('details'); guide.className = 'wokwi-guide';
  guide.innerHTML = `<summary>Hướng dẫn từng bước kết nối mạch ESP32 trên Wokwi (5 bước)</summary><ol><li><strong>Chọn mạng trước khi tạo cấu hình.</strong><label>Đường kết nối<select id="embedded-network"><option value="public">Backend công khai · Public Gateway</option><option value="private">Backend trên máy này · Private Gateway (gói trả phí)</option></select></label><p id="embedded-network-help"></p></li><li><strong>Tạo nút giao và ESP32</strong> với chế độ Demo bên dưới.</li><li><a href="https://wokwi.com/projects/new/esp32" target="_blank" rel="noopener noreferrer">Mở dự án ESP32 trên Wokwi</a>. Dùng các tệp được duy trì cùng phiên bản ứng dụng:<div id="embedded-template-files">${['sketch.ino','StrictController.h','MirrorController.h','diagram.json','libraries.txt'].map(name => `<button type="button" data-template="${name}">Tải ${name}</button>`).join('')}</div></li><li>Sao chép cấu hình riêng tư và dán một dòng vào Serial Monitor. Chờ thiết bị báo cáo <strong>Có báo cáo mới</strong>. Token chỉ xuất hiện một lần; không dán vào mã nguồn công khai.</li><li><a href="#simulation">Mở Mô phỏng giao thông</a>, nạp ví dụ và nhấn Kết nối Wokwi. Ứng dụng chờ báo cáo rồi tự liên kết; nhấn Phát để hiển thị pha đèn.</li></ol><p>Kết nối chưa thành công: kiểm tra gateway đã bật, địa chỉ backend có thể truy cập, CA HTTPS và cấu hình Serial. Nút Tải lại thiết bị kiểm tra báo cáo thật từ ESP32.</p><a href="https://docs.wokwi.com/guides/esp32-wifi" target="_blank" rel="noopener noreferrer">Hướng dẫn mạng chính thức của Wokwi</a>`;
  outer.querySelector('summary')!.after(guide);
  const registration = document.createElement('details'); registration.className = 'embedded-registration';
  registration.innerHTML = '<summary>+ Đăng ký thiết bị</summary>';
  const advanced = document.createElement('details'); advanced.innerHTML = '<summary>Kết nối Wokwi & HTTPS nâng cao</summary>';
  for (const label of [...outer.querySelectorAll(':scope > label')]) if (label.querySelector('#embedded-server,#embedded-ca')) advanced.append(label);
  for (const [id, title] of [['embedded-enroll','Đăng ký cho nút giao hiện có'], ['embedded-system','Tạo nút giao và thiết bị mới']]) {
    const step = document.createElement('details'); step.innerHTML = `<summary>${title}</summary>`; step.append(host.querySelector(`#${id}`)!); registration.append(step);
  }
  registration.append(advanced, host.querySelector('#embedded-credentials')!);
  outer.append(registration);
  advanced.open = true;
  const network = host.querySelector<HTMLSelectElement>('#embedded-network')!;
  const serverField = host.querySelector<HTMLInputElement>('#embedded-server')!;
  const networkHelp = () => {
    const privateGateway = network.value === 'private';
    serverField.value = privateGateway ? 'http://host.wokwi.internal:3000' : (location.protocol === 'https:' ? location.origin : '');
    serverField.placeholder = privateGateway ? 'http://host.wokwi.internal:3000' : 'https://backend.example.com';
    host.querySelector('#embedded-network-help')!.textContent = privateGateway
      ? 'Cần gói Wokwi trả phí và ứng dụng Private IoT Gateway chạy trên máy này. Bật Private Gateway trong Wokwi; host.wokwi.internal trỏ tới máy này.'
      : 'Public Gateway không truy cập localhost hoặc mạng nội bộ. Nhập địa chỉ backend HTTPS công khai. Với HTTPS, điền CA chứng thực trong phần kết nối bên dưới.';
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
  outer.append(registration, help);
  host.querySelector('#embedded-credentials')!.insertAdjacentHTML('beforeend', '<button type="button" id="embedded-copy">Sao chép cấu hình</button><button type="button" id="embedded-done">Đã lưu · ẩn thông tin kết nối</button>');
  host.querySelector<HTMLButtonElement>('#embedded-copy')!.onclick = async () => {
    try { await navigator.clipboard.writeText(host.querySelector<HTMLTextAreaElement>('#embedded-json')!.value); report('Đã sao chép cấu hình. Giữ kín mã kết nối.'); }
    catch { host.querySelector<HTMLTextAreaElement>('#embedded-json')!.select(); report('Chọn Sao chép trong trình đơn của thiết bị.'); }
  };
  host.querySelector<HTMLButtonElement>('#embedded-done')!.onclick = () => { host.querySelector<HTMLTextAreaElement>('#embedded-json')!.value = ''; host.querySelector<HTMLElement>('#embedded-credentials')!.hidden = true; registration.open = false; };
  let devices: Device[] = [],
    busy = false,
    disposed = false;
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
  const credentials = (data: any) => {
    if (data.controllerMode === 'simulation_mirror') sessionStorage.setItem('smart-traffic.wokwi-device', data.deviceId);
    const server = host
      .querySelector<HTMLInputElement>("#embedded-server")!
      .value.trim();
    const ca = host
      .querySelector<HTMLTextAreaElement>("#embedded-ca")!
      .value.trim();
    registration.open = true;
    host.querySelector<HTMLElement>("#embedded-credentials")!.hidden = false;
    host.querySelector<HTMLElement>("#embedded-credentials")!.scrollIntoView({ block: "nearest" });
    host.querySelector<HTMLTextAreaElement>("#embedded-json")!.value =
      JSON.stringify({
        server,
        deviceId: data.deviceId,
        token: data.token,
        mode: data.controllerMode || "queue",
        ssid: "Wokwi-GUEST",
        password: "",
        ...(ca ? { ca } : {}),
      });
    report("Đã tạo thông tin kết nối. Sao chép và lưu ở nơi riêng tư, sau đó ẩn thông tin.");
  };
  function updateTelemetry() {
    for (const device of devices) {
      const card = host.querySelector<HTMLElement>(`[data-esp="${device.id}"]`);
      if (!card) continue;
      const state = device.reported;
      const mirror = device.controller_mode === "simulation_mirror";
      card.querySelector<HTMLFormElement>("[data-enqueue]")!.hidden = mirror;
      card.querySelector<HTMLElement>("[data-unlink]")!.hidden =
        !device.simulation_link;
      const phaseNames: Record<string, string> = {
        waiting: "Giữ đỏ toàn phần",
        green: "Pha đỏ/xanh đang khóa",
        yellow: "Chuyển vàng 3s",
        clearance: "Đỏ toàn phần 2s",
      };
      card.querySelector("[data-telemetry]")!.textContent = mirror
        ? `Demo Native · ${device.enabled ? (device.online ? "có báo cáo mới" : "báo cáo cũ / ngoại tuyến") : "đã tắt"} · ${device.simulation_link ? "đã liên kết · nhóm " + device.simulation_link.groups.map((g) => g + 1).join(", ") : "chưa liên kết mô phỏng"} · ${((state as any)?.phases || []).map((phase: number, i: number) => `Cụm ${'ABCD'[i]}: ${signalName(phase)}`).join(' · ') || "chưa có báo cáo đèn"}`
        : !device.enabled
          ? "Thiết bị đã tắt trên máy chủ. Pha đã nhận vẫn hoàn tất theo timer cục bộ."
          : device.online
            ? `${phaseNames[state?.phase || ""] || "Đang kết nối"} · còn ${Math.ceil((state?.remainingMs || 0) / 1000)}s tại lần báo cáo cuối · lệnh ${state?.activeId || "—"}`
            : "Chưa có báo cáo mới / ngoại tuyến. ESP32 tự hoàn thành timer và giữ đỏ khi hết lệnh.";
      card.querySelector("[data-seen]")!.textContent = device.last_seen
        ? `Thiết bị báo cáo: ${new Date(device.last_seen).toLocaleString("vi-VN")} · ${device.online ? "Có báo cáo mới" : "Dữ liệu cũ / ngoại tuyến"}`
        : "Chưa kết nối lần nào.";
      card.querySelector("[data-commands]")!.innerHTML = device.commands.length
        ? device.commands
            .map(
              (command) =>
                `<li>#${command.id} · ${axisNames[command.red_axis]} · ${command.red_seconds}s · ${safe(({queued:"Chờ gửi",sent:"Đã gửi",active:"Đang chạy",completed:"Hoàn tất",cancelled:"Đã hủy"} as Record<string,string>)[command.status] || command.status)}</li>`,
            )
            .join("")
        : "<li>Chưa có lệnh. Thêm pha để bắt đầu.</li>";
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
  async function load(redraw = false) {
    if (busy) return;
    busy = true;
    try {
      const result = await api("/api/embedded/devices");
      if (disposed || !host.isConnected) return;
      const changed =
        devices.length !== result.devices.length ||
        devices.some((device, index) => device.id !== result.devices[index].id);
      devices = result.devices;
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
              `<button type="button" data-unlink="${device.id}" hidden>Gỡ liên kết mô phỏng</button><button type="button" data-enabled="${device.id}"></button><button type="button" data-cancel="${device.id}">Hủy các pha chưa gửi đến ESP32</button><button type="button" data-device-history="${device.id}">Lịch sử quản lý thiết bị</button><p class="muted">Hủy chỉ áp dụng cho lệnh chưa gửi. Pha đã gửi, timer đang chạy, vàng và đỏ toàn phần giữ nguyên.</p><ol data-device-events></ol>`,
            );
      updateTelemetry();
    } catch (error) {
      if (!disposed && host.isConnected) {
        report((error as Error).message);
        host.querySelectorAll("[data-telemetry]").forEach((node) => {
          node.textContent = "Không có dữ liệu mới · mất kết nối máy chủ.";
        });
      }
    } finally {
      busy = false;
    }
  }
  host.addEventListener("submit", async (event) => {
    event.preventDefault();
    event.stopPropagation();
    const form = event.target as HTMLFormElement,
      button = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
    button.disabled = true;
    const data = new FormData(form);
    form.dataset.submitting = "true";
    try {
      if (['embedded-system', 'embedded-enroll'].includes(form.id)) {
        let server: URL;
        try { server = new URL(serverField.value); } catch { throw new Error('Nhập địa chỉ backend có thể truy cập từ Wokwi trước khi đăng ký.'); }
        if (!['http:', 'https:'].includes(server.protocol) || server.username || server.password || server.pathname !== '/' || server.search || server.hash) throw new Error('Địa chỉ backend phải là địa chỉ gốc HTTP/HTTPS.');
        if (network.value === 'public' && (server.hostname === 'localhost' || server.hostname === 'host.wokwi.internal' || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(server.hostname))) throw new Error('Public Gateway không truy cập được mạng nội bộ. Chọn Private Gateway hoặc nhập backend công khai.');
        if (server.protocol === 'https:' && !host.querySelector<HTMLTextAreaElement>('#embedded-ca')!.value.trim()) throw new Error('Điền CA HTTPS trong phần kết nối trước khi tạo cấu hình Serial.');
      }
      if (form.id === "embedded-system") {
        credentials(
          await api("/api/embedded/systems", {
            name: data.get("name"),
            location: data.get("location"),
            controllerMode: data.get("controllerMode"),
          }),
        );
        form.reset();
        await load(true);
        await intersections();
      } else if (form.id === "embedded-enroll") {
        credentials(
          await api("/api/embedded/devices", {
            intersectionId: data.get("intersectionId"),
            name: data.get("name"),
          }),
        );
        await load(true);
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
    } catch (error) {
      report((error as Error).message);
    } finally {
      delete form.dataset.submitting;
      if (!disposed && form.dataset.enqueue) updateTelemetry();
      else button.disabled = false;
    }
  });
  host.addEventListener("click", async (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
      "[data-rotate],[data-enabled],[data-cancel],[data-device-history],[data-unlink]",
    );
    if (!button) return;
    if (button.dataset.rotate && !await confirmAction('Tạo lại mã kết nối?', 'Mã hiện tại sẽ hết hiệu lực. Bạn cần cập nhật cấu hình trên ESP32 bằng mã mới được hiển thị một lần.', 'Tạo lại mã')) return;
    if (button.dataset.unlink && !await confirmAction('Gỡ liên kết mô phỏng?', 'Thiết bị sẽ không còn nhận pha từ lần chạy này và trở về trạng thái giữ đỏ khi không có nguồn dữ liệu.', 'Gỡ liên kết')) return;
    if (disposed) return;
    button.disabled = true;
    try {
      if (button.dataset.unlink) {
        const device = devices.find((d) => d.id === button.dataset.unlink)!;
        await api(`/api/embedded/devices/${device.id}/unlink`, {
          linkId: device.simulation_link!.id,
        });
        await load();
      } else if (button.dataset.rotate)
        credentials(
          await api(
            `/api/embedded/devices/${button.dataset.rotate}/credential`,
            {},
          ),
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
      const select = host.querySelector<HTMLSelectElement>(
          "#embedded-intersection",
        )!,
        previous = select.value;
      select.replaceChildren(
        new Option("Chọn nút giao", ""),
        ...result.intersections.map((row: any) => new Option(row.name, row.id)),
      );
      select.value = previous;
    } catch (error) {
      report((error as Error).message);
    }
  }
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
