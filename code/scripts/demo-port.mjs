import { createServer } from 'node:net';

export async function demoPortStatus(port = 3000, timeoutMs = 2000) {
  const free = await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', error => error.code === 'EADDRINUSE' ? resolve(false) : reject(error));
    probe.listen({ port, exclusive: true }, () => probe.close(error => error ? reject(error) : resolve(true)));
  });
  if (free) return 'free';
  try {
    const response = await fetch(`http://localhost:${port}/api/health`, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
    if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
      const health = await response.json();
      if (health?.status === 'ok' && health.components?.database?.status === 'ready' && health.components?.simulation?.engine === 'Traffic_Simulation Native') return 'running';
    }
  } catch { /* The occupied port belongs to another service or an unready app. */ }
  return 'occupied';
}

export async function demoAlreadyRunning({ port = 3000, setup = false } = {}) {
  const status = await demoPortStatus(port);
  if (status === 'occupied') throw new Error(`Port ${port} is already in use, and a healthy Smart Traffic server was not found. Stop the service using that port, then run Start-Demo.ps1 again.`);
  if (status === 'running' && setup) throw new Error(`Smart Traffic is already running at http://localhost:${port}. Stop it in its original terminal before running Start-Demo.ps1 -Setup.`);
  return status === 'running';
}
