import { mountEmbedded, stopEmbedded } from "./embedded";
type Api = (path: string, body?: unknown) => Promise<any>;
type Intersection = {
  id: string; name: string; location: string; mode: string; version: number;
  north_south_green: number; east_west_green: number; yellow: number; all_red: number;
  signals: { northSouth: string; eastWest: string; remaining: number | null };
};
type TrafficGroup = { id: string; name: string; intersections: { id: string; name: string }[] };
let timer: ReturnType<typeof setInterval> | undefined;
let dispose = () => {};
export function stopDashboard() { clearInterval(timer); dispose(); dispose = () => {}; stopEmbedded(); }
const escape = (text: unknown) => String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const colors: Record<string, string> = { red: 'Đỏ', yellow: 'Vàng', green: 'Xanh' };
const modes: Record<string, string> = { automatic: 'Chu kỳ tự động', all_red: 'Giữ đỏ toàn phần' };
const timingFields = (row: Intersection) => ([['north_south_green', 'Xanh Bắc–Nam', 10, 180], ['east_west_green', 'Xanh Đông–Tây', 10, 180], ['yellow', 'Vàng', 3, 10], ['all_red', 'Đỏ toàn phần', 2, 10]] as const).map(([key, label, min, max]) => `<label>${label} (giây)<input type="number" name="${key}" min="${min}" max="${max}" value="${row[key]}" required></label>`).join('');

export function mountDashboard(host: HTMLElement, role: 'admin' | 'user', api: Api) {
  stopDashboard();
  let rows: Intersection[] = [];
  let groups: TrafficGroup[] = [];
  let selectedIntersectionIds = new Set<string>();
  let selectedBatchId: string | null = null;
  let refreshingBatch = false;
  let refreshing = false;
  let disposed = false, revision = 0, historyRevision = 0;
  dispose = () => { disposed = true; revision++; historyRevision++; };
  host.innerHTML = `<div class="simulation-note"><strong>MÔ PHỎNG PHẦN MỀM</strong><p>Tín hiệu được tính từ cấu hình máy chủ. Chưa kết nối bộ điều khiển đèn thực tế.</p></div><div class="dashboard-heading"><h3>Nút giao & tín hiệu</h3><button type="button" id="refresh-traffic">Tải lại</button></div><p id="traffic-status" role="status" aria-live="polite">Đang tải…</p>${role === 'user' ? '<p>Bạn có quyền xem. Liên hệ quản trị viên để thay đổi cấu hình.</p>' : '<details class="new-intersection"><summary>+ Thêm nút giao</summary><form id="intersection-form"><label for="intersection-name">Tên nút giao</label><input id="intersection-name" name="name" maxlength="120" required><label for="intersection-location">Vị trí</label><input id="intersection-location" name="location" maxlength="240" required><button class="primary" type="submit">Tạo nút giao ở chế độ đỏ toàn phần</button></form></details><section class="traffic-batch-panel" aria-labelledby="traffic-batch-title"><h3 id="traffic-batch-title">Điều khiển nhiều nút giao</h3><p class="muted">Lệnh được xếp hàng riêng cho từng ESP32; thiết bị nhận và xác nhận độc lập, không đảm bảo chuyển trạng thái chính xác đồng thời.</p><form id="traffic-batch-form"><label for="batch-mode">Chọn đối tượng</label><select id="batch-mode" name="targetMode"><option value="intersections">Chọn nhiều nút giao</option><option value="group">Chọn nhóm đã tạo</option></select><fieldset id="batch-intersections" class="batch-intersections"><legend>Nút giao nhận lệnh</legend><div class="batch-intersection-options"></div></fieldset><div id="batch-group-picker" hidden><label for="batch-group">Nhóm nút giao</label><select id="batch-group" name="groupId"></select></div><div class="batch-command-fields"><label for="batch-red-axis">Hướng đỏ<select id="batch-red-axis" name="redAxis" required><option value="north_south">Bắc–Nam</option><option value="east_west">Đông–Tây</option></select></label><label for="batch-red-seconds">Thời gian giữ (giây)<input id="batch-red-seconds" name="redSeconds" type="number" min="10" max="180" value="30" required></label></div><button class="primary" type="submit">Gửi lệnh tới các nút đã chọn</button></form><details class="batch-create-group"><summary>Tạo nhóm từ các nút đã chọn</summary><p class="muted">Chọn nút giao ở chế độ “Chọn nhiều nút giao”, sau đó đặt tên nhóm.</p><form id="traffic-group-form"><label for="traffic-group-name">Tên nhóm</label><input id="traffic-group-name" name="name" maxlength="120" required><button type="submit">Tạo nhóm</button></form></details><p id="batch-status" role="status" aria-live="polite">Chọn một nhóm hoặc nhiều nút giao để gửi lệnh.</p><div class="batch-history-controls"><label for="batch-history">Đợt lệnh gần đây</label><select id="batch-history"><option value="">Chưa có đợt lệnh</option></select><button type="button" id="refresh-batches">Làm mới kết quả</button></div><section id="batch-results" class="batch-results"></section></section>'}<div id="intersection-list" class="intersection-list"></div><section id="signal-history" aria-live="polite"></section>`;
  const status = host.querySelector<HTMLElement>('#traffic-status')!;
  const list = host.querySelector<HTMLElement>('#intersection-list')!;
  const batchStatus = role === 'admin' ? host.querySelector<HTMLElement>('#batch-status')! : null;
  const report = (message: string, error = false) => { status.textContent = message; status.className = error ? 'traffic-error' : ''; };
  function draw() {
    list.innerHTML = rows.length ? rows.map(row => `<article class="intersection-card" data-id="${row.id}"><div class="intersection-title"><div><h3>${escape(row.name)}</h3><p>${escape(row.location)}</p></div><span class="role">${modes[row.mode]}</span></div><div class="signal-pair"><div>Bắc–Nam <strong data-signal="northSouth"></strong></div><div>Đông–Tây <strong data-signal="eastWest"></strong></div><p data-countdown></p></div><p class="plan-summary">Xanh B–N ${row.north_south_green}s · Xanh Đ–T ${row.east_west_green}s · Vàng ${row.yellow}s · Đỏ toàn phần ${row.all_red}s</p>${role === 'admin' ? `<details><summary>Cấu hình tín hiệu</summary><form data-configure="${row.id}"><label>Chế độ<select name="mode"><option value="all_red" ${row.mode === 'all_red' ? 'selected' : ''}>Giữ đỏ toàn phần</option><option value="automatic" ${row.mode === 'automatic' ? 'selected' : ''}>Chu kỳ tự động</option></select></label><div class="timing-grid">${timingFields(row)}</div><p class="muted">Lưu cấu hình sẽ bắt đầu lại bằng khoảng đỏ toàn phần.</p><button class="primary" type="submit">Lưu cấu hình</button></form></details>` : ''}<button type="button" class="history-button" data-history="${row.id}">Xem lịch sử thay đổi</button></article>`).join('') : '<div class="empty-state">Chưa có nút giao. Quản trị viên có thể thêm nút giao để bắt đầu.</div>';
    if (role === 'admin') drawBatchTargets();
    updateSignals(rows);
  }
  function drawBatchTargets() {
    const options = host.querySelector<HTMLElement>('.batch-intersection-options')!;
    const mode = host.querySelector<HTMLSelectElement>('#batch-mode')!.value;
    options.innerHTML = rows.map(row => `<label class="batch-intersection-option"><input type="checkbox" name="intersectionIds" value="${escape(row.id)}" ${selectedIntersectionIds.has(row.id) ? 'checked' : ''}><span>${escape(row.name)} <small>${escape(row.location)}</small></span></label>`).join('') || '<p class="muted">Chưa có nút giao.</p>';
    const groupSelect = host.querySelector<HTMLSelectElement>('#batch-group')!;
    const selectedGroup = groupSelect.value;
    groupSelect.innerHTML = groups.map(group => `<option value="${escape(group.id)}">${escape(group.name)} · ${group.intersections.length} nút giao</option>`).join('') || '<option value="">Chưa có nhóm</option>';
    if (groups.some(group => group.id === selectedGroup)) groupSelect.value = selectedGroup;
    host.querySelector<HTMLElement>('#batch-intersections')!.hidden = mode !== 'intersections';
    host.querySelector<HTMLElement>('#batch-group-picker')!.hidden = mode !== 'group';
  }
  function renderBatchResults(items: any[]) {
    const results = host.querySelector<HTMLElement>('#batch-results')!;
    const labels: Record<string, string> = {
      queued: 'Đã xếp hàng', offered: 'ESP32 đã nhận', started: 'Đang thực hiện',
      completed: 'Đã xác nhận hoàn thành', aborted: 'Đã hủy', failed: 'Thất bại', skipped: 'Bỏ qua',
    };
    results.innerHTML = items.length ? `<h4>Kết quả theo nút giao</h4><div class="batch-result-list">${items.map(item => {
      const currentStatus = item.command_status || item.outcome;
      const connectivity = !item.device_id ? 'Chưa đăng ký ESP32' : item.device_online === true ? 'Đang kết nối' : item.device_online === false ? 'Ngoại tuyến' : 'Đang chờ báo cáo';
      return `<article class="batch-result-item"><div><strong>${escape(item.intersection_name)}</strong><span>${escape(item.device_name || 'Không có thiết bị')}</span></div><p class="batch-result-state">${escape(labels[currentStatus] || currentStatus)}</p><p class="muted">${escape(connectivity)}${item.error_message ? ` · ${escape(item.error_message)}` : ''}${item.command_id ? ` · Lệnh #${escape(item.command_id)}` : ''}</p></article>`;
    }).join('')}</div>` : '<p class="muted">Đợt lệnh chưa có kết quả thiết bị.</p>';
  }
  async function loadGroups(preferredGroupId?: string) {
    try {
      const data = await api('/api/traffic/groups');
      if (disposed || !host.isConnected) return;
      groups = data.groups;
      drawBatchTargets();
      if (preferredGroupId && groups.some(group => group.id === preferredGroupId)) host.querySelector<HTMLSelectElement>('#batch-group')!.value = preferredGroupId;
    } catch (error) {
      if (!disposed && batchStatus) { batchStatus.textContent = `Không tải được nhóm nút giao: ${(error as Error).message}`; batchStatus.className = 'traffic-error'; }
    }
  }
  async function refreshBatchStatus() {
    if (!selectedBatchId || refreshingBatch || disposed) return;
    const batchId = selectedBatchId;
    refreshingBatch = true;
    try {
      const data = await api(`/api/embedded/batches/${batchId}`);
      if (disposed || !host.isConnected || batchId !== selectedBatchId) return;
      renderBatchResults(data.items);
      const pending = data.items.some((item: any) => ['queued', 'offered', 'started'].includes(item.command_status));
      const completed = data.items.filter((item: any) => item.command_status === 'completed').length;
      const skipped = data.items.filter((item: any) => item.outcome === 'skipped').length;
      const failed = data.items.filter((item: any) => item.outcome === 'failed' || item.command_status === 'aborted').length;
      batchStatus!.textContent = `${completed}/${data.items.filter((item: any) => item.command_id).length} lệnh đã xác nhận · ${skipped} bỏ qua · ${failed} lỗi${pending ? ' · Đang chờ cập nhật từ ESP32…' : ''}`;
      batchStatus!.className = failed ? 'traffic-error' : '';
    } catch (error) {
      if (!disposed && batchId === selectedBatchId) { batchStatus!.textContent = `Không tải được trạng thái lệnh: ${(error as Error).message}`; batchStatus!.className = 'traffic-error'; }
    } finally { refreshingBatch = false; }
  }
  async function loadBatchHistory(preferredId?: string) {
    try {
      const data = await api('/api/embedded/batches');
      if (disposed || !host.isConnected) return;
      const select = host.querySelector<HTMLSelectElement>('#batch-history')!;
      select.innerHTML = data.batches.map((batch: any) => `<option value="${escape(batch.id)}">${escape(batch.group_name || `${batch.target_count} nút giao`)} · ${escape(new Date(batch.created_at).toLocaleString('vi-VN'))}</option>`).join('') || '<option value="">Chưa có đợt lệnh</option>';
      const next = preferredId || (data.batches.some((batch: any) => batch.id === selectedBatchId) ? selectedBatchId : data.batches[0]?.id) || null;
      selectedBatchId = next;
      select.value = next || '';
      if (next) await refreshBatchStatus();
      else { host.querySelector<HTMLElement>('#batch-results')!.innerHTML = ''; batchStatus!.textContent = 'Chọn một nhóm hoặc nhiều nút giao để gửi lệnh.'; }
    } catch (error) {
      if (!disposed) { batchStatus!.textContent = `Không tải được lịch sử đợt lệnh: ${(error as Error).message}`; batchStatus!.className = 'traffic-error'; }
    }
  }
  function updateSignals(latest: Intersection[]) {
    latest.forEach(row => {
      const card = list.querySelector<HTMLElement>(`[data-id="${row.id}"]`);
      if (!card) return;
      for (const axis of ['northSouth', 'eastWest'] as const) {
        const el = card.querySelector<HTMLElement>(`[data-signal="${axis}"]`)!;
        el.textContent = colors[row.signals[axis]];
        el.className = `signal-color ${row.signals[axis]}`;
      }
      card.querySelector('[data-countdown]')!.textContent = row.signals.remaining === null ? 'Đang giữ đỏ toàn phần' : `Chuyển pha sau ${row.signals.remaining} giây`;
    });
  }
  async function load(redraw = true) {
    if (refreshing && !redraw) return;
    refreshing = true;
    const current = ++revision;
    try {
      const data = await api('/api/traffic/intersections');
      if (disposed || current !== revision || !host.isConnected) return;
      const latest: Intersection[] = data.intersections;
      // Never overwrite an administrator's unsaved form on a background poll.
      const changed = latest.length !== rows.length || latest.some(row => rows.find(old => old.id === row.id)?.version !== row.version);
      if (redraw) { rows = latest; draw(); }
      else if (!changed) updateSignals(latest);
      else {
        host.querySelectorAll<HTMLElement>('[data-signal]').forEach(el => { el.textContent = 'Cần tải lại'; el.className = 'signal-color'; });
        host.querySelectorAll('[data-countdown]').forEach(el => { el.textContent = 'Cấu hình đã thay đổi'; });
      }
      report(changed && !redraw ? 'Cấu hình đã thay đổi. Nhấn Tải lại để xem dữ liệu mới trước khi lưu.' : `Cập nhật máy chủ: ${new Date(data.serverTime).toLocaleTimeString('vi-VN')}`);
    } catch (error) {
      if (!disposed && current === revision && host.isConnected) {
        // Remove stale colors when the connection cannot confirm state.
        host.querySelectorAll<HTMLElement>('[data-signal]').forEach(el => { el.textContent = 'Không có dữ liệu'; el.className = 'signal-color'; });
        host.querySelectorAll('[data-countdown]').forEach(el => { el.textContent = 'Mất kết nối máy chủ'; });
        report((error as Error).message, true);
      }
    } finally { if (current === revision) refreshing = false; }
  }
  host.querySelector('#refresh-traffic')!.addEventListener('click', () => { void load(); if (role === 'admin') void loadGroups(); });
  if (role === 'admin') {
    host.querySelector<HTMLSelectElement>('#batch-mode')!.addEventListener('change', drawBatchTargets);
    host.querySelector<HTMLSelectElement>('#batch-history')!.addEventListener('change', event => {
      selectedBatchId = (event.target as HTMLSelectElement).value || null;
      if (selectedBatchId) void refreshBatchStatus();
      else host.querySelector<HTMLElement>('#batch-results')!.innerHTML = '';
    });
    host.addEventListener('change', event => {
      const input = event.target as HTMLInputElement;
      if (input.name !== 'intersectionIds') return;
      if (input.checked) selectedIntersectionIds.add(input.value);
      else selectedIntersectionIds.delete(input.value);
    });
  }
  host.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    if (form.id !== 'intersection-form' && form.id !== 'traffic-group-form' && form.id !== 'traffic-batch-form' && !form.dataset.configure) return;
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    const data = new FormData(form);
    button.disabled = true;
    try {
      if (form.id === 'intersection-form') {
        await api('/api/traffic/intersections', { name: data.get('name'), location: data.get('location') });
        form.reset();
      } else if (form.id === 'traffic-group-form') {
        const intersectionIds = [...selectedIntersectionIds];
        if (!intersectionIds.length) throw new Error('Chọn ít nhất một nút giao ở chế độ “Chọn nhiều nút giao” trước khi tạo nhóm.');
        const result = await api('/api/traffic/groups', { name: data.get('name'), intersectionIds });
        form.reset();
        batchStatus!.textContent = `Đã tạo nhóm “${result.group.name}” gồm ${intersectionIds.length} nút giao.`;
        batchStatus!.className = '';
        await loadGroups(result.group.id);
      } else if (form.id === 'traffic-batch-form') {
        const mode = data.get('targetMode');
        let target: { groupId?: FormDataEntryValue; intersectionIds?: FormDataEntryValue[] };
        if (mode === 'group') {
          const groupId = data.get('groupId');
          if (!groupId) throw new Error('Chọn một nhóm nút giao trước khi gửi lệnh.');
          target = { groupId };
        } else {
          const intersectionIds = data.getAll('intersectionIds');
          if (!intersectionIds.length) throw new Error('Chọn ít nhất một nút giao trước khi gửi lệnh.');
          target = { intersectionIds };
        }
        const result = await api('/api/embedded/batches', { ...target, redAxis: data.get('redAxis'), redSeconds: Number(data.get('redSeconds')) });
        batchStatus!.textContent = 'Đã gửi đợt lệnh. Đang chờ từng ESP32 nhận và xác nhận.';
        batchStatus!.className = '';
        await loadBatchHistory(result.batchId);
      } else {
        const row = rows.find(row => row.id === form.dataset.configure)!;
        await api(`/api/traffic/intersections/${row.id}/configure`, { version: row.version, mode: data.get('mode'), north_south_green: Number(data.get('north_south_green')), east_west_green: Number(data.get('east_west_green')), yellow: Number(data.get('yellow')), all_red: Number(data.get('all_red')) });
      }
      await load();
    } catch (error) {
      if (form.id === 'traffic-group-form' || form.id === 'traffic-batch-form') {
        batchStatus!.textContent = (error as Error).message;
        batchStatus!.className = 'traffic-error';
      } else report((error as Error).message, true);
    }
    finally { button.disabled = false; }
  });
  host.addEventListener('click', async event => {
    const refreshBatches = (event.target as HTMLElement).closest<HTMLButtonElement>('#refresh-batches');
    if (refreshBatches) { refreshBatches.disabled = true; try { await loadBatchHistory(selectedBatchId || undefined); } finally { refreshBatches.disabled = false; } return; }
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-history]');
    if (!button) return;
    button.disabled = true;
    const current = ++historyRevision;
    try {
      const data = await api(`/api/traffic/intersections/${button.dataset.history}/history`);
      if (disposed || current !== historyRevision || !host.isConnected) return;
      const row = rows.find(row => row.id === button.dataset.history)!;
      if (!row) return;
      host.querySelector('#signal-history')!.innerHTML = `<h3>Lịch sử · ${escape(row.name)}</h3><ol class="history-list">${data.changes.map((change: any) => `<li><strong>${change.action === 'created' ? 'Tạo nút giao' : 'Cập nhật cấu hình'}</strong> · ${escape(change.actor_name || 'Tài khoản đã xóa')}<br><time>${escape(new Date(change.created_at).toLocaleString('vi-VN'))}</time> · ${escape(modes[change.configuration.mode])}<br>Xanh B–N ${escape(change.configuration.north_south_green)}s · Xanh Đ–T ${escape(change.configuration.east_west_green)}s · Vàng ${escape(change.configuration.yellow)}s · Đỏ toàn phần ${escape(change.configuration.all_red)}s</li>`).join('')}</ol>`;
    } catch (error) { report((error as Error).message, true); }
    finally { button.disabled = false; }
  });
  if (role === 'admin') {
    mountEmbedded(host, api);
    void loadGroups();
    void loadBatchHistory();
  }
  void load();
  timer = setInterval(() => { if (host.isConnected) { void load(false); if (role === 'admin') void refreshBatchStatus(); } }, 2000);
}
