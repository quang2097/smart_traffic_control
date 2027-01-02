export type WokwiDevice = {
  id: string;
  enabled: boolean;
  online: boolean;
  last_seen: string | null;
  controller_mode: string;
  reported?: { liveCapable?: boolean; activeId?: number | null; phases?: number[]; fallback?: { remainingMs: number } } | null;
  commands?: { status: string }[];
  simulation_link?: { runId: string; source: string } | null;
};
type Run = { id: string; state: { group_count: number; done: boolean } };
export function freshWokwiReport(device: WokwiDevice, now = Date.now()) {
  const reportTime = device.last_seen ? Date.parse(device.last_seen) : NaN;
  return device.enabled && device.online && Number.isFinite(reportTime) && Math.max(0, now - reportTime) < 10000;
}

export function planWokwiConnection(run: Run | undefined, server: boolean, device: WokwiDevice | undefined, groups: number[], now = Date.now()): { state: 'blocked' | 'waiting' | 'ready' | 'linked'; message: string } {
  const blocked = (message: string) => ({ state: 'blocked' as const, message });
  if (!run) return blocked('Nạp ví dụ hoặc kịch bản mô phỏng trước khi kết nối Wokwi.');
  if (run.state.done) return blocked('Đặt lại hoặc nạp một lần chạy mới trước khi kết nối.');
  if (!device) return blocked('Chọn ESP32 bạn muốn kết nối.');
  if (!device.enabled) return blocked('Thiết bị này đang tắt.');
  const queue = device.controller_mode === 'queue';
  if (!queue && device.controller_mode !== 'simulation_mirror') return blocked('Thiết bị không hỗ trợ mô phỏng.');
  if (device.simulation_link) return device.simulation_link.runId === run.id && device.simulation_link.source === (server ? 'server' : 'client')
    ? { state: 'linked', message: 'Đã liên kết ESP32 với lần chạy này.' }
    : blocked('Thiết bị đang liên kết với lần chạy khác. Gỡ liên kết cũ ở trang Bộ điều khiển ESP32 trước.');
  if (groups.length < 1 || groups.length > 4 || (queue && groups.length !== 2) || new Set(groups).size !== groups.length || groups.some(group => !Number.isInteger(group) || group < 0 || group >= run.state.group_count)) return blocked('Mỗi cụm đèn cần một nhóm mô phỏng khác nhau và hợp lệ.');
  if (queue && freshWokwiReport(device, now) && !device.reported?.liveCapable)
    return blocked('Cập nhật firmware Wokwi để phát trực tiếp. Giữ nguyên thiết bị và JSON kết nối.');
  if (queue && (device.reported?.activeId || device.commands?.some(c => ['queued','offered','started'].includes(c.status))))
    return blocked('Đợi ESP32 hoàn tất các lệnh trong hàng đợi trước khi phát trực tiếp.');
  if (!freshWokwiReport(device, now)) return { state: 'waiting', message: 'Đang chờ ESP32 báo cáo. Nhấn Start trong Wokwi và gửi cấu hình Serial; ứng dụng sẽ tự liên kết khi thiết bị sẵn sàng.' };
  return { state: 'ready', message: queue
    ? 'ESP32 sẽ hoàn tất chu kỳ mặc định rồi nhận pha đèn trực tiếp. Lệnh thủ công tạm khóa khi liên kết.'
    : 'ESP32 đã trực tuyến. Liên kết để nhận pha đèn của lần chạy này.' };
}
