const loopbackHosts = ["localhost", "127.0.0.1", "[::1]"];

export function allowedOrigins(appUrl: URL, production: boolean, developmentAppUrl = new URL('http://localhost:5173')): Set<string> {
  const origins = new Set([appUrl.origin]);
  if (!production && loopbackHosts.includes(appUrl.hostname)) {
    // The launcher serves the built UI on the API port; Vite stays on 5173.
    // Trust those explicit local frontends, retaining their protocol and port.
    const localApps = [appUrl];
    if (loopbackHosts.includes(developmentAppUrl.hostname) && developmentAppUrl.protocol === appUrl.protocol) localApps.push(developmentAppUrl);
    for (const localApp of localApps) {
      for (const hostname of loopbackHosts) {
        const alias = new URL(localApp.origin);
        alias.hostname = hostname;
        origins.add(alias.origin);
      }
    }
  }
  return origins;
}
