import type { AddressStats } from './backends/types';
import type { DerivedAddress } from './derive';
import { SCRIPT_TYPES } from './scriptTypes';

/**
 * danger  – public key is on-chain AND coins are still sitting behind it
 * latent  – reused and still funded, key not yet revealed: the next spend exposes the rest
 * reused  – received more than once, now empty (privacy leak, no funds at risk)
 * clean   – used once
 */
export type Risk = 'danger' | 'latent' | 'reused' | 'clean';

export interface Analysis {
  reused: boolean;
  keyRevealed: boolean;
  revealedBy: 'output' | 'spend' | null;
  risk: Risk;
  headline: string;
  detail: string;
}

export interface AnalysisOptions {
  /** treat Taproot output keys as exposed public keys (quantum threat model) */
  taprootExposed: boolean;
}

export function analyze(a: DerivedAddress, s: AddressStats, opts: AnalysisOptions): Analysis {
  const def = SCRIPT_TYPES[a.scriptType];
  const reused = s.fundedTxoCount > 1;
  const outputExposed = def.exposure === 'output' && (a.scriptType !== 'p2tr' || opts.taprootExposed);
  const spendExposed = s.spentTxoCount > 0;
  const keyRevealed = outputExposed || spendExposed;
  const revealedBy = outputExposed ? 'output' : spendExposed ? 'spend' : null;
  const funded = s.balance > 0;
  // A multisig spend reveals every cosigner key at once.
  const key = def.multisig ? 'public keys' : 'public key';
  const it = def.multisig ? 'them' : 'it';

  let risk: Risk;
  let headline: string;
  let detail: string;

  if (keyRevealed && funded) {
    risk = 'danger';
    headline = revealedBy === 'output' ? `Funded ${def.short} output — key public` : `Funds behind ${def.multisig ? 'revealed public keys' : 'a revealed public key'}`;
    detail =
      revealedBy === 'output'
        ? `${def.short} puts the public key directly in the output, so anyone can see it while these coins remain. Move them to a fresh hashed address.`
        : `This address has already been spent from, which published its ${key}, and it still holds coins. Move the remaining balance to a fresh address.`;
  } else if (reused && funded) {
    risk = 'latent';
    headline = 'Reused and still funded';
    detail =
      `The address received several payments and still holds coins. The ${key} ${def.multisig ? 'are' : 'is'} not on-chain yet, but the first spend will reveal ${it} while other coins remain unless you spend them all together.`;
  } else if (reused) {
    risk = 'reused';
    headline = 'Reused address';
    detail = 'Received more than once. The balance is empty now, but the reuse links these payments together on-chain.';
  } else {
    risk = 'clean';
    headline = funded ? 'Single use, unspent' : 'Single use';
    detail = funded
      ? `Received once and not spent yet — the ${key} ${def.multisig ? 'are' : 'is'} still hidden behind a hash.`
      : `Received once and spent — no coins left behind the revealed ${def.multisig ? 'keys' : 'key'}.`;
  }

  return { reused, keyRevealed, revealedBy, risk, headline, detail };
}

export const RISK_ORDER: Record<Risk, number> = { danger: 0, latent: 1, reused: 2, clean: 3 };
