const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { asset } = require('./runtime.cjs');
const root = path.resolve(__dirname, '../scenarios/four-way');

// Optional submodule example for two-group policies. Use the original map and
// signal assets directly so a model upload never needs a Traffic Lab archive.
async function twoGroupExample(settings) {
  const stem = 'simulation_4_way_2_lane';
  const directory = path.resolve(__dirname, '../../../submodule/Traffic_Simulation/Map', stem);
  const input = { settings: { ...settings, scale: 0.08, groups: '0,1,0,1' } };
  for (const [kind, suffix] of [['map', '.png'], ['nodes', '.nodes'], ['signals', '.nodes.signals']]) {
    const name = stem + suffix;
    try {
      const data = await fs.readFile(path.join(directory, name), 'base64');
      input[kind] = { name, data };
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }
  return input;
}

// This is a versioned scenario, never an automatically selected training fixture.
async function loadExample(policyManifest = process.env.TRAFFIC_DEMO_POLICY_MANIFEST) {
  const manifest = JSON.parse(await fs.readFile(path.join(root, 'scenario.json'), 'utf8'));
  const input = { settings: manifest.settings };
  for (const [kind, filename] of Object.entries(manifest.files)) {
    const data = await fs.readFile(path.join(root, filename));
    if (createHash('sha256').update(data).digest('hex') !== manifest.sha256[kind])
      throw new Error('Bộ ví dụ đã thay đổi. Khôi phục đúng phiên bản kịch bản.');
    input[kind] = { name: filename, data: data.toString('base64') };
    asset(input[kind], kind, 12 * 1024 * 1024);
  }
  let policyReview = null;
  if (policyManifest) {
    const filename = path.resolve(policyManifest);
    const review = JSON.parse(await fs.readFile(filename, 'utf8'));
    if (review.schema !== 1 || review.scenarioVersion !== manifest.version || review.status !== 'approved' ||
        !['reviewedBy','reviewedAt','trainingSummary','evaluationSummary'].every(key => typeof review[key] === 'string' && review[key].trim()) ||
        !/^[a-f0-9]{64}$/i.test(review.sha256 || '') || typeof review.modelFile !== 'string')
      throw new Error('Cần hồ sơ mô hình đã duyệt cho đúng phiên bản kịch bản.');
    const model = path.resolve(path.dirname(filename), review.modelFile);
    const details = await fs.stat(model);
    if (!details.isFile() || details.size > 100 * 1024 * 1024) throw new Error('Mô hình ví dụ vượt giới hạn 100 MB.');
    const data = await fs.readFile(model);
    if (createHash('sha256').update(data).digest('hex') !== review.sha256.toLowerCase()) throw new Error('Mô hình không khớp hồ sơ đã duyệt.');
    input.policy = { name: path.basename(model), data: data.toString('base64') };
    asset(input.policy, 'policy', 100 * 1024 * 1024);
    policyReview = { reviewedBy: review.reviewedBy, reviewedAt: review.reviewedAt,
      trainingSummary: review.trainingSummary, evaluationSummary: review.evaluationSummary, sha256: review.sha256.toLowerCase() };
  }
  return { scenario: { name: manifest.name, version: manifest.version, sourceRevision: manifest.sourceRevision,
    groups: manifest.groups, policyReview }, input, twoGroupInput: await twoGroupExample(manifest.settings) };
}
module.exports = { loadExample };
