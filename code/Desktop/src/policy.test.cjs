const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { validateRequest, assetPath, validateCameraMediaPath } = require('./policy.cjs');

test('account management exposes only the explicit admin operations', () => {
  const base = 'http://localhost:3000';
  assert.ok(validateRequest(base, '/api/auth/users'));
  for (const action of ['lock', 'unlock', 'delete']) {
    assert.ok(validateRequest(base, `/api/auth/users/abcd-1234/${action}`, {}));
  }
  assert.throws(() => validateRequest(base, '/api/auth/users/abcd-1234/promote', {}));
  assert.throws(() => validateRequest(base, '/api/auth/users/../../delete', {}));
});

test('simulation configuration selection uses a read-only list and a bounded ID request', () => {
  const base = 'http://localhost:3000';
  const list = '/api/simulation/configurations', load = '/api/simulation/configuration';
  assert.equal(validateRequest(base, list).payload, undefined);
  assert.throws(() => validateRequest(base, list, {}));
  assert.ok(validateRequest(base, load, { id: 'a'.repeat(24) }));
  assert.throws(() => validateRequest(base, load));
  assert.throws(() => validateRequest(base, load, { id: 'a'.repeat(1024) }));
  assert.throws(() => validateRequest(base, list + '/custom.traffic'));
});

test('prepared example and maintained firmware files use explicit read-only bridge routes', () => {
  const base = 'http://localhost:3000';
  for (const route of ['/api/simulation/example', ...['sketch.ino','StrictController.h','MirrorController.h','diagram.json','libraries.txt'].map(name => '/api/embedded/template/' + name)]) {
    assert.equal(validateRequest(base, route).payload, undefined);
    assert.throws(() => validateRequest(base, route, {}));
  }
  assert.ok(validateRequest(base, '/api/simulation/example-check', {}));
  assert.throws(() => validateRequest(base, '/api/embedded/template/.env'));
});
test('native bridge confines calls to known API endpoints and root backend addresses', () => {
  assert.equal(validateRequest('http://localhost:3000', '/api/auth/login', { email: 'operator@example.com' }).url, 'http://localhost:3000/api/auth/login');
  assert.equal(validateRequest('https://traffic.example.com', '/api/traffic/intersections/abcd-1234/history').payload, undefined);
  for (const base of ['file:///C:/private', 'http://user:pass@localhost', 'https://example.com/api', 'https://example.com/?next=other']) assert.throws(() => validateRequest(base, '/api/health'));
  for (const route of ['//evil.example/api/health', '/api/auth/login?redirect=other', '/api/../private', '/private']) assert.throws(() => validateRequest('http://localhost:3000', route));
  assert.throws(() => validateRequest('http://localhost:3000', '/api/auth/login', { data: 'x'.repeat(9000) }));
});

test('ESP32 management paths preserve the native request allowlist and read-only history',()=>{
  const base='http://localhost:3000';
  for(const operation of ['enabled','cancel-queued']) {
    assert.ok(validateRequest(base,`/api/embedded/devices/abcd-1234/${operation}`,{}));
    assert.throws(()=>validateRequest(base,`/api/embedded/devices/abcd-1234/${operation}`));
  }
  assert.ok(validateRequest(base,'/api/embedded/devices/abcd-1234/history'));
  assert.throws(()=>validateRequest(base,'/api/embedded/devices/abcd-1234/history',{}));
  assert.throws(()=>validateRequest(base,'/api/embedded/devices/abcd-1234/delete',{}));
  const deletion = '/api/embedded/devices/abcd-1234/delete';
  assert.throws(()=>validateRequest(base, deletion));
  assert.throws(()=>validateRequest(base, deletion, {deviceId:'abcd-4321'}));
  assert.ok(validateRequest(base, deletion, {deviceId:'abcd-1234'}));
  assert.throws(()=>validateRequest(base, '/api/embedded/devices/abcd-1234/delete-all', {deviceId:'abcd-1234'}));
});

test('junction removal is an explicit request without widening the native API allowlist', () => {
  const base = 'http://localhost:3000', route = '/api/traffic/intersections/abcd-1234/delete';
  assert.equal(validateRequest(base, route, { version: 1 }).payload, '{"version":1}');
  assert.throws(() => validateRequest(base, route));
  assert.throws(() => validateRequest(base, '/api/traffic/intersections/delete-all', {}));
});
test('packaged asset handler rejects encoded traversal', () => {
  const root = path.resolve('ui');
  assert.equal(assetPath(root, '/assets/app.js'), path.join(root, 'assets', 'app.js'));
  assert.throws(() => assetPath(root, '/%2e%2e/private'));
  assert.throws(() => assetPath(root, '/%2e%2e%5cprivate'));
});

test('fleet routes allow bounded admin snapshots and explicit server simulation operations',()=>{
  const base='http://localhost:3000';
  assert.ok(validateRequest(base,'/api/embedded/systems',{name:'Demo',location:'Lab',controllerMode:'simulation_mirror'}));
  for(const operation of ['link','frame','unlink'])assert.ok(validateRequest(base,`/api/embedded/devices/abcd-1234/${operation}`,{}));
  for(const operation of ['list','inspect','clone','play','pause','map'])assert.equal(validateRequest(base,'/api/simulation/'+operation,{}).timeout,180000);
  assert.throws(()=>validateRequest(base,'/api/simulation/list'));
  assert.throws(()=>validateRequest(base,'/api/simulation/private',{}));
  assert.throws(()=>validateRequest(base,'/api/embedded/mirror/exchange',{}),'Device bearer exchange is not a browser admin route');
  assert.throws(()=>validateRequest(base,'/api/embedded/devices/abcd-1234/frame',{data:'x'.repeat(9000)}));
  assert.equal(validateRequest(base,'/api/simulation/create',{data:'x'.repeat(9000)}).timeout,180000);
});
test('camera metadata and media are read-only, bounded routes without URL injection', () => {
  assert.equal(validateRequest('http://localhost:3000', '/api/cameras/roads').url, 'http://localhost:3000/api/cameras/roads');
  assert.ok(validateRequest('https://example.com', '/api/cameras/roads/kim-ma/cameras'));
  assert.throws(() => validateRequest('http://localhost:3000', '/api/cameras/roads', {}));
  assert.equal(validateCameraMediaPath('/api/cameras/camera-one/stream'), '/api/cameras/camera-one/stream');
  for (const route of ['/api/cameras/camera-one/snapshot?url=http://evil.test', '/api/cameras/../private/snapshot', 'https://evil.test/api/cameras/cam/snapshot', '/api/cameras/roads']) assert.throws(() => validateCameraMediaPath(route));
});


test('AI routes have bounded uploads and dedicated timeouts without widening other routes', () => {
  const base = 'http://localhost:3000';
  assert.equal(validateRequest(base, '/api/demo/model', {data:'x'.repeat(9000)}).timeout, 315000);
  assert.equal(validateRequest(base, '/api/demo/classify', {frame:'x'.repeat(9000)}).timeout, 35000);
  assert.equal(validateRequest(base, '/api/demo/health').timeout, 135000);
  assert.equal(validateRequest(base, '/api/auth/login', {}).timeout, 10000);
  assert.throws(() => validateRequest(base, '/api/demo/classify', {frame:'x'.repeat(6*1024*1024)}));
  assert.throws(() => validateRequest(base, '/api/demo/release', {modelId:'x'.repeat(1024)}));
  assert.throws(() => validateRequest(base, '/api/demo/health', {}));
  assert.throws(() => validateRequest(base, '/api/demo/model'));
  assert.throws(() => validateRequest(base, '/api/demo/anything', {}));
  assert.throws(() => validateRequest(base, '/api/demo/model?url=http://evil.test', {}));
  assert.throws(() => validateRequest(base, '/api/auth/login', {data:'x'.repeat(9000)}));
});


test('server library paths are explicit and model selection accepts only a small body', () => {
  const base='http://localhost:3000';
  assert.equal(validateRequest(base,'/api/demo/catalog').payload,undefined);
  assert.equal(validateRequest(base,'/api/demo/model-server',{id:'a'.repeat(24)}).timeout,315000);
  assert.throws(()=>validateRequest(base,'/api/demo/catalog',{}));
  assert.throws(()=>validateRequest(base,'/api/demo/model-server',{id:'a'.repeat(2000)}));
  assert.throws(()=>validateRequest(base,'/api/demo/models/private.pt',{}));
});
