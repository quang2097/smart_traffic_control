import { fleetApi } from './simulation-fleet';
import { signalName } from './simulation-results';
import { freshWokwiReport, planWokwiConnection } from './wokwi-connection';

type Frame = { time: number; done: boolean; group_count: number; observation: number[]; cameras?: { group: number; queueCode: number; queueAge: number }[] };
type Run = { id: string; policy: string | null; state: Frame; latestDecision?: { time: number; requestedGroups: number[]; selectedAction: number; cameras: { group: number; queueCode: number; queueAge: number }[] } | null };
type Device = { id: string; name: string; intersection_name: string; enabled: boolean; online: boolean; last_seen: string | null; controller_mode: string; reported?: { phases?: number[] }; simulation_link?: { id: string; runId: string; source: string; groups: number[] } | null };
const safe = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]!);
export function mountInsights(host: HTMLElement, context: { run: () => Run | undefined; server: () => boolean; playing: () => boolean }) {
  const panel = document.createElement('aside'); panel.className = 'demo-insights';
  panel.innerHTML = `<section class="surface-card"><h3>Điều khiển đang hoạt động</h3><p id="demo-controller">Chưa có lần chạy.</p><div id="demo-lamps" class="demo-lamps"></div><p id="demo-clearance"></p><details><summary>Quyết định mới nhất của AI</summary><p id="demo-decision">Nạp mô hình để xem yêu cầu điều khiển.</p><div id="demo-observations"></div><p class="field-help">AI dùng hàng chờ đo từ camera mô phỏng. Thời gian giữ xanh, vàng và đỏ toàn phần do bộ điều khiển Native áp dụng.</p></details></section>
    <section class="surface-card"><h3>Kết nối Wokwi / ESP32</h3><p id="demo-device-state">Chưa liên kết thiết bị.</p><div id="demo-device-lamps" class="demo-lamps"></div><p id="demo-report-age"></p>
    <label>Thiết bị Wokwi<select id="demo-device"><option value="">Đang tải…</option></select></label>
    <button type="button" id="demo-link" disabled>Kết nối Wokwi</button><button type="button" id="demo-cancel" hidden>Hủy chờ kết nối</button><button type="button" id="demo-unlink" hidden>Ngắt kết nối</button><button type="button" id="demo-refresh">Kiểm tra thiết bị</button><p id="demo-link-status" role="status" aria-live="polite"></p>
    <details id="demo-connect"><summary>Thiết lập Wokwi & ghép cụm đèn</summary><ol><li><a href="#devices">Tạo bộ điều khiển mô phỏng và lấy cấu hình Serial.</a></li><li>Mở Wokwi, nhấn Start và dán cấu hình riêng tư vào Serial Monitor.</li><li>Chọn ESP32 rồi nhấn Kết nối Wokwi. Ứng dụng chờ báo cáo đầu tiên và tự ghép thiết bị với lần chạy này.</li></ol><p>Mặc định cụm A–D nối với nhóm 1–4. Có thể thay đổi trước khi kết nối.</p><div id="demo-mapping" class="fleet-mapping"></div></details><p class="field-help">Dùng được với chu kỳ cố định và mô hình AI trên máy chủ. Nhấn Phát để gửi pha đèn. Tạm dừng, kết thúc hoặc mất kết nối sẽ giữ đỏ toàn phần.</p></section>`;
  host.append(panel);
  const el = <T extends HTMLElement = HTMLElement>(id: string) => panel.querySelector<T>('#' + id)!;
  el('demo-decision').closest('details')!.id = 'demo-ai-decisions';
  const deviceSection = el('demo-link').closest('section')!;
  const optionalDevice = document.createElement('details'); optionalDevice.className = 'surface-card'; optionalDevice.id = 'demo-wokwi';
  optionalDevice.innerHTML = '<summary>Wokwi / ESP32 · tùy chọn</summary>';
  deviceSection.before(optionalDevice); optionalDevice.append(deviceSection);
  deviceSection.classList.remove('surface-card'); deviceSection.querySelector('h3')!.remove();
  let devices: Device[] = [], busy = false, refreshing = false, disposed = false, mappingCount = 0;
  const events: { time: number; action: number; requested: number[]; groupCount: number }[] = [];
  let runId = '', decisionTime = -1, selectionTouched = false, retryAt = 0, actionMessage = '';
  let pending: { runId: string; deviceId: string; groups: number[] } | undefined;
  const groups = () => [...el('demo-mapping').querySelectorAll('select')].map(select => Number(select.value));
  const lamps = (phases: unknown[], labels: string[], withGroup = false) => phases.map((phase, i) => `<div class="demo-lamp"${withGroup ? ` data-group="${i}"` : ''} data-phase="${[0,1,2].includes(Number(phase)) && phase !== null ? phase : 'unknown'}"><div class="signal-housing is-mini" aria-hidden="true"><span class="lamp-bulb is-red"></span><span class="lamp-bulb is-yellow"></span><span class="lamp-bulb is-green"></span></div><span>${safe(labels[i])}<strong>${signalName(phase)}</strong></span></div>`).join('');
  function update() {
    if (disposed) return;
    const run = context.run(), frame = run?.state;
    const count = Math.min(4, frame?.group_count || 4);
    if (mappingCount !== (frame?.group_count || 4)) {
      mappingCount = frame?.group_count || 4;
      el('demo-mapping').innerHTML = Array.from({ length: count }, (_, i) => `<label>Cụm ${'ABCD'[i]}<select aria-label="Nhóm cho cụm ${'ABCD'[i]}">${Array.from({length: frame?.group_count || 4}, (_, g) => `<option value="${g}" ${i === g ? 'selected' : ''}>Nhóm ${g+1}</option>`).join('')}</select></label>`).join('');
    }
    el('demo-controller').textContent = !run ? 'Chưa có dữ liệu · nạp kịch bản để bắt đầu.' : `${run.policy ? 'Mô hình AI · đầu ra Native' : 'Chu kỳ cố định · thời gian đang áp dụng'} · ${frame!.time.toFixed(1)}s mô phỏng · ${frame!.done ? 'hoàn tất' : context.playing() ? 'đang chạy' : 'tạm dừng'}`;
    el('demo-lamps').innerHTML = lamps(Array.from({length: count}, (_, i) => frame ? frame.observation[i * 14 + 4] : null), Array.from({length: count}, (_, i) => `Nhóm ${i + 1}`), true);
    const clearance = frame ? Array.from({length: frame.group_count}, (_, g) => frame.observation[g * 14 + 7]).filter(t => t > 0) : [];
    el('demo-clearance').textContent = clearance.length ? `Đang giữ đỏ toàn phần an toàn · còn ${Math.max(...clearance).toFixed(1)}s.` : run ? 'Các pha đèn đang tuân thủ thời gian xanh/vàng/đỏ an toàn của Native.' : '';
    if ((run?.id || '') !== runId) { el<HTMLDetailsElement>('demo-ai-decisions').open = Boolean(run?.policy); runId = run?.id || ''; events.length = 0; decisionTime = -1; actionMessage = ''; if (pending && pending.runId !== runId) { pending = undefined; actionMessage = 'Đã hủy chờ kết nối vì lần chạy đã thay đổi.'; } }
    const decision = run?.latestDecision;
    if (decision && decision.time !== decisionTime) {
      decisionTime = decision.time;
      events.unshift({ time: decision.time, action: decision.selectedAction, requested: decision.requestedGroups, groupCount: frame!.group_count });
      events.splice(5);
    }
    const decisionEl = el('demo-decision');
    if (!run?.policy) decisionEl.textContent = 'Chế độ chu kỳ cố định — không có quyết định từ AI.';
    else if (!decision) decisionEl.textContent = context.playing() ? 'Đang chờ kết thúc chu kỳ đỏ an toàn trước quyết định đầu tiên của AI…' : 'Nhấn Phát để bắt đầu. AI chọn nhóm đèn sau chu kỳ đỏ an toàn ban đầu.';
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
    const linked = run && devices.find(d => d.simulation_link?.runId === run.id && d.simulation_link.source === (context.server() ? 'server' : 'client'));
    const selected = devices.find(d => d.id === el<HTMLSelectElement>('demo-device').value);
    const age = (device: Device) => device.last_seen ? Math.max(0, (Date.now() - Date.parse(device.last_seen)) / 1000) : Infinity;
    const fresh = Boolean(linked && freshWokwiReport(linked));
    el('demo-device-state').textContent = linked ? `${linked.name} · ${linked.intersection_name} · ${fresh ? 'có báo cáo mới' : 'báo cáo cũ / chưa kết nối'}` : 'Chưa liên kết ESP32 với lần chạy đang xem.';
    el('demo-device-lamps').innerHTML = linked ? lamps(Array.from({length:4}, (_, i) => fresh ? linked.reported?.phases?.[i] : null), Array.from({length:4}, (_, i) => `Cụm ${'ABCD'[i]}${linked.simulation_link!.groups[i] === undefined ? ' · không dùng' : ` · nhóm ${linked.simulation_link!.groups[i]+1}`}`)) : '';
    el('demo-report-age').textContent = linked ? !Number.isFinite(age(linked)) ? 'Chưa nhận báo cáo đầu tiên. Kiểm tra gateway, địa chỉ backend và cấu hình Serial.' : `Báo cáo cách đây ${age(linked).toFixed(1)}s. ${!fresh ? 'Không thể xác nhận đầu ra hiện tại. Khi mất nguồn dữ liệu, firmware giữ đỏ toàn phần.' : !context.playing() || frame?.done ? 'Nguồn đang dừng: ESP32 được yêu cầu giữ đỏ toàn phần.' : linked.reported?.phases?.every(p => p === 0) ? 'Thiết bị báo đỏ toàn phần. Có thể đang chuyển pha hoặc chưa nhận nguồn mới; đối chiếu pha Native và kiểm tra liên kết nếu kéo dài.' : 'Đối chiếu màu với nhóm tương ứng; chênh lệch ngắn có thể do trễ truyền/báo cáo.'}` : '';
    const readiness = planWokwiConnection(run, context.server(), selected, groups());
    el<HTMLButtonElement>('demo-link').disabled = busy || Boolean(pending) || Boolean(linked) || readiness.state === 'blocked' || readiness.state === 'linked';
    el<HTMLSelectElement>('demo-device').disabled = busy || Boolean(pending) || Boolean(linked);
    el('demo-mapping').querySelectorAll('select').forEach(select => { select.disabled = busy || Boolean(pending) || Boolean(linked); });
    el('demo-cancel').hidden = !pending;
    el<HTMLButtonElement>('demo-cancel').disabled = busy;
    el('demo-unlink').hidden = !linked;
    el<HTMLButtonElement>('demo-unlink').disabled = busy;
    el('demo-link-status').textContent = actionMessage || (pending ? readiness.state === 'waiting' ? readiness.message : 'Đang kết nối ESP32 với lần chạy này…' : linked ? 'Đã kết nối. Nhấn Phát để hiển thị pha đèn trên Wokwi.' : readiness.message);
  }
  async function refresh() {
    if (disposed || refreshing) return;
    refreshing = true;
    try {
      const data = await fleetApi('/api/embedded/devices');
      if (disposed) return;
      devices = data.devices;
      const select = el<HTMLSelectElement>('demo-device'), previous = pending?.deviceId || select.value || (!selectionTouched ? sessionStorage.getItem('smart-traffic.wokwi-device') || '' : '');
      const options = devices.filter(device => device.controller_mode === 'simulation_mirror');
      const linked = options.find(device => device.simulation_link?.runId === context.run()?.id && device.simulation_link?.source === (context.server() ? 'server' : 'client'));
      select.replaceChildren(new Option(options.length ? 'Chọn ESP32 của bạn' : 'Chưa có ESP32 · tạo ở trang Bộ điều khiển', ''), ...options.map(device => new Option(`${device.name} · ${!device.enabled ? 'đã tắt' : device.simulation_link ? 'đã liên kết' : freshWokwiReport(device) ? 'sẵn sàng' : 'chờ Wokwi'}`, device.id)));
      if (linked) { select.value = linked.id; if (!pending) actionMessage = ''; }
      else if (options.some(device => device.id === previous)) select.value = previous;
      else if (!selectionTouched) {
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
    if (readiness.state !== 'ready') { pending = undefined; actionMessage = readiness.message; update(); return; }
    busy = true; actionMessage = ''; update();
    try {
      await fleetApi(`/api/embedded/devices/${intent.deviceId}/link`, { runId: intent.runId, source: 'server', groups: intent.groups });
      pending = undefined;
      actionMessage = context.run()?.id === intent.runId ? 'Đã kết nối Wokwi. Nhấn Phát trên bản đồ để gửi pha đèn đến ESP32.' : 'Kết nối đã xử lý cho lần chạy trước. Chọn lại thiết bị cho lần chạy đang xem.';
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
    } finally { busy = false; update(); }
  }
  el('demo-device').onchange = () => { selectionTouched = true; sessionStorage.setItem('smart-traffic.wokwi-device', el<HTMLSelectElement>('demo-device').value); pending = undefined; actionMessage = ''; update(); };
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
    const device = devices.find(device => device.simulation_link?.runId === context.run()?.id && device.simulation_link?.source === (context.server() ? 'server' : 'client'));
    if (!device || busy) return;
    pending = undefined; busy = true; update();
    try { await fleetApi(`/api/embedded/devices/${device.id}/unlink`, { linkId: device.simulation_link!.id }); actionMessage = 'Đã ngắt kết nối Wokwi.'; await refresh(); }
    catch (error) { actionMessage = 'Không thể ngắt kết nối: ' + (error as Error).message; }
    finally { busy = false; update(); }
  };
  update(); void refresh();
  const timer = setInterval(() => { if (!document.hidden && !host.closest('[hidden]')) { update(); void refresh(); } }, 2000);
  return { update, dispose: () => { disposed = true; pending = undefined; clearInterval(timer); } };
}
