import { exportFile } from './export-file';
import { compareEvaluations, type Evaluation } from './simulation-results';

type Api = (operation: string, body?: Record<string, unknown>) => Promise<any>;
export function mountComparison(host: HTMLElement, context: { call: Api; run: () => { id: string; policy: string | null; settings: Record<string, unknown>; playing?: boolean } | undefined; server: () => boolean; onBusyChange: () => void }) {
  const panel = document.createElement('section'); panel.className = 'surface-card demo-comparison';
  panel.innerHTML = `<h3>So sánh hiệu quả: AI và đèn cố định</h3><p>Chạy đối chứng mô hình AI và chu kỳ cố định trên cùng bản đồ và lưu lượng xe để đo thời gian chờ trung bình.</p><div class="sim-toolbar"><label>Thời lượng mỗi lượt<select id="compare-duration"><option value="60">60 giây</option><option value="120" selected>120 giây</option><option value="300">300 giây</option></select></label><label>Số lượt chạy thử<select id="compare-seeds"><option value="1">1 lượt · nhanh</option><option value="3">3 lượt · ổn định</option></select></label><button type="button" id="compare-start">Chạy so sánh</button><button type="button" id="compare-cancel" hidden>Hủy so sánh</button><button type="button" id="compare-export" disabled>Xuất đánh giá JSON</button></div><p id="compare-status" role="status" aria-live="polite"></p><div id="compare-results"></div><details><summary>Cách đọc các chỉ số</summary><p>Thời gian chờ là tổng thời gian dừng tích lũy trên mỗi xe đã vào mạng, gồm xe hoàn tất, xe còn trong mạng và xe bị xóa. Giá trị trung bình lấy tổng giây dừng chia số xe. Chờ tối đa là thời gian dừng tích lũy lớn nhất của một xe. Xe đang dừng có tốc độ dưới 0,1 m/s. Chuyến hoàn tất là xe đến đích trong thời lượng đã chọn. Nhu cầu chưa phục vụ là yêu cầu sinh xe chưa vào được mạng; không được cộng vào chuyến hoàn tất.</p><p>Hai lượt được kiểm tra bằng toàn bộ chuỗi thời điểm, nút nguồn và tốc độ yêu cầu sinh xe (độ phân giải 1 µs). Kết quả này chỉ áp dụng cho mô hình, bản đồ, thời lượng và các lượt chạy đã thực hiện. Việc đưa xe vào mạng có thể khác nhau do ùn tắc; hãy đọc cả nhu cầu chưa phục vụ và xe bị xóa.</p></details>`;
  const optional = document.createElement('details'); optional.className = 'surface-card demo-comparison-options';
  optional.innerHTML = '<summary>So sánh AI và chu kỳ cố định · tùy chọn</summary>';
  host.append(optional); optional.append(panel); panel.classList.remove('surface-card'); panel.querySelector('h3')!.remove();
  const el = <T extends HTMLElement = HTMLElement>(id: string) => panel.querySelector<T>('#' + id)!;
  let busy = false, cancelled = false, disposed = false;
  let sourceKey = '';
  let results: { seed: number; fixed: Evaluation; policy: Evaluation; comparison: ReturnType<typeof compareEvaluations> }[] = [];
  const message = (text: string) => { if (!disposed) el('compare-status').textContent = text; };
  function update() {
    const run = context.run();
    const key = `${run?.id || ''}:${context.server()}`;
    const changed = key !== sourceKey; sourceKey = key;
    if (changed && !busy) { results = []; el('compare-results').replaceChildren(); el<HTMLButtonElement>('compare-export').disabled = true; }
    el<HTMLButtonElement>('compare-start').disabled = busy || !context.server() || !run?.policy;
    if (!busy && (changed || !el('compare-status').textContent)) message(!context.server() ? 'Chọn tính toán máy chủ để chạy đánh giá.' : !run?.policy ? 'Nạp mô hình điều khiển để so sánh với chu kỳ cố định. Chưa có kết luận về hiệu quả AI.' : 'Sẵn sàng. Tạm dừng bản đồ trước khi đánh giá. Các lượt đánh giá riêng giữ nguyên kết quả trên bản đồ.');
  }
  el('compare-cancel').onclick = () => { cancelled = true; message('Đang hủy và thu hồi các lượt đánh giá…'); };
  el('compare-export').onclick = async () => {
    try { message(await exportFile(new Blob([JSON.stringify({ schema: 1, engine: 'Traffic_Simulation Native', results }, null, 2)], { type: 'application/json' }), 'traffic-comparison.json')); }
    catch (error) { message((error as Error).message); }
  };
  el('compare-start').onclick = async () => {
    const source = context.run();
    if (!source?.policy || busy || !context.server()) return;
    if (source.playing) { message('Tạm dừng bản đồ trước khi chạy so sánh.'); return; }
    busy = true; cancelled = false; results = []; el('compare-results').replaceChildren();
    context.onBusyChange();
    el('compare-cancel').hidden = false; el<HTMLButtonElement>('compare-export').disabled = true;
    el<HTMLButtonElement>('compare-start').disabled = true;
    const duration = Number(el<HTMLSelectElement>('compare-duration').value), seeds = Number(el<HTMLSelectElement>('compare-seeds').value);
    for (const select of panel.querySelectorAll('select')) select.disabled = true;
    const check = () => { if (cancelled || disposed) throw new Error('Đã hủy so sánh. Các lượt đánh giá đã được đóng.'); };
    const evaluate = async (controller: 'saved' | 'policy', seed: number, index: number): Promise<Evaluation> => {
      let id: string | undefined;
      try {
        check();
        const run = await context.call('clone', { id: source.id, controller, seed, duration }); id = run.id;
        let state = run.state;
        while (!state.done) {
          check(); message(`Hạt giống ${index + 1}/${seeds} · ${controller === 'saved' ? 'chu kỳ cố định' : 'mô hình AI'} · ${Math.floor(state.time)}/${duration}s`);
          state = (await context.call('advance', { id, seconds: Math.min(5, duration - state.time) })).state;
        }
        check(); return await context.call('export', { id });
      } finally { if (id) await context.call('release', { id }); }
    };
    try {
      for (let i = 0; i < seeds; i++) {
        const seed = (Number(source.settings.seed) + i) % 4294967296;
        const fixed = await evaluate('saved', seed, i), policy = await evaluate('policy', seed, i);
        check(); results.push({ seed, fixed, policy, comparison: compareEvaluations(fixed, policy) });
        render();
      }
      message('Đã hoàn tất đánh giá. Đọc kết quả và điều kiện bên dưới.');
    } catch (error) { message((error as Error).message); }
    finally {
      busy = false; el('compare-cancel').hidden = true;
      context.onBusyChange();
      el<HTMLButtonElement>('compare-start').disabled = !context.run()?.policy || !context.server();
      el<HTMLButtonElement>('compare-export').disabled = !results.length;
      for (const select of panel.querySelectorAll('select')) select.disabled = false;
    }
  };
  function render() {
    el('compare-results').innerHTML = results.map(({ seed, fixed, policy, comparison }) => {
      const a = fixed.state, b = policy.state;
      const rows = [
        ['Chờ trung bình / xe', comparison.fixedMean === null ? '—' : comparison.fixedMean.toFixed(1) + 's', comparison.policyMean === null ? '—' : comparison.policyMean.toFixed(1) + 's'],
        ['Chờ tối đa', (a.stop_statistics?.maxSeconds ?? 0).toFixed(1) + 's', (b.stop_statistics?.maxSeconds ?? 0).toFixed(1) + 's'],
        ['Chuyến hoàn tất', a.completed, b.completed], ['Xe còn trong mạng', a.active, b.active],
        ['Xe đang dừng', a.waiting_vehicles ?? '—', b.waiting_vehicles ?? '—'],
        ['Yêu cầu sinh xe', a.requested, b.requested], ['Đã vào mạng', a.inserted, b.inserted],
        ['Nhu cầu chưa phục vụ', a.requested - a.inserted, b.requested - b.inserted],
        ['Xe bị xóa', a.removed_open_junction_vehicles, b.removed_open_junction_vehicles],
      ];
      const gain = comparison.waitingChangePercent;
      return `<article><h4>Lượt thử #${seed} · ${a.time.toFixed(0)} giây mô phỏng</h4><p>${!comparison.matched ? 'Nhu cầu không khớp hoặc thiếu bằng chứng; không kết luận về mức cải thiện.' : gain === null ? 'Nhu cầu khớp. Chưa đủ thời gian chờ để tính phần trăm thay đổi.' : `Nhu cầu khớp · chờ trung bình ${gain >= 0 ? 'giảm' : 'tăng'} ${Math.abs(gain).toFixed(1)}% trong lượt này.`}</p><div class="demo-table-scroll"><table><caption>Kết quả cùng kịch bản, cùng lưu lượng</caption><thead><tr><th scope="col">Chỉ số</th><th scope="col">Chu kỳ cố định</th><th scope="col">Mô hình AI</th></tr></thead><tbody>${rows.map(([label, x, y]) => `<tr><th scope="row">${label}</th><td>${x}</td><td>${y}</td></tr>`).join('')}</tbody></table></div></article>`;
    }).join('');
  }
  update();
  return { update, busy: () => busy, dispose: () => { disposed = cancelled = true; } };
}
