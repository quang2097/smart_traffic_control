import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { activateTunnel, connectorEnv, readRoot } from './quick-tunnel.js';

export function ngrokOrigin(value: string) {
  if (!/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.ngrok-free\.(dev|app)\/?$/.test(value)) {
    throw new Error('Supply the assigned HTTPS ngrok-free.dev or ngrok-free.app origin without a path.');
  }
  return new URL(value).origin;
}

// Both versions of the agent API describe the public URL and local destination.
type AgentListing = {
  endpoints?: { url: string; upstream?: { url?: string } }[];
  tunnels?: { public_url: string; config?: { addr?: string } }[];
};

export function servesDemo(list: AgentListing, server: string, port: number) {
  const matches = (url: string, addr?: string) =>
    (url === server || url === server + '/') && !!addr &&
    [`localhost:${port}`, `127.0.0.1:${port}`].some(host =>
      addr === host || addr === 'http://' + host || addr === 'http://' + host + '/');
  return list.endpoints?.some(item => matches(item.url, item.upstream?.url)) ||
    list.tunnels?.some(item => matches(item.public_url, item.config?.addr)) || false;
}

async function agentListing(signal: AbortSignal): Promise<AgentListing | undefined> {
  const options = { signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]), redirect: 'error' as const };
  const api = 'http://127.0.0.1:4040/api/';
  try {
    let response = await fetch(api + 'endpoints', options);
    if (response.status === 404) response = await fetch(api + 'tunnels', options);
    if (response.ok) return await response.json() as AgentListing;
    throw new Error(`ngrok local API returned HTTP ${response.status} on port 4040.`);
  } catch (error) {
    if ((error as Error).cause && ((error as Error).cause as NodeJS.ErrnoException).code === 'ECONNREFUSED') return;
    throw error;
  }
}

function launch(port: number, server: string): ChildProcess {
  const env = connectorEnv();
  if (process.env.NGROK_AUTHTOKEN) env.NGROK_AUTHTOKEN = process.env.NGROK_AUTHTOKEN;
  return spawn('ngrok', ['http', String(port), '--url', server, '--inspect=false'], {
    env, stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true,
  });
}

export function startNgrokTunnel(port: number, url: string, failed: (message: string) => void,
  services = { launch, agentListing, readRoot }) {
  const server = ngrokOrigin(url);
  const controller = new AbortController();
  const { signal } = controller;
  let child: ChildProcess | undefined;
  function stop() {
    if (signal.aborted) return;
    controller.abort();
    process.off('exit', stop);
    child?.kill();
  }
  function fail(message: string) {
    if (signal.aborted) return;
    stop();
    failed(message);
  }
  process.once('exit', stop);
  async function start() {
    // Reuse the user's exact command when already running. Never kill a borrowed agent.
    let listing = await services.agentListing(signal);
    if (signal.aborted) return;
    if (!listing) {
      child = services.launch(port, server);
      child.once('error', error => fail(`Could not start ngrok: ${error.message}. Run ngrok http ${port} --url ${server} in PowerShell and restart this demo.`));
      child.once('exit', (code, reason) => fail(`ngrok stopped (${reason ?? code}). Check your ngrok account and assigned domain.`));
    } else if (!servesDemo(listing, server, port)) {
      throw new Error(`An agent on port 4040 is not forwarding ${server} to localhost:${port}. Check that agent before retrying.`);
    }
    for (let i = 0; i < 90; i++) {
      if (listing && servesDemo(listing, server, port)) {
        activateTunnel({ server, provider: 'ngrok' }, signal, services.readRoot, !!child);
        return;
      }
      await delay(500, undefined, { signal });
      listing = await services.agentListing(signal);
    }
    throw new Error(`Timed out waiting for ngrok to forward ${server} to port ${port}. Check the local ngrok API on port 4040.`);
  }
  void start().catch(error => fail((error as Error).message));
  return stop;
}
