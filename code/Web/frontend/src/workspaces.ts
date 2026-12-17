import { enhanceFilePickers } from "./file-picker";
import { mountAiDemo } from './ai-demo';
import { mountDashboard } from './traffic';
import { mountCameraViewer } from './cameras';
import { mountSimulation } from './simulation';
import { mountEmbedded } from './embedded';
import { request, backendAddress, nativeClient } from './connection';

type User = { id: string; name: string; email: string; role: 'admin' | 'user' };
type Api = (path: string, body?: unknown) => Promise<any>;
const destinations = [
  ['monitor', 'traffic-dashboard', 'Giám sát', 'M4 13h4l3-8 4 14 3-6h2'],
  ['cameras', 'camera-observation', 'Camera', 'M15 8l5-3v14l-5-3M4 7h11v10H4z'],
  ['ai', 'ai-workspace', 'Video & AI', 'M5 4h14v16H5zM10 9l5 3-5 3z'],
  ['simulation', 'traffic-simulation', 'Mô phỏng', 'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15'],
  ['devices', 'device-workspace', 'Thiết bị', 'M7 7h10v10H7zM9 2v5M15 2v5M9 17v5M15 17v5M2 9h5M2 15h5M17 9h5M17 15h5'],
  ['administration', 'admin-workspace', 'Quản trị', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-3a6 6 0 0 1 12 0v3M17 8h5M17 13h5M18 18h4'],
] as const;
const svg = (path: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
export function shellMarkup(user: User) {
  const allowed = destinations.filter(([route]) => user.role === 'admin' || ['monitor', 'cameras', 'ai'].includes(route));
  return `<a class="skip-link" href="#workspace-title">Bỏ qua đến nội dung</a><div class="app-shell"><header class="app-bar"><a class="app-brand" href="#monitor">${svg('M8 2h8v18H8zM12 20v3M11 6h2M11 11h2M11 16h2')}<span>smart<strong>traffic</strong></span></a><span id="service-health" class="status-pill" title="Trạng thái API, độc lập với phiên đăng nhập">Chưa kiểm tra máy chủ</span><details class="profile-menu"><summary>Tài khoản</summary><div class="profile-content"><strong id="account-name"></strong><p id="account-email"></p><p id="account-id"></p><span class="role">${user.role === 'admin' ? 'Quản trị viên' : 'Người dùng'}</span><button type="button" id="copy-account">Sao chép mã tài khoản</button><button type="button" id="change-password">Đổi mật khẩu</button><button type="button" id="connection-settings">Máy chủ & kết nối</button><label>Giao diện<select id="appearance"><option value="system">Theo hệ thống</option><option value="light">Sáng</option><option value="dark">Tối</option></select></label><label>Mở sau khi đăng nhập<select id="preferred-workspace"><option value="">Giám sát (mặc định)</option>${allowed.map(([route,, label]) => `<option value="${route}">${label}</option>`).join('')}</select></label><button type="button" id="reveal-export" hidden>Mở thư mục tệp vừa xuất</button><button type="button" id="logout" class="danger">Đăng xuất</button><p id="profile-feedback" role="status"></p></div></details></header><nav class="workspace-nav" aria-label="Không gian làm việc">${allowed.map(([route, id, label, path]) => `<button type="button" data-route="${route}" data-workspace="${id}">${svg(path)}<span>${label}</span></button>`).join('')}<button type="button" id="more-workspaces" aria-expanded="false">${svg('M4 12h1M11 12h1M18 12h1')}<span>Thêm</span></button></nav><main class="workspace-content"><div class="workspace-heading"><div><span class="section-tag">KHÔNG GIAN LÀM VIỆC</span><h1 id="workspace-title" tabindex="-1">Giám sát</h1></div><span class="session-state">Đã đăng nhập</span></div><div id="feedback" role="status" aria-live="polite" tabindex="-1" hidden></div>${allowed.map(([, id, label]) => `<section id="${id}" aria-label="${label}" hidden></section>`).join('')}<footer><span>© ${new Date().getFullYear()} Smart Traffic</span><span>Truy cập theo quyền tài khoản</span></footer></main></div>`;
}

let dispose = () => {};
export function stopWorkspaces() { dispose(); dispose = () => {}; }
export function mountWorkspaces(root: HTMLElement, user: User, api: Api) {
  stopWorkspaces();
  const fieldCleanups: (() => void)[] = [];
  const mounted = new Set<string>(), scroll = new Map<string, number>();
  let current = '', disposed = false, healthBusy = false;
  const nav = root.querySelector<HTMLElement>('.workspace-nav')!;
  const buttons = [...nav.querySelectorAll<HTMLButtonElement>('[data-route]')];
  root.querySelector('#account-name')!.textContent = user.name;
  root.querySelector('#account-email')!.textContent = user.email;
  root.querySelector('#account-id')!.textContent = `Mã tài khoản: ${user.id}`;
  root.querySelector<HTMLButtonElement>('#copy-account')!.onclick = async () => {
    try { await navigator.clipboard.writeText(user.id); root.querySelector('#profile-feedback')!.textContent = 'Đã sao chép mã tài khoản.'; }
    catch { root.querySelector('#profile-feedback')!.textContent = 'Chọn mã tài khoản bên trên để sao chép.'; }
  };
  root.querySelector<HTMLButtonElement>('#connection-settings')!.onclick = () => {
    const panel = document.querySelector<HTMLDetailsElement>('.connection-panel');
    if (panel) { panel.open = true; panel.querySelector<HTMLInputElement>('input')?.focus(); }
    else root.querySelector('#profile-feedback')!.textContent = `Ứng dụng web dùng máy chủ cùng địa chỉ: ${location.origin}`;
  };
  if (window.desktopTraffic?.revealExport) { const reveal = root.querySelector<HTMLButtonElement>('#reveal-export')!; reveal.hidden = false; reveal.onclick = () => { void window.desktopTraffic!.revealExport!(); }; }
  const appearance = root.querySelector<HTMLSelectElement>('#appearance')!;
  appearance.value = localStorage.getItem('smart-traffic.theme') || 'system';
  appearance.onchange = () => { localStorage.setItem('smart-traffic.theme', appearance.value); applyAppearance(); };
  const preference = root.querySelector<HTMLSelectElement>('#preferred-workspace')!;
  preference.value = localStorage.getItem('smart-traffic.workspace') || '';
  preference.onchange = () => localStorage.setItem('smart-traffic.workspace', preference.value);
  root.querySelector<HTMLButtonElement>('#more-workspaces')!.onclick = event => {
    if (user.role !== 'admin') { const profile = root.querySelector<HTMLDetailsElement>('.profile-menu')!; profile.open = !profile.open; return; }
    const expanded = nav.classList.toggle('is-expanded');
    (event.currentTarget as HTMLElement).setAttribute('aria-expanded', String(expanded));
  };
  function select(route: string, focus = false) {
    const button = buttons.find(item => item.dataset.route === route) || buttons[0];
    const id = button.dataset.workspace!;
    if (id === current) return;
    if (current) scroll.set(current, window.scrollY);
    for (const [event, target] of [['demo-pause', 'ai-workspace'], ['camera-pause', 'camera-observation'], ['simulation-pause', 'traffic-simulation']]) {
      if (target !== id) root.querySelector(`#${target}`)?.dispatchEvent(new Event(event));
    }
    for (const item of buttons) {
      const active = item === button;
      root.querySelector<HTMLElement>(`#${item.dataset.workspace}`)!.hidden = !active;
      if (active) item.setAttribute('aria-current', 'page'); else item.removeAttribute('aria-current');
    }
    current = id;
    root.querySelector<HTMLDetailsElement>('.profile-menu')!.open = false;
    const more = root.querySelector('#more-workspaces')!;
    if (['traffic-simulation','device-workspace','admin-workspace'].includes(id)) more.setAttribute('aria-current','page'); else more.removeAttribute('aria-current');
    if (!mounted.has(id)) {
      const host = root.querySelector<HTMLElement>(`#${id}`)!;
      if (id === 'traffic-dashboard') mountDashboard(host, user.role, api);
      if (id === 'camera-observation') mountCameraViewer(host, api);
      if (id === 'ai-workspace') mountAiDemo(host, user.role);
      if (id === 'traffic-simulation') mountSimulation(host, user.role);
      if (id === 'device-workspace') mountEmbedded(host, api);
      fieldCleanups.push(enhanceFilePickers(host));
      mounted.add(id);
    }
    const title = button.querySelector('span')!.textContent!;
    root.querySelector('#workspace-title')!.textContent = title;
    document.title = `${title} · Smart Traffic`;
    if (location.hash !== `#${button.dataset.route}`) history.replaceState({ workspaceDepth: history.state?.workspaceDepth || 0 }, '', `#${button.dataset.route}`);
    nav.classList.remove('is-expanded');
    root.querySelector('#more-workspaces')!.setAttribute('aria-expanded', 'false');
    if (focus) root.querySelector<HTMLElement>('#workspace-title')!.focus({ preventScroll: true });
    window.scrollTo(0, scroll.get(id) || 0);
  }
  // The administration content exists before mountRecovery attaches its review action.
  const updateRecoveryCount = (count: number) => {
    const label = root.querySelector('[data-route=administration] span');
    if (label) label.textContent = count ? `Quản trị (${count})` : 'Quản trị';
  };
  const recoveryUpdated = (event: Event) => updateRecoveryCount((event as CustomEvent<number>).detail);
  window.addEventListener('traffic-recovery-updated', recoveryUpdated);
  if (user.role === 'admin') void api('/api/auth/recovery-requests').then(data => { if (!disposed && Array.isArray(data.requests)) updateRecoveryCount(data.requests.filter((row: {status: string}) => row.status === 'pending').length); }).catch(() => {});
  const admin = root.querySelector('#admin-workspace');
  if (admin) admin.innerHTML = '<div class="admin-grid"><article class="surface-card account"><h2>Tài khoản & quyền truy cập</h2><p>Phân quyền truy cập và hỗ trợ khôi phục tài khoản.</p><button class="primary" type="button" id="create-user">Tạo tài khoản</button></article></div>';
  for (const button of buttons) button.onclick = () => { if (location.hash !== `#${button.dataset.route}`) history.pushState({ workspaceDepth: (history.state?.workspaceDepth || 0) + 1 }, '', `#${button.dataset.route}`); select(button.dataset.route!, true); };
  const navigate = () => select(location.hash.slice(1));
  window.addEventListener('hashchange', navigate);
  window.addEventListener('popstate', navigate);
  const keyboard = (event: KeyboardEvent) => {
    if (event.altKey && /^[1-6]$/.test(event.key) && buttons[Number(event.key) - 1]) { event.preventDefault(); buttons[Number(event.key) - 1].click(); }
    if (event.key === 'Escape') {
      root.querySelectorAll<HTMLDetailsElement>('.profile-menu[open]').forEach(item => { item.open = false; item.querySelector('summary')?.focus(); });
      nav.classList.remove('is-expanded'); root.querySelector('#more-workspaces')!.setAttribute('aria-expanded', 'false');
    }
  };
  window.addEventListener('keydown', keyboard);
  const outsideProfile = (event: MouseEvent) => { const profile = root.querySelector<HTMLDetailsElement>('.profile-menu'); if (profile?.open && !profile.contains(event.target as Node) && !(event.target as HTMLElement).closest('#more-workspaces')) profile.open = false; };
  document.addEventListener('click', outsideProfile);
  async function checkHealth() {
    if (document.hidden || healthBusy || disposed) return;
    healthBusy = true;
    try {
      const result = await request('/api/health');
      if (disposed) return;
      const healthy = result.status === 200 && result.data?.status === 'ok';
      const field = root.querySelector<HTMLElement>('#service-health')!;
      field.textContent = healthy ? 'Máy chủ sẵn sàng' : 'Dịch vụ chưa sẵn sàng';
      field.dataset.state = healthy ? 'ready' : 'error';
      field.title = `${nativeClient ? backendAddress() : location.origin} · kiểm tra ${new Date().toLocaleTimeString('vi-VN')}`;
    } catch {
      if (!disposed) { const field = root.querySelector<HTMLElement>('#service-health')!; field.textContent = 'Không kết nối máy chủ'; field.dataset.state = 'error'; }
    } finally { healthBusy = false; }
  }
  select(location.hash.slice(1) || preference.value || 'monitor');
  void checkHealth();
  const timer = setInterval(() => { void checkHealth(); }, 30000);
  dispose = () => { disposed = true; fieldCleanups.forEach(cleanup => cleanup()); clearInterval(timer); window.removeEventListener('hashchange', navigate); window.removeEventListener('popstate', navigate); window.removeEventListener('keydown', keyboard); document.removeEventListener('click', outsideProfile); window.removeEventListener('traffic-recovery-updated', recoveryUpdated); };
}

export function applyAppearance() {
  const preference = localStorage.getItem('smart-traffic.theme') || 'system';
  document.documentElement.dataset.theme = preference === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : preference;
}
applyAppearance();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyAppearance);
