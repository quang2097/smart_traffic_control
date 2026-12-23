import { confirmAction } from './dialogs';
import { validateFixedPlan, type FixedSignalPlan } from './fixed-signal-plan';

type Asset = { name: string; data: string };
type Result = { ok: true } | { ok: false; message: string };
export function mountControllerSetup(host: HTMLElement, context: {
  run: () => { id: string; policy: string | null; state: { time: number; group_count: number }; playing?: boolean } | undefined;
  scenarioAvailable: () => boolean;
  blocked: () => boolean;
  encode: (file: Blob) => Promise<string>;
  load: (policy?: Asset, metadata?: Asset, fixedPlan?: FixedSignalPlan) => Promise<Result>;
  onBusyChange: () => void;
}) {
  host.className = 'surface-card demo-ai-setup';
  host.innerHTML = `<h3>2. Chọn bộ điều khiển</h3><p id="sim-ai-state" role="status" aria-live="polite"></p>
    <div id="sim-ai-controls" hidden><label>Chế độ điều khiển<select id="sim-control-mode"><option value="fixed">Chu kỳ cố định · tự đặt thời gian</option><option value="ai">AI · nạp mô hình riêng</option></select></label>
    <div id="sim-fixed-settings"><div id="sim-fixed-groups" class="sim-fixed-groups"></div><div class="sim-fixed-common">
      <label>Vàng (giây)<input id="sim-fixed-yellow" type="number" min="0.1" max="30" step="0.1" value="3"></label>
      <label>Đỏ toàn phần Tr (giây)<input id="sim-fixed-red" type="number" min="0.1" max="120" step="0.1" value="2"></label>
      <label>Tg trong pha xanh (giây)<input id="sim-fixed-tg" type="number" min="0" max="120" step="0.1" value="5"></label>
    </div><p class="field-help">Xanh được đặt riêng cho từng nhóm, đã bao gồm Tg. Các nhóm chạy lần lượt 1 → 2 → …; giữa hai nhóm có vàng và đỏ toàn phần. Thời gian nhập trên web thay thế thời gian trong tệp kịch bản.</p><p id="sim-fixed-cycle" role="status"></p><button type="button" id="sim-fixed-apply" class="primary" disabled>Áp dụng thời gian trên web</button></div>
    <div id="sim-ai-upload" hidden><label>Mô hình AI riêng (.pt / .pth / .onnx)<input id="sim-ai-file" type="file" accept=".pt,.pth,.onnx"></label><details><summary>JSON kèm mô hình (nếu có)</summary><label>Tệp thông tin JSON<input id="sim-ai-json" type="file" accept=".json,application/json"></label></details>
      <p class="field-help">Chọn mô hình đã xuất cho đúng bản đồ và nhóm đèn. Tệp .traffic chỉ nạp kịch bản; mô hình AI luôn được chọn riêng tại đây.</p><button type="button" id="sim-ai-apply" class="primary" disabled>Nạp AI vào kịch bản</button></div>
    <p class="field-help">Áp dụng bộ điều khiển bắt đầu lại từ 0 giây và tạm dừng. Nhấn <strong>Phát</strong> ở bước 3 để chạy. Wokwi là tùy chọn.</p><p id="sim-ai-feedback" role="status" aria-live="polite"></p></div>`;
  const el = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>('#' + id)!;
  let busy = false, runId = '', groupCount = 0, webPlanRun = '';
  const plan = (): FixedSignalPlan => ({
    greens: [...host.querySelectorAll<HTMLInputElement>('[data-fixed-green]')].map(input => Number(input.value)),
    yellow: Number(el<HTMLInputElement>('sim-fixed-yellow').value),
    allRed: Number(el<HTMLInputElement>('sim-fixed-red').value),
    tg: Number(el<HTMLInputElement>('sim-fixed-tg').value),
  });
  function update() {
    const run = context.run(), count = run?.state.group_count || 0;
    el('sim-ai-controls').hidden = !run;
    const mode = el<HTMLSelectElement>('sim-control-mode');
    if ((run?.id || '') !== runId) {
      runId = run?.id || '';
      if (!busy) {
        mode.value = run?.policy ? 'ai' : 'fixed';
        el('sim-ai-feedback').textContent = ''; el('sim-ai-feedback').classList.remove('traffic-error');
      }
    }
    if (count !== groupCount) {
      const previous = plan().greens;
      groupCount = count;
      el('sim-fixed-groups').replaceChildren(...Array.from({ length: count }, (_, group) => {
        const label = document.createElement('label'); label.textContent = `Nhóm ${group + 1} · xanh (giây)`;
        const input = document.createElement('input'); input.type = 'number'; input.min = '1'; input.max = '600'; input.step = '.1'; input.dataset.fixedGreen = String(group); input.value = String(previous[group] ?? 30);
        input.oninput = update; label.append(input); return label;
      }));
    }
    const blocked = busy || context.blocked(), ready = Boolean(run && context.scenarioAvailable());
    mode.disabled = blocked || !ready;
    el('sim-fixed-settings').hidden = mode.value !== 'fixed';
    el('sim-ai-upload').hidden = mode.value !== 'ai';
    for (const input of host.querySelectorAll<HTMLInputElement>('input')) input.disabled = blocked || !ready;
    let validPlan = false;
    try { const seconds = validateFixedPlan(plan()); validPlan = true; el('sim-fixed-cycle').textContent = `Một chu kỳ: ${Number(seconds.toFixed(2))} giây.`; el('sim-fixed-cycle').classList.remove('traffic-error'); }
    catch (error) { el('sim-fixed-cycle').textContent = run ? (error as Error).message : ''; el('sim-fixed-cycle').classList.add('traffic-error'); }
    el<HTMLButtonElement>('sim-fixed-apply').disabled = blocked || !ready || !validPlan;
    el<HTMLButtonElement>('sim-ai-apply').disabled = blocked || !ready || !el<HTMLInputElement>('sim-ai-file').files?.length;
    el<HTMLButtonElement>('sim-ai-apply').textContent = run?.policy ? 'Nạp lại AI · về 0 giây' : 'Nạp AI vào kịch bản';
    el('sim-ai-state').textContent = !run ? 'Chọn kịch bản ở bước 1 trước.' : run.policy ? `Đã nạp AI: ${run.policy}. ${run.playing ? 'AI đang điều khiển đèn.' : 'Nhấn Phát ở bước 3 để chạy.'}` : webPlanRun === run.id ? 'Đang dùng chu kỳ cố định với thời gian bạn đặt trên web.' : 'Đang dùng chu kỳ cố định. Bạn có thể tự đặt thời gian hoặc chọn AI bên dưới.';
    if (run && !context.scenarioAvailable()) el('sim-ai-state').textContent += ' Nạp lại tệp kịch bản ở bước 1 để đổi bộ điều khiển.';
    host.dataset.mode = run?.policy ? 'ai' : 'fixed';
  }
  async function apply(fixed: boolean) {
    const previous = context.run();
    if (busy || context.blocked() || !previous || !context.scenarioAvailable()) return;
    if (previous.state.time > 0 && !await confirmAction('Đổi bộ điều khiển?', 'Kịch bản sẽ bắt đầu lại từ 0 giây. Xuất kết quả hiện tại trước nếu cần giữ lại.', fixed ? 'Áp dụng thời gian' : 'Nạp AI')) return;
    if (context.run()?.id !== previous.id || context.blocked()) return;
    busy = true; context.onBusyChange(); update();
    const feedback = el('sim-ai-feedback'); feedback.classList.remove('traffic-error'); feedback.textContent = fixed ? 'Đang áp dụng thời gian trên web…' : 'Đang nạp và kiểm tra mô hình AI…';
    try {
      let policy: Asset | undefined, metadata: Asset | undefined, fixedPlan: FixedSignalPlan | undefined;
      if (fixed) { fixedPlan = plan(); validateFixedPlan(fixedPlan); }
      else {
        const file = el<HTMLInputElement>('sim-ai-file').files?.[0];
        if (!file || !/\.(pt|pth|onnx)$/i.test(file.name) || !file.size || file.size > 100 * 1024 * 1024) throw new Error('Chọn mô hình .pt / .pth / .onnx tối đa 100 MB.');
        policy = { name: file.name, data: await context.encode(file) };
        const json = el<HTMLInputElement>('sim-ai-json').files?.[0];
        if (json) {
          if (!/\.json$/i.test(json.name) || !json.size || json.size > 70000) throw new Error('Tệp thông tin mô hình cần là JSON, tối đa 70 KB.');
          metadata = { name: json.name, data: await context.encode(json) };
        }
      }
      const result = await context.load(policy, metadata, fixedPlan);
      if (!result.ok) throw new Error(result.message);
      webPlanRun = fixed ? context.run()?.id || '' : '';
      feedback.textContent = fixed ? 'Đã áp dụng thời gian trên web. Nhấn Phát ở bước 3 để chạy.' : 'AI đã sẵn sàng. Nhấn Phát ở bước 3; Quyết định mới nhất của AI cho biết nhóm đèn được chọn.';
    } catch (error) { feedback.textContent = (error as Error).message; feedback.classList.add('traffic-error'); }
    finally { busy = false; context.onBusyChange(); update(); }
  }
  el('sim-control-mode').onchange = () => { el('sim-ai-feedback').textContent = ''; update(); };
  el('sim-ai-file').onchange = () => { el('sim-ai-feedback').textContent = ''; update(); };
  for (const id of ['sim-fixed-yellow', 'sim-fixed-red', 'sim-fixed-tg']) el(id).oninput = update;
  el('sim-ai-apply').onclick = () => { void apply(false); };
  el('sim-fixed-apply').onclick = () => { void apply(true); };
  update();
  return { update, busy: () => busy };
}
