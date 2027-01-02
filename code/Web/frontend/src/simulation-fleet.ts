import { confirmAction } from "./dialogs";
import { request } from "./connection";
type State = {
  group_count: number;
  time: number;
  done: boolean;
  observation: number[];
};
type Run = { id: string; policy: string | null; state: State };
export async function fleetApi(path: string, body?: unknown) {
  const r = await request(path, body);
  if (r.status < 200 || r.status >= 300)
    throw Object.assign(new Error(r.data?.message || "Không kết nối được máy chủ."), { status: r.status });
  return r.data;
}
export function mountSimulationFleet(
  host: HTMLElement,
  context: {
    run: () => Run | undefined;
    server: () => boolean;
    playing: () => boolean;
    adopt: (id: string) => Promise<void>;
  },
) {
  const panel = document.createElement("details");
  panel.id = "sim-fleet";
  // Keep the shared ESP32 connection lifecycle for the live output controls.
  // The advanced multi-system deployment panel is no longer shown.
  panel.hidden = true;
  panel.innerHTML = `<summary>Triển khai demo · tối đa 50 hệ thống</summary><p>Chọn ESP32 đã đăng ký chế độ demo. Mỗi run chỉ liên kết một thiết bị. Các nhóm dưới đây lần lượt nối đến 4 cụm đèn trên Wokwi. Tạm dừng, kết thúc hoặc mất nguồn dữ liệu sẽ giữ đỏ. Pha cập nhật qua mạng nên có độ trễ truyền.</p><button type="button" id="fleet-refresh">Tải thiết bị và các run máy chủ</button><h3>1. Chọn thiết bị đích</h3><label>Lọc thiết bị<input id="fleet-search" type="search" placeholder="Tên thiết bị hoặc nút giao"></label><p id="fleet-selected-count">Đã chọn 0 / 50</p><div id="fleet-device-list" class="fleet-device-list"></div><select id="fleet-devices" multiple hidden aria-hidden="true" tabindex="-1"></select><h3>2. Ghép nhóm tín hiệu</h3><p>Mỗi cụm đèn lấy trạng thái từ nhóm mô phỏng đã chọn.</p><div id="fleet-mapping" class="fleet-mapping"></div><input id="fleet-groups" value="1,2,3,4" hidden><h3>3. Chọn cách triển khai</h3><button type="button" id="fleet-link">Liên kết run hiện tại với 1 thiết bị</button><button type="button" id="fleet-unlink">Gỡ liên kết cục bộ</button><button type="button" id="fleet-deploy">Máy chủ · chạy model độc lập cho các thiết bị đã chọn</button><p>Liên kết lần chạy cục bộ cần giữ ứng dụng mở. Triển khai độc lập tiếp tục chạy trên máy chủ khi bạn đóng màn hình.</p><p id="fleet-status" role="status"></p><ol id="fleet-outcomes" class="fleet-outcomes" aria-label="Kết quả theo thiết bị"></ol><h3>Các lần chạy trên máy chủ</h3><div id="fleet-run-list" class="fleet-run-list"></div><select id="fleet-runs" hidden aria-hidden="true" tabindex="-1"></select><button type="button" id="fleet-view">Xem run</button><button type="button" id="fleet-start">Phát run</button><button type="button" id="fleet-pause">Tạm dừng run</button><button type="button" id="fleet-release">Đóng run và gỡ liên kết</button>`;
  host.append(panel);
  const el = <T extends HTMLElement = HTMLElement>(id: string) =>
    panel.querySelector<T>("#" + id)!;
  let allDevices: any[] = [];
  const selectedDevices = () => [...el<HTMLSelectElement>('fleet-devices').selectedOptions].map(option => option.value);
  function drawDevices() {
    const query = el<HTMLInputElement>('fleet-search').value.toLocaleLowerCase('vi');
    const selected = new Set(selectedDevices());
    const list = el('fleet-device-list'); list.replaceChildren();
    for (const device of allDevices.filter(device => device.controller_mode === 'simulation_mirror')) {
      const label = document.createElement('label');
      label.hidden = !`${device.name} ${device.intersection_name}`.toLocaleLowerCase('vi').includes(query);
      const box = document.createElement('input'); box.type = 'checkbox'; box.value = device.id; box.checked = selected.has(device.id); box.disabled = !device.enabled || Boolean(device.simulation_link);
      const text = document.createElement('span'); text.textContent = `${device.name} · ${device.intersection_name} · ${!device.enabled ? 'Đã tắt' : device.simulation_link ? 'Đã liên kết' : device.online ? 'Có báo cáo mới' : 'Chưa có báo cáo mới'}`;
      box.onchange = () => {
        if (box.checked && selectedDevices().length >= 50) { box.checked = false; status('Chỉ chọn tối đa 50 thiết bị.'); return; }
        const option = [...el<HTMLSelectElement>('fleet-devices').options].find(option => option.value === box.value)!; option.selected = box.checked;
        el('fleet-selected-count').textContent = `Đã chọn ${selectedDevices().length} / 50`;
      };
      label.append(box, text); list.append(label);
    }
    if (!list.children.length) list.textContent = 'Chưa có thiết bị demo. Đăng ký tại không gian Thiết bị.';
    el('fleet-selected-count').textContent = `Đã chọn ${selectedDevices().length} / 50`;
  }
  function drawMapping() {
    const count = context.run()?.state.group_count || 4;
    const previous = el<HTMLInputElement>('fleet-groups').value.split(',').map(Number);
    el('fleet-mapping').replaceChildren();
    for (let cluster = 0; cluster < 4; cluster++) {
      const label = document.createElement('label'); label.textContent = `Cụm đèn ${cluster + 1}`;
      const select = document.createElement('select'); select.setAttribute('aria-label', `Nhóm cho cụm đèn ${cluster + 1}`);
      select.replaceChildren(...Array.from({length: count}, (_, index) => new Option(`Nhóm ${index + 1}`, String(index + 1))));
      select.value = String(previous[cluster] <= count ? previous[cluster] : cluster % count + 1);
      select.onchange = () => { el<HTMLInputElement>('fleet-groups').value = [...el('fleet-mapping').querySelectorAll('select')].map(select => select.value).join(','); };
      label.append(select); el('fleet-mapping').append(label);
    }
    el<HTMLInputElement>('fleet-groups').value = [...el('fleet-mapping').querySelectorAll('select')].map(select => select.value).join(',');
  }
  el('fleet-search').addEventListener('input', drawDevices);
  const outcomes = new Map<string, HTMLLIElement>();
  function outcome(id: string, message: string) {
    let row = outcomes.get(id);
    if (!row) { row = document.createElement('li'); outcomes.set(id, row); el('fleet-outcomes').append(row); }
    row.textContent = `${allDevices.find(device => device.id === id)?.name || id.slice(0, 8)} · ${message}`;
  }
  let disposed = false,
    busy = false,
    publishBusy = false,
    last: State | undefined,
    lastPlaying = false;
  let link: { deviceId: string; id: string; runId: string } | undefined;
  const status = (message: string) => {
    if (!disposed) el("fleet-status").textContent = message;
  };
  const groups = () =>
    el<HTMLInputElement>("fleet-groups")
      .value.split(",")
      .map((n) => Number(n.trim()) - 1);
  const frame = (s: State) => ({
    group_count: s.group_count,
    time: s.time,
    done: s.done,
    observation: s.observation.map((v, i) => (i % 14 === 4 ? v : 0)),
  });
  async function refresh() {
    const [devices, runs] = await Promise.all([
      fleetApi("/api/embedded/devices"),
      fleetApi("/api/simulation/list", {}),
    ]);
    if (disposed) return;
    allDevices = devices.devices;
    const deviceSelect = el<HTMLSelectElement>("fleet-devices"),
      selected = new Set([...deviceSelect.selectedOptions].map((o) => o.value));
    deviceSelect.replaceChildren(
      ...devices.devices
        .filter(
          (d: any) =>
            d.enabled &&
            d.controller_mode === "simulation_mirror" &&
            !d.simulation_link,
        )
        .map(
          (d: any) =>
            new Option(
              `${d.name} · ${d.intersection_name}`,
              d.id,
              false,
              selected.has(d.id),
            ),
        ),
    );
    drawDevices(); drawMapping();
    const runSelect = el<HTMLSelectElement>("fleet-runs"),
      previous = runSelect.value;
    runSelect.replaceChildren(
      ...runs.sessions.map(
        (s: any) =>
          new Option(
            `${s.id.slice(0, 8)} · ${s.time.toFixed(1)}s · ${s.playing ? "đang chạy" : "dừng"} · ${s.policy || "saved"}`,
            s.id,
          ),
      ),
    );
    if ([...runSelect.options].some((o) => o.value === previous))
      runSelect.value = previous;
    el('fleet-run-list').replaceChildren();
    for (const run of runs.sessions) {
      const label = document.createElement('label'); const radio = document.createElement('input'); radio.type = 'radio'; radio.name = 'fleet-run'; radio.value = run.id; radio.checked = run.id === runSelect.value;
      radio.onchange = () => { runSelect.value = run.id; };
      const text = document.createElement('span'); text.textContent = `${run.id.slice(0, 8)} · ${run.policy || 'Thời gian đã lưu'} · ${run.playing ? 'Đang chạy' : 'Tạm dừng'} · ${run.time.toFixed(1)} giây mô phỏng${run.persistent ? ' · Tiếp tục trên máy chủ' : ''}`;
      label.append(radio, text); el('fleet-run-list').append(label);
    }
    if (!runs.sessions.length) el('fleet-run-list').textContent = 'Chưa có lần chạy trên máy chủ. Nạp kịch bản ở chế độ Máy chủ để bắt đầu.';
  }
  async function unlink() {
    const previous = link;
    link = undefined;
    last = undefined;
    if (previous)
      await fleetApi(`/api/embedded/devices/${previous.deviceId}/unlink`, {
        linkId: previous.id,
      });
  }
  async function linkRun(run: Run, deviceId: string, source: string, mapping = groups(), queueLive = false) {
    const result = await fleetApi(`/api/embedded/devices/${deviceId}/link`, {
      runId: run.id,
      source,
      groups: mapping,
      ...(queueLive ? { queueLive: true } : {}),
      ...(source === "client"
        ? { frame: frame(run.state), playing: context.playing() }
        : {}),
    });
    if (source === 'client') {
      if (disposed || context.run()?.id !== run.id) {
        await fleetApi(`/api/embedded/devices/${deviceId}/unlink`, { linkId: result.link.id });
        throw new Error('Mô phỏng cục bộ đã đóng.');
      }
      link = { deviceId, id: result.link.id, runId: run.id };
      last = undefined;
    }
    return result;
  }
  panel.addEventListener("click", async (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
      "button",
    );
    if (!button || busy) return;
    if (button.id === 'fleet-release' && !await confirmAction('Giải phóng lần chạy máy chủ?', 'Lần chạy sẽ kết thúc và liên kết thiết bị sẽ được gỡ. Chọn Xem rồi Xuất JSON nếu cần giữ kết quả.', 'Giải phóng')) return;
    if (disposed || busy) return;
    busy = true;
    const fields = [...panel.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>("button,input,select")];
    const disabledFields = new Map(fields.map(field => [field, field.disabled]));
    fields.forEach(field => { field.disabled = true; });
    status("Đang xử lý…");
    try {
      if (button.id === "fleet-refresh") {
        await refresh();
        status("Đã tải thiết bị và các lần chạy trên máy chủ.");
      } else if (button.id === "fleet-unlink") {
        await unlink();
        status("Đã gỡ liên kết cục bộ.");
        await refresh();
      } else if (button.id === "fleet-link") {
        const run = context.run(),
          devices = [...el<HTMLSelectElement>("fleet-devices").selectedOptions];
        if (!run || run.state.done || devices.length !== 1)
          throw new Error("Nạp một mô phỏng đang hoạt động và chọn đúng một thiết bị.");
        await unlink();
        await linkRun(
          run,
          devices[0].value,
          context.server() ? "server" : "client",
        );
        status("Đã liên kết. Wokwi theo pha Native khi mô phỏng đang phát.");
        await refresh();
      } else if (button.id === "fleet-deploy") {
        const run = context.run(),
          devices = [
            ...el<HTMLSelectElement>("fleet-devices").selectedOptions,
          ].map((o) => o.value);
        if (
          !context.server() ||
          !run?.policy ||
          context.playing() ||
          !devices.length ||
          devices.length > 50
        )
          throw new Error(
            "Chọn tính toán máy chủ, nạp model, rồi chọn 1–50 thiết bị chưa liên kết.",
          );
        outcomes.clear(); el('fleet-outcomes').replaceChildren();
        for (const id of devices) outcome(id, 'Chờ chuẩn bị');
        // Use the template itself for the first system, leaving 49 slots for clones.
        const created: string[] = [],
          linked: { device: string; id: string }[] = [];
        try {
          for (let i = 0; i < devices.length; i++) {
            if (disposed) throw new Error("Đã đóng bảng triển khai.");
            outcome(devices[i], 'Đang chuẩn bị mô hình');
            const next =
              i === 0
                ? run
                : await fleetApi("/api/simulation/clone", {
                    id: run.id,
                    seed: (Date.now() + i) % 4294967296,
                  });
            if (i > 0) created.push(next.id);
            const result = await linkRun(next, devices[i], "server");
            linked.push({ device: devices[i], id: result.link.id });
            outcome(devices[i], 'Đã liên kết · chờ phát');
            // Start only after all selected devices have successfully linked.
            status(`Đã chuẩn bị ${i + 1}/${devices.length} hệ thống…`);
          }
          for (const [index, id] of [run.id, ...created].entries()) {
            await fleetApi("/api/simulation/play", { id, persistent: true });
            outcome(devices[index], 'Đang chạy trên máy chủ');
          }
          status(
            `Đã phát ${devices.length} model simulation độc lập. Các run tiếp tục trên máy chủ khi đóng màn hình này.`,
          );
        } catch (error) {
          const cleanup = await Promise.allSettled([
            fleetApi('/api/simulation/pause', { id: run.id }),
            ...linked.map(link => fleetApi(`/api/embedded/devices/${link.device}/unlink`, { linkId: link.id })),
            ...created.map(id => fleetApi('/api/simulation/release', { id })),
          ]);
          const failed = cleanup.filter(result => result.status === 'rejected').length;
          for (const id of devices) outcome(id, `Triển khai thất bại · ${failed ? 'Có tài nguyên chưa dọn được; tải lại để kiểm tra' : 'Đã tạm dừng, gỡ liên kết và dọn các lần chạy mới'}`);
          throw new Error(`${(error as Error).message} ${failed ? `${failed} thao tác dọn tài nguyên thất bại.` : 'Đã hoàn tất thu hồi triển khai.'}`);
        }
        await refresh();
      } else {
        const id = el<HTMLSelectElement>("fleet-runs").value;
        if (!id) throw new Error("Chọn một run máy chủ.");
        if (button.id === "fleet-view") await context.adopt(id);
        else
          await fleetApi(
            "/api/simulation/" +
              {
                "fleet-start": "play",
                "fleet-pause": "pause",
                "fleet-release": "release",
              }[button.id]!,
            { id, persistent: true },
          );
        await refresh();
        status("Đã cập nhật run máy chủ.");
      }
    } catch (error) {
      status((error as Error).message);
    } finally {
      busy = false;
      fields.forEach(field => { if (field.isConnected) field.disabled = disabledFields.get(field) || false; });
    }
  });
  drawMapping();
  void refresh().catch(error => status(error.message));
  const refreshTimer = setInterval(() => { if (panel.open && !busy && !document.hidden && !panel.closest('[hidden]')) void refresh().catch(error => status(error.message)); }, 15000);
  const timer = setInterval(() => {
    const run = context.run(),
      playing = context.playing();
    if (!link || disposed || publishBusy) return;
    if (!run || run.id !== link.runId) {
      void unlink().catch(() => {});
      return;
    }
    if (last === run.state && lastPlaying === playing) return;
    last = run.state;
    lastPlaying = playing;
    publishBusy = true;
    const publishing = link;
    void fleetApi(`/api/embedded/devices/${link.deviceId}/frame`, {
      linkId: link.id,
      runId: run.id,
      frame: frame(run.state),
      playing,
    })
      .catch((error) => {
        if (link !== publishing) return;
        status((error as Error).message);
        void unlink().catch(() => {});
      })
      .finally(() => {
        publishBusy = false;
      });
  }, 100);
  return {
    connect: async (runId: string, deviceId: string, mapping: number[], queueLive: boolean) => {
      const run = context.run();
      if (disposed || !run || run.id !== runId || run.state.done) throw new Error('Lần chạy không còn hoạt động.');
      await linkRun(run, deviceId, context.server() ? 'server' : 'client', mapping, queueLive);
    },
    disconnect: async (deviceId: string, linkId: string) => {
      if (link?.id === linkId && link.deviceId === deviceId) return unlink();
      await fleetApi(`/api/embedded/devices/${deviceId}/unlink`, { linkId });
    },
    linked: () => Boolean(link),
    dispose: async () => {
      disposed = true;
      clearInterval(timer);
      clearInterval(refreshTimer);
      await unlink().catch(() => {});
    },
  };
}
