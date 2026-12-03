import type { DerivedAddress } from '../derive';
import { Limiter, sleep } from './limiter';
import { BackendError, type AddressStats, type Backend, type HistoryItem } from './types';

interface EsploraSide {
  funded_txo_count: number;
  funded_txo_sum: number;
  spent_txo_count: number;
  spent_txo_sum: number;
  tx_count: number;
}
interface EsploraAddress {
  chain_stats: EsploraSide;
  mempool_stats: EsploraSide;
}
interface EsploraTx {
  txid: string;
  status: { confirmed: boolean; block_height?: number; block_time?: number };
}

/**
 * Esplora REST client (mempool.space, blockstream.info, self-hosted mempool/electrs).
 * Uses the /scripthash endpoints for everything so bare P2PK outputs work too.
 */
export class EsploraBackend implements Backend {
  readonly kind = 'esplora';
  readonly label: string;
  private base: string;
  private limiter: Limiter;
  /** onThrottle lets the UI show that the server is rate limiting us */
  constructor(
    base: string,
    private maxConcurrency: number,
    private onThrottle?: (waitMs: number) => void,
  ) {
    this.base = base.replace(/\/+$/, '');
    this.label = this.base.replace(/^https?:\/\//, '');
    this.limiter = new Limiter(maxConcurrency);
  }

  private okStreak = 0;
  private everSucceeded = false;

  /** AIMD: halve parallelism when the server pushes back, add one back after a run of successes. */
  private throttled(wait: number) {
    this.limiter.max = Math.max(1, Math.floor(this.limiter.max / 2));
    this.okStreak = 0;
    this.onThrottle?.(wait);
  }
  private succeeded() {
    this.everSucceeded = true;
    if (++this.okStreak >= 15 && this.limiter.max < this.maxConcurrency) {
      this.limiter.max++;
      this.okStreak = 0;
    }
  }

  private async get<T>(path: string, signal: AbortSignal, as: 'json' | 'text' = 'json'): Promise<T> {
    let attempt = 0;
    for (;;) {
      const backoff = () => Math.min(30_000, 1500 * 2 ** attempt) + Math.random() * 500;
      try {
        const res = await this.limiter.run(
          // public servers tarpit when rate limiting — don't wait on a stalled socket forever
          () => fetch(this.base + path, { signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]) }),
          signal,
        );
        if (res.ok) {
          const body = (as === 'json' ? await res.json() : await res.text()) as T;
          this.succeeded();
          return body;
        }
        if (res.status === 429 || res.status >= 500) {
          const ra = Number(res.headers.get('retry-after'));
          const wait = ra > 0 ? ra * 1000 : backoff();
          if (attempt++ >= 8) throw new BackendError(`Server kept answering ${res.status} for ${path}`);
          this.throttled(wait);
          await sleep(wait, signal);
          continue;
        }
        const body = await res.text().catch(() => '');
        throw new BackendError(`${res.status} ${res.statusText}${body ? ` — ${body.slice(0, 120)}` : ''}`);
      } catch (e) {
        if (signal.aborted || e instanceof BackendError) throw e;
        // A network error after earlier successes is almost always rate limiting: mempool.space
        // answers 429 without CORS headers, so the browser only sees an opaque failure.
        if (!this.everSucceeded && attempt >= 2) {
          throw new BackendError(
            `Could not reach ${this.label}. Check the URL, that the server allows browser requests (CORS), and your connection.`,
          );
        }
        if (attempt++ >= 8) throw new BackendError(`${this.label} stopped responding (${path}). Continue the scan to retry.`);
        const wait = backoff();
        this.throttled(wait);
        await sleep(wait, signal);
      }
    }
  }

  async init(signal: AbortSignal): Promise<number> {
    const h = await this.get<string>('/blocks/tip/height', signal, 'text');
    const n = Number(h);
    if (!Number.isFinite(n)) throw new BackendError(`${this.label} did not return a block height — is this an Esplora API URL ending in /api?`);
    return n;
  }

  async genesis(signal: AbortSignal): Promise<string | null> {
    const h = await this.get<string>('/block-height/0', signal, 'text').catch(() => null);
    return h && /^[0-9a-f]{64}$/.test(h.trim()) ? h.trim() : null;
  }

  async stats(a: DerivedAddress, signal: AbortSignal): Promise<AddressStats> {
    const r = await this.get<EsploraAddress>(`/scripthash/${a.esploraScripthash}`, signal);
    const c = r.chain_stats;
    const m = r.mempool_stats;
    const fundedSum = c.funded_txo_sum + m.funded_txo_sum;
    const spentSum = c.spent_txo_sum + m.spent_txo_sum;
    return {
      txCount: c.tx_count + m.tx_count,
      fundedTxoCount: c.funded_txo_count + m.funded_txo_count,
      spentTxoCount: c.spent_txo_count + m.spent_txo_count,
      fundedSum,
      spentSum,
      balance: fundedSum - spentSum,
      mempoolTxCount: m.tx_count,
    };
  }

  async history(a: DerivedAddress, signal: AbortSignal): Promise<HistoryItem[]> {
    const out: HistoryItem[] = [];
    let last: string | undefined;
    // Esplora pages: first call returns mempool + 25 confirmed, then /chain/:last_seen for more
    for (let page = 0; page < 8; page++) {
      const path = last
        ? `/scripthash/${a.esploraScripthash}/txs/chain/${last}`
        : `/scripthash/${a.esploraScripthash}/txs`;
      const txs = await this.get<EsploraTx[]>(path, signal);
      for (const t of txs) {
        out.push({
          txid: t.txid,
          height: t.status.confirmed ? (t.status.block_height ?? null) : null,
          time: t.status.block_time ?? null,
        });
      }
      const confirmed = txs.filter((t) => t.status.confirmed);
      if (confirmed.length < 25) break;
      last = confirmed[confirmed.length - 1].txid;
    }
    return out;
  }

  close() {}
}
