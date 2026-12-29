import { spawn } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { createInterface } from 'node:readline';
import { connect, getCACertificates, type DetailedPeerCertificate } from 'node:tls';
import { setTimeout as delay } from 'node:timers/promises';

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

export function readRoot(host: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port: 443, servername: host, rejectUnauthorized: true });
    const abort = () => socket.destroy(new Error('Tunnel closed'));
    signal.addEventListener('abort', abort, { once: true });
    socket.once('close', () => signal.removeEventListener('abort', abort));
    const timeout = setTimeout(() => socket.destroy(new Error('DNS/TLS timeout')), 7000);
    socket.once('close', () => clearTimeout(timeout));
    socket.once('error', reject);
    socket.once('secureConnect', () => {
      try { resolve(rootPem(socket.getPeerCertificate(true))); }
      catch (error) { reject(error); }
      finally { socket.destroy(); }
    });
  });
}

export async function prepareCertificate(tunnel: Tunnel, signal: AbortSignal, lookup: typeof readRoot, waits = [0, 2000, 5000]) {
  // The temporary hostname may take a few seconds to resolve.
  for (const wait of waits) {
    try {
      await delay(wait, undefined, { signal });
      tunnel.ca = await lookup(new URL(tunnel.server).hostname, signal);
      console.log('ESP32 HTTPS CA ready. Open the ESP32 controller page to copy the connection JSON.');
      return;
    } catch (error) {
      if (signal.aborted) return;
      console.warn('Tunnel CA lookup failed:', (error as Error).message);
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
