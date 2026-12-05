import { describe, expect, it } from 'vitest';
import { isLocalHost, serverHost } from '../src/lib/server';

describe('serverHost', () => {
  it('reads the host from Esplora URLs and scan labels', () => {
    expect(serverHost('https://mempool.space/api')).toBe('mempool.space');
    expect(serverHost('mempool.space/api')).toBe('mempool.space');
    expect(serverHost('http://localhost:3006/api')).toBe('localhost');
  });

  it('reads the host from Electrum servers', () => {
    expect(serverHost('wss://electrum.example.org:50004')).toBe('electrum.example.org');
    expect(serverHost('electrum.example.org:50002')).toBe('electrum.example.org');
    expect(serverHost('[::1]:50001')).toBe('::1');
  });

  it('keeps empty input empty', () => {
    expect(serverHost('  ')).toBe('');
  });
});

describe('isLocalHost', () => {
  it('recognises loopback, LAN and .local hosts', () => {
    for (const h of ['localhost', '127.0.0.1', '::1', '192.168.1.20', '10.0.0.5', 'umbrel.local']) expect(isLocalHost(h)).toBe(true);
    for (const h of ['mempool.space', 'blockstream.info']) expect(isLocalHost(h)).toBe(false);
  });

  it('recognises Tailscale, Docker and IPv6 private addresses', () => {
    for (const h of ['umbrel', '100.101.102.103', 'node.tail1234.ts.net', '172.17.0.2', 'fd7a:115c:a1e0::1', 'fe80::1'])
      expect(isLocalHost(h)).toBe(true);
    for (const h of ['100.128.0.1', '172.32.0.1', '8.8.8.8', 'electrum.example.org', '2001:db8::1'])
      expect(isLocalHost(h)).toBe(false);
  });
});
