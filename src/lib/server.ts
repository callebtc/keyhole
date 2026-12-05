/**
 * The host a server setting points at, as people recognise it: "mempool.space", "localhost".
 * Accepts full URLs (https://mempool.space/api, wss://host:50004), bare host[:port][/path]
 * and bracketed IPv6 literals.
 */
export function serverHost(raw: string): string {
  const v = raw.trim();
  if (!v) return '';
  try {
    const host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `http://${v}`).hostname;
    return host.replace(/^\[|\]$/g, '') || v;
  } catch {
    return v;
  }
}

/** Hosts that stay on the user's own machine or network, so lookups don't reach a third party. */
export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase();
  if (/^(localhost|::1|0\.0\.0\.0)$/.test(h)) return true;
  // Single-label names ("umbrel", "node") only resolve on a LAN or through a VPN's own DNS.
  if (/^[a-z0-9-]+$/.test(h) && !/^\d+$/.test(h)) return true;
  if (/\.(local|lan|home\.arpa|internal|ts\.net)$/.test(h)) return true;
  const v4 = h.match(/^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254);
  }
  // IPv6 unique-local (fc00::/7) and link-local (fe80::/10)
  return /^(f[cd][0-9a-f]{0,2}|fe[89ab][0-9a-f]?):/.test(h);
}
