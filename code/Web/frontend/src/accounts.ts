type Account = { id: string; name: string; email: string; role: string; active: boolean };
export function mountAccounts(host: HTMLElement, actor: { id: string }, api: (path: string, body?: unknown) => Promise<any>) {
  let disposed = false, busy = false;
  const card = document.createElement('article'); card.className = 'surface-card';
  card.innerHTML = '<h2>Quản lý tài khoản</h2><p>Khóa tài khoản để ngăn đăng nhập. Mở khóa để khôi phục truy cập. Xóa tài khoản là vĩnh viễn; lịch sử vận hành được giữ lại khi có thể.</p><button type="button">Tải lại danh sách</button><p role="status" aria-live="polite"></p><div class="account-list"></div>';
  host.append(card);
  const status = card.querySelector('p[role]')!;
  const refresh = card.querySelector('button')!;
  const list = card.querySelector('.account-list')!;
  function confirmDeletion(account: Account): Promise<boolean> {
    return new Promise(resolve => {
      const dialog = document.createElement('dialog');
      dialog.innerHTML = '<form method="dialog"><h2>Xóa tài khoản vĩnh viễn?</h2><p></p><label for="delete-account-email">Nhập email để xác nhận</label><input id="delete-account-email" type="email" required autocomplete="off"><div class="settings-actions"><button type="submit" value="delete" class="danger" disabled>Xóa tài khoản</button><button type="submit" value="cancel" formnovalidate>Hủy</button></div></form>';
      dialog.querySelector('p')!.textContent = `Tài khoản ${account.email}, các phiên đăng nhập và dữ liệu khôi phục sẽ bị xóa. Không thể hoàn tác.`;
      const input = dialog.querySelector('input')!;
      const submit = dialog.querySelector<HTMLButtonElement>('[value="delete"]')!;
      input.oninput = () => { submit.disabled = input.value !== account.email; };
      dialog.onclose = () => { const confirmed = dialog.returnValue === 'delete' && input.value === account.email; dialog.remove(); resolve(confirmed); };
      card.append(dialog); dialog.showModal(); input.focus();
    });
  }
  async function load() {
    refresh.disabled = true;
    try {
      const data = await api('/api/auth/users');
      if (disposed) return;
      list.replaceChildren();
      for (const account of data.users as Account[]) {
        const row = document.createElement('article'); row.className = 'surface-card';
        const title = document.createElement('h3'); title.textContent = account.name;
        const details = document.createElement('p'); details.textContent = `${account.email} · ${account.role === 'admin' ? 'Quản trị viên' : 'Người dùng'} · ${account.active ? 'Hoạt động' : 'Đã khóa'}${account.id === actor.id ? ' · Bạn' : ''}`;
        row.append(title, details);
        for (const action of [account.active ? 'lock' : 'unlock', 'delete']) {
          const button = document.createElement('button'); button.type = 'button';
          button.textContent = action === 'delete' ? 'Xóa tài khoản' : action === 'lock' ? 'Khóa' : 'Mở khóa';
          button.disabled = account.id === actor.id;
          button.onclick = async () => {
            if (busy) return;
            if (action === 'delete') {
              if (!await confirmDeletion(account) || disposed) return;
            } else if (!confirm(`${button.textContent} tài khoản ${account.email}?`)) return;
            busy = true;
            card.querySelectorAll('button').forEach(item => { item.disabled = true; });
            try {
              const result = await api(`/api/auth/users/${account.id}/${action}`, action === 'delete' ? { email: account.email } : {});
              if (!disposed) { status.textContent = result.message; await load(); }
            } catch (error) { if (!disposed) { await load(); status.textContent = (error as Error).message; } }
            finally { busy = false; }
          };
          row.append(button);
        }
        list.append(row);
      }
    } catch (error) { if (!disposed) status.textContent = (error as Error).message; }
    finally { if (!disposed) refresh.disabled = false; }
  }
  refresh.onclick = () => { if (!busy) void load(); };
  void load();
  return () => { disposed = true; card.querySelector('dialog')?.close(); card.remove(); };
}
