import { mountAccounts } from './accounts';
import { enhanceFilePickers } from './file-picker';
import { mountAiDemo } from './ai-demo';
import { mountDashboard } from './traffic';
import { mountCameraViewer } from './cameras';
import { mountSimulation } from './simulation';
import { mountEmbedded } from './embedded';
import { mountOverview } from './overview';
import { allowedDestinations, navigationGroups, resolveDestination } from './navigation';
import { request, backendAddress, nativeClient } from './connection';

type User = { id: string; name: string; email: string; role: 'admin' | 'user' };
type Api = (path: string, body?: unknown) => Promise<any>;
const svg = (path: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;

function settingsMarkup(user: User) {
  return `<div class="settings-grid">
    <article class="surface-card settings-card"><h2>Tài khoản của tôi</h2><dl class="account-details"><dt>Họ và tên</dt><dd id="account-name"></dd><dt>Email</dt><dd id="account-email"></dd><dt>Vai trò</dt><dd>${user.role === 'admin' ? 'Quản trị viên' : 'Người dùng'}</dd><dt>Mã tài khoản</dt><dd id="account-id"></dd></dl><div class="settings-actions"><button type="button" id="copy-account">Sao chép mã tài khoản</button><button type="button" id="change-password">Đổi mật khẩu</button></div><p id="profile-feedback" role="status"></p></article>
    <article class="surface-card settings-card"><h2>Tùy chọn ứng dụng</h2><label for="appearance">Giao diện</label><select id="appearance"><option value="system">Theo hệ thống</option><option value="light">Sáng</option><option value="dark">Tối</option></select><label for="preferred-workspace">Trang mở sau khi đăng nhập</label><select id="preferred-workspace"><option value="">Tổng quan (mặc định)</option>${allowedDestinations(user.role).map(({ route, label }) => `<option value="${route}">${label}</option>`).join('')}</select><h3>Kết nối máy chủ</h3><p id="settings-server" class="muted"></p><button type="button" id="connection-settings">Kiểm tra & cấu hình kết nối</button><button type="button" id="reveal-export" hidden>Mở thư mục tệp vừa xuất</button></article>
  </div>`;
}

export function shellMarkup(user: User) {
  const allowed = allowedDestinations(user.role);
  return `<a class="skip-link" href="#workspace-title">Bỏ qua đến nội dung</a><div class="app-shell">
    <header class="app-bar"><button type="button" id="navigation-toggle" aria-label="Mở menu điều hướng" aria-controls="workspace-navigation" aria-expanded="false">${svg('M4 6h16M4 12h16M4 18h16')}</button><a class="app-brand" href="#overview"><svg viewBox="0 0 28 32" fill="none" aria-hidden="true"><rect x="6" y="2" width="16" height="28" rx="6" fill="#11161f" stroke="#2c374b" stroke-width="1.5"/><circle cx="14" cy="9" r="3.2" fill="#ef4444"/><circle cx="14" cy="16" r="3.2" fill="#f59e0b"/><circle cx="14" cy="23" r="3.2" fill="#22c55e"/></svg><span>smart<strong>traffic</strong></span></a><span id="service-health" class="status-pill" title="Trạng thái API, độc lập với phiên đăng nhập">Chưa kiểm tra máy chủ</span><details class="profile-menu"><summary><span data-user-name>Tài khoản</span></summary><div class="profile-content"><span class="role">${user.role === 'admin' ? 'Quản trị viên' : 'Người dùng'}</span><a class="profile-settings" href="#settings">Tài khoản & cài đặt</a><button type="button" id="logout" class="danger">Đăng xuất</button></div></details></header>
    <button type="button" id="navigation-backdrop" aria-label="Đóng menu điều hướng" hidden></button>
    <nav id="workspace-navigation" class="workspace-nav" aria-label="Điều hướng chính"><div class="navigation-heading"><strong>Điều hướng</strong><button type="button" id="close-navigation" aria-label="Đóng menu">${svg('M6 6l12 12M18 6 6 18')}</button></div>${navigationGroups.map(group => {
      const items = allowed.filter(destination => destination.group === group.id);
      return items.length ? `<div class="nav-group"><p class="nav-group-label">${group.label}</p>${items.map(({ route, id, label, icon }) => `<button type="button" data-route="${route}" data-workspace="${id}">${svg(icon)}<span>${label}</span>${route === 'administration' ? '<small id="recovery-count" class="nav-count" aria-label="Yêu cầu chờ xử lý" hidden></small>' : ''}</button>`).join('')}</div>` : '';
    }).join('')}<div class="navigation-foot"><div class="nav-foot-head">Smart Traffic<i class="nav-foot-lights" aria-hidden="true"><b></b><b></b><b></b></i></div><span>Điều phối giao thông đô thị</span></div></nav>
    <main class="workspace-content"><div class="workspace-heading"><div><span id="workspace-group" class="section-tag">VẬN HÀNH</span><h1 id="workspace-title" tabindex="-1">Tổng quan</h1><p id="workspace-description"></p></div></div><div id="feedback" role="status" aria-live="polite" tabindex="-1" hidden></div>${allowed.map(({ id, label }) => `<section id="${id}" aria-label="${label}" hidden>${id === 'settings-workspace' ? settingsMarkup(user) : id === 'admin-workspace' ? '<div class="admin-grid"><article class="surface-card"><h2>Cấp tài khoản</h2><p>Tạo tài khoản người dùng hoặc quản trị viên và cấp thông tin đăng nhập.</p><button class="primary" type="button" id="create-user">Tạo tài khoản</button></article><article class="surface-card account"><h2>Khôi phục quyền truy cập</h2><p>Xem yêu cầu hỗ trợ, xác minh danh tính và xử lý việc đổi mật khẩu.</p><p id="recovery-summary" class="muted">Đang kiểm tra yêu cầu…</p></article></div>' : ''}</section>`).join('')}<footer><span>© ${new Date().getFullYear()} Smart Traffic</span><span>Truy cập theo quyền tài khoản</span></footer></main></div>`;
}

let dispose = () => {};
export function stopWorkspaces() { dispose(); dispose = () => {}; }
export function mountWorkspaces(root: HTMLElement, user: User, api: Api) {
  stopWorkspaces();
  const cleanups: (() => void)[] = [];
  const mounted = new Set<string>(), scroll = new Map<string, number>();
  let current = '', disposed = false, healthBusy = false;
  const nav = root.querySelector<HTMLElement>('.workspace-nav')!;
  const buttons = [...nav.querySelectorAll<HTMLButtonElement>('[data-route]')];
  root.querySelector('#account-name')!.textContent = user.name;
  root.querySelector('[data-user-name]')!.textContent = user.name;
  root.querySelector('#account-email')!.textContent = user.email;
  root.querySelector('#account-id')!.textContent = user.id;
  root.querySelector<HTMLButtonElement>('#copy-account')!.onclick = async () => {
    try { await navigator.clipboard.writeText(user.id); root.querySelector('#profile-feedback')!.textContent = 'Đã sao chép mã tài khoản.'; }
    catch { root.querySelector('#profile-feedback')!.textContent = 'Chọn mã tài khoản bên trên để sao chép.'; }
  };
  const server = root.querySelector('#settings-server')!;
  server.textContent = nativeClient ? backendAddress() : `Ứng dụng web dùng máy chủ cùng địa chỉ: ${location.origin}`;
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

  const mobile = matchMedia('(max-width: 900px)');
  const toggle = root.querySelector<HTMLButtonElement>('#navigation-toggle')!;
  const backdrop = root.querySelector<HTMLButtonElement>('#navigation-backdrop')!;
  function setNavigation(open: boolean, restoreFocus = false) {
    const expanded = open && mobile.matches;
    nav.classList.toggle('is-expanded', expanded);
    nav.inert = mobile.matches && !expanded;
    root.querySelector<HTMLElement>('.workspace-content')!.inert = expanded;
    root.querySelector<HTMLElement>('.app-bar')!.inert = expanded;
    toggle.setAttribute('aria-expanded', String(expanded));
    backdrop.hidden = !expanded;
    document.body.classList.toggle('navigation-open', expanded);
    if (expanded) (nav.querySelector<HTMLButtonElement>('[aria-current]') || buttons[0]).focus();
    else if (restoreFocus && mobile.matches) toggle.focus();
  }
  toggle.onclick = () => setNavigation(toggle.getAttribute('aria-expanded') !== 'true');
  root.querySelector<HTMLButtonElement>('#close-navigation')!.onclick = () => setNavigation(false, true);
  backdrop.onclick = () => setNavigation(false, true);
  const resizeNavigation = () => setNavigation(false);
  mobile.addEventListener('change', resizeNavigation);
  setNavigation(false);

  function select(route: string, focus = false) {
    const destination = resolveDestination(user.role, route);
    const button = buttons.find(item => item.dataset.route === destination.route)!;
    const id = destination.id;
    if (location.hash !== `#${destination.route}`) history.replaceState({ workspaceDepth: history.state?.workspaceDepth || 0 }, '', `#${destination.route}`);
    setNavigation(false);
    root.querySelector<HTMLDetailsElement>('.profile-menu')!.open = false;
    if (id === current) { if (focus) root.querySelector<HTMLElement>('#workspace-title')!.focus(); return; }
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
    if (!mounted.has(id)) {
      const host = root.querySelector<HTMLElement>(`#${id}`)!;
      if (id === 'admin-workspace') cleanups.push(mountAccounts(host, user, api));
      if (id === 'system-overview') cleanups.push(mountOverview(host, user.role, api));
      if (id === 'traffic-dashboard') mountDashboard(host, user.role, api);
      if (id === 'intersection-management') mountDashboard(host, user.role, api, 'management');
      if (id === 'camera-observation') mountCameraViewer(host, api);
      if (id === 'ai-workspace') mountAiDemo(host, user.role);
      if (id === 'traffic-simulation') mountSimulation(host, user.role);
      if (id === 'device-workspace') mountEmbedded(host, api);
      cleanups.push(enhanceFilePickers(host));
      mounted.add(id);
    }
    root.querySelector('#workspace-title')!.textContent = destination.label;
    root.querySelector('#workspace-group')!.textContent = navigationGroups.find(group => group.id === destination.group)!.label;
    root.querySelector('#workspace-description')!.textContent = destination.description;
    document.title = `${destination.label} · Smart Traffic`;
    if (focus) root.querySelector<HTMLElement>('#workspace-title')!.focus({ preventScroll: true });
    window.scrollTo(0, scroll.get(id) || 0);
  }
  const updateRecoveryCount = (count: number) => {
    const badge = root.querySelector<HTMLElement>('#recovery-count');
    if (badge) { badge.hidden = count === 0; badge.textContent = String(count); }
    const summary = root.querySelector('#recovery-summary');
    if (summary) summary.textContent = count ? `${count} yêu cầu đang chờ xử lý.` : 'Không có yêu cầu chờ xử lý.';
  };
  const recoveryUpdated = (event: Event) => updateRecoveryCount((event as CustomEvent<number>).detail);
  window.addEventListener('traffic-recovery-updated', recoveryUpdated);
  if (user.role === 'admin') void api('/api/auth/recovery-requests').then(data => { if (!disposed && Array.isArray(data.requests)) updateRecoveryCount(data.requests.filter((row: { status: string }) => row.status === 'pending').length); }).catch(() => { const summary = root.querySelector('#recovery-summary'); if (!disposed && summary) summary.textContent = 'Mở danh sách để tải yêu cầu khôi phục.'; });

  function go(route: string) {
    const destination = resolveDestination(user.role, route);
    if (location.hash !== `#${destination.route}`) history.pushState({ workspaceDepth: (history.state?.workspaceDepth || 0) + 1 }, '', `#${destination.route}`);
    select(destination.route, true);
  }
  for (const button of buttons) button.onclick = () => go(button.dataset.route!);
  const internalLink = (event: MouseEvent) => {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href^="#"]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || link.target || link.hasAttribute('download')) return;
    const route = link.getAttribute('href')!.slice(1);
    if (route === 'workspace-title') {
      event.preventDefault(); root.querySelector<HTMLElement>('#workspace-title')!.focus(); return;
    }
    if (!allowedDestinations(user.role).some(destination => destination.route === route)) return;
    event.preventDefault(); go(route);
  };
  root.addEventListener('click', internalLink);
  const navigate = () => select(location.hash.slice(1));
  window.addEventListener('hashchange', navigate);
  window.addEventListener('popstate', navigate);
  const keyboard = (event: KeyboardEvent) => {
    if (event.altKey && /^[1-9]$/.test(event.key) && buttons[Number(event.key) - 1]) { event.preventDefault(); buttons[Number(event.key) - 1].click(); }
    if (event.key === 'Escape') {
      root.querySelectorAll<HTMLDetailsElement>('.profile-menu[open]').forEach(item => { item.open = false; item.querySelector('summary')?.focus(); });
      if (nav.classList.contains('is-expanded')) setNavigation(false, true);
    }
    if (event.key === 'Tab' && nav.classList.contains('is-expanded')) {
      const items = [...nav.querySelectorAll<HTMLButtonElement>('button')];
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  };
  window.addEventListener('keydown', keyboard);
  const outsideProfile = (event: MouseEvent) => { const profile = root.querySelector<HTMLDetailsElement>('.profile-menu'); if (profile?.open && !profile.contains(event.target as Node)) profile.open = false; };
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
  select(resolveDestination(user.role, location.hash.slice(1), preference.value).route);
  void checkHealth();
  const timer = setInterval(() => { void checkHealth(); }, 30000);
  dispose = () => {
    disposed = true; cleanups.forEach(cleanup => cleanup()); clearInterval(timer);
    document.body.classList.remove('navigation-open');
    mobile.removeEventListener('change', resizeNavigation);
    root.removeEventListener('click', internalLink);
    window.removeEventListener('hashchange', navigate); window.removeEventListener('popstate', navigate);
    window.removeEventListener('keydown', keyboard); document.removeEventListener('click', outsideProfile);
    window.removeEventListener('traffic-recovery-updated', recoveryUpdated);
  };
}

export function applyAppearance() {
  const preference = localStorage.getItem('smart-traffic.theme') || 'system';
  document.documentElement.dataset.theme = preference === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : preference;
}
applyAppearance();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyAppearance);
