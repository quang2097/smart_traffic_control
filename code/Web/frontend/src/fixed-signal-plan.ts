export type FixedSignalPlan = { greens: number[]; yellow: number; allRed: number; tg: number };

export function validateFixedPlan(plan: FixedSignalPlan) {
  if (!plan || !Array.isArray(plan.greens) || !plan.greens.length || plan.greens.length > 64 ||
      !Number.isFinite(plan.yellow) || plan.yellow < .1 || plan.yellow > 30 ||
      !Number.isFinite(plan.allRed) || plan.allRed < .1 || plan.allRed > 120 ||
      !Number.isFinite(plan.tg) || plan.tg < 0 || plan.tg > 120 ||
      plan.greens.some(green => !Number.isFinite(green) || green < 1 || green > 600 || green - plan.tg < .1 - 1e-10))
    throw new Error('Xanh cần từ 1–600 giây và lớn hơn Tg; vàng 0,1–30 giây; đỏ toàn phần 0,1–120 giây; Tg 0–120 giây.');
  const cycle = plan.greens.reduce((total, green) => total + green + plan.yellow + plan.allRed, 0);
  if (cycle > 3600) throw new Error('Tổng chu kỳ cố định tối đa 3.600 giây.');
  return cycle;
}

// Keep geometry, detectors and camera settings intact. Native's normal signal
// controller owns the green/Tg/yellow/Tr cycle; this edits only its saved inputs.
export function fixedSignalPlan(bytes: Uint8Array, membership: { id: number; group: number }[], plan: FixedSignalPlan) {
  const cycle = validateFixedPlan(plan);
  const lines = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim().split(/\r?\n/).filter(line => line.trim());
  const header = lines[0]?.trim().match(/^TRAFFIC_SIGNALS\s+(\d+)\s+(\d+)$/);
  if (!header || +header[1] < 8 || +header[1] > 9 || +header[2] !== membership.length) throw new Error('Chỉnh thời gian trên web cần tín hiệu phiên bản 8 hoặc 9 và đủ nhóm đèn của bản đồ.');
  const groups = new Map<string, number>();
  for (const { id, group } of membership) {
    if (!Number.isSafeInteger(id) || id < 0 || !Number.isInteger(group) || group < 0 || group >= plan.greens.length || groups.has(String(id))) throw new Error('Ghép nhóm đèn của bản đồ không hợp lệ.');
    groups.set(String(id), group);
  }
  if (new Set(groups.values()).size !== plan.greens.length) throw new Error('Mỗi nhóm chỉnh thời gian cần có ít nhất một đèn.');
  const starts: number[] = []; let start = plan.allRed;
  for (const green of plan.greens) { starts.push(start); start += green + plan.yellow + plan.allRed; }
  const seen = new Set<string>();
  let cursor = 1;
  for (let index = 0; index < +header[2]; index++) {
    const fields = lines[cursor]?.trim().split(/\s+/) || [];
    if (fields.length < 33 || !/^\d+$/.test(fields[0])) throw new Error('Dữ liệu tín hiệu bị thiếu.');
    if (fields[9] !== '1') throw new Error('Cần bật các tín hiệu trong kịch bản trước khi áp dụng chu kỳ cố định.');
    const id = BigInt(fields[0]).toString(), group = groups.get(id), detectors = Number(fields[17]);
    if (group === undefined || seen.has(id) || !Number.isInteger(detectors) || detectors < 0 || detectors > 10000 || cursor + detectors >= lines.length) throw new Error('Tín hiệu hoặc vùng camera không khớp bản đồ.');
    seen.add(id);
    const seconds = (value: number) => Number(value.toFixed(9));
    const green = seconds(plan.greens[group] - plan.tg);
    fields[5] = String(green); fields[6] = String(plan.yellow); fields[7] = String(seconds(cycle - green - plan.yellow)); fields[8] = String(seconds(cycle - starts[group]));
    fields[26] = String(plan.allRed); fields[27] = '0'; fields[28] = String(group); fields[32] = String(plan.tg);
    lines[cursor] = fields.join(' '); cursor += detectors + 1;
  }
  if (cursor !== lines.length || seen.size !== groups.size) throw new Error('Tệp tín hiệu có dữ liệu thừa hoặc thiếu đèn.');
  return new TextEncoder().encode(lines.join('\n') + '\n');
}
