/**
 * Live network test: compares Esplora, Electrum and Blockbook results for the same scripts.
 * Run with: LIVE=1 npx vitest run test/backends.live.test.ts
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import { WebSocket as WS } from 'ws';
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import { attachElectrumBridge } from '../server/electrumBridge';
import { Deriver } from '../src/lib/derive';
import { NETWORKS } from '../src/lib/networks';
import { EsploraBackend } from '../src/lib/backends/esplora';
import { ElectrumBackend } from '../src/lib/backends/electrum';
import { BlockbookBackend } from '../src/lib/backends/blockbook';

const LIVE = !!process.env.LIVE;
const root = HDKey.fromMasterSeed(mnemonicToSeedSync('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'));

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

describe.skipIf(!LIVE)('esplora vs electrum', () => {
  const cases = [
    {
      net: 'mainnet' as const,
      path: "m/84'/0'/0'",
      electrum: process.env.EL_MAIN ?? 'electrum.blockstream.info:50002',
      blockbook: process.env.BB_MAIN ?? 'https://btc1.trezor.io',
    },
    {
      net: 'testnet' as const,
      path: "m/84'/1'/0'",
      electrum: process.env.EL_TEST ?? 'electrum.blockstream.info:60002',
      blockbook: process.env.BB_TEST ?? 'https://tbtc1.trezor.io',
    },
  ];
  for (const c of cases) {
    it(`${c.net} ${c.path} first addresses agree`, async () => {
      const d = new Deriver(root.derive(c.path), NETWORKS[c.net].btc);
      const es = new EsploraBackend(NETWORKS[c.net].esplora, 3);
      const el = new ElectrumBackend({ server: c.electrum, tls: true }, 2);
      const sig = new AbortController().signal;
      console.log(c.net, 'tip', await es.init(sig), await el.init(sig));
      for (const i of [0, 1, 2]) {
        const a = d.derive('p2wpkh', [0], i);
        const [s1, s2] = await Promise.all([es.stats(a, sig), el.stats(a, sig)]);
        console.log(a.address, JSON.stringify(s1), JSON.stringify(s2));
        expect(s2.txCount).toBe(s1.txCount);
        if (!s2.partial) {
          expect(s2.fundedTxoCount).toBe(s1.fundedTxoCount);
          expect(s2.spentTxoCount).toBe(s1.spentTxoCount);
        }
        expect(s2.balance).toBe(s1.balance);
      }
      el.close();
    }, 120_000);

    it(`${c.net} ${c.path} blockbook agrees with esplora`, async () => {
      const d = new Deriver(root.derive(c.path), NETWORKS[c.net].btc);
      const es = new EsploraBackend(NETWORKS[c.net].esplora, 3);
      const bb = new BlockbookBackend(c.blockbook, NETWORKS[c.net].btc, 2);
      const sig = new AbortController().signal;
      console.log(c.net, 'tip', await es.init(sig), await bb.init(sig));
      expect(await bb.genesis()).toBe(NETWORKS[c.net].genesis);
      for (const [type, i] of [['p2wpkh', 0], ['p2wpkh', 1], ['p2wpkh', 2], ['p2pkh', 0], ['p2pk', 0]] as const) {
        const a = d.derive(type, [0], i);
        const [s1, s2] = await Promise.all([es.stats(a, sig), bb.stats(a, sig)]);
        console.log(type, a.address, JSON.stringify(s1), JSON.stringify(s2));
        expect(s2.txCount).toBe(s1.txCount);
        if (!s2.partial) {
          expect(s2.fundedTxoCount).toBe(s1.fundedTxoCount);
          expect(s2.spentTxoCount).toBe(s1.spentTxoCount);
          expect(s2.fundedSum).toBe(s1.fundedSum);
        }
        expect(s2.balance).toBe(s1.balance);
      }
      bb.close();
    }, 120_000);
  }
});
