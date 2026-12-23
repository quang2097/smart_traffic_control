import { pollWhileVisible } from './visible-polling';
import { confirmAction } from './dialogs';
type Api = (path: string, body?: unknown) => Promise<any>;
type Intersection = {
  id: string; name: string; location: string; mode: string; version: number;
  north_south_green: number; east_west_green: number; yellow: number; all_red: number;
  signals: { northSouth: string; eastWest: string; remaining: number | null };
};
const disposers = new Set<() => void>();
export function stopDashboard() { disposers.forEach(dispose => dispose()); disposers.clear(); }
const escape = (text: unknown) => String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const colors: Record<string, string> = { red: 'Đỏ', yellow: 'Vàng', green: 'Xanh' };
const modes: Record<string, string> = { automatic: 'Chu kỳ tự động', all_red: 'Giữ đỏ toàn phần' };
const timingFields = (row: Intersection) => ([['north_south_green', 'Xanh Bắc–Nam', 10, 180], ['east_west_green', 'Xanh Đông–Tây', 10, 180], ['yellow', 'Vàng', 3, 10], ['all_red', 'Đỏ toàn phần', 2, 10]] as const).map(([key, label, min, max]) => `<label>${label} (giây)<input type="number" name="${key}" min="${min}" max="${max}" value="${row[key]}" required><span class="field-help">${min}–${max} giây</span></label>`).join('');

function historyDifference(current: any, previous: any) {
  if (!previous) return '';
  return ([['north_south_green','Xanh Bắc–Nam'], ['east_west_green','Xanh Đông–Tây'], ['yellow','Vàng'], ['all_red','Đỏ toàn phần']] as const)
    .filter(([key]) => current[key] !== previous[key]).map(([key,label]) => `${label}: ${previous[key]} → ${current[key]} giây`).join(' · ');
}
export function mountDashboard(host: HTMLElement, role: 'admin' | 'user', api: Api, view: 'monitor' | 'management' = 'monitor') {
  const management = view === 'management' && role === 'admin';
  const prefix = management ? 'management-' : '';
  let stopPolling = () => {};
  let rows: Intersection[] = [];
  let refreshing = false;
  let disposed = false, revision = 0, historyRevision = 0;
  const dataChanged = (event: Event) => { if ((event as CustomEvent).detail !== host) void load(); };
  window.addEventListener('traffic-intersections-changed', dataChanged);
  disposers.add(() => { disposed = true; revision++; historyRevision++; stopPolling(); window.removeEventListener('traffic-intersections-changed', dataChanged); });
  host.innerHTML = `<div class="dashboard-heading"><h2>${management ? 'Danh sách nút giao' : 'Tín hiệu theo nút giao'}</h2><button type="button" id="${prefix}refresh-traffic" data-field="refresh-traffic">Tải lại</button></div><p class="simulation-note"><strong>MÔ PHỎNG</strong> · Tín hiệu tính từ cấu hình máy chủ; không xác nhận đèn thực tế.</p><div class="overview-bar"><span id="${prefix}traffic-overview" data-field="traffic-overview">Đang tải nút giao…</span><input id="${prefix}traffic-search" data-field="traffic-search" type="search" aria-label="Tìm nút giao" placeholder="Tìm tên hoặc vị trí"><select id="${prefix}traffic-filter" data-field="traffic-filter" aria-label="Lọc nút giao"><option value="all">Tất cả nút giao</option><option value="favorites">Đã đánh dấu</option><option value="all_red">Giữ đỏ toàn phần</option><option value="automatic">Chu kỳ tự động</option></select><button type="button" id="${prefix}traffic-density" data-field="traffic-density" aria-pressed="false">Danh sách gọn</button></div><p id="${prefix}traffic-status" data-field="traffic-status">Đang tải…</p><p id="${prefix}traffic-announcement" data-field="traffic-announcement" class="sr-only" role="status"></p>${management ? '<details class="new-intersection"><summary>+ Thêm nút giao</summary><form id="intersection-form"><label for="intersection-name">Tên nút giao</label><input id="intersection-name" name="name" maxlength="120" required><label for="intersection-location">Vị trí</label><input id="intersection-location" name="location" maxlength="240" required><button class="primary" type="submit">Tạo nút giao ở chế độ đỏ toàn phần</button><p class="inline-feedback" role="status"></p></form></details>' : ''}<div id="${prefix}intersection-list" data-field="intersection-list" class="intersection-list"></div><p id="${prefix}traffic-filter-empty" data-field="traffic-filter-empty" class="empty-state" hidden>Không có nút giao phù hợp. Thử tên khác hoặc bỏ bộ lọc.</p><section id="${prefix}signal-history" data-field="signal-history"></section>`;
  const status = host.querySelector<HTMLElement>('[data-field=traffic-status]')!;
  host.querySelector('.simulation-note')!.innerHTML = management
    ? 'Thêm nút giao, chọn chế độ điều khiển và lưu chu kỳ đèn. Thay đổi được ghi vào lịch sử của từng nút giao.'
    : 'Tín hiệu tính từ chu kỳ đã lưu và đồng hồ máy chủ. ' + (role === 'admin' ? '<a href="#intersections">Quản lý nút giao & chu kỳ →</a>' : 'Đèn do thiết bị báo cáo được theo dõi riêng bởi quản trị viên.');
  host.querySelector('.simulation-note')!.classList.add('traffic-source-note');
  const list = host.querySelector<HTMLElement>('[data-field=intersection-list]')!;
  list.innerHTML = '<div class="empty-state" aria-busy="true">Đang tải các nút giao…</div>';
  let storedFavorites: string[] = [];
  try { const stored = JSON.parse(localStorage.getItem('smart-traffic.favorites') || '[]'); if (Array.isArray(stored)) storedFavorites = stored.filter(id => typeof id === 'string'); } catch { /* Ignore invalid display preferences. */ }
  const favorites = new Set(storedFavorites);
  const density = host.querySelector<HTMLButtonElement>('[data-field=traffic-density]')!;
  const setDensity = (dense: boolean) => { list.classList.toggle('is-dense', dense); density.setAttribute('aria-pressed', String(dense)); };
  setDensity(localStorage.getItem('smart-traffic.density') === 'compact');
  density.onclick = () => { const dense = !list.classList.contains('is-dense'); setDensity(dense); localStorage.setItem('smart-traffic.density', dense ? 'compact' : 'comfortable'); };
  let wasError = false;
  const report = (message: string, error = false) => {
    status.textContent = message; status.className = error ? 'traffic-error' : '';
    if (error !== wasError) host.querySelector('[data-field=traffic-announcement]')!.textContent = error ? message : 'Đã kết nối lại máy chủ.';
    wasError = error;
  };
  function filterRows() {
    const query = host.querySelector<HTMLInputElement>('[data-field=traffic-search]')!.value.toLocaleLowerCase('vi');
    const filter = host.querySelector<HTMLSelectElement>('[data-field=traffic-filter]')!.value;
    let visible = 0;
    for (const row of rows) {
      const show = `${row.name} ${row.location}`.toLocaleLowerCase('vi').includes(query) && (filter === 'all' || filter === 'favorites' && favorites.has(row.id) || filter === row.mode);
      const card = list.querySelector<HTMLElement>(`[data-id="${row.id}"]`);
      if (card) card.hidden = !show;
      if (show) visible++;
    }
    host.querySelector<HTMLElement>('[data-field=traffic-filter-empty]')!.hidden = !rows.length || visible > 0;
    host.querySelector('[data-field=traffic-overview]')!.textContent = `${visible}/${rows.length} nút giao · ${rows.filter(row => row.mode === 'all_red').length} giữ đỏ`;
  }
  host.querySelector('[data-field=traffic-search]')!.addEventListener('input', filterRows);
  host.querySelector('[data-field=traffic-filter]')!.addEventListener('change', filterRows);
  function preview(form: HTMLFormElement) {
    const data = new FormData(form);
    const cycle = Number(data.get('north_south_green')) + Number(data.get('east_west_green')) + 2 * (Number(data.get('yellow')) + Number(data.get('all_red')));
    const el = form.querySelector<HTMLElement>('.timing-preview')!;
    el.textContent = `${form.dataset.dirty === 'true' ? 'Có thay đổi chưa lưu · ' : ''}${data.get('mode') === 'all_red' ? 'Giữ đỏ toàn phần liên tục.' : `Chu kỳ dự kiến: ${cycle} giây.`} Lưu sẽ khởi động lại từ đỏ toàn phần.`;
    el.dataset.dirty = form.dataset.dirty || 'false';
    const current = rows.find(row => row.id === form.dataset.configure);
    if (current && form.dataset.dirty === 'true') {
      const previousCycle = current.north_south_green + current.east_west_green + 2 * (current.yellow + current.all_red);
      el.append(document.createTextNode(` Cấu hình máy chủ: ${modes[current.mode]}, chu kỳ ${previousCycle} giây.`));
    }
    if (data.get('mode') === 'automatic') {
      const timeline = document.createElement('div'); timeline.className = 'phase-timeline'; timeline.setAttribute('aria-label', 'Thứ tự các pha trong chu kỳ dự kiến');
      for (const [name,key] of [['B–N','north_south_green'],['Vàng','yellow'],['Đỏ','all_red'],['Đ–T','east_west_green'],['Vàng','yellow'],['Đỏ','all_red']]) {
        const span = document.createElement('span'); const seconds = Math.max(0,Number(data.get(key)) || 0); span.textContent = `${name} ${seconds}s`; span.style.flexGrow = String(seconds); span.dataset.phase = key; timeline.append(span);
      }
      el.append(timeline);
    }
  }
  host.addEventListener('input', event => { const form = (event.target as HTMLElement).closest<HTMLFormElement>('[data-configure]'); if (form) { form.dataset.dirty = 'true'; preview(form); } });
  function draw() {
    const drafts = new Map([...list.querySelectorAll<HTMLFormElement>('form[data-dirty=true]')].map(form => [form.dataset.configure!, { version: form.dataset.version!, values: [...new FormData(form).entries()] }]));
    const expanded = new Set([...list.querySelectorAll<HTMLDetailsElement>('details[open]')].map(detail => detail.closest<HTMLElement>('[data-id]')!.dataset.id));
    list.innerHTML = rows.length ? rows.map(row => `<article class="intersection-card" data-id="${row.id}"><div class="intersection-title"><div><h3>${escape(row.name)}</h3><p>${escape(row.location)}</p></div><span class="role" data-mode="${escape(row.mode)}">${modes[row.mode]}</span><button type="button" class="favorite-button" data-favorite="${row.id}" aria-label="Đánh dấu ${escape(row.name)}" aria-pressed="${favorites.has(row.id)}">${favorites.has(row.id) ? '★' : '☆'}</button></div><div class="signal-pair"><div class="signal-axis" data-axis="northSouth" data-lamp="off"><div class="signal-housing" aria-hidden="true"><span class="lamp-bulb is-red"></span><span class="lamp-bulb is-yellow"></span><span class="lamp-bulb is-green"></span></div><div class="signal-readout"><span class="signal-axis-label">Bắc–Nam</span><strong data-signal="northSouth"></strong></div></div><div class="signal-axis" data-axis="eastWest" data-lamp="off"><div class="signal-housing" aria-hidden="true"><span class="lamp-bulb is-red"></span><span class="lamp-bulb is-yellow"></span><span class="lamp-bulb is-green"></span></div><div class="signal-readout"><span class="signal-axis-label">Đông–Tây</span><strong data-signal="eastWest"></strong></div></div><div class="signal-countdown-row"><p data-countdown></p><div class="signal-progress" aria-hidden="true"><span data-countdown-bar></span></div></div></div><p class="plan-summary">Cấu hình đã lưu · Xanh B–N ${row.north_south_green}s · Xanh Đ–T ${row.east_west_green}s · Vàng ${row.yellow}s · Đỏ toàn phần ${row.all_red}s</p>${management ? `<details><summary>Chỉnh thời gian & chế độ đèn</summary><form data-configure="${row.id}" data-version="${row.version}"><label>Chế độ<select name="mode"><option value="all_red" ${row.mode === 'all_red' ? 'selected' : ''}>Giữ đỏ toàn phần</option><option value="automatic" ${row.mode === 'automatic' ? 'selected' : ''}>Chu kỳ tự động</option></select></label><div class="timing-grid">${timingFields(row)}</div><p class="timing-preview"></p><button class="primary" type="submit">Lưu cấu hình</button><button type="button" data-discard="${row.id}">Bỏ thay đổi</button><button type="button" data-reapply="${row.id}" hidden>Tải bản mới & giữ nháp để áp dụng lại</button><p class="inline-feedback" role="status"></p></form></details>` : ''}<div class="intersection-actions"><button type="button" class="history-button" data-history="${row.id}">Xem lịch sử thay đổi</button>${role === 'admin' ? `<button type="button" class="danger" data-delete-intersection="${row.id}" aria-label="Xóa nút giao ${escape(row.name)}">Xóa nút giao</button>` : ''}</div><div class="card-history"></div></article>`).join('') : '<div class="empty-state">Chưa có nút giao. Quản trị viên có thể thêm nút giao để bắt đầu.</div>';
    for (const form of list.querySelectorAll<HTMLFormElement>('[data-configure]')) {
      const draft = drafts.get(form.dataset.configure!);
      if (draft) {
        for (const [key, value] of draft.values) (form.elements.namedItem(key) as HTMLInputElement).value = String(value);
        form.dataset.version = draft.version; form.dataset.dirty = 'true';
      }
      if (expanded.has(form.dataset.configure!)) form.closest<HTMLDetailsElement>('details')!.open = true;
      preview(form);
    }
    filterRows();
    updateSignals(rows);
  }
  function updateSignals(latest: Intersection[]) {
    latest.forEach(row => {
      const card = list.querySelector<HTMLElement>(`[data-id="${row.id}"]`);
      if (!card) return;
      for (const axis of ['northSouth', 'eastWest'] as const) {
        const el = card.querySelector<HTMLElement>(`[data-signal="${axis}"]`)!;
        el.textContent = colors[row.signals[axis]];
        el.className = `signal-color ${row.signals[axis]}`;
        el.closest<HTMLElement>('.signal-axis')?.setAttribute('data-lamp', row.signals[axis]);
      }
      card.querySelector('[data-countdown]')!.textContent = row.signals.remaining === null ? 'Đang giữ đỏ toàn phần' : `Chuyển pha sau ${row.signals.remaining} giây`;
      const bar = card.querySelector<HTMLElement>('[data-countdown-bar]');
      if (bar) {
        let total = 0;
        let barColor = 'red';
        if (row.signals.northSouth === 'green') { total = row.north_south_green; barColor = 'green'; }
        else if (row.signals.eastWest === 'green') { total = row.east_west_green; barColor = 'green'; }
        else if (row.signals.northSouth === 'yellow' || row.signals.eastWest === 'yellow') { total = row.yellow; barColor = 'yellow'; }
        else if (row.signals.remaining !== null) { total = row.all_red; barColor = 'red'; }
        const pct = row.signals.remaining === null ? 100 : total > 0 ? Math.max(0, Math.min(100, (row.signals.remaining / total) * 100)) : 0;
        bar.style.width = `${pct.toFixed(1)}%`;
        bar.dataset.phaseColor = barColor;
      }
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
      // Monitoring can adopt new plans immediately; management preserves drafts.
      const changed = latest.length !== rows.length || latest.some(row => rows.find(old => old.id === row.id)?.version !== row.version);
      if (redraw || (!management && changed)) { rows = latest; draw(); }
      else if (!changed) updateSignals(latest);
      else {
        host.querySelectorAll<HTMLElement>('[data-signal]').forEach(el => { el.textContent = 'Cần tải lại'; el.className = 'signal-color'; el.closest<HTMLElement>('.signal-axis')?.setAttribute('data-lamp', 'off'); });
        host.querySelectorAll<HTMLElement>('[data-countdown-bar]').forEach(bar => { bar.style.width = '0%'; bar.dataset.phaseColor = 'off'; });
        host.querySelectorAll('[data-countdown]').forEach(el => { el.textContent = 'Cấu hình đã thay đổi'; });
      }
      report(changed && !redraw && management ? 'Cấu hình đã thay đổi. Nhấn Tải lại để xem dữ liệu mới trước khi lưu.' : `Cập nhật máy chủ: ${new Date(data.serverTime).toLocaleTimeString('vi-VN')}`);
    } catch (error) {
      if (!disposed && current === revision && host.isConnected) {
        // Remove stale colors when the connection cannot confirm state.
        host.querySelectorAll<HTMLElement>('[data-signal]').forEach(el => { el.textContent = 'Không có dữ liệu'; el.className = 'signal-color'; el.closest<HTMLElement>('.signal-axis')?.setAttribute('data-lamp', 'off'); });
        host.querySelectorAll<HTMLElement>('[data-countdown-bar]').forEach(bar => { bar.style.width = '0%'; bar.dataset.phaseColor = 'off'; });
        host.querySelectorAll('[data-countdown]').forEach(el => { el.textContent = 'Mất kết nối máy chủ'; });
        if (!rows.length) list.innerHTML = '<div class="empty-state">Chưa tải được nút giao. Chọn Tải lại để thử lại.</div>';
        report((error as Error).message, true);
      }
    } finally { if (current === revision) refreshing = false; }
  }
  host.querySelector('[data-field=refresh-traffic]')!.addEventListener('click', () => { void load(); });
  host.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    if (form.id !== 'intersection-form' && !form.dataset.configure) return;
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    const data = new FormData(form);
    button.disabled = true;
    const result = form.querySelector<HTMLElement>(".inline-feedback")!;
    result.textContent = "Đang lưu…"; result.classList.remove("error");
    try {
      if (form.id === 'intersection-form') {
        await api('/api/traffic/intersections', { name: data.get('name'), location: data.get('location') });
        form.reset();
      } else {
        const row = rows.find(row => row.id === form.dataset.configure)!;
        await api(`/api/traffic/intersections/${row.id}/configure`, { version: Number(form.dataset.version), mode: data.get('mode'), north_south_green: Number(data.get('north_south_green')), east_west_green: Number(data.get('east_west_green')), yellow: Number(data.get('yellow')), all_red: Number(data.get('all_red')) });
      }
      delete form.dataset.dirty;
      await load();
      const updated = form.dataset.configure ? list.querySelector<HTMLElement>(`[data-configure="${form.dataset.configure}"] .inline-feedback`) : result;
      if (updated) updated.textContent = 'Đã lưu cấu hình.';
    } catch (error) {
      result.textContent = (error as Error).message; result.classList.add('error');
      if ((error as {status?: number}).status === 409) {
        form.querySelector<HTMLElement>('[data-reapply]')!.hidden = false;
        result.textContent += ' Nháp của bạn vẫn được giữ. Tải bản mới để so sánh rồi quyết định lưu lại.';
      }
    }
    finally { button.disabled = false; }
  });
  host.addEventListener('click', async event => {
    const deletion = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-delete-intersection]');
    if (deletion && role === 'admin') {
      const row = rows.find(row => row.id === deletion.dataset.deleteIntersection);
      if (!row || deletion.disabled) return;
      deletion.disabled = true;
      try {
        if (!await confirmAction(`Xóa nút giao “${row.name}”?`, 'Nút giao, lịch sử và bộ điều khiển ESP32 liên quan (nếu có) sẽ bị xóa. Thao tác này không thể hoàn tác.', 'Xóa nút giao')) return;
        if (disposed) return;
        await api(`/api/traffic/intersections/${row.id}/delete`, { version: row.version });
        favorites.delete(row.id);
        localStorage.setItem('smart-traffic.favorites', JSON.stringify([...favorites]));
        await load();
        window.dispatchEvent(new CustomEvent('traffic-intersections-changed', { detail: host }));
        report(`Đã xóa nút giao ${row.name}.`);
      } catch (error) { await load(); report((error as Error).message, true); }
      finally { if (deletion.isConnected) deletion.disabled = false; }
      return;
    }
    const favorite = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-favorite]');
    if (favorite) {
      const id = favorite.dataset.favorite!; if (favorites.has(id)) favorites.delete(id); else favorites.add(id);
      localStorage.setItem('smart-traffic.favorites', JSON.stringify([...favorites]));
      favorite.setAttribute('aria-pressed', String(favorites.has(id))); favorite.textContent = favorites.has(id) ? '★' : '☆'; filterRows(); return;
    }
    const more = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-more-history]');
    if (more) { const hidden = [...more.closest('.card-history')!.querySelectorAll<HTMLElement>('li[hidden]')]; hidden.slice(0,10).forEach(row => { row.hidden=false; }); more.hidden=hidden.length<=10; return; }
    const reapply = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-reapply]');
    if (reapply) {
      const id = reapply.dataset.reapply!;
      await load();
      const form = list.querySelector<HTMLFormElement>(`[data-configure="${id}"]`), latest = rows.find(row => row.id === id);
      if (form && latest && !wasError) { form.dataset.version=String(latest.version); preview(form); form.querySelector('.inline-feedback')!.textContent='Đã tải cấu hình mới và giữ nháp. So sánh chu kỳ máy chủ với chu kỳ dự kiến trước khi lưu.'; }
      return;
    }
    const discard = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-discard]');
    if (discard) { delete discard.closest<HTMLFormElement>('form')!.dataset.dirty; await load(); return; }
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-history]');
    if (!button) return;
    button.disabled = true;
    const current = ++historyRevision;
    try {
      const data = await api(`/api/traffic/intersections/${button.dataset.history}/history`);
      if (disposed || current !== historyRevision || !host.isConnected) return;
      const row = rows.find(row => row.id === button.dataset.history)!;
      if (!row) return;
      button.closest('article')!.querySelector('.card-history')!.innerHTML = `<h3>Lịch sử · ${escape(row.name)}</h3><ol class="history-list">${data.changes.map((change: any, index: number) => `<li ${index >= 10 ? 'hidden' : ''}><strong>${change.action === 'created' ? 'Tạo nút giao' : 'Cập nhật cấu hình'}</strong> · ${escape(change.actor_name || 'Tài khoản đã xóa')}<br><time>${escape(new Date(change.created_at).toLocaleString('vi-VN'))}</time> · ${escape(modes[change.configuration.mode])}<br>Xanh B–N ${escape(change.configuration.north_south_green)}s · Xanh Đ–T ${escape(change.configuration.east_west_green)}s · Vàng ${escape(change.configuration.yellow)}s · Đỏ toàn phần ${escape(change.configuration.all_red)}s<br>${escape(historyDifference(change.configuration, data.changes[index + 1]?.configuration))}</li>`).join('') || '<li>Chưa có thay đổi được ghi nhận.</li>'}</ol>${data.changes.length > 10 ? '<button type="button" data-more-history>Xem thêm thay đổi</button>' : ''}`;
    } catch (error) { report((error as Error).message, true); }
    finally { button.disabled = false; }
  });
  void load();
  stopPolling = pollWhileVisible(host, () => { void load(false); });
}
