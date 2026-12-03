import net from 'node:net';
import tls from 'node:tls';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Plugin } from 'vite';

/**
 * Browsers cannot speak raw TCP, so this bridges a WebSocket at /electrum to an Electrum
 * server's TCP or TLS port. One JSON-RPC message per WebSocket frame <-> one line on TCP.
 *
 * Only same-origin pages may use the bridge, so other websites can't turn it into an open proxy.
 */
export function attachElectrumBridge(server: Server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname !== '/electrum') return; // let Vite's HMR socket through

    const origin = req.headers.origin;
    const host = req.headers.host;
    if (!origin || !host || new URL(origin).host !== host) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const target = url.searchParams.get('host') ?? '';
    const port = Number(url.searchParams.get('port'));
    const useTls = url.searchParams.get('tls') === '1';
    if (!/^[a-zA-Z0-9.\-:]+$/.test(target) || !(port > 0 && port < 65536)) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => bridge(ws, target, port, useTls));
  });
}

function bridge(ws: WebSocket, host: string, port: number, useTls: boolean) {
  // Electrum servers commonly use self-signed certificates (Electrum clients pin on first use),
  // so certificate validation is not enforced here — the data is public chain data either way.
  const tcp = useTls
    ? tls.connect({ host, port, servername: net.isIP(host) ? undefined : host, rejectUnauthorized: false })
    : net.connect({ host, port });
  tcp.setKeepAlive(true, 30_000);
  tcp.setTimeout(20_000, () => tcp.destroy(new Error(`Timed out connecting to ${host}:${port}`)));

  let buf = '';
  const queued: string[] = [];
  let connected = false;

  tcp.on(useTls ? 'secureConnect' : 'connect', () => {
    connected = true;
    tcp.setTimeout(0);
    for (const m of queued) tcp.write(m + '\n');
    queued.length = 0;
  });
  tcp.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let nl: number;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line && ws.readyState === ws.OPEN) ws.send(line);
    }
  });
  tcp.on('error', (err) => {
    if (ws.readyState === ws.OPEN) ws.close(1011, truncate(`${host}:${port} — ${err.message}`));
  });
  tcp.on('close', () => {
    if (ws.readyState === ws.OPEN) ws.close(1011, truncate(`${host}:${port} closed the connection`));
  });

  ws.on('message', (data) => {
    const msg = data.toString().replace(/\n/g, '');
    if (connected) tcp.write(msg + '\n');
    else queued.push(msg);
  });
  ws.on('close', () => tcp.destroy());
  ws.on('error', () => tcp.destroy());
}

/** close reasons must fit in 123 bytes */
function truncate(s: string) {
  return s.length > 120 ? s.slice(0, 117) + '...' : s;
}

export function electrumBridgePlugin(): Plugin {
  return {
    name: 'electrum-bridge',
    configureServer(server) {
      if (server.httpServer) attachElectrumBridge(server.httpServer as Server);
    },
    configurePreviewServer(server) {
      attachElectrumBridge(server.httpServer as Server);
    },
  };
}
