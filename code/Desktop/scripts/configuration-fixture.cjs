// Independent writer for Traffic Lab's public .traffic archive format.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { crc32 } = require('node:zlib');
function configurationFixture(root, invalidNetwork = false) {
  const directory = join(root, 'Simulation/scenarios/four-way');
  const png = readFileSync(join(directory, 'map.png'));
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  const network = readFileSync(join(directory, 'network.nodes'), 'utf8').split(/\r?\n/);
  const header = network[0].split(/\s+/);
  if (header[1] !== '11') throw new Error('Review configuration fixture conversion for the new network format.');
  header[1] = '12'; network[0] = header.join(' ');
  for (let index = 1; index <= Number(header[2]); index++) {
    const node = network[index].trim().split(/\s+/);
    // Version 12 records whether arrivals are removed at destination nodes.
    network[index] += node[7] === '1' ? ' 1' : ' 0';
  }
  const values = { seed_: '123', maximumVehicles_: '150', 'trainingEpisodes_.duration': '120', 'regions.count': '8', 'policy.enabled': '0' };
  [2,3,2,3,0,1,0,1].forEach((group, index) => { values[`region.${index}.id`] = String(index + 1); values[`region.${index}.group`] = String(group); });
  const entries = {
    map: Buffer.from(`${width} ${height} 1\n1 ${width * height}\n`),
    nodes: invalidNetwork ? Buffer.from('TRAFFIC_NODES 7 1 0\nincomplete\n') : Buffer.from(network.join('\n')),
    signals: readFileSync(join(directory, 'network.signals')),
    settings: Buffer.from(Object.entries(values).map(([key, value]) => `${key} "${value}"\n`).join('')),
  };
  const number = value => { const bytes = Buffer.alloc(8); bytes.writeBigUInt64LE(BigInt(value)); return bytes; };
  const parts = [Buffer.from('TRAFFIC_SETUP\r\n'), number(1), number(Object.keys(entries).length)];
  for (const [key, bytes] of Object.entries(entries)) { const name = Buffer.from(key); parts.push(number(name.length), number(bytes.length), number(crc32(bytes)), name, bytes); }
  return Buffer.concat(parts);
}
// Test data only: materialize a separate known model export for the model-picker
// test. The product's .traffic importer never reads or selects these entries.
function separateModelFixture(configuration) {
  const bytes = readFileSync(configuration); let offset = 15;
  const number = () => { const result = Number(bytes.readBigUInt64LE(offset)); offset += 8; return result; };
  if (bytes.subarray(0,15).toString() !== 'TRAFFIC_SETUP\r\n' || number() !== 1) throw new Error('Invalid test archive');
  const count = number(), entries = {};
  for (let index = 0; index < count; index++) {
    const keyLength = number(), size = number(); number();
    const key = bytes.subarray(offset, offset + keyLength).toString(); offset += keyLength;
    entries[key] = bytes.subarray(offset, offset + size); offset += size;
  }
  if (!entries.model || !entries['model.sidecar']) throw new Error('Separate model test fixtures are missing');
  return { model: entries.model, metadata: entries['model.sidecar'] };
}
module.exports = { configurationFixture, separateModelFixture };
