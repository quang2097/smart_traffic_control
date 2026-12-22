// Interoperates with Traffic_Simulation's ConfigurationBundle version 1.
// Entries are data only: saved interpreter, model and output paths are never used.
export const maximumConfigurationBytes = 128 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });
const magic = new TextEncoder().encode('TRAFFIC_SETUP\r\n');
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value >>> 0;
});
export function configurationChecksum(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (~crc) >>> 0;
}
function fail(message: string): never { throw new Error(message); }
function archive(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  if (bytes.length > maximumConfigurationBytes) fail('Tệp cấu hình tối đa 128 MB.');
  if (!magic.every((byte, index) => bytes[index] === byte)) fail('Tệp không phải cấu hình .traffic của Traffic Lab.');
  let offset = magic.length;
  const number = () => {
    if (offset + 8 > bytes.length) return fail('Tệp cấu hình bị thiếu dữ liệu.');
    const value = view.getBigUint64(offset, true); offset += 8;
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) return fail('Kích thước mục cấu hình không hợp lệ.');
    return Number(value);
  };
  if (number() !== 1) fail('Phiên bản cấu hình .traffic chưa được hỗ trợ.');
  const count = number();
  if (count < 1 || count > 32) fail('Số mục trong cấu hình không hợp lệ.');
  const entries = new Map<string, Uint8Array>();
  for (let index = 0; index < count; index++) {
    const keyLength = number(), length = number(), checksum = number();
    if (keyLength < 1 || keyLength > 64 || keyLength > bytes.length - offset || length > bytes.length - offset - keyLength) fail('Tệp cấu hình bị cắt hoặc có kích thước không hợp lệ.');
    const key = utf8.decode(bytes.subarray(offset, offset + keyLength)); offset += keyLength;
    if (!/^[a-zA-Z0-9._-]+$/.test(key) || entries.has(key)) fail('Tên mục cấu hình bị trùng hoặc không hợp lệ.');
    const data = bytes.subarray(offset, offset + length); offset += length;
    if (configurationChecksum(data) !== checksum) fail('Tệp cấu hình bị hỏng (checksum không khớp).');
    entries.set(key, data);
  }
  if (offset !== bytes.length) fail('Tệp cấu hình có dữ liệu thừa.');
  for (const key of ['map', 'nodes', 'signals', 'settings']) if (!entries.has(key)) fail(`Cấu hình thiếu mục ${key}.`);
  return entries;
}
function textSettings(bytes: Uint8Array) {
  if (bytes.length > 16 * 1024 * 1024) fail('Mục thông số cấu hình quá lớn.');
  const source = utf8.decode(bytes), values = new Map<string, string>();
  // std::quoted escapes the following character literally, including backslashes.
  const pattern = /\s*([^\s]{1,128})\s+"((?:\\[\s\S]|[^"\\])*)"/y;
  let offset = 0;
  while (offset < source.length) {
    pattern.lastIndex = offset;
    const match = pattern.exec(source);
    if (!match && /^\s*$/.test(source.slice(offset))) break;
    if (!match || match[2].length > 16384 || values.has(match[1]) || values.size >= 100000) fail('Thông số cấu hình không hợp lệ hoặc bị trùng.');
    const value = match[2].replace(/\\([\s\S])/g, '$1');
    if (value.length > 8192) fail('Giá trị cấu hình quá dài.');
    values.set(match[1], value); offset = pattern.lastIndex;
  }
  return values;
}
function mapPixels(bytes: Uint8Array) {
  const tokens = utf8.decode(bytes).matchAll(/\S+/g);
  const number = () => {
    const token = tokens.next().value?.[0];
    if (!token || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(token) || !Number.isFinite(Number(token))) return fail('Bản đồ nhúng không hợp lệ.');
    return Number(token);
  };
  const width = number(), height = number(), scale = number();
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 4096 || height > 4096 || width * height > 16000000 || scale < .01 || scale > 100) fail('Bản đồ cần tối đa 4096 × 4096 và 16 triệu pixel; tỷ lệ 0,01–100 m/pixel.');
  const palette = [[0,0,0], [255,0,0], [255,255,0], [0,255,0], [0,0,255], [255,0,255]];
  const pixels = new Uint8ClampedArray(width * height * 4);
  let position = 0;
  while (position < width * height) {
    const tile = number(), count = number();
    if (!Number.isInteger(tile) || tile < 0 || tile > 5 || !Number.isInteger(count) || count < 1 || count > width * height - position) fail('Các vùng pixel trong bản đồ không hợp lệ.');
    const color = palette[tile];
    for (let end = position + count; position < end; position++) {
      const at = position * 4; pixels[at] = color[0]; pixels[at+1] = color[1]; pixels[at+2] = color[2]; pixels[at+3] = 255;
    }
  }
  if (!tokens.next().done) fail('Bản đồ nhúng có dữ liệu thừa.');
  return { width, height, scale, pixels };
}
function signalIds(bytes: Uint8Array) {
  const lines = utf8.decode(bytes).trim().split(/\r?\n/).filter(line => line.trim());
  const header = lines[0]?.match(/^TRAFFIC_SIGNALS\s+(\d+)\s+(\d+)\s*$/);
  if (!header || +header[1] < 1 || +header[1] > 9 || +header[2] > 1024) return fail('Tệp tín hiệu trong cấu hình không hợp lệ hoặc vượt 1024 đèn.');
  const ids: string[] = [];
  let cursor = 1;
  for (let index = 0; index < +header[2]; index++) {
    const fields = lines[cursor++]?.trim().split(/\s+/) || [];
    if (fields.length < 15 || !/^\d{1,20}$/.test(fields[0])) fail('Danh sách đèn trong cấu hình bị thiếu.');
    ids.push(BigInt(fields[0]).toString());
    const detectors = +header[1] >= 3 ? Number(fields[17]) : 0;
    if (!Number.isInteger(detectors) || detectors < 0 || detectors > 10000) fail('Bộ phát hiện tín hiệu không hợp lệ.');
    cursor += detectors;
  }
  if (cursor !== lines.length || new Set(ids).size !== ids.length) fail('Danh sách đèn bị trùng hoặc bị thiếu dữ liệu.');
  return ids.sort((left, right) => BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0);
}
export function readTrafficConfiguration(buffer: ArrayBuffer, includePolicy = true) {
  const entries = archive(buffer), values = textSettings(entries.get('settings')!);
  const map = mapPixels(entries.get('map')!);
  const nodes = entries.get('nodes')!, signals = entries.get('signals')!;
  if (nodes.length > 2 * 1024 * 1024 || signals.length > 1024 * 1024) fail('Mạng nút tối đa 2 MB; tín hiệu tối đa 1 MB.');
  const network = utf8.decode(nodes).match(/^TRAFFIC_NODES\s+\d+\s+(\d+)\s+(\d+)/);
  if (!network || +network[1] > 20000 || +network[2] > 50000) fail('Mạng đường vượt giới hạn 20.000 nút / 50.000 liên kết hoặc không hợp lệ.');
  const ids = signalIds(signals);
  const number = (key: string, low: number, high: number, fallback?: number) => {
    const value = values.get(key);
    if (value === undefined) return fallback;
    const result = Number(value);
    if (!value.trim() || !Number.isFinite(result) || result < low || result > high) return fail(`Thông số ${key} vượt giới hạn hỗ trợ (${low}–${high}).`);
    return result;
  };
  const settings: Record<string, unknown> = { scale: map.scale };
  const flag = (key: string) => {
    const value = number(key, 0, 1, 0);
    if (value !== 0 && value !== 1) fail(`Thông số ${key} phải là 0 hoặc 1.`);
    return value === 1;
  };
  const supported = [
    ['seed_', 'seed', 0, 4294967295], ['maximumVehicles_', 'maxVehicles', 1, 1000],
    ['trainingEpisodes_.duration', 'duration', 10, 7200], ['queueConfig_.horizon', 'cameraRange', 1, 2000],
    ['queueConfig_.shortLimit', 'shortLimit', 0, 2000], ['queueConfig_.moderateLimit', 'moderateLimit', 1, 2000],
    ['demandConfig_.minimum', 'minRate', .001, 10], ['demandConfig_.maximum', 'maxRate', .001, 10],
    ['trainingTr_', 'tr', .1, 120], ['trainingYellow_', 'yellow', .1, 30], ['trainingTg_', 'tg', 0, 120],
    ['trainingMinGreen_', 'minGreen', 0, 120], ['trainingDecisionInterval_', 'decisionInterval', .1, 60],
    ['trainingSwitchPenalty_', 'switchPenalty', 0, 100], ['stuckVehicleSettings_.junctionTimeoutSeconds', 'openJunctionTimeout', 1, 3600],
  ] as const;
  for (const [key, target, low, high] of supported) { const value = number(key, low, high); if (value !== undefined) settings[target] = value; }
  if (values.has('stuckVehicleSettings_.junctionEnabled')) settings.removeStoppedOpenJunctions = flag('stuckVehicleSettings_.junctionEnabled');
  if (values.has('trainingMaxRedEnabled_')) settings.maxRed = flag('trainingMaxRedEnabled_') ? number('trainingMaxRed_', 5, 3600, 60) : 0;
  if (values.has('trainingGroupOrder_')) settings.groupOrder = flag('trainingGroupOrder_') ? 'fixed' : 'free';
  const regions = number('regions.count', 0, 1024);
  if (regions !== undefined) {
    if (!Number.isInteger(regions) || regions !== ids.length) fail('Số nhóm camera không khớp số đèn trong cấu hình.');
    const groups = new Map<string, number>();
    for (let index = 0; index < regions; index++) {
      const id = values.get(`region.${index}.id`) || '';
      if (!/^\d{1,20}$/.test(id)) fail('Mã đèn trong nhóm không hợp lệ.');
      const key = BigInt(id).toString(), group = number(`region.${index}.group`, 0, 63);
      if (group === undefined || !Number.isInteger(group) || groups.has(key) || !ids.includes(key)) fail('Ghép nhóm tín hiệu bị trùng hoặc không hợp lệ.');
      groups.set(key, group);
    }
    settings.groups = ids.map(id => groups.get(id)!).join(',');
  }
  let policy: { name: string; bytes: Uint8Array } | undefined, metadata: { name: string; bytes: Uint8Array } | undefined;
  const requestedPolicy = flag('policy.enabled');
  if (includePolicy && requestedPolicy) {
    if (!entries.has('model')) fail('Cấu hình chỉ tham chiếu mô hình ở máy gốc. Xuất lại với Include policy weights hoặc bỏ chọn Nạp kèm mô hình.');
    const name = values.get('model.filename') || '';
    if (!name || name.length > 240 || /[\\/:\x00-\x1f]/.test(name) || !/\.(pt|pth|onnx)$/i.test(name)) fail('Tên mô hình đóng gói không hợp lệ.');
    if (!entries.get('model')!.length || entries.get('model')!.length > 100 * 1024 * 1024) fail('Mô hình cần có dữ liệu và tối đa 100 MB.');
    if (entries.get('model.data')?.length) fail('Mô hình ONNX dùng dữ liệu ngoài chưa được hỗ trợ. Bỏ chọn Nạp kèm mô hình để nạp bố cục.');
    policy = { name, bytes: entries.get('model')! };
    const info = entries.get('model.sidecar') || entries.get('model.metadata');
    if (info) { if (info.length > 70000) fail('Metadata mô hình vượt 70 KB.'); metadata = { name: 'model_meta.json', bytes: info }; }
  }
  return { map, nodes, signals, settings, policy, metadata, requestedPolicy, summary: { nodes: +network[1], roads: +network[2], lights: ids.length, groups: typeof settings.groups === 'string' ? new Set(settings.groups.split(',').filter(Boolean)).size : undefined } };
}
