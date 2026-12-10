import type { DerivedAddress } from '../derive';

export interface AddressStats {
  /** number of distinct transactions touching the script (confirmed + mempool) */
  txCount: number;
  /** number of outputs ever paid to the script */
  fundedTxoCount: number;
  /** number of those outputs that have been spent */
  spentTxoCount: number;
  fundedSum: number;
  spentSum: number;
  /** fundedSum - spentSum, including unconfirmed */
  balance: number;
  /** part of txCount that is still unconfirmed */
  mempoolTxCount: number;
  /** true when the history was too large to fetch completely; counts are lower bounds */
  partial?: boolean;
}

export interface HistoryItem {
  txid: string;
  height: number | null;
  time: number | null;
}

export interface Backend {
  readonly kind: 'esplora' | 'electrum' | 'blockbook';
  readonly label: string;
  /** connect / sanity-check the backend; resolves with the current tip height */
  init(signal: AbortSignal): Promise<number>;
  /** genesis block hash of the chain the server follows, or null if it can't tell */
  genesis(signal: AbortSignal): Promise<string | null>;
  stats(a: DerivedAddress, signal: AbortSignal): Promise<AddressStats>;
  history(a: DerivedAddress, signal: AbortSignal): Promise<HistoryItem[]>;
  close(): void;
}

export const EMPTY_STATS: AddressStats = {
  txCount: 0,
  fundedTxoCount: 0,
  spentTxoCount: 0,
  fundedSum: 0,
  spentSum: 0,
  balance: 0,
  mempoolTxCount: 0,
};

export class BackendError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}
