export type Intersection = { id: string; name: string; location: string };
export const wokwiLocalServer = 'http://host.wokwi.internal:3000';

export function localGatewaySelected(network: string, server: string) {
  return network === 'private' && server.trim().replace(/\/$/, '') === wokwiLocalServer;
}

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

export type DeviceCredentials = { deviceId: string; token: string; controllerMode?: string };

// Only re-use the credential for a device on this dashboard. Discard the former
// tunnel's URL, CA and any unrelated fields. Never include the input in errors.
export function savedCredentials(text: string, devices: { id: string; controller_mode?: string }[]): DeviceCredentials {
  let saved;
  try { saved = JSON.parse(text); }
  catch { throw new Error('JSON không hợp lệ. Dán đủ một dòng cấu hình đã lưu.'); }
  const device = devices.find(item => item.id === saved?.deviceId);
  if (!device || typeof saved?.token !== 'string' || !/^[a-f0-9]{64}$/.test(saved.token)) {
    throw new Error('Kiểm tra ID thiết bị và token trong cấu hình đã lưu.');
  }
  return { deviceId: device.id, token: saved.token, controllerMode: device.controller_mode ?? 'queue' };
}

// Check the envelope and storage limit here. The ESP32 verifies TLS against
// the selected trust source when it connects.
export function rootPemForSerial(input: string): string {
  const text = input.trim().replace(/^"([\s\S]*)"$/, '$1').replace(/\\r\\n|\\n|\r\n?/g, '\n').trim();
  const match = /^-----BEGIN CERTIFICATE-----([a-zA-Z0-9+/=\s]+)-----END CERTIFICATE-----$/.exec(text);
  if (!match) return '';
  const body = match[1].replace(/\s/g, '');
  if (!/^M[A-Za-z0-9+/]+={0,2}$/.test(body) || body.length % 4 !== 0 || body.length < 64) return '';
  const pem = ['-----BEGIN CERTIFICATE-----', ...body.match(/.{1,64}/g)!, '-----END CERTIFICATE-----'].join('\n');
  return pem.length < 4000 ? pem : '';
}

export function connectionJson(server: string, data: DeviceCredentials, ca: string) {
  const pem = server.startsWith('https://') && ca.trim() ? rootPemForSerial(ca) : '';
  if (server.startsWith('https://') && ca.trim() && !pem) throw new Error('CA PEM không hợp lệ.');
  return JSON.stringify({
    server, deviceId: data.deviceId, token: data.token, mode: data.controllerMode || 'queue',
    ...(pem ? { ca: pem } : {}),
  });
}

export function connectionIssue(address: string, ca: string, publicGateway: boolean, tunnel?: PublicTunnel, useBundle = tunnel?.useDeviceCa) {
  let url: URL;
  try { url = new URL(address); }
  catch { return { field: 'server', message: 'Nhập địa chỉ máy chủ hoặc chạy Start-Demo-Ngrok.ps1 hay Start-Demo-Cloudflare.ps1 rồi chờ địa chỉ HTTPS.' }; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    return { field: 'server', message: 'Chỉ nhập địa chỉ gốc HTTP/HTTPS, không thêm đường dẫn hoặc tham số.' };
  }
  if (publicGateway && (['localhost', '[::1]', 'host.wokwi.internal'].includes(url.hostname) || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname))) {
    return { field: 'server', message: 'Public Gateway cần địa chỉ công khai. Dùng địa chỉ ngrok hoặc Cloudflare, hoặc chọn Private Gateway.' };
  }
  const deviceCa = publicGateway && useBundle && url.origin === tunnel?.server;
  if (url.protocol === 'https:' && ca.trim() && !rootPemForSerial(ca)) {
    return { field: 'ca', message: 'Cần một CA gốc PEM đầy đủ dưới 4.000 byte. Với đường hầm đang chạy, bạn có thể chọn JSON ngắn.' };
  }
  if (url.protocol === 'https:' && !ca.trim() && !deviceCa) {
    return { field: 'ca', message: 'Chưa có CA cho HTTPS. Chờ máy chủ tải chứng chỉ hoặc nhập CA gốc, rồi thử lại.' };
  }
}
