const { resolve, relative, isAbsolute } = require('node:path');
function validateRequest(base, path, body) {
  const url = new URL(base);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Invalid backend origin');
  if (typeof path !== 'string' || !/^\/api\/(?:health|simulation\/(?:health|create|advance|reset|release|export|heartbeat|release-client|list|inspect|clone|play|pause|map|configurations|configuration|example|example-check)|embedded\/(?:template\/(?:sketch\.ino|StrictController\.h|MirrorController\.h|diagram\.json|libraries\.txt)|systems|devices(?:\/[a-f0-9-]+\/(?:queue|credential|enabled|cancel-queued|history|link|frame|unlink|delete))?)|demo\/(?:health|catalog|model-server|model|classify|release)|auth\/(?:login|me|logout|users(?:\/[a-f0-9-]+\/(?:lock|unlock|delete))?|forgot-password|verify-otp|verify-reset|reset-password|change-password|recovery-requests(?:\/[a-f0-9-]+\/review)?)|cameras\/roads(?:\/[a-z0-9-]{1,80}\/cameras)?|traffic\/intersections(?:\/[a-f0-9-]+\/(?:configure|history|delete))?)$/.test(path)) throw new Error('Invalid API path');
  const readOnlySimulation = path === '/api/simulation/example' || path === '/api/simulation/configurations';
  if (path.startsWith('/api/simulation/') && !readOnlySimulation && body === undefined) throw new Error('Simulation request body required');
  if ((readOnlySimulation || path.startsWith('/api/embedded/template/')) && body !== undefined) throw new Error('Demo assets are read-only');
  if (/^\/api\/embedded\/devices\/.+\/history$/.test(path) && body !== undefined) throw new Error('Device history is read-only');
  if (/^\/api\/embedded\/devices\/.+\/(enabled|cancel-queued)$/.test(path) && body === undefined) throw new Error('Device management requires a body');
  const deviceDeletion = path.match(/^\/api\/embedded\/devices\/([a-f0-9-]+)\/delete$/);
  if (deviceDeletion && body?.deviceId !== deviceDeletion[1]) throw new Error('Device deletion requires the matching device ID');
  if (/^\/api\/traffic\/intersections\/[^/]+\/delete$/.test(path) && body === undefined) throw new Error('Junction deletion requires a body');
  if (path.startsWith('/api/cameras/') && body !== undefined) throw new Error('Camera endpoints are read-only');
  if (['/api/demo/health', '/api/demo/catalog'].includes(path) && body !== undefined) throw new Error('AI health is read-only');
  if (path.startsWith('/api/demo/') && !['/api/demo/health', '/api/demo/catalog'].includes(path) && body === undefined) throw new Error('AI request body required');
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const limit = path === '/api/simulation/create' ? 180 * 1024 * 1024 : path === '/api/demo/model' ? 135 * 1024 * 1024 : path === '/api/demo/classify' ? 6 * 1024 * 1024 : ['/api/demo/release', '/api/demo/model-server', '/api/simulation/configuration'].includes(path) ? 1024 : 8192;
  if (payload && Buffer.byteLength(payload) > limit) throw new Error('Request too large');
  const timeout = path.startsWith('/api/simulation/') ? 180000 : ['/api/demo/model', '/api/demo/model-server'].includes(path) ? 315000 : path === '/api/demo/classify' ? 35000 : path === '/api/demo/health' ? 135000 : 10000;
  return { url: url.origin + path, payload, timeout };
}
function assetPath(root, pathname) {
  const decoded = decodeURIComponent(pathname);
  const target = resolve(root, '.' + decoded);
  const rel = relative(root, target);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('Invalid asset path');
  return target;
}
function validateCameraMediaPath(path) {
  if (typeof path !== 'string' || !/^\/api\/cameras\/[a-z0-9][a-z0-9-]{0,79}\/(snapshot|stream)$/.test(path)) throw new Error('Invalid camera media path');
  return path;
}
module.exports = { validateRequest, assetPath, validateCameraMediaPath };
