import { afterEach, describe, expect, it, vi } from 'vitest';
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import { Deriver } from '../src/lib/derive';
import { NETWORKS } from '../src/lib/networks';
import { EMPTY_STATS } from '../src/lib/backends/types';
import {
  BlockbookBackend,
  blockbookSocketUrl,
  blockbookStats,
  type BlockbookAddress,
  type BlockbookTx,
} from '../src/lib/backends/blockbook';

const root = HDKey.fromMasterSeed(mnemonicToSeedSync('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'));
const net = NETWORKS.mainnet.btc;
const legacy = new Deriver(root.derive("m/44'/0'/0'"), net);
const pkh = legacy.derive('p2pkh', [0], 0);
const pk = legacy.derive('p2pk', [0], 0);
const wpkh = new Deriver(root.derive("m/84'/0'/0'"), net).derive('p2wpkh', [0], 0);
const ELSEWHERE = '0014' + '11'.repeat(20);

// Synthetic transactions: txid n, confirmed at `height` (-1 = mempool), spending `vin`, paying `vout`.
const txid = (n: number) => n.toString(16).padStart(64, '0');
function tx(n: number, height: number, vin: { txid?: string; vout?: number }[], vout: [script: string, sats: number][]): BlockbookTx {
  return {
    txid: txid(n),
    blockHeight: height,
    blockTime: height > 0 ? 1_600_000_000 + height : undefined,
    vin,
    vout: vout.map(([hex, sats], n) => ({ n, hex, value: String(sats) })),
  };
}
function account(transactions: BlockbookTx[], extra: Partial<BlockbookAddress> = {}): BlockbookAddress {
  return {
    totalPages: 1,
    balance: '0',
    txs: transactions.filter((t) => t.blockHeight > 0).length,
    unconfirmedTxs: transactions.filter((t) => t.blockHeight <= 0).length,
    transactions,
    ...extra,
  };
}

describe('blockbookSocketUrl', () => {
  it('turns a server address into its WebSocket endpoint', () => {
    expect(blockbookSocketUrl('btc1.trezor.io')).toBe('wss://btc1.trezor.io/websocket');
    expect(blockbookSocketUrl(' https://btc1.trezor.io/ ')).toBe('wss://btc1.trezor.io/websocket');
    expect(blockbookSocketUrl('https://btc1.trezor.io/api/v2')).toBe('wss://btc1.trezor.io/websocket');
    expect(blockbookSocketUrl('http://localhost:9130')).toBe('ws://localhost:9130/websocket');
    expect(blockbookSocketUrl('wss://btc1.trezor.io/websocket')).toBe('wss://btc1.trezor.io/websocket');
  });
  it('rejects empty and non-web URLs', () => {
    expect(() => blockbookSocketUrl('  ')).toThrow(/Enter a Blockbook server/);
    expect(() => blockbookSocketUrl('tcp://btc1.trezor.io:50002')).toThrow(/https:\/\/ or wss:\/\//);
  });
});

describe('blockbookStats', () => {
  it('returns empty stats for an unused address', () => {
    expect(blockbookStats(wpkh, { balance: '0', txs: 0, unconfirmedTxs: 0 })).toEqual(EMPTY_STATS);
  });

  it('counts outputs and spends, including the mempool', () => {
    const r = account([
      tx(3, -1, [{ txid: txid(1) }], [[ELSEWHERE, 4_000]]),
      tx(2, 200, [{ txid: txid(9), vout: 4 }], [[ELSEWHERE, 1], [wpkh.scriptPubKey, 3_000]]),
      tx(1, 100, [{ txid: txid(8) }], [[wpkh.scriptPubKey, 5_000], [ELSEWHERE, 7_000]]),
    ]);
    expect(blockbookStats(wpkh, r)).toEqual({
      txCount: 3,
      fundedTxoCount: 2,
      spentTxoCount: 1,
      fundedSum: 8_000,
      spentSum: 5_000,
      balance: 3_000,
      mempoolTxCount: 1,
    });
  });

  it('keeps P2PK and P2PKH outputs of one key apart', () => {
    // Blockbook lists both under the P2PKH address of the key.
    const r = account([
      tx(3, 300, [{ txid: txid(2) }], [[ELSEWHERE, 900]]),
      tx(2, 200, [{ txid: txid(7) }], [[pkh.scriptPubKey, 1_000]]),
      tx(1, 100, [{}], [[pk.scriptPubKey, 5_000_000_000]]),
    ]);
    expect(blockbookStats(pkh, r)).toMatchObject({ txCount: 2, fundedTxoCount: 1, spentTxoCount: 1, balance: 0 });
    expect(blockbookStats(pk, r)).toMatchObject({ txCount: 1, fundedTxoCount: 1, spentTxoCount: 0, balance: 5_000_000_000 });
  });

  it('falls back to the server totals when the history is longer than a page', () => {
    const r = account([tx(2, -1, [{ txid: txid(1) }], [[ELSEWHERE, 1_000]]), tx(1, 100, [{}], [[wpkh.scriptPubKey, 2_000]])], {
      totalPages: 3,
      txs: 120,
      unconfirmedTxs: 1,
      balance: '500000',
      unconfirmedBalance: '-1000',
      totalReceived: '900000',
      totalSent: '400000',
    });
    expect(blockbookStats(wpkh, r)).toEqual({
      txCount: 121,
      fundedTxoCount: 61,
      spentTxoCount: 1,
      fundedSum: 900_000,
      spentSum: 401_000,
      balance: 499_000,
      mempoolTxCount: 1,
      partial: true,
    });
    // the totals of the shared P2PKH address say nothing about the P2PK script
    expect(blockbookStats(pk, { ...r, transactions: [tx(1, 100, [{}], [[pkh.scriptPubKey, 2_000]])] })).toMatchObject({
      txCount: 0,
      balance: 0,
      partial: true,
    });
  });
});

describe('BlockbookBackend', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Stands in for the browser WebSocket and answers requests with `answer`. */
  function fakeServer(answer: (method: string, params: Record<string, unknown>) => unknown) {
    const seen = { urls: [] as string[], requests: [] as { method: string; params: Record<string, unknown> }[] };
    class FakeSocket {
      static OPEN = 1;
      readyState = 0;
      onopen: (() => void) | null = null;
      onmessage: ((ev: { data: string }) => void) | null = null;
      onclose: ((ev: { reason: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(url: string) {
        seen.urls.push(url);
        setTimeout(() => {
          this.readyState = 1;
          this.onopen?.();
        });
      }
      send(raw: string) {
        const { id, method, params } = JSON.parse(raw);
        seen.requests.push({ method, params });
        setTimeout(() => this.onmessage?.({ data: JSON.stringify({ id, data: answer(method, params) }) }));
      }
      close() {
        this.readyState = 3;
        this.onclose?.({ reason: '' });
      }
    }
    vi.stubGlobal('WebSocket', FakeSocket);
    return seen;
  }

  const history = account([
    tx(3, -1, [{ txid: txid(2) }], [[ELSEWHERE, 900]]),
    tx(2, 200, [{ txid: txid(7) }], [[pkh.scriptPubKey, 1_000]]),
    tx(1, 100, [{}], [[pk.scriptPubKey, 5_000]]),
  ]);

  it('checks the chain, then looks up a P2PKH address once for both legacy script types', async () => {
    const seen = fakeServer((method, params) => {
      if (method === 'getInfo') return { bestHeight: 900_000, block0Hash: NETWORKS.mainnet.genesis };
      if (method === 'getAccountInfo' && params.descriptor === pkh.address) return history;
      return { error: { message: `unexpected ${method}` } };
    });
    const b = new BlockbookBackend('https://btc1.trezor.io', net, 2);
    const signal = new AbortController().signal;
    expect(b.label).toBe('btc1.trezor.io');
    expect(await b.init(signal)).toBe(900_000);
    expect(await b.genesis()).toBe(NETWORKS.mainnet.genesis);
    const [p2pkh, p2pk] = await Promise.all([b.stats(pkh, signal), b.stats(pk, signal)]);
    expect(p2pkh).toMatchObject({ txCount: 2, spentTxoCount: 1, balance: 0, mempoolTxCount: 1 });
    expect(p2pk).toMatchObject({ txCount: 1, spentTxoCount: 0, balance: 5_000 });
    expect(await b.history(pkh, signal)).toEqual([
      { txid: txid(3), height: null, time: null },
      { txid: txid(2), height: 200, time: 1_600_000_200 },
    ]);
    expect(seen.urls).toEqual(['wss://btc1.trezor.io/websocket']);
    const lookups = seen.requests.filter((r) => r.method === 'getAccountInfo');
    expect(lookups).toEqual([{ method: 'getAccountInfo', params: { descriptor: pkh.address, details: 'txs', pageSize: 50 } }]);
    b.close();
  });

  it('reports server errors and retries a failed lookup', async () => {
    let fail = true;
    fakeServer((method) => {
      if (method === 'getInfo') return { bestHeight: 1 };
      if (fail) return { error: { message: 'Invalid address, checksum mismatch' } };
      return account([]);
    });
    const b = new BlockbookBackend('btc1.trezor.io', net, 2);
    const signal = new AbortController().signal;
    await b.init(signal);
    await expect(b.stats(wpkh, signal)).rejects.toThrow('Invalid address, checksum mismatch');
    fail = false;
    expect(await b.stats(wpkh, signal)).toEqual(EMPTY_STATS);
    b.close();
  });
});
