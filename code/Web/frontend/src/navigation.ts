export type Role = 'admin' | 'user';
export const camerasEnabled = import.meta.env?.VITE_TRAFFIC_CAMERAS_ENABLED === 'true';
export const navigationGroups = [
  { id: 'operations', label: 'Vận hành' },
  { id: 'management', label: 'Quản lý' },
  { id: 'experiments', label: 'Thử nghiệm' },
  { id: 'system', label: 'Hệ thống' },
] as const;

export const destinations = [
  { route: 'overview', id: 'system-overview', label: 'Tổng quan', group: 'operations', description: 'Tóm tắt nhanh số nút giao, trạng thái đèn và thiết bị đang kết nối.', icon: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z' },
  { route: 'monitor', id: 'traffic-dashboard', label: 'Giám sát tín hiệu', group: 'operations', description: 'Xem trực tiếp màu đèn Xanh / Vàng / Đỏ và đếm ngược chuyển pha theo thời gian thực.', icon: 'M4 13h4l3-8 4 14 3-6h2' },
  { route: 'cameras', id: 'camera-observation', label: 'Camera giao thông', group: 'operations', description: 'Chọn tuyến đường và theo dõi hình ảnh từ camera đã cấu hình.', icon: 'M15 8l5-3v14l-5-3M4 7h11v10H4z' },
  { route: 'intersections', id: 'intersection-management', label: 'Nút giao & chu kỳ', group: 'management', description: 'Thêm nút giao mới, điều chỉnh thời gian đèn và xem lịch sử thay đổi.', icon: 'M5 3v18M19 3v18M3 8h18M3 16h18', admin: true },
  { route: 'devices', id: 'device-workspace', label: 'Bộ điều khiển ESP32', group: 'management', description: 'Đăng ký mạch ESP32 / Wokwi, kiểm tra tín hiệu báo cáo và gửi lệnh pha kế tiếp.', icon: 'M7 7h10v10H7zM9 2v5M15 2v5M9 17v5M15 17v5M2 9h5M2 15h5M17 9h5M17 15h5', admin: true },
  { route: 'administration', id: 'admin-workspace', label: 'Tài khoản & truy cập', group: 'management', description: 'Tạo, khóa, mở khóa hoặc xóa tài khoản và xử lý yêu cầu khôi phục mật khẩu.', icon: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-3a6 6 0 0 1 12 0v3M17 8h5M17 13h5M18 18h4', admin: true },
  { route: 'simulation', id: 'traffic-simulation', label: 'Mô phỏng giao thông', group: 'experiments', description: 'Chạy thử kịch bản ngã tư với AI điều khiển đèn và so sánh với chu kỳ cố định.', icon: 'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15' },
  { route: 'ai', id: 'ai-workspace', label: 'Phân tích video', group: 'experiments', description: 'Dùng model YOLO phân loại mật độ giao thông trực tiếp trên video.', icon: 'M5 4h14v16H5zM10 9l5 3-5 3z' },
  { route: 'settings', id: 'settings-workspace', label: 'Cài đặt', group: 'system', description: 'Xem thông tin tài khoản, đổi chế độ sáng/tối và kiểm tra kết nối máy chủ.', icon: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2' },
] as const;

export function allowedDestinations(role: Role) {
  return destinations.filter(destination => (destination.route !== 'cameras' || camerasEnabled) && (!('admin' in destination) || role === 'admin'));
}

export function resolveDestination(role: Role, requested = '', preferred = '') {
  const allowed = allowedDestinations(role);
  // An explicit URL takes precedence. Invalid or forbidden URLs go to the overview.
  return allowed.find(destination => destination.route === (requested || preferred)) || allowed[0];
}
