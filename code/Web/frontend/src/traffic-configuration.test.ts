import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';
import { readTrafficConfiguration } from './traffic-configuration.ts';

function bundle(entries: [string, string | Uint8Array][], version = 1) {
  const number = (value: number) => { const bytes = Buffer.alloc(8); bytes.writeBigUInt64LE(BigInt(value)); return bytes; };
  const parts = [Buffer.from('TRAFFIC_SETUP\r\n'), number(version), number(entries.length)];
  for (const [key, value] of entries) {
    const data = Buffer.from(value), name = Buffer.from(key);
    parts.push(number(name.length), number(data.length), number(crc32(data)), name, data);
  }
  const result = Buffer.concat(parts);
  return result.buffer.slice(result.byteOffset, result.byteOffset + result.byteLength) as ArrayBuffer;
}
const light = (id: number, detectors = 0) => [id, 0, 0, 1, 1, 30, 3, 30, 0, 1, 0, 0, 0, 0, 0, 30, 50, detectors].join(' ');
const entries: [string, string | Uint8Array][] = [
  ['map', '3 2 0.5\n0 1\n1 1\n2 1\n3 1\n4 1\n5 1\n'],
  ['nodes', 'TRAFFIC_NODES 7 2 1\nnetwork data preserved\n'],
  ['signals', `TRAFFIC_SIGNALS 3 2\n${light(20, 1)}\n900 0 0 1 1\n${light(3)}\n`],
  ['settings', 'seed_ "17"\nmaximumVehicles_ "50"\nregions.count "2"\nregion.0.id "20"\nregion.0.group "0"\nregion.1.id "3"\nregion.1.group "1"\nresultNotes_ "Đường phố\\\\map\\\"\\\"\nsecond line"\n'],
];
const changed = (key: string, value: string) => entries.map(([name, data]) => [name, name === key ? value : data] as [string, string | Uint8Array]);

test('Traffic Lab binary archive restores road masks, raw network, signal IDs and sorted group mappings', () => {
  const result = readTrafficConfiguration(bundle(entries));
  assert.deepEqual(result.summary, { nodes: 2, roads: 1, lights: 2, groups: 2 });
  assert.equal(result.settings.seed, 17); assert.equal(result.settings.scale, .5);
  assert.equal(result.settings.groups, '1,0');
  assert.deepEqual([...result.map.pixels], [0,0,0,255, 255,0,0,255, 255,255,0,255, 0,255,0,255, 0,0,255,255, 255,0,255,255]);
  assert.equal(new TextDecoder().decode(result.nodes), entries[1][1]);
});
test('corrupt, truncated, duplicate and unsupported archives are rejected before scene changes', () => {
  const bytes = new Uint8Array(bundle(entries)); bytes[bytes.length - 1] ^= 1;
  assert.throws(() => readTrafficConfiguration(bytes.buffer), /checksum/);
  assert.throws(() => readTrafficConfiguration(bundle(entries).slice(0, -1)));
  assert.throws(() => readTrafficConfiguration(bundle(entries, 2)), /Phiên bản/);
  assert.throws(() => readTrafficConfiguration(bundle([...entries, ['map', 'duplicate']])));
  assert.throws(() => readTrafficConfiguration(bundle(entries.filter(([key]) => key !== 'nodes'))), /thiếu/);
});
test('a road layout without signal regions reports zero groups', () => {
  const roadOnly = entries.map(([key, value]) => [key, key === 'signals' ? 'TRAFFIC_SIGNALS 9 0\n' : key === 'settings' ? 'regions.count "0"\n' : value] as [string, string | Uint8Array]);
  assert.equal(readTrafficConfiguration(bundle(roadOnly)).summary.groups, 0);
});
test('invalid map runs and camera/light bindings are rejected', () => {
  for (const map of ['4097 1 1\n1 4097\n', '3 2 1\n1 7\n', '3 2 1\n9 6\n', '3 2 1\n1 6\nextra']) assert.throws(() => readTrafficConfiguration(bundle(changed('map', map))));
  const settings = String(entries[3][1]);
  assert.throws(() => readTrafficConfiguration(bundle(changed('settings', settings.replace('region.1.id "3"', 'region.1.id "99"')))));
  assert.throws(() => readTrafficConfiguration(bundle(changed('settings', settings + 'seed_ "99"\n'))));
});
test('model paths, enabled flags and bundled weights never load AI through a scenario import', () => {
  const settings = String(entries[3][1]) + 'policy.enabled "1"\npolicy.loaded "1"\nmodel.filename "traffic_policy.pt"\npolicyPath_ "C:\\\\private\\\\model.pt"\n';
  const modelEntries = changed('settings', settings);
  assert.doesNotThrow(() => readTrafficConfiguration(bundle(modelEntries)));
  const complete = [...modelEntries, ['model', new Uint8Array([0, 1, 2, 255])], ['model.sidecar', '{}']] as [string, string | Uint8Array][];
  const result = readTrafficConfiguration(bundle(complete));
  assert.equal('policy' in result, false); assert.equal('metadata' in result, false);
  const unsafe = complete.map(([key, value]) => [key, key === 'settings' ? settings.replace('traffic_policy.pt', '../escape.pt') : value] as [string, string | Uint8Array]);
  assert.doesNotThrow(() => readTrafficConfiguration(bundle(unsafe)));
});

test('scenario imports ignore optional model data and metadata', () => {
  const settings = String(entries[3][1]) + 'policy.enabled "0"\nmodel.filename "traffic_policy.onnx"\n';
  const complete = [...changed('settings', settings), ['model', new Uint8Array([1, 2, 3])], ['model.data', new Uint8Array([4])], ['model.sidecar', 'not executable metadata']] as [string, string | Uint8Array][];
  const saved = readTrafficConfiguration(bundle(complete));
  assert.deepEqual(saved.summary, { nodes: 2, roads: 1, lights: 2, groups: 2 });
  assert.equal('policy' in saved, false);
});
