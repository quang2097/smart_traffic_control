import { app } from './app.js';
import { stopSimulationRuntime } from './simulation.js';
import { pool } from './db.js';
import { createTemporaryAdmin, promptTemporaryAdmin, pruneTemporaryAdmins } from './temporary-admin.js';
import type { Server } from 'node:http';
import { ensureStartupAdmin, startupAdminProblem } from './startup-admin.js';
import { startQuickTunnel } from './quick-tunnel.js';
import { ngrokOrigin, startNgrokTunnel } from './ngrok.js';

let server: Server | undefined;
const ngrok = process.argv.indexOf('--ngrok');
const useTunnel = process.argv.includes('--cloudflare') || ngrok !== -1;
let stopTunnel: (() => void) | undefined;
let temporary: Awaited<ReturnType<typeof createTemporaryAdmin>> | undefined;
let creating: Promise<Awaited<ReturnType<typeof createTemporaryAdmin>>> | undefined;
let stopping = false;
async function shutdown(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  try {
    stopTunnel?.();
    if (server?.listening) await new Promise<void>(resolve => {
      server!.close(() => resolve());
      server!.closeIdleConnections();
      const timeout = setTimeout(() => server!.closeAllConnections(), 10000);
      timeout.unref();
    });
    temporary ??= await creating;
    await temporary?.remove();
    if (temporary) console.log('Temporary admin removed, including its sessions and recovery records.');
  } catch (error) {
    console.error('Shutdown cleanup failed; startup will retry orphan cleanup:', (error as Error).message);
    exitCode = 1;
  } finally { await stopSimulationRuntime(); await pool.end(); process.exit(exitCode); }
}
process.on('SIGTERM', () => { void shutdown(); });
process.on('SIGINT', () => { void shutdown(); });
if (useTunnel && process.connected) {
  process.on('message', message => { if (message === 'stop') void shutdown(); });
  process.on('disconnect', () => { void shutdown(); });
}
process.on('uncaughtException', error => { console.error(error.message); void shutdown(1); });
process.on('unhandledRejection', error => { console.error(error instanceof Error ? error.message : 'Unhandled rejection'); void shutdown(1); });
try {
  if (ngrok !== -1 && process.argv.includes('--cloudflare')) throw new Error('Use one tunnel at a time.');
  const ngrokUrl = ngrok === -1 ? undefined : ngrokOrigin(process.argv[ngrok + 1]);
  await pruneTemporaryAdmins();
  if (!stopping && !process.argv.includes('--temporary-admin')) {
    const startup = await ensureStartupAdmin();
    if (startup.status === 'created') console.log('Configured startup administrator created. Sign in with SEED_EMAIL and SEED_PASSWORD.');
    else if (startup.status === 'existing') {
      const problem = startupAdminProblem(startup);
      if (problem) console.warn(problem);
    }
  }
  if (!stopping && process.argv.includes('--temporary-admin')) {
    const details = await promptTemporaryAdmin();
    creating = createTemporaryAdmin(details.name, details.email, details.password, () => { console.error('Temporary admin database lease lost. Stopping server.'); void shutdown(1); });
    temporary = await creating;
    details.password = '';
    console.log(`Temporary admin created for this server run: ${details.email}`);
  }
  if (!stopping) {
    const port = Number(process.env.PORT || 3000);
    server = app.listen(useTunnel ? { port, host: '127.0.0.1' } : { port }, () => {
      console.log(`Smart Traffic API: http://localhost:${port}`);
      if (!stopping && useTunnel) {
        const failed = (message: string) => { console.error(message); void shutdown(1); };
        stopTunnel = ngrokUrl ? startNgrokTunnel(port, ngrokUrl, failed) : startQuickTunnel(port, failed);
      }
    });
    server.on('error', error => { console.error(error.message); void shutdown(1); });
  }
} catch (error) { console.error((error as Error).message); await shutdown(1); }
