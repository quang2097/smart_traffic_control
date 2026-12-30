import { spawn } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { request as localRequest, type IncomingMessage } from 'node:http';
import { request } from 'node:https';
import { createInterface } from 'node:readline';
import { getCACertificates, type DetailedPeerCertificate, type TLSSocket } from 'node:tls';
import timers from 'node:timers/promises';

type Tunnel = { server: string; ca?: string; useDeviceCa?: boolean; provider?: 'ngrok' };
export let activeTunnel: Tunnel | undefined;

// Only learn the assigned HTTPS origin from our own cloudflared process.
export function quickTunnelUrl(line: string) {
  return line.match(/(?:^|[\s|])(https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com)\/?(?=$|[\s|])/)?.[1];
}

export function tunnelHost(host: string | undefined) {
  return !!activeTunnel && activeTunnel.server === `https://${host}`;
}

// Only export a root from a chain already verified by Node, never the edge leaf.
export function rootPem(cert: DetailedPeerCertificate): string {
  while (cert.issuerCertificate && cert.issuerCertificate !== cert) cert = cert.issuerCertificate;
  const last = new X509Certificate(cert.raw);
  if (last.ca && last.subject === last.issuer) return last.toString().trim();
  // TLS servers commonly omit the root. Resolve the top intermediate against
  // the local trust store only after the TLS handshake verified the hostname.
  for (const pem of getCACertificates('default')) {
    const root = new X509Certificate(pem);
    if (root.ca && root.subject === root.issuer && last.checkIssued(root) && last.verify(root.publicKey)) {
      return root.toString().trim();
    }
  }
  throw new Error('Verified chain has no matching local root');
}

const devicePath = '/api/embedded/exchange';

// The route rejects {} before accessing the database. A generic 401 from
// another server, a login page or a redirect must never count as success.
async function checkResponse(res: IncomingMessage) {
  if (res.statusCode !== 401) {
    res.destroy();
    throw new Error(`Device route returned HTTP ${res.statusCode} (expected 401 without a token).`);
  }
  let body = '';
  res.setEncoding('utf8');
  for await (const chunk of res) {
    body += chunk;
    if (body.length > 1024) throw new Error('Unexpected device route response size.');
  }
  try {
    if (JSON.parse(body).message === 'Invalid device credential.') return;
  } catch { /* Report an unexpected response without printing its contents. */ }
  throw new Error('The response did not come from the ESP32 device route.');
}

// Exercise the demo's existing origin check on loopback. A URL from a
// previous launch gets a 403 before the empty device report reaches the API.
export function checkLocalTunnel(server: string, port = 3000): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = localRequest({
      hostname: '127.0.0.1', port, method: 'POST', path: devicePath, agent: false,
      headers: { Host: new URL(server).host, Origin: server, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(4000),
    }, res => {
      if (res.statusCode === 403) {
        res.destroy();
        reject(new Error('This URL does not match the active demo. Copy the Public website URL from the running Cloudflare window.'));
        return;
      }
      checkResponse(res).then(resolve, reject);
    });
    req.once('error', error => reject(new Error(`Cannot reach the demo on 127.0.0.1:${port} (${error.message}). Keep Start-Demo-Cloudflare.ps1 running on this PC.`)));
    req.end('{}');
  });
}

async function ipv4Addresses(host: string) {
  const records = await lookup(host, { family: 4, all: true });
  return [...new Set(records.map(record => record.address))];
}

type ProbeOptions = {
  resolve4?: typeof ipv4Addresses;
  send?: typeof request;
  log?: (message: string) => void;
};

// Keep DNS, TCP, TLS and the API on separate clocks. Only retry transport
// failures on another address. Certificate and application errors are final.
class TransportError extends Error {}

function probeAddress(host: string, address: string, signal: AbortSignal,
  send: typeof request, log: (message: string) => void): Promise<DetailedPeerCertificate> {
  return new Promise((resolve, reject) => {
    let stage = 'TCP port 443';
    let timer: NodeJS.Timeout;
    const started = Date.now();
    function advance(next: string, ms: number) {
      clearTimeout(timer);
      stage = next;
      timer = setTimeout(() => req.destroy(Object.assign(new Error(`timeout after ${ms / 1000}s`), { code: 'ETIMEDOUT' })), ms);
    }
    const req = send({
      // Pin only the socket address. Keep the original Host, SNI and certificate name.
      hostname: host, port: 443, servername: host, rejectUnauthorized: true,
      family: 4, lookup: (_name, _options, callback) => callback(null, address, 4),
      minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', agent: false, signal,
      method: 'POST', path: devicePath, headers: { 'Content-Type': 'application/json' },
    }, res => {
      const peer = (res.socket as TLSSocket).getPeerCertificate(true);
      checkResponse(res).then(() => resolve(peer), reject);
    });
    advance(stage, 6000);
    req.once('socket', socket => {
      socket.once('connect', () => {
        log(`TCP port 443 OK (${address}, ${Date.now() - started} ms).`);
        advance('TLS 1.2 handshake', 15000);
      });
      socket.once('secureConnect', () => {
        log(`TLS 1.2 OK. Certificate verified (${Date.now() - started} ms since TCP start).`);
        advance('Device API', 10000);
      });
    });
    req.once('close', () => clearTimeout(timer));
    req.once('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      const retry = stage !== 'Device API' && /^(ETIMEDOUT|ECONNRESET|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH)$/.test(error.code ?? '');
      const Failure = retry ? TransportError : Error;
      reject(new Failure(`${stage} failed for ${address}: ${error.message}`));
    });
    req.end('{}');
  });
}

export async function probeTunnel(host: string, signal: AbortSignal,
  { resolve4 = ipv4Addresses, send = request, log = () => {} }: ProbeOptions = {}) {
  signal.throwIfAborted();
  const started = Date.now();
  const cancel = new AbortController();
  let addresses: string[];
  try {
    addresses = await Promise.race([
      resolve4(host),
      timers.setTimeout(8000, undefined, { signal: AbortSignal.any([signal, cancel.signal]) })
        .then((): never => { throw new Error('timeout after 8s'); }),
    ]);
    if (!addresses.length) throw new Error('no IPv4 address');
  } catch (error) {
    signal.throwIfAborted();
    throw new Error(`DNS lookup failed for ${host}: ${(error as Error).message}. Retry after the tunnel registers and check Resolve-DnsName ${host} -Type A.`);
  } finally {
    cancel.abort();
  }
  log(`DNS OK (${Date.now() - started} ms). IPv4: ${addresses.join(', ')}.`);
  let peer: DetailedPeerCertificate;
  try {
    peer = await probeAddress(host, addresses[0], signal, send, log);
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof TransportError) || !addresses[1]) throw error;
    log(`${error.message}. Trying ${addresses[1]}.`);
    peer = await probeAddress(host, addresses[1], signal, send, log);
  }
  console.log('ESP32 public route OK. TLS 1.2 reached the device API and it rejected the empty test report as expected.');
  return peer;
}

export async function readRoot(host: string, signal: AbortSignal, options?: ProbeOptions) {
  return rootPem(await probeTunnel(host, signal, options));
}

export async function prepareCertificate(tunnel: Tunnel, signal: AbortSignal, lookup: typeof readRoot, waits = [0, 2000, 5000]) {
  // The temporary hostname may take a few seconds to resolve.
  for (const wait of waits) {
    try {
      await timers.setTimeout(wait, undefined, { signal });
      tunnel.ca = await lookup(new URL(tunnel.server).hostname, signal);
      console.log('ESP32 HTTPS CA ready. Open the ESP32 controller page to copy the connection JSON.');
      return;
    } catch (error) {
      if (signal.aborted) return;
      console.warn('ESP32 public connection check failed:', (error as Error).message);
    }
  }
  tunnel.useDeviceCa = true;
  console.warn('ESP32 HTTPS will use the certificate bundle in the updated sketch. Refresh the ESP32 page to copy the connection JSON.');
}

export function activateTunnel(tunnel: Tunnel, signal: AbortSignal, lookup: typeof readRoot, owned = true) {
  if (signal.aborted) return;
  activeTunnel = tunnel;
  signal.addEventListener('abort', () => {
    if (activeTunnel === tunnel) activeTunnel = undefined;
  }, { once: true });
  console.log(`Public website: ${tunnel.server}\nESP32 server: ${tunnel.server}`);
  console.log(owned ? 'Ctrl+C stops both the website and tunnel.' : 'Using your running ngrok agent. Stop it separately after the demo.');
  void prepareCertificate(tunnel, signal, lookup);
}

export function connectorEnv() {
  // Do not pass database, startup admin or other tunnel credentials to the connector.
  return Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(PATH|SYSTEMROOT|WINDIR|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|TEMP|TMP|HTTPS?_PROXY|NO_PROXY|SSL_CERT_FILE|SSL_CERT_DIR)$/i.test(name)));
}

function launch(port: number) {
  return spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], {
    env: connectorEnv(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
}

export function startQuickTunnel(port: number, failed: (message: string) => void, services = { launch, readRoot }) {
  const child = services.launch(port);
  const controller = new AbortController();
  const deadline = setTimeout(() => fail('Timed out waiting for a Cloudflare Quick Tunnel URL.'), 90000);
  function stop() {
    if (controller.signal.aborted) return;
    controller.abort();
    clearTimeout(deadline);
    process.off('exit', stop);
    child.kill();
  }
  function fail(message: string) {
    if (controller.signal.aborted) return;
    stop();
    failed(message);
  }
  process.once('exit', stop);
  child.once('error', error => fail(`Could not start cloudflared: ${error.message}`));
  child.once('exit', (code, signal) => fail(`cloudflared stopped (${signal ?? code}).`));
  for (const input of [child.stdout, child.stderr]) {
    createInterface({ input }).on('line', (line: string) => {
      if (controller.signal.aborted) return;
      if (/\b(ERR|WRN|error)\b/i.test(line)) console.warn(line);
      const server = quickTunnelUrl(line);
      if (!server || activeTunnel) return;
      clearTimeout(deadline);
      activateTunnel({ server }, controller.signal, services.readRoot);
    });
  }
  return stop;
}
