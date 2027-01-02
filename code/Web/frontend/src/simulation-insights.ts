import { fleetApi } from './simulation-fleet';
import { signalName } from './simulation-results';
import { freshWokwiReport, planWokwiConnection, type WokwiDevice } from './wokwi-connection';

type Frame = { time: number; done: boolean; group_count: number; observation: number[]; cameras?: { group: number; queueCode: number; queueAge: number }[] };
type Run = { id: string; policy: string | null; policyFile?: string | null; state: Frame; latestDecision?: { time: number; requestedGroups: number[]; selectedAction: number; cameras: { group: number; queueCode: number; queueAge: number }[] } | null };
type Device = WokwiDevice & { name: string; intersection_name: string; simulation_link?: { id: string; runId: string; source: string; groups: number[] } | null };
const safe = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]!);
export function mountInsights(host: HTMLElement, context: {
  run: () => Run | undefined; server: () => boolean; playing: () => boolean;
  connect: (runId: string, deviceId: string, groups: number[], queueLive: boolean) => Promise<void>;
  disconnect: (deviceId: string, linkId: string) => Promise<void>;
  onLinkChange: () => void;
}) {
  const panel = document.createElement('aside'); panel.className = 'demo-insights';
  panel.innerHTML = `<section class="surface-card"><h3>Điều khiển đang hoạt động</h3><p id="demo-controller">Chưa có lần chạy.</p><div id="demo-lamps" class="demo-lamps"></div><p id="demo-clearance"></p><details><summary>Quyết định mới nhất của AI</summary><p id="demo-decision">Nạp mô hình để xem yêu cầu điều khiển.</p><div id="demo-observations"></div><p class="field-help">AI dùng hàng chờ đo từ camera mô phỏng. Thời gian giữ xanh, vàng và đỏ toàn phần do bộ điều khiển Native áp dụng.</p></details></section>
    <section class="surface-card"><h3>Đèn ESP32 báo về</h3><p id="demo-device-state">Chưa liên kết thiết bị.</p><div id="demo-device-lamps" class="demo-lamps"></div><p id="demo-report-age"></p>
    <details id="demo-connect"><summary>Thiết lập và ghép nhóm đèn</summary><p>Mạch Wokwi hai hướng dùng A cho Bắc–Nam và B cho Đông–Tây. Hãy chọn hai nhóm tương ứng trước khi gửi.</p><div id="demo-mapping" class="fleet-mapping"></div>
    <p><a href="#devices">Quản lý ESP32 và tải firmware Wokwi</a>. Nếu dùng Hàng đợi với firmware cũ, cập nhật sketch và các tệp .h, rồi dùng lại JSON hiện có.</p></details>
    <p class="field-help">Khi đã liên kết, tạm dừng, kết thúc hoặc mất nguồn pha đèn sẽ giữ đỏ toàn phần. Ngắt liên kết để trả thiết bị Hàng đợi về chu kỳ mặc định.</p></section>`;
  host.append(panel);
  const output = document.createElement('section');
  output.className = 'sim-live-output';
  output.innerHTML = `<label>Đầu ra ESP32<select id="demo-device"><option value="">Đang tải…</option></select></label>
    <button type="button" id="demo-link" disabled>Gửi trực tiếp đến ESP32</button>
    <button type="button" id="demo-cancel" hidden>Hủy chờ kết nối</button>
    <button type="button" id="demo-unlink" hidden>Ngắt liên kết</button>
    <button type="button" id="demo-refresh">Kiểm tra thiết bị</button>
    <p id="demo-link-status" role="status" aria-live="polite"></p>`;
  // Keep the map first on phones; on wide screens ESP32 controls share the
  // adjacent insights column instead of pushing the map below the fold.
  panel.prepend(output);
  const el = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>('#' + id)!;
  let devices: Device[] = [], busy = false, refreshing = false, disposed = false, mappingCount = 0;
  const events: { time: number; action: number; requested: number[]; groupCount: number }[] = [];
  let runId = '', decisionTime = -1, selectionTouched = false, retryAt = 0, actionMessage = '';
  let pending: { runId: string; deviceId: string; groups: number[] } | undefined;
  const groups = () => [...el('demo-mapping').querySelectorAll('select')].map(select => Number(select.value));
  const currentDevice = () => devices.find(d => d.simulation_link && d.simulation_link.runId === context.run()?.id && d.simulation_link.source === (context.server() ? 'server' : 'client'));
  const lamps = (phases: unknown[], labels: string[], withGroup = false) => phases.map((phase, i) => `<div class="demo-lamp"${withGroup ? ` data-group="${i}"` : ''} data-phase="${[0,1,2].includes(Number(phase)) && phase !== null ? phase : 'unknown'}"><div class="signal-housing is-mini" aria-hidden="true"><span class="lamp-bulb is-red"></span><span class="lamp-bulb is-yellow"></span><span class="lamp-bulb is-green"></span></div><span>${safe(labels[i])}<strong>${signalName(phase)}</strong></span></div>`).join('');
  function update() {
    if (disposed) return;
    const run = context.run(), frame = run?.state;
    const linked = currentDevice();
    const selected = devices.find(d => d.id === el<HTMLSelectElement>('demo-device').value);
    const count = Math.min(4, frame?.group_count || 4);
    const outputs = (linked || selected)?.controller_mode === 'queue' ? 2 : count;
    if (mappingCount !== (frame?.group_count || 4) || groups().length !== outputs) {
      mappingCount = frame?.group_count || 4;
      el('demo-mapping').innerHTML = Array.from({ length: outputs }, (_, i) => `<label>Cụm ${'ABCD'[i]}<select aria-label="Nhóm cho cụm ${'ABCD'[i]}">${Array.from({length: frame?.group_count || 4}, (_, g) => `<option value="${g}" ${i === g ? 'selected' : ''}>Nhóm ${g+1}</option>`).join('')}</select></label>`).join('');
    }
    el('demo-controller').textContent = !run ? 'Chưa có dữ liệu · nạp ví dụ để bắt đầu.' : `${run.policy ? 'Mô hình AI · ' + (run.policyFile || 'đầu ra Native') : 'Chu kỳ cố định · kế hoạch đã lưu'} · ${frame!.time.toFixed(1)}s mô phỏng · ${frame!.done ? 'hoàn tất' : context.playing() ? 'đang chạy' : 'tạm dừng'}`;
    el('demo-lamps').innerHTML = lamps(Array.from({length: count}, (_, i) => frame ? frame.observation[i * 14 + 4] : null), Array.from({length: count}, (_, i) => `Nhóm ${i + 1}`), true);
    const clearance = frame ? Array.from({length: frame.group_count}, (_, g) => frame.observation[g * 14 + 7]).filter(t => t > 0) : [];
    el('demo-clearance').textContent = clearance.length ? `Đang giữ đỏ toàn phần an toàn · còn ${Math.max(...clearance).toFixed(1)}s.` : run ? 'Các pha đèn đang tuân thủ thời gian xanh/vàng/đỏ an toàn của Native.' : '';
    if (run?.id !== runId) { runId = run?.id || ''; events.length = 0; decisionTime = -1; actionMessage = ''; if (pending && pending.runId !== runId) { pending = undefined; actionMessage = 'Đã hủy chờ kết nối vì lần chạy đã thay đổi.'; } }
    const decision = run?.latestDecision;
    if (decision && decision.time !== decisionTime) {
      decisionTime = decision.time;
      events.unshift({ time: decision.time, action: decision.selectedAction, requested: decision.requestedGroups, groupCount: frame!.group_count });
      events.splice(5);
    }
    const decisionEl = el('demo-decision');
    if (!run?.policy) decisionEl.textContent = 'Chế độ chu kỳ cố định — không có quyết định từ AI.';
    else if (!decision) decisionEl.textContent = 'Đang chờ quyết định đầu tiên của AI…';
    else decisionEl.innerHTML = `<div class="ai-decision-list">${events.map(e => {
      const hold = e.action === e.groupCount;
      const hint = e.requested.length > 1 ? ` <small>(gợi ý: ${e.requested.map(g => `N${g + 1}`).join(', ')})</small>` : '';
      return `<div class="ai-decision-row"><span class="ai-decision-time">${e.time.toFixed(1)}s</span><span class="ai-act ${hold ? 'is-hold' : 'is-switch'}">${hold ? 'Giữ pha hiện tại' : `Chuyển sang Nhóm ${e.action + 1}`}${hint}</span></div>`;
    }).join('')}</div>`;
    const camEl = el('demo-observations');
    if (decision?.cameras?.length) {
      const queueNames = ['Trống', 'Ngắn', 'Vừa', 'Dài'];
      camEl.innerHTML = `<div class="ai-cam-grid">${decision.cameras.map((c, i) => `<div class="ai-cam-chip" data-queue="${c.queueCode}"><span>Cam ${i + 1} <small>N${c.group + 1}</small></span><strong>${queueNames[c.queueCode] ?? '—'} · ${c.queueAge.toFixed(1)}s</strong></div>`).join('')}</div>`;
    } else camEl.innerHTML = '';
    const age = (device: Device) => device.last_seen ? Math.max(0, (Date.now() - Date.parse(device.last_seen)) / 1000) : Infinity;
    const fresh = Boolean(linked && freshWokwiReport(linked));
    el('demo-device-state').textContent = linked ? `${linked.name} · ${linked.intersection_name} · ${fresh ? 'có báo cáo mới' : 'báo cáo cũ / chưa kết nối'}` : 'Chưa liên kết ESP32 với lần chạy đang xem.';
    const mapping = linked?.simulation_link?.groups || [];
    const handingOver = linked?.controller_mode === 'queue' && !linked.reported?.phases;
    el('demo-device-lamps').innerHTML = linked ? lamps(
      mapping.map((_, i) => fresh ? linked.reported?.phases?.[i] : null),
      mapping.map((g, i) => `Cụm ${'ABCD'[i]} · nhóm ${g+1}`),
    ) : '';
    el('demo-report-age').textContent = linked && fresh
      ? `Báo cáo cách đây ${age(linked).toFixed(1)}s. Màu đèn có thể trễ một nhịp báo cáo.`
      : linked ? 'Chưa xác nhận được đầu ra của ESP32.' : '';
    const readiness = planWokwiConnection(run, context.server(), selected, groups());
    el<HTMLButtonElement>('demo-link').disabled = busy || Boolean(pending) || Boolean(linked) || readiness.state === 'blocked' || readiness.state === 'linked';
    el<HTMLSelectElement>('demo-device').disabled = busy || Boolean(pending) || Boolean(linked);
    el('demo-mapping').querySelectorAll('select').forEach(select => { select.disabled = busy || Boolean(pending) || Boolean(linked); });
    el('demo-cancel').hidden = !pending;
    el<HTMLButtonElement>('demo-cancel').disabled = busy;
    el('demo-unlink').hidden = !linked;
    el<HTMLButtonElement>('demo-unlink').disabled = busy;
    el('demo-link').hidden = Boolean(linked || pending);
    const live = linked && fresh && !handingOver && context.playing() && !frame?.done;
    output.classList.toggle('is-live', Boolean(live));
    const status = !fresh ? 'Mất báo cáo ESP32. Kiểm tra kết nối của thiết bị.'
      : handingOver ? 'Đang chờ ESP32 hoàn tất chu kỳ mặc định và chuyển sang phát trực tiếp.'
      : frame?.done ? 'Mô phỏng đã kết thúc. Đang yêu cầu đỏ toàn phần.'
      : live ? `Đang gửi pha đèn trực tiếp đến ${linked!.name} · 1×`
      : 'Đã liên kết. Nhấn Phát để gửi pha đèn. Khi tạm dừng, ESP32 giữ đỏ toàn phần.';
    const message = actionMessage || (pending ? readiness.state === 'waiting' ? readiness.message : 'Đang liên kết ESP32…' : linked ? status : readiness.message);
    if (el('demo-link-status').textContent !== message) el('demo-link-status').textContent = message;
  }
  async function refresh() {
    if (disposed || refreshing) return;
    refreshing = true;
    try {
      const data = await fleetApi('/api/embedded/devices');
      if (disposed) return;
      devices = data.devices;
      const select = el<HTMLSelectElement>('demo-device'), previous = pending?.deviceId || select.value || (!selectionTouched ? sessionStorage.getItem('smart-traffic.wokwi-device') || '' : '');
      const options = devices.filter(device => ['queue', 'simulation_mirror'].includes(device.controller_mode));
      const linked = currentDevice();
      const labels = options.map(d => `${d.name} · ${d.intersection_name} · ${d.controller_mode === 'queue' ? 'Hàng đợi' : 'Demo'} · ${!d.enabled ? 'đã tắt' : freshWokwiReport(d) ? 'trực tuyến' : 'ngoại tuyến'}`);
      if (select.options.length !== labels.length + 1 || !labels.length ||
          labels.some((label,i) => select.options[i+1].text !== label || select.options[i+1].value !== options[i].id)) {
        select.replaceChildren(new Option(options.length ? 'Chọn ESP32' : 'Chưa có ESP32 · tạo ở trang Bộ điều khiển', ''),
          ...options.map((device, i) => new Option(labels[i], device.id)));
      }
      if (linked) { select.value = linked.id; if (!pending) actionMessage = ''; }
      else if (options.some(device => device.id === previous)) select.value = previous;
      else if (!selectionTouched && !previous) {
        const available = options.filter(device => device.enabled && !device.simulation_link);
        if (available.length === 1) select.value = available[0].id;
      }
      if (linked) el('demo-mapping').querySelectorAll('select').forEach((select, index) => { if (linked.simulation_link!.groups[index] !== undefined) select.value = String(linked.simulation_link!.groups[index]); });
      update();
      await connectPending();
    } catch (error) { if (!disposed) { devices = []; update(); el('demo-report-age').textContent = 'Không lấy được báo cáo thiết bị. Chọn Kiểm tra thiết bị để thử lại.'; } }
    finally { refreshing = false; }
  }
  async function connectPending() {
    const intent = pending;
    if (!intent || busy || disposed || Date.now() < retryAt) return;
    const run = context.run();
    if (!run || run.id !== intent.runId) { pending = undefined; actionMessage = 'Đã hủy chờ kết nối vì lần chạy đã thay đổi.'; update(); return; }
    const device = devices.find(device => device.id === intent.deviceId);
    const readiness = planWokwiConnection(run, context.server(), device, intent.groups);
    if (readiness.state === 'waiting') { update(); return; }
    if (readiness.state !== 'ready') { pending = undefined; actionMessage = ''; update(); return; }
    busy = true; actionMessage = ''; update();
    try {
      await context.connect(intent.runId, intent.deviceId, intent.groups, device?.controller_mode === 'queue');
      pending = undefined;
      actionMessage = context.run()?.id === intent.runId ? '' : 'Kết nối đã xử lý cho lần chạy trước. Chọn lại thiết bị cho lần chạy đang xem.';
      // refresh() may already be in flight; fetch the resulting binding directly.
      const data = await fleetApi('/api/embedded/devices');
      if (!disposed) devices = data.devices;
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status && status >= 400 && status < 500) {
        pending = undefined;
        actionMessage = 'Chưa thể liên kết: ' + (error as Error).message;
      } else {
        retryAt = Date.now() + 5000;
        actionMessage = 'Chưa xác nhận được kết nối. Ứng dụng sẽ kiểm tra lại sau vài giây; bạn có thể hủy chờ.';
      }
    } finally { busy = false; update(); if (!disposed) context.onLinkChange(); }
  }
  el('demo-device').onchange = () => { selectionTouched = true; sessionStorage.setItem('smart-traffic.wokwi-device', el<HTMLSelectElement>('demo-device').value); pending = undefined; actionMessage = ''; update(); };
  function selectRegisteredDevice() {
    if (disposed || busy || pending || currentDevice()) return;
    selectionTouched = false;
    el<HTMLSelectElement>('demo-device').value = '';
    actionMessage = '';
    void refresh();
  }
  window.addEventListener('traffic-device-selected', selectRegisteredDevice);
  el('demo-mapping').onchange = () => { actionMessage = ''; update(); };
  el('demo-refresh').onclick = () => { void refresh(); };
  el('demo-link').onclick = () => {
    const run = context.run(), device = devices.find(device => device.id === el<HTMLSelectElement>('demo-device').value);
    if (busy || pending || !run || !device) return;
    const readiness = planWokwiConnection(run, context.server(), device, groups());
    if (readiness.state !== 'ready' && readiness.state !== 'waiting') return;
    pending = { runId: run.id, deviceId: device.id, groups: groups() };
    retryAt = 0; actionMessage = ''; update(); void connectPending();
  };
  el('demo-cancel').onclick = () => { if (!busy) { pending = undefined; actionMessage = 'Đã hủy chờ kết nối.'; update(); } };
  el('demo-unlink').onclick = async () => {
    const device = currentDevice();
    if (!device || busy) return;
    pending = undefined; busy = true; update();
    try { await context.disconnect(device.id, device.simulation_link!.id); actionMessage = 'Đã ngắt liên kết mô phỏng.'; await refresh(); }
    catch (error) { actionMessage = 'Không thể ngắt kết nối: ' + (error as Error).message; }
    finally { busy = false; update(); if (!disposed) context.onLinkChange(); }
  };
  update(); void refresh();
  const timer = setInterval(() => { if (!document.hidden && !host.closest('[hidden]')) { update(); void refresh(); } }, 2000);
  return { update, linked: () => Boolean(currentDevice()), dispose: () => {
    disposed = true; pending = undefined; clearInterval(timer);
    window.removeEventListener('traffic-device-selected', selectRegisteredDevice);
  } };
}
