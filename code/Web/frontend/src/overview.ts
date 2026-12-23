import { pollWhileVisible } from './visible-polling';
import type { Role } from './navigation';
import { camerasEnabled } from './navigation';

type Api = (path: string, body?: unknown) => Promise<any>;
type Intersection = { name: string; location: string; mode: string };
type Device = { enabled: boolean; online: boolean };
const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);

export function mountOverview(host: HTMLElement, role: Role, api: Api) {
  const admin = role === 'admin';
  let disposed = false, busy = false;
  host.innerHTML = `
    <div class="overview-toolbar"><p id="overview-updated" role="status">Đang tải dữ liệu hệ thống…</p><button type="button" id="refresh-overview">Làm mới</button></div>
    <div class="system-metrics" aria-label="Tóm tắt hệ thống">
      <a class="surface-card metric-card" data-metric="total" href="#${admin ? 'intersections' : 'monitor'}"><span>Nút giao đã lưu</span><strong id="overview-total">—</strong><small>Xem danh sách&nbsp;→</small></a>
      <a class="surface-card metric-card" data-metric="automatic" href="#monitor"><span>Chu kỳ tự động</span><strong id="overview-automatic">—</strong><small>Giám sát tín hiệu&nbsp;→</small></a>
      <a class="surface-card metric-card" data-metric="held" href="#monitor"><span>Giữ đỏ toàn phần</span><strong id="overview-held">—</strong><small>Xem cấu hình&nbsp;→</small></a>
      ${admin ? '<a class="surface-card metric-card" data-metric="devices" href="#devices"><span>Bộ điều khiển trực tuyến</span><strong id="overview-devices">—</strong><small id="overview-device-note">Đang kiểm tra kết nối…</small></a>' : ''}
    </div>
    <div class="overview-columns">
      <article class="surface-card overview-intersections"><div class="panel-heading"><h2>Nút giao</h2><a class="inline-link" href="#${admin ? 'intersections' : 'monitor'}">Xem tất cả →</a></div><p class="muted">Chế độ điều khiển theo cấu hình đã lưu.</p><div id="overview-intersections" aria-busy="true"></div><p class="source-note">Màu đèn ở trang Giám sát được tính từ đồng hồ máy chủ. Trạng thái đèn do thiết bị báo cáo nằm trong Bộ điều khiển ESP32.</p></article>
      <article class="surface-card quick-actions"><h2>Truy cập nhanh</h2><a href="#monitor"><strong>Giám sát tín hiệu <span>→</span></strong><small>Xem pha đèn và thời gian chuyển pha.</small></a>${camerasEnabled ? '<a href="#cameras"><strong>Camera giao thông <span>→</span></strong><small>Quan sát theo tuyến đường và camera.</small></a>' : ''}${admin ? '<a href="#intersections"><strong>Cấu hình nút giao <span>→</span></strong><small>Thêm nút giao và điều chỉnh chu kỳ đèn.</small></a><a href="#devices"><strong>Quản lý bộ điều khiển <span>→</span></strong><small>Kiểm tra ESP32 và báo cáo kết nối.</small></a>' : '<a href="#settings"><strong>Tài khoản của tôi <span>→</span></strong><small>Xem thông tin và đổi mật khẩu.</small></a>'}</article>
    </div>
    <article class="surface-card experiment-entry"><div><span class="section-tag">THỬ NGHIỆM AI</span><h2>Mô phỏng & phân tích video</h2><p>Chạy kịch bản ngã tư để xem AI tự điều chỉnh nhịp đèn và so sánh với đèn cố định, hoặc dùng YOLO phân loại mật độ xe từ video.</p></div><div class="experiment-actions"><a class="button-link is-primary" href="#simulation">Mở mô phỏng AI →</a><a class="button-link" href="#ai">Phân tích video AI →</a></div></article>`;
  const refresh = host.querySelector<HTMLButtonElement>('#refresh-overview')!;
  const table = host.querySelector<HTMLElement>('#overview-intersections')!;
  async function load() {
    if (busy || disposed) return;
    busy = true;
    refresh.disabled = true;
    table.setAttribute('aria-busy', 'true');
    const [traffic, devices] = await Promise.allSettled([
      api('/api/traffic/intersections'),
      admin ? api('/api/embedded/devices') : Promise.resolve(null),
    ]);
    if (disposed) return;
    const trafficReady = traffic.status === 'fulfilled' && Array.isArray(traffic.value?.intersections);
    const rows: Intersection[] = trafficReady ? traffic.value.intersections : [];
    host.querySelector('#overview-total')!.textContent = trafficReady ? String(rows.length) : '—';
    host.querySelector('#overview-automatic')!.textContent = trafficReady ? String(rows.filter(row => row.mode === 'automatic').length) : '—';
    host.querySelector('#overview-held')!.textContent = trafficReady ? String(rows.filter(row => row.mode === 'all_red').length) : '—';
    table.innerHTML = !trafficReady ? '<p class="empty-state">Không thể tải nút giao. Chọn Làm mới để thử lại.</p>' : rows.length ? `<div class="overview-table-scroll"><table class="system-table"><thead><tr><th>Nút giao / vị trí</th><th>Chế độ</th></tr></thead><tbody>${rows.slice(0, 5).map(row => `<tr><td><strong>${escape(row.name)}</strong><small>${escape(row.location)}</small></td><td><span class="status-pill" data-state="${row.mode === 'automatic' ? 'ready' : row.mode === 'all_red' ? 'warning' : ''}">${escape(row.mode === 'automatic' ? 'Chu kỳ tự động' : row.mode === 'all_red' ? 'Giữ đỏ toàn phần' : 'Chưa xác định')}</span></td></tr>`).join('')}</tbody></table></div>` : `<div class="empty-state"><p>Chưa có nút giao nào.</p>${admin ? '<a class="inline-link" href="#intersections">Thêm nút giao đầu tiên →</a>' : '<p>Liên hệ quản trị viên để thêm nút giao.</p>'}</div>`;
    let devicesReady = true;
    if (admin) {
      devicesReady = devices.status === 'fulfilled' && Array.isArray(devices.value?.devices);
      const all: Device[] = devices.status === 'fulfilled' && devicesReady ? devices.value.devices : [];
      const enabled = all.filter(device => device.enabled);
      host.querySelector('#overview-devices')!.textContent = devicesReady ? String(enabled.filter(device => device.online).length) : '—';
      host.querySelector('#overview-device-note')!.textContent = devicesReady ? `${enabled.length}/${all.length} đang bật\u00A0→` : 'Không tải được thiết bị · Thử làm mới';
    }
    host.querySelector('#overview-updated')!.textContent = trafficReady && devicesReady ? `Cập nhật lúc ${new Date().toLocaleTimeString('vi-VN')}` : 'Một số dữ liệu chưa tải được. Chọn Làm mới để thử lại.';
    table.setAttribute('aria-busy', 'false');
    refresh.disabled = false;
    busy = false;
  }
  refresh.onclick = () => { void load(); };
  void load();
  const stopPolling = pollWhileVisible(host, () => { void load(); }, 15000);
  const changed = () => { void load(); };
  window.addEventListener('traffic-intersections-changed', changed);
  return () => { disposed = true; stopPolling(); window.removeEventListener('traffic-intersections-changed', changed); };
}
