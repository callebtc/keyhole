import { hex } from '@scure/base';
import { p2pkh } from '@scure/btc-signer';
import type { DerivedAddress } from '../derive';
import type { BTC_NETWORK } from '../networks';
import { Limiter } from './limiter';
import { BackendError, EMPTY_STATS, type AddressStats, type Backend, type HistoryItem } from './types';

/** Transactions fetched per address. Longer histories are counted from the server's totals. */
const PAGE_SIZE = 50;

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

export interface BlockbookTx {
  txid: string;
  /** -1 while unconfirmed */
  blockHeight: number;
  blockTime?: number;
  /** `vout` is left out when it is 0 */
  vin: { txid?: string; vout?: number }[];
  vout: { n: number; value?: string; hex?: string }[];
}

/** getAccountInfo result for one address; amounts are strings of satoshis */
export interface BlockbookAddress {
  totalPages?: number;
  balance: string;
  totalReceived?: string;
  totalSent?: string;
  unconfirmedBalance?: string;
  txs: number;
  unconfirmedTxs: number;
  transactions?: BlockbookTx[];
}

/** Accepts "btc1.trezor.io", "https://btc1.trezor.io" or a full wss://…/websocket URL. */
export function blockbookSocketUrl(server: string): string {
  let u = server.trim().replace(/\/+$/, '');
  if (!u) throw new BackendError('Enter a Blockbook server in settings, for example https://btc1.trezor.io');
  if (!/^[a-z]+:\/\//i.test(u)) u = `https://${u}`;
  u = u.replace(/^http(s?):\/\//i, 'ws$1://');
  if (!/^wss?:\/\//i.test(u)) throw new BackendError('A Blockbook server must be an https:// or wss:// URL');
  return /\/websocket$/i.test(u) ? u : `${u.replace(/\/api(\/v2)?$/i, '')}/websocket`;
}

/** The transactions that pay to `script` or spend from it, and the outputs paid to it. */
function matchScript(script: string, all: BlockbookTx[]) {
  const funded = new Map<string, number>();
  for (const t of all) {
    for (const o of t.vout) if (o.hex === script) funded.set(`${t.txid}:${o.n}`, Number(o.value ?? 0));
  }
  const txs: BlockbookTx[] = [];
  let spentTxoCount = 0;
  let spentSum = 0;
  for (const t of all) {
    let hit = t.vout.some((o) => o.hex === script);
    for (const i of t.vin) {
      const v = funded.get(`${i.txid}:${i.vout ?? 0}`);
      if (v !== undefined) {
        spentTxoCount++;
        spentSum += v;
        hit = true;
      }
    }
    if (hit) txs.push(t);
  }
  return { funded, txs, spentTxoCount, spentSum };
}

/**
 * Stats for one derived script from its address lookup. Outputs are matched by script, so the P2PK
 * outputs Blockbook lists under a P2PKH address are kept apart from the P2PKH ones. When the history
 * is longer than one page, amounts come from the server's totals and counts are lower bounds.
 */
export function blockbookStats(
  a: Pick<DerivedAddress, 'scriptPubKey' | 'hasAddressFormat'>,
  r: BlockbookAddress,
): AddressStats {
  if (r.txs + r.unconfirmedTxs === 0) return { ...EMPTY_STATS };
  const m = matchScript(a.scriptPubKey, r.transactions ?? []);
  let fundedSum = 0;
  for (const v of m.funded.values()) fundedSum += v;
  const stats: AddressStats = {
    txCount: m.txs.length,
    fundedTxoCount: m.funded.size,
    spentTxoCount: m.spentTxoCount,
    fundedSum,
    spentSum: m.spentSum,
    balance: fundedSum - m.spentSum,
    mempoolTxCount: m.txs.filter((t) => !(t.blockHeight > 0)).length,
  };
  if ((r.totalPages ?? 1) <= 1) return stats;
  // The server's totals also count the P2PKH payments to a P2PK script's key: keep its lower bounds.
  if (!a.hasAddressFormat) return { ...stats, partial: true };
  const all = r.txs + r.unconfirmedTxs;
  const unconfirmed = Number(r.unconfirmedBalance ?? 0);
  const totalSent = Number(r.totalSent ?? 0);
  return {
    txCount: all,
    // each transaction pays to the address or spends one of its outputs: at least half paid to it
    fundedTxoCount: Math.max(stats.fundedTxoCount, Math.ceil(all / 2)),
    spentTxoCount: Math.max(stats.spentTxoCount, totalSent > 0 || unconfirmed < 0 ? 1 : 0),
    fundedSum: Number(r.totalReceived ?? 0) + Math.max(unconfirmed, 0),
    spentSum: totalSent + Math.max(-unconfirmed, 0),
    balance: Number(r.balance) + unconfirmed,
    mempoolTxCount: r.unconfirmedTxs,
    partial: true,
  };
}

/**
 * Blockbook client (the indexer behind Trezor Suite) over its WebSocket API. Its REST API usually
 * sends no CORS headers, so browsers can't read it; the WebSocket has no such restriction and
 * pipelines requests like Electrum. Each address is one getAccountInfo request with full
 * transactions, which carry the output scripts and spent outpoints needed for the counts.
 */
export class BlockbookBackend implements Backend {
  readonly kind = 'blockbook';
  readonly label: string;
  private ws: WebSocket | null = null;
  private nextId = 1;
  private pending = new Map<string, Pending>();
  private limiter: Limiter;
  private ping: ReturnType<typeof setInterval> | undefined;
  private closedReason: string | null = null;
  private block0: string | null = null;
  /** The P2PKH and P2PK lookups of a key go to the same address, so share them. */
  private lookups = new Map<string, Promise<BlockbookAddress>>();

  constructor(
    private server: string,
    private net: BTC_NETWORK,
    concurrency: number,
  ) {
    this.label = server.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
    this.limiter = new Limiter(Math.max(concurrency * 2, 4));
  }

  private connect(signal: AbortSignal): Promise<void> {
    const url = blockbookSocketUrl(this.server);
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      const fail = (msg: string) => {
        this.closedReason = msg;
        for (const p of this.pending.values()) p.reject(new BackendError(msg, true));
        this.pending.clear();
        reject(new BackendError(msg));
      };
      const onAbort = () => ws.close();
      signal.addEventListener('abort', onAbort, { once: true });
      ws.onopen = () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
      ws.onerror = () => fail(`Could not connect to ${this.label}`);
      ws.onclose = (ev) => {
        clearInterval(this.ping);
        fail(ev.reason || `Connection to ${this.label} closed`);
      };
      ws.onmessage = (ev) => {
        let msg: { id?: string; data?: { error?: { message?: string } } };
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        const p = msg.id == null ? undefined : this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id!);
        if (msg.data?.error) p.reject(new BackendError(msg.data.error.message ?? 'Blockbook returned an error'));
        else p.resolve(msg.data);
      };
    });
  }

  private call<T>(method: string, params: object, signal?: AbortSignal): Promise<T> {
    return this.limiter.run(
      () =>
        new Promise<T>((resolve, reject) => {
          if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            return reject(new BackendError(this.closedReason ?? 'Blockbook connection is not open'));
          }
          const id = String(this.nextId++);
          this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
          this.ws.send(JSON.stringify({ id, method, params }));
        }),
      signal,
    );
  }

  async init(signal: AbortSignal): Promise<number> {
    await this.connect(signal);
    const info = await this.call<{ bestHeight: number; block0Hash?: string }>('getInfo', {});
    this.block0 = info.block0Hash ?? null;
    // idle WebSockets get closed by proxies; Trezor Suite pings Blockbook the same way
    this.ping = setInterval(() => this.call('ping', {}).catch(() => {}), 50_000);
    return info.bestHeight;
  }

  async genesis(): Promise<string | null> {
    if (this.block0) return this.block0;
    const r = await this.call<{ hash?: string }>('getBlockHash', { height: 0 }).catch(() => null);
    return r?.hash ?? null;
  }

  /**
   * Blockbook files bare P2PK outputs under the P2PKH address of the same key, so P2PK scripts are
   * looked up by that address and blockbookStats() tells the two apart.
   */
  private descriptor(a: DerivedAddress): string {
    return a.hasAddressFormat ? a.address : p2pkh(hex.decode(a.publicKey), this.net).address!;
  }

  private lookup(a: DerivedAddress, signal: AbortSignal): Promise<BlockbookAddress> {
    const descriptor = this.descriptor(a);
    let p = this.lookups.get(descriptor);
    if (!p) {
      p = this.call<BlockbookAddress>('getAccountInfo', { descriptor, details: 'txs', pageSize: PAGE_SIZE }, signal);
      p.catch(() => this.lookups.delete(descriptor));
      this.lookups.set(descriptor, p);
    }
    return p;
  }

  async stats(a: DerivedAddress, signal: AbortSignal): Promise<AddressStats> {
    return blockbookStats(a, await this.lookup(a, signal));
  }

  async history(a: DerivedAddress, signal: AbortSignal): Promise<HistoryItem[]> {
    const r = await this.lookup(a, signal);
    return matchScript(a.scriptPubKey, r.transactions ?? []).txs.map((t) => ({
      txid: t.txid,
      height: t.blockHeight > 0 ? t.blockHeight : null,
      time: t.blockHeight > 0 ? (t.blockTime ?? null) : null,
    }));
  }

  close() {
    clearInterval(this.ping);
    this.closedReason = 'closed';
    this.lookups.clear();
    this.ws?.close();
    this.ws = null;
  }
}
