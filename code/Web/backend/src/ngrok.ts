import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { activateTunnel, connectorEnv, readRoot } from './quick-tunnel.js';

export function ngrokArgs(port: number, server: string) {
  return ['http', String(port), '--url', server, '--inspect=false'];
}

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

export async function agentListing(signal: AbortSignal): Promise<AgentListing | undefined> {
  const options = { signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]), redirect: 'error' as const };
  const api = 'http://127.0.0.1:4040/api/';
  try {
    let response = await fetch(api + 'endpoints', options);
    if (response.status === 404) {
      await response.body?.cancel();
      response = await fetch(api + 'tunnels', options);
    }
    if (response.ok) return await response.json() as AgentListing;
    throw new Error(`ngrok local API returned HTTP ${response.status} on port 4040.`);
  } catch (error) {
    const cause = (error as Error).cause as NodeJS.ErrnoException | undefined;
    if (cause?.code === 'ECONNREFUSED') return;
    throw new Error(`Cannot read the ngrok API at ${api}. ${(error as Error).message}`);
  }
}

function launch(port: number, server: string): ChildProcess {
  const env = connectorEnv();
  if (process.env.NGROK_AUTHTOKEN) env.NGROK_AUTHTOKEN = process.env.NGROK_AUTHTOKEN;
  return spawn('ngrok', ngrokArgs(port, server), {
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
  function launchFailed(error: Error) {
    fail(`Could not start ngrok: ${error.message}. In a separate PowerShell window, run .\\Start-Demo-Ngrok.ps1 -AgentOnly -Url ${server} from the code directory, then restart the demo.`);
  }
  process.once('exit', stop);
  async function start() {
    // Reuse the user's exact command when already running. Never kill a borrowed agent.
    let listing = await services.agentListing(signal);
    if (signal.aborted) return;
    if (!listing) {
      console.log('Starting ngrok with the default HTTPS settings.');
      try { child = services.launch(port, server); }
      catch (error) { return launchFailed(error as Error); }
      child.once('error', launchFailed);
      child.once('exit', (code, reason) => fail(`ngrok stopped (${reason ?? code}). Check the agent's error above.`));
    } else if (!servesDemo(listing, server, port)) {
      throw new Error(`An agent on port 4040 is not forwarding ${server} to localhost:${port}. Check that agent before retrying.`);
    }
    const deadline = Date.now() + 45000;
    while (!listing || !servesDemo(listing, server, port)) {
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for ngrok to forward ${server} to port ${port}. Check the local ngrok API on port 4040.`);
      }
      await delay(500, undefined, { signal });
      listing = await services.agentListing(signal);
    }
    activateTunnel({ server, provider: 'ngrok' }, signal, services.readRoot, !!child);
    console.log('If Wokwi reports TLS error -0x7280, stop the demo and use Start-Demo-Cloudflare.ps1 with the new ESP32 server address.');
  }
  void start().catch(error => fail((error as Error).message));
  return stop;
}
