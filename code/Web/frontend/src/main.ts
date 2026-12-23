import "./style.css";
import "./ai-demo.css";
import "./design.css";
import './traffic-demo.css';
import './system.css';
import { shellMarkup, mountWorkspaces, stopWorkspaces } from "./workspaces";
import { stopEmbedded } from "./embedded";
import { stopAiDemo } from "./ai-demo";
import { stopDashboard } from "./traffic";
import { request, mountConnection } from "./connection";
import { stopCameraViewer } from './cameras';
import { mountRecovery } from './recovery';
import { stopSimulation } from './simulation';
type User = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "user";
};
type Mode = "login" | "forgot" | "otp" | "reset" | "change" | "create" | "account";
let mode: Mode = location.pathname === "/reset-password" ? "reset" : location.pathname === "/change-password" ? "change" : "login";
let user: User | null = null;
let challengeId = "";
let changingAccount = false;
let resetToken = new URLSearchParams(location.search).get("token") || "";
// Keep the reset secret out of subsequent URLs and browser referrers.
if (resetToken) history.replaceState(null, "", "/reset-password");
const root = document.querySelector<HTMLDivElement>("#app")!;
window.addEventListener('traffic-session-expired', () => {
  if (!user) return;
  user = null;
  mode = 'login';
  challengeId = resetToken = '';
  changingAccount = false;
  render();
  feedback('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.', true);
});
let sessionCheckBusy = false;
async function verifyActiveSession() {
  if (!user || document.hidden || sessionCheckBusy) return;
  sessionCheckBusy = true;
  try { await request('/api/auth/me'); }
  catch { /* A connection failure does not revoke a session. */ }
  finally { sessionCheckBusy = false; }
}
setInterval(() => { void verifyActiveSession(); }, 30000);
document.addEventListener('visibilitychange', () => { void verifyActiveSession(); });
// pagehide disposes local resources; a cached page needs a fresh session check
// and newly mounted workspaces when the browser restores it from history.
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
const icon = `<svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><rect x="10" y="3" width="12" height="23" rx="5" stroke="currentColor" stroke-width="2"/><circle cx="16" cy="9" r="2" fill="currentColor"/><circle cx="16" cy="15" r="2" fill="currentColor"/><circle cx="16" cy="21" r="2" fill="currentColor"/><path d="M16 26v5" stroke="currentColor" stroke-width="2"/></svg>`;
const arrow = '';
const roleNames = {
  admin: "Quản trị viên",
  user: "Người dùng",
};
async function api(path: string, body?: unknown) {
  let response: { status: number; data: any };
  try {
    response = await request(path.startsWith("/") ? path : `/api/auth/${path}`, body);
  } catch {
    throw new Error(
      "Không thể kết nối máy chủ. Vui lòng kiểm tra kết nối và thử lại.",
    );
  }
  const data = response.status === 204 ? {} : response.data;
  if (response.status < 200 || response.status >= 300)
    throw Object.assign(
      new Error(data.message || "Có lỗi xảy ra. Vui lòng thử lại."),
      { status: response.status },
    );
  return data;
}
function passwordField(
  label: string,
  id: string,
  autocomplete: string,
  min = 1,
) {
  return `<label for="${id}">${label}</label>${min === 12 && id === "password" ? '<p id="password-rules" class="field-help">12–128 ký tự. Dùng mật khẩu riêng cho tài khoản này.</p>' : ""}<div class="password"><input id="${id}" name="${id}" type="password" autocomplete="${autocomplete}" placeholder="${min === 12 ? "Tối thiểu 12 ký tự" : "Nhập mật khẩu của bạn"}" required minlength="${min}" maxlength="128" ${min === 12 && id === "password" ? 'aria-describedby="password-rules"' : ""}><button type="button" class="reveal" aria-label="Hiện mật khẩu" aria-pressed="false" data-for="${id}">Hiện</button></div>`;
}
function recoveryFields() {
  return `<div class="form-options"><label class="check"><input type="checkbox" id="admin-recovery"> Tôi là quản trị viên</label></div><div id="recovery-identity"><label for="name">Họ và tên</label><input id="name" name="name" autocomplete="name" required maxlength="200" placeholder="Họ tên đã đăng ký"><label for="phone">Số điện thoại</label><input id="phone" name="phone" type="tel" autocomplete="tel" required minlength="7" maxlength="25" placeholder="Số điện thoại liên hệ"><label for="accountId">Mã tài khoản</label><input id="accountId" name="accountId" required maxlength="100" placeholder="Mã tài khoản được cấp"></div>`;
}
function creationFields() {
  return `<label for="name">Họ và tên</label><input id="name" name="name" autocomplete="off" required maxlength="200" placeholder="Họ tên người dùng"><label for="role">Vai trò</label><select id="role" name="role" required><option value="user">Người dùng</option><option value="admin">Quản trị viên</option></select>`;
}
function render() {
  clearInterval(otpTimer);
  const inShell = Boolean(user && (mode === 'account' || mode === 'create'));
  document.body.classList.toggle("signed-in", inShell);
  stopWorkspaces();
  stopEmbedded();
  stopSimulation();
  stopAiDemo();
  stopDashboard();
  stopCameraViewer();
  const changing = mode === "reset" || mode === "change";
  const titles = {
    login: "Chào mừng trở lại.",
    forgot: "Quên mật khẩu?",
    otp: "Xác thực người dùng.",
    reset: "Tạo mật khẩu mới.",
    change: "Đổi mật khẩu.",
    create: "Tạo tài khoản.",
    account: "Trung tâm điều khiển.",
  };
  const subtitles = {
    login: "Đăng nhập bằng tài khoản được cấp để theo dõi đèn giao thông và chạy thử mô phỏng AI.",
    forgot: "Bước 1 / 3 · Xác định tài khoản. Mã tài khoản được cấp khi tạo tài khoản; liên hệ quản trị viên nếu bạn không còn mã.",
    otp: "Bước 2 / 3 · Xác thực email. Mã gồm 6 chữ số, có hiệu lực 5 phút và chỉ dùng được một lần.",
    reset: "Bước 3 / 3 · Chọn mật khẩu mới có ít nhất 12 ký tự.",
    change: "Nhập mật khẩu mới và xác nhận để cập nhật tài khoản.",
    create: "Nhập thông tin đăng nhập và vai trò cho tài khoản mới.",
    account: "Giám sát và cấu hình tín hiệu tại các nút giao.",
  };
  if (changingAccount && mode === 'forgot') {
    titles.forgot = 'Xác thực trước khi đổi mật khẩu.';
    subtitles.forgot = 'Xác thực bằng OTP gửi đến email của bạn trước khi nhập mật khẩu mới.';
  }
  document.title = `${titles[mode].replace(/[.?]$/, '')} · Smart Traffic`;
  root.innerHTML = inShell && user ? shellMarkup(user) : `<main class="layout"><aside class="story"><a class="brand" href="/">${icon}<span>smart<span class="brand-light">traffic</span><sup>®</sup></span></a><div class="story-body"><div class="eyebrow"><span></span> DI CHUYỂN THÔNG MINH HƠN</div><h1>Nhịp đèn thông minh.<br>Giao thông<br><em>thông suốt.</em></h1><p>Giám sát nút giao, điều phối tín hiệu.<br>Một hệ thống cho những hành trình an toàn.</p><div class="signal-art" aria-hidden="true"><i></i><i></i><i></i></div></div><div class="story-foot"><span>THÔNG MINH. AN TOÀN. TIỆN LỢI.</span><span>01 — 03</span></div></aside><section class="content"><div class="top-note">ĐIỀU KHIỂN ĐÈN GIAO THÔNG <span>●</span></div><div class="form-wrap"><div class="section-tag">${mode === "account" ? "ĐÃ ĐĂNG NHẬP" : "TÀI KHOẢN CỦA BẠN"}</div><h2>${titles[mode]}</h2><p class="subtitle">${subtitles[mode]}</p><div id="feedback" role="status" aria-live="polite" tabindex="-1" hidden></div>${mode === "account" ? `<div class="account"><div class="avatar">✓</div><h3 id="account-name"></h3><p id="account-email"></p><p id="account-id"></p><span class="role">${user ? roleNames[user.role] : ""}</span><p class="account-note">Bạn đã xác thực thành công vào hệ thống Smart Traffic.</p>${user && user.role === "admin" ? `<button class="primary" id="create-user">Tạo tài khoản ${arrow}</button>` : ""}<button class="primary" id="change-password">Đổi mật khẩu ${arrow}</button><button class="primary" id="logout">Đăng xuất ${arrow}</button></div>` : `<form id="auth-form">${mode === "create" ? creationFields() : ""}${!changing && mode !== "otp" ? '<label for="email">Địa chỉ email</label><input id="email" name="email" type="email" autocomplete="username" placeholder="ban@example.com" required maxlength="254">' : ""}${mode === "forgot" ? recoveryFields() : ""}${mode === "otp" ? '<label for="code">Mã OTP qua email</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" minlength="6" maxlength="6" placeholder="Nhập 6 chữ số" required>' : ""}${mode !== "forgot" && mode !== "otp" ? passwordField(changing || mode === "create" ? "Mật khẩu mới" : "Mật khẩu", "password", changing || mode === "create" ? "new-password" : "current-password", changing || mode === "create" ? 12 : 1) : ""}${changing || mode === "create" ? passwordField("Xác nhận mật khẩu", "confirm", "new-password", 12) : ""}${mode === "login" ? '<div class="form-options"><label class="check"><input type="checkbox" name="remember"> Ghi nhớ đăng nhập</label><button type="button" class="text-button" id="forgot">Quên mật khẩu?</button></div>' : ""}<button class="primary" type="submit">${mode === "create" ? "Tạo tài khoản" : mode === "login" ? "Đăng nhập" : mode === "forgot" ? "Gửi mã OTP qua email" : mode === "otp" ? "Xác nhận mã OTP" : "Lưu mật khẩu mới"} ${arrow}</button>${mode !== "login" ? `<button type="button" class="back" id="back">${mode === "change" || mode === "create" ? "← Quay lại tài khoản" : "← Quay lại đăng nhập"}</button>` : ""}</form>${mode === "login" ? '<div class="help"><span class="help-icon">i</span><p>Chưa có tài khoản?<br><span>Liên hệ quản trị viên hệ thống để được cấp quyền truy cập.</span></p></div>' : ""}`}</div><footer><span>© ${new Date().getFullYear()} Smart Traffic</span><span class="secure"><svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 1 2 3v4c0 4 6 7 6 7s6-3 6-7V3L8 1Z" stroke="currentColor"/><path d="m5 7 2 2 4-4" stroke="currentColor"/></svg> Truy cập theo quyền tài khoản</span></footer></section></main>`;
  if (user && inShell) {
    mountWorkspaces(root, user, api);
    if (mode === 'create') {
      root.querySelector('#admin-workspace')!.innerHTML = `<article class="surface-card account-create"><h2>Tạo tài khoản</h2><p class="muted">Cấp thông tin đăng nhập và chọn vai trò cho tài khoản mới.</p><form id="auth-form">${creationFields()}<label for="email">Địa chỉ email</label><input id="email" name="email" type="email" autocomplete="off" required maxlength="254">${passwordField('Mật khẩu mới', 'password', 'new-password', 12)}${passwordField('Xác nhận mật khẩu', 'confirm', 'new-password', 12)}<div class="settings-actions"><button class="primary" type="submit">Tạo tài khoản</button><button type="button" id="back">Hủy</button></div></form></article>`;
    }
    const setup = document.querySelector<HTMLDetailsElement>(".connection-panel");
    if (setup) setup.open = false;
  }
  if (mode === 'login') {
    root.querySelector('#auth-form')!.insertAdjacentHTML('afterend', '<details class="project-overview"><summary>Hệ thống này gồm những gì?</summary><p><strong>1. Giám sát & cấu hình đèn:</strong> Theo dõi màu đèn Xanh / Vàng / Đỏ, đổi thời gian chu kỳ và lưu lịch sử nút giao.</p><p><strong>2. Kết nối ESP32 / Wokwi:</strong> Điều khiển mô hình đèn LED nhúng đồng bộ pha an toàn.</p><p><strong>3. Thử nghiệm AI:</strong> Chạy mô phỏng ngã tư thông minh và phân loại mật độ giao thông từ video bằng YOLO.</p></details>');
  }
  document.querySelector("#forgot")?.addEventListener("click", () => {
    changingAccount = false;
    mode = "forgot";
    render();
  });
  document.querySelector("#create-user")?.addEventListener("click", () => {
    history.replaceState(history.state, "", "#administration");
    mode = "create";
    render();
  });
  document.querySelector("#change-password")?.addEventListener("click", () => {
    changingAccount = true;
    mode = "forgot";
    history.pushState(null, "", "/change-password");
    render();
  });
  document.querySelector("#back")?.addEventListener("click", () => {
    const returnTo = mode === "create" ? "/#administration" : changingAccount && user ? "/#settings" : "/";
    mode = (mode === "change" || mode === "create" || changingAccount) && user ? "account" : "login";
    changingAccount = false;
    challengeId = '';
    resetToken = "";
    history.replaceState(null, "", returnTo);
    render();
  });
  document.querySelectorAll<HTMLButtonElement>(".reveal").forEach((button) =>
    button.addEventListener("click", () => {
      const input = document.getElementById(
        button.dataset.for!,
      ) as HTMLInputElement;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      button.textContent = show ? "Ẩn" : "Hiện";
      button.setAttribute("aria-pressed", String(show));
      button.setAttribute("aria-label", show ? "Ẩn mật khẩu" : "Hiện mật khẩu");
    }),
  );
  document.querySelector<HTMLInputElement>("#admin-recovery")?.addEventListener("change", (event) => {
    const exempt = (event.currentTarget as HTMLInputElement).checked;
    const fields = document.querySelector<HTMLDivElement>("#recovery-identity")!;
    fields.hidden = exempt;
    fields.querySelectorAll("input").forEach((input) => {
      input.disabled = exempt;
      input.required = !exempt;
    });
  });
  const authForm = document.querySelector<HTMLFormElement>("#auth-form");
  authForm?.addEventListener("submit", submit);
  authForm?.addEventListener('invalid', event => showFieldError(event.target as HTMLInputElement, (event.target as HTMLInputElement).validationMessage), true);
  authForm?.addEventListener('input', event => {
    const field = event.target as HTMLInputElement;
    field.removeAttribute('aria-invalid');
    document.getElementById(`${field.id}-error`)?.remove();
    const described = (field.getAttribute('aria-describedby') || '').split(' ').filter(id => id && id !== `${field.id}-error`);
    if (described.length) field.setAttribute('aria-describedby', described.join(' ')); else field.removeAttribute('aria-describedby');
    if (field.id === 'confirm') field.setCustomValidity('');
  });
  if (mode === 'otp') mountOtpControls();
  if (mode === 'forgot' && recoveryIdentity) {
    for (const [key, value] of Object.entries(recoveryIdentity)) {
      const field = authForm?.elements.namedItem(key);
      if (field instanceof HTMLInputElement) field.value = value;
    }
  }
  mountRecovery(root, mode === 'account' ? user?.role ?? null : null, api, mode === 'forgot' && !changingAccount);
  if (changingAccount && mode === 'forgot' && user) {
    document.querySelector('#back')!.textContent = '← Quay lại tài khoản';
    for (const [key, value] of Object.entries({ email: user.email, name: user.name, accountId: user.id })) {
      document.querySelector<HTMLInputElement>(`[name="${key}"]`)!.value = value;
    }
    if (user.role === 'admin') {
      const checkbox = document.querySelector<HTMLInputElement>('#admin-recovery')!;
      checkbox.checked = true; checkbox.dispatchEvent(new Event('change'));
    }
  }
  document
    .querySelector<HTMLButtonElement>("#logout")
    ?.addEventListener("click", async (event) => {
      const button = event.currentTarget as HTMLButtonElement;
      button.disabled = true;
      try {
        await stopAiDemo();
        await stopSimulation();
        await api("logout", {});
        user = null;
        mode = "login";
        history.replaceState(null, "", "/");
        render();
      } catch (error) {
        feedback((error as Error).message, true);
        button.disabled = false;
      }
    });
}

let recoveryIdentity: Record<string, string> | undefined;
let resendAt = 0;
let otpTimer: ReturnType<typeof setInterval> | undefined;
function showFieldError(field: HTMLInputElement, message: string) {
  field.setAttribute('aria-invalid', 'true');
  const id = `${field.id}-error`;
  document.getElementById(id)?.remove();
  const hint = document.createElement('p'); hint.id = id; hint.className = 'field-error'; hint.textContent = message;
  (field.closest('.password') || field).after(hint);
  field.setAttribute('aria-describedby', [field.getAttribute('aria-describedby'), id].filter(Boolean).join(' '));
}
function mountOtpControls() {
  const form = document.querySelector<HTMLFormElement>('#auth-form')!;
  const hint = document.createElement('p'); hint.className = 'field-help';
  const email = recoveryIdentity?.email || '';
  hint.textContent = `Email đã nhập: ${email.replace(/^(.)(.*)(@.*)$/, '$1•••$3')}. Nếu thông tin khớp, mã sẽ được gửi đến email đăng ký.`;
  const resend = document.createElement('button'); resend.type = 'button'; resend.className = 'back';
  const change = document.createElement('button'); change.type = 'button'; change.className = 'back'; change.textContent = 'Sửa email / thông tin tài khoản';
  form.querySelector('#code')!.after(hint);
  form.append(resend, change);
  const tick = () => { const seconds = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000)); resend.disabled = seconds > 0 || !recoveryIdentity; resend.textContent = seconds ? `Gửi lại sau ${seconds} giây` : 'Gửi lại mã OTP'; };
  tick(); otpTimer = setInterval(tick, 1000);
  resend.onclick = async () => {
    resend.disabled = true;
    try { const result = await api('forgot-password', recoveryIdentity); if (!form.isConnected) return; challengeId = result.challengeId; resendAt = Date.now() + 60000; feedback(result.message); }
    catch (error) { feedback((error as Error).message, true); }
    finally { tick(); }
  };
  change.onclick = () => { mode = 'forgot'; render(); };
}
function showCreatedAccount(account: User) {
  const card = document.createElement('section'); card.className = 'surface-card onboarding-result';
  const title = document.createElement('h2'); title.textContent = 'Tài khoản đã được tạo';
  const details = document.createElement('p'); details.textContent = `${account.name} · ${roleNames[account.role]} · ${account.email}`;
  const identity = document.createElement('p'); identity.textContent = `Mã tài khoản: ${account.id}`;
  const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = 'Sao chép mã tài khoản';
  copy.onclick = async () => { try { await navigator.clipboard.writeText(account.id); copy.textContent = 'Đã sao chép'; } catch { copy.textContent = 'Chọn mã phía trên để sao chép'; } };
  const next = document.createElement('p'); next.textContent = 'Chuyển mã tài khoản và hướng dẫn đăng nhập cho người được cấp quyền qua kênh phù hợp. Mã này cần cho việc khôi phục tài khoản.';
  card.append(title, details, identity, copy, next); document.querySelector('#admin-workspace')!.prepend(card);
}

function feedback(message: string, error = false) {
  const el = document.querySelector<HTMLDivElement>("#feedback")!;
  el.hidden = false;
  el.className = error ? "error" : "success";
  el.setAttribute("role", error ? "alert" : "status");
  el.textContent = message;
  el.focus();
}
async function submit(event: Event) {
  event.preventDefault();
  const form = event.currentTarget as HTMLFormElement;
  const data = new FormData(form);
  const button = form.querySelector<HTMLButtonElement>("[type=submit]")!;
  const password = String(data.get("password") || "");
  if ((mode === "reset" || mode === "change" || mode === "create") && password !== data.get("confirm")) {
    showFieldError(form.querySelector<HTMLInputElement>("#confirm")!, "Mật khẩu xác nhận không khớp.");
    feedback("Mật khẩu xác nhận không khớp.", true);
    return;
  }
  button.disabled = true;
  button.textContent = "Đang xử lý…";
  form.setAttribute("aria-busy", "true");
  try {
    if (mode === "create") {
      const result = await api("users", {
        name: String(data.get("name") || "").trim(),
        email: String(data.get("email") || "").trim(),
        role: String(data.get("role") || ""),
        password, confirm: String(data.get("confirm") || ""),
      });
      if (!form.isConnected) return;
      mode = "account";
      render();
      showCreatedAccount(result.user);
      feedback(`${result.message} Mã tài khoản: ${result.user.id}`);
    } else if (mode === "login") {
      const result = await api("login", {
        email: String(data.get("email")).trim(),
        password,
        remember: data.get("remember") === "on",
      });
      if (!form.isConnected) return;
      user = result.user;
      mode = "account";
      render();
    } else if (mode === "forgot") {
      recoveryIdentity = {
        email: String(data.get("email")).trim(), name: String(data.get("name") || "").trim(),
        phone: String(data.get("phone") || "").trim(), accountId: String(data.get("accountId") || "").trim(),
      };
      const result = await api("forgot-password", {
        email: String(data.get("email")).trim(),
        name: String(data.get("name") || "").trim(),
        phone: String(data.get("phone") || "").trim(),
        accountId: String(data.get("accountId") || "").trim(),
      });
      if (!form.isConnected) return;
      challengeId = result.challengeId;
      resendAt = Date.now() + 60000;
      mode = "otp";
      render();
      feedback(result.message);
    } else if (mode === "otp") {
      const result = await api("verify-otp", { challengeId, code: String(data.get("code") || "") });
      if (!form.isConnected) return;
      resetToken = result.token;
      challengeId = "";
      mode = changingAccount ? 'change' : 'reset';
      history.replaceState(null, "", changingAccount ? '/change-password' : '/reset-password');
      render();
    } else {
      const result = await api(mode === "change" ? "change-password" : "reset-password", {
        token: resetToken,
        password,
        confirm: String(data.get("confirm") || ""),
      });
      if (!form.isConnected) return;
      resetToken = "";
      changingAccount = false;
      user = null;
      mode = "login";
      history.replaceState(null, "", "/");
      render();
      feedback(result.message);
    }
  } catch (error) {
    if (form.isConnected) feedback((error as Error).message, true);
  } finally {
    if (button.isConnected) {
      button.disabled = false;
      button.innerHTML = `${mode === "create" ? "Tạo tài khoản" : mode === "login" ? "Đăng nhập" : mode === "forgot" ? "Gửi mã OTP qua email" : mode === "otp" ? "Xác nhận mã OTP" : "Lưu mật khẩu mới"} ${arrow}`;
      form.removeAttribute("aria-busy");
    }
  }
}
async function initialize() {
  root.innerHTML = '<main class="content"><p role="status">Đang kiểm tra phiên xác thực…</p></main>';
  const requested = mode;
  try {
    if (requested === "reset") {
      await api("verify-reset", { token: resetToken });
    } else {
      const result = await api("me");
      user = result.user;
      changingAccount = requested === 'change';
      mode = requested === "change" ? "forgot" : "account";
    }
    render();
  } catch (error) {
    mode = "login";
    resetToken = "";
    history.replaceState(null, "", "/");
    render();
    if (requested !== "login" || (error as { status?: number }).status !== 401)
      feedback((error as Error).message, true);
  }
}
mountConnection();
void initialize();

window.addEventListener('traffic-back', event => {
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
  if (dialog) { event.preventDefault(); dialog.close(); return; }
  if (document.fullscreenElement) { event.preventDefault(); void document.exitFullscreen(); return; }
  const expandedMap = document.querySelector('.sim-viewer.is-expanded #sim-expand') as HTMLButtonElement | null;
  if (expandedMap) { event.preventDefault(); expandedMap.click(); return; }
  const profile = document.querySelector<HTMLDetailsElement>('.profile-menu[open]');
  if (profile) { event.preventDefault(); profile.open = false; profile.querySelector('summary')?.focus(); return; }
  const closeNavigation = document.querySelector<HTMLButtonElement>('.workspace-nav.is-expanded #close-navigation');
  if (closeNavigation) { event.preventDefault(); closeNavigation.click(); return; }
  const back = document.querySelector<HTMLButtonElement>('#back');
  if (back) { event.preventDefault(); back.click(); return; }
  if (user && mode === 'account' && (history.state?.workspaceDepth > 0 || location.hash !== '#overview')) {
    event.preventDefault();
    if (history.state?.workspaceDepth > 0) history.back(); else location.replace('#overview');
  }
});
