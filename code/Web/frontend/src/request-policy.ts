// Include Python's cold start as well as the model operation itself.
export function requestTimeout(path: string) {
  if (path.startsWith('/api/simulation/')) return /\/(create|clone|configuration|example|example-check)$/.test(path) ? 180000 : 65000;
  if (path === '/api/demo/model' || path === '/api/demo/model-server') return 315000;
  if (path === '/api/demo/health') return 135000;
  if (path === '/api/demo/classify') return 35000;
  return 10000;
}
