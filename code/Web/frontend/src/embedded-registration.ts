export type Intersection = { id: string; name: string; location: string };

export function enrollmentChoices(
  intersections: Intersection[],
  devices: { name: string; intersection_id: string }[],
) {
  const assigned = new Map(devices.map(device => [device.intersection_id, device.name]));
  return intersections.map(({ id, name, location }) => {
    const existing = assigned.get(id);
    const label = location ? `${name} · ${location}` : name;
    return { id, label: existing ? `${label} (đã có ESP32: ${existing})` : label, taken: assigned.has(id) };
  }).sort((a, b) => Number(a.taken) - Number(b.taken));
}

export type PublicTunnel = { server: string; ca?: string; useDeviceCa?: boolean; provider?: 'ngrok' };

export function connectionIssue(address: string, ca: string, publicGateway: boolean, tunnel?: PublicTunnel) {
  let url: URL;
  try { url = new URL(address); }
  catch { return { field: 'server', message: 'Nhập địa chỉ máy chủ hoặc chạy Start-Demo-Ngrok.ps1 hay Start-Demo-Cloudflare.ps1 rồi chờ địa chỉ HTTPS.' }; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    return { field: 'server', message: 'Chỉ nhập địa chỉ gốc HTTP/HTTPS, không thêm đường dẫn hoặc tham số.' };
  }
  if (publicGateway && (['localhost', '[::1]', 'host.wokwi.internal'].includes(url.hostname) || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname))) {
    return { field: 'server', message: 'Public Gateway cần địa chỉ công khai. Dùng địa chỉ ngrok hoặc Cloudflare, hoặc chọn Private Gateway.' };
  }
  const deviceCa = publicGateway && tunnel?.useDeviceCa && url.origin === tunnel.server;
  if (url.protocol === 'https:' && !ca.trim() && !deviceCa) {
    return { field: 'ca', message: 'Chưa có CA cho HTTPS. Chờ máy chủ tải chứng chỉ hoặc nhập CA gốc, rồi thử lại.' };
  }
}
