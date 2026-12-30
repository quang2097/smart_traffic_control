// Run against the existing Quick Tunnel without restarting it or loading .env.
import { checkLocalTunnel, probeTunnel, quickTunnelUrl } from '../Web/backend/src/quick-tunnel.ts';
import { request } from 'node:https';

const value = process.argv[2] ?? '';
const server = quickTunnelUrl(value);
if (!server || (value !== server && value !== server + '/')) {
  console.error('Pass only the current https://...trycloudflare.com address.');
  process.exitCode = 1;
} else {
  try {
    await checkLocalTunnel(server);
    console.log('Local demo OK. Port 3000 recognizes this tunnel and the ESP32 route.');
    await probeTunnel(new URL(server).hostname, new AbortController().signal, { log: console.log });
    console.log('The public route works from this computer. No token was used and the demo is unchanged.');
    // The optional retry in the Wokwi sketch keeps ECDHE and switches the
    // certificate signature type. Some edges only offer ECDSA certificates.
    console.log('Checking the optional Wokwi ECDHE-RSA retry...');
    try {
      await probeTunnel(new URL(server).hostname, AbortSignal.timeout(12000), {
        send: (options, callback) => request({
          ...options, ciphers: 'ECDHE-RSA-AES128-GCM-SHA256:ECDHE-RSA-AES256-GCM-SHA384',
        }, callback),
      });
      console.log('ECDHE-RSA supported on this route. Wokwi timing still needs to be checked on the board.');
    } catch (error) {
      console.warn('Could not confirm ECDHE-RSA:', error.message);
      console.warn('The default HTTPS check passed. If Wokwi still disconnects, try Start-Wokwi-Local.ps1.');
    }
  } catch (error) {
    console.error('ESP32 tunnel check failed:', error.message);
    if (/^TCP port/.test(error.message)) {
      console.error('DNS worked. Check whether this URL opens on this PC and whether Node can reach HTTPS port 443.');
    } else if (/^TLS/.test(error.message)) {
      console.error('TCP connected. Check the certificate and the HTTPS connection from this network before changing the ESP32 configuration.');
    } else if (/^Device/.test(error.message)) {
      console.error('Check the running cloudflared window for connector errors and confirm the demo is still available on localhost:3000.');
    }
    process.exitCode = 1;
  }
}
