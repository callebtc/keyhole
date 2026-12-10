/**
 * Live end-to-end scan on every network with every backend.
 * Run with: LIVE=1 npx vitest run test/scan.live.test.ts
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import { WebSocket as WS } from 'ws';
import { attachElectrumBridge } from '../server/electrumBridge';
import { Deriver } from '../src/lib/derive';
import { NETWORKS, type NetworkId } from '../src/lib/networks';
import { parseXpub } from '../src/lib/xpub';
import { EsploraBackend } from '../src/lib/backends/esplora';
import { ElectrumBackend } from '../src/lib/backends/electrum';
import { BlockbookBackend } from '../src/lib/backends/blockbook';
import { newBranch, scanBranches, type FoundAddress } from '../src/lib/scanner';
import { analyzeAll, summarize } from '../src/lib/report';
import type { Backend } from '../src/lib/backends/types';
import type { ScriptType } from '../src/lib/scriptTypes';

const LIVE = !!process.env.LIVE;
const VPUB = 'vpub5Y6cjg78GGuNLsaPhmYsiw4gYX3HoQiRBiSwDaBXKUafCt9bNwWQiitDk5VZ5BVxYnQdwoTyXSs2JHRPAgjAvtbBrf8ZhDYe2jWAqvZVnsc';
const ZPUB = 'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';
const TYPES: ScriptType[] = ['p2wpkh', 'p2tr', 'p2sh-p2wpkh', 'p2pkh', 'p2pk'];

let server: http.Server;
beforeAll(async () => {
  if (!LIVE) return;
  server = http.createServer();
  attachElectrumBridge(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  (globalThis as any).location = { protocol: 'http:', host: `127.0.0.1:${port}` };
  (globalThis as any).WebSocket = class extends WS {
    constructor(url: string) {
      // the proxy in front of public Blockbook servers refuses WebSockets without a User-Agent
      super(url, { origin: `http://127.0.0.1:${port}`, headers: { 'User-Agent': 'keyhole-live-test' } });
    }
  };
});
afterAll(() => server?.close());

async function scan(net: NetworkId, key: string, backend: Backend, gap = 10) {
  const x = parseXpub(key);
  const d = new Deriver(x.hdkey, NETWORKS[net].btc);
  const ac = new AbortController();
  const tip = await backend.init(ac.signal);
  expect(await backend.genesis(ac.signal)).toBe(NETWORKS[net].genesis);
  const branches = TYPES.flatMap((t) => [[0], [1]].map((prefix) => newBranch({ scriptType: t, prefix })));
  const found: FoundAddress[] = [];
  const t0 = Date.now();
  await scanBranches(branches, d, backend, gap, { onAddress: (a) => found.push(a), onBranch: () => {}, onQuery: () => {} }, ac.signal);
  backend.close();
  const rows = analyzeAll(found, { taprootExposed: true });
  const s = summarize(rows, branches);
  const errors = branches.filter((b) => b.status === 'error').map((b) => `${b.id}: ${b.error}`);
  console.log(
    `${net.padEnd(9)} ${backend.label.padEnd(36)} tip ${tip} | ${s.scanned} checked in ${((Date.now() - t0) / 1000).toFixed(1)}s | used ${s.used} reused ${s.reused} danger ${s.danger} latent ${s.latent} | balance ${s.totalBalance} at-risk ${s.dangerBalance}` +
      (errors.length ? `\n   ERRORS ${errors.join('; ')}` : '') +
      `\n   by type: ${s.byType.map((t) => `${t.type}=${t.used}`).join(' ')}` +
      `\n   danger: ${rows.filter((r) => r.analysis.risk === 'danger').slice(0, 3).map((r) => `${r.scriptType} ${r.path} ${r.address} bal=${r.stats.balance}`).join(' | ')}`,
  );
  expect(errors).toEqual([]);
  return s;
}

const T = 300_000;
describe.skipIf(!LIVE)('live scans', () => {
  const el = (n: NetworkId, server = NETWORKS[n].electrumPresets[0]) => new ElectrumBackend(server, 4);
  const es = (url: string) => new EsploraBackend(url, 3);
  const bb = (n: NetworkId, url = NETWORKS[n].blockbookPresets[0].url) => new BlockbookBackend(url, NETWORKS[n].btc, 2);

  it('mainnet electrum', () => scan('mainnet', ZPUB, el('mainnet')), T);
  it('testnet3 electrum vs esplora agree', async () => {
    const a = await scan('testnet', VPUB, el('testnet'));
    const b = await scan('testnet', VPUB, es('https://blockstream.info/testnet/api'));
    expect(a.used).toBe(b.used);
    expect(a.reused).toBe(b.reused);
    expect(a.totalBalance).toBe(b.totalBalance);
  }, T);
  it('mainnet direct wss', () => scan('mainnet', ZPUB, el('mainnet', { server: 'wss://blackie.c3-soft.com:57004', tls: true })), T);
  it('wrong-network server is detected', async () => {
    const b = el('testnet', { server: 'electrum.blockstream.info:50002', tls: true });
    await b.init(new AbortController().signal);
    expect(await b.genesis(new AbortController().signal)).toBe(NETWORKS.mainnet.genesis);
    b.close();
  }, T);
  it('testnet4 electrum', () => scan('testnet4', VPUB, el('testnet4')), T);
  it('signet electrum vs esplora', async () => {
    const a = await scan('signet', VPUB, el('signet'));
    const b = await scan('signet', VPUB, es('https://blockstream.info/signet/api'));
    expect(a.used).toBe(b.used);
  }, T);
  it('mainnet blockbook vs electrum agree', async () => {
    const a = await scan('mainnet', ZPUB, bb('mainnet', process.env.BB_MAIN));
    const b = await scan('mainnet', ZPUB, el('mainnet'));
    expect(a.used).toBe(b.used);
    expect(a.reused).toBe(b.reused);
    expect(a.danger).toBe(b.danger);
    expect(a.totalBalance).toBe(b.totalBalance);
  }, T);
  it('testnet4 blockbook vs electrum agree', async () => {
    const a = await scan('testnet4', VPUB, bb('testnet4'));
    const b = await scan('testnet4', VPUB, el('testnet4'));
    expect(a.used).toBe(b.used);
    expect(a.totalBalance).toBe(b.totalBalance);
  }, T);
  it('mutinynet electrum vs esplora', async () => {
    const a = await scan('mutinynet', VPUB, el('mutinynet'));
    const b = await scan('mutinynet', VPUB, es('https://mutinynet.com/api'));
    expect(a.used).toBe(b.used);
  }, T);
});
