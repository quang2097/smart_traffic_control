type Account = { id: string; name: string; email: string; role: string; active: boolean };
export function mountAccounts(host: HTMLElement, actor: { id: string }, api: (path: string, body?: unknown) => Promise<any>) {
  let disposed = false, busy = false, loading = false;
  const card = document.createElement('article'); card.className = 'surface-card account-management';
  card.innerHTML = '<div class="account-list-heading"><div><h2>Quản lý tài khoản</h2><p>Khóa để ngăn đăng nhập; mở khóa để khôi phục truy cập. Xóa tài khoản là vĩnh viễn.</p></div><button type="button" id="accounts-refresh">Tải lại danh sách</button></div><p id="accounts-status" role="status" aria-live="polite"></p><div class="account-list"></div>';
  host.append(card);
  const status = card.querySelector<HTMLElement>('#accounts-status')!;
  const refresh = card.querySelector<HTMLButtonElement>('#accounts-refresh')!;
  const list = card.querySelector<HTMLElement>('.account-list')!;
  function controls() {
    refresh.disabled = busy || loading;
    list.querySelectorAll<HTMLButtonElement>('button').forEach(button => {
      button.disabled = busy || loading || button.closest<HTMLElement>('[data-account-id]')?.dataset.accountId === actor.id;
    });
    list.setAttribute('aria-busy', String(loading));
  }
  function confirmAccountAction(account: Account, action: string): Promise<boolean> {
    return new Promise(resolve => {
      const deleting = action === 'delete';
      const label = deleting ? 'Xóa tài khoản' : action === 'lock' ? 'Khóa tài khoản' : 'Mở khóa tài khoản';
      const dialog = document.createElement('dialog'); dialog.className = 'ai-dialog account-dialog';
      dialog.setAttribute('aria-labelledby', 'account-action-title');
      dialog.setAttribute('aria-describedby', 'account-action-description');
      dialog.innerHTML = '<form method="dialog"><h2 id="account-action-title"></h2><p id="account-action-description"></p><div class="account-confirm-field" hidden><label for="delete-account-email">Nhập email để xác nhận</label><input id="delete-account-email" type="email" inputmode="email" autocomplete="off" autocapitalize="none" spellcheck="false"></div><div class="settings-actions"><button type="submit" value="cancel" formnovalidate>Hủy</button><button type="submit" value="confirm"></button></div></form>';
      dialog.querySelector('h2')!.textContent = deleting ? 'Xóa tài khoản vĩnh viễn?' : `${label}?`;
      dialog.querySelector('p')!.textContent = deleting
        ? `Tài khoản ${account.email}, các phiên đăng nhập và dữ liệu khôi phục sẽ bị xóa. Không thể hoàn tác.`
        : action === 'lock'
          ? `${account.email} sẽ không thể đăng nhập. Các phiên đăng nhập và xác thực khôi phục hiện tại sẽ bị thu hồi.`
          : `${account.email} có thể đăng nhập lại bằng mật khẩu hiện tại. Các phiên đã thu hồi sẽ không được khôi phục.`;
      const input = dialog.querySelector('input')!;
      const submit = dialog.querySelector<HTMLButtonElement>('[value="confirm"]')!;
      const cancel = dialog.querySelector<HTMLButtonElement>('[value="cancel"]')!;
      cancel.autofocus = true;
      submit.textContent = label; submit.className = action === 'unlock' ? 'primary' : 'danger';
      dialog.querySelector<HTMLElement>('.account-confirm-field')!.hidden = !deleting;
      input.required = deleting; input.disabled = !deleting; submit.disabled = deleting;
      input.oninput = () => { submit.disabled = input.value !== account.email; };
      dialog.onclose = () => {
        const confirmed = dialog.returnValue === 'confirm' && (!deleting || input.value === account.email);
        dialog.remove(); resolve(confirmed);
      };
      card.append(dialog); dialog.showModal();
      // Keep the phone keyboard closed until the administrator chooses the field.
      cancel.focus();
    });
  }
  async function act(account: Account, action: string) {
    if (busy || loading || disposed) return;
    busy = true; controls();
    try {
      if (!await confirmAccountAction(account, action) || disposed) return;
      const result = await api(`/api/auth/users/${account.id}/${action}`, action === 'delete' ? { email: account.email } : {});
      if (!disposed) { await load(); status.textContent = result.message; }
    } catch (error) { if (!disposed) status.textContent = (error as Error).message; }
    finally { busy = false; if (!disposed) controls(); }
  }
  async function load() {
    loading = true; controls();
    try {
      const data = await api('/api/auth/users');
      if (disposed) return;
      list.replaceChildren();
      for (const account of data.users as Account[]) {
        const row = document.createElement('article'); row.className = 'account-row'; row.dataset.accountId = account.id;
        const info = document.createElement('div'); info.className = 'account-row-info';
        const title = document.createElement('h3'); title.textContent = account.name;
        const email = document.createElement('p'); email.className = 'account-row-email'; email.textContent = account.email;
        const details = document.createElement('p'); details.textContent = `${account.role === 'admin' ? 'Quản trị viên' : 'Người dùng'}${account.id === actor.id ? ' · Tài khoản của bạn' : ''}`;
        const state = document.createElement('span'); state.className = 'status-pill'; state.dataset.state = account.active ? 'ready' : 'locked'; state.textContent = account.active ? 'Hoạt động' : 'Đã khóa';
        info.append(title, email, details, state);
        const actions = document.createElement('div'); actions.className = 'account-row-actions';
        for (const action of [account.active ? 'lock' : 'unlock', 'delete']) {
          const button = document.createElement('button'); button.type = 'button'; button.dataset.accountAction = action;
          button.textContent = action === 'delete' ? 'Xóa tài khoản' : action === 'lock' ? 'Khóa' : 'Mở khóa';
          button.setAttribute('aria-label', `${button.textContent}: ${account.email}`);
          if (action === 'delete') button.className = 'danger';
          button.onclick = () => { void act(account, action); };
          actions.append(button);
        }
        row.append(info, actions); list.append(row);
      }
      status.textContent = data.users.length ? `${data.users.length} tài khoản. Không thể khóa hoặc xóa tài khoản đang sử dụng.` : 'Chưa có tài khoản.';
    } catch (error) { if (!disposed) status.textContent = (error as Error).message; }
    finally { loading = false; if (!disposed) controls(); }
  }
  refresh.onclick = () => { if (!busy && !loading) void load(); };
  void load();
  return () => { disposed = true; card.querySelector('dialog')?.close(); card.remove(); };
}
