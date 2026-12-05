import type { Backend, AddressStats } from './backends/types';
import { isAbort } from './backends/limiter';
import type { AddressDeriver, DerivedAddress } from './derive';
import type { ScriptType } from './scriptTypes';

export interface BranchSpec {
  scriptType: ScriptType;
  /** non-hardened path below the xpub, before the address index (e.g. [0] for receive) */
  prefix: number[];
}

export type BranchStatus = 'queued' | 'scanning' | 'done' | 'error' | 'stopped';

export interface BranchState {
  id: string;
  spec: BranchSpec;
  /** next index to derive */
  next: number;
  /** consecutive unused addresses at the end of what's been scanned */
  unusedRun: number;
  scanned: number;
  used: number;
  /** highest index that had activity */
  lastUsed: number;
  status: BranchStatus;
  error?: string;
}

export interface FoundAddress extends DerivedAddress {
  branchId: string;
  stats: AddressStats;
}

export const branchId = (s: BranchSpec) => `${s.scriptType}|${s.prefix.join('/')}`;

/** "0/*" -> [0], "*" -> [], "3/1/*" -> [3, 1]. Hardened steps are rejected: they can't be derived from an xpub. */
export function parseTemplate(t: string): number[] {
  const parts = t.trim().replace(/^m\//, '').split('/').filter(Boolean);
  if (parts.length === 0 || parts[parts.length - 1] !== '*') throw new Error('Path must end in /* (e.g. 0/*)');
  return parts.slice(0, -1).map((p) => {
    if (/['hH]$/.test(p)) throw new Error('Hardened steps cannot be derived from an xpub');
    const n = Number(p);
    if (!Number.isInteger(n) || n < 0 || n >= 0x80000000) throw new Error(`Invalid path step "${p}"`);
    return n;
  });
}

export const templateOf = (prefix: number[]) => (prefix.length ? prefix.join('/') + '/*' : '*');

export function newBranch(spec: BranchSpec): BranchState {
  return {
    id: branchId(spec),
    spec,
    next: 0,
    unusedRun: 0,
    scanned: 0,
    used: 0,
    lastUsed: -1,
    status: 'queued',
  };
}

export interface ScanHooks {
  onAddress(a: FoundAddress): void;
  onBranch(b: BranchState): void;
  onQuery(): void;
}

const BATCH = 10;

/**
 * Walks each branch until `gap` consecutive unused addresses are seen.
 * Branches run concurrently; the backend's own limiter bounds request concurrency.
 * Branch state is mutated in place and reported through hooks, so a stopped
 * scan can be resumed (or the gap raised) without rescanning.
 */
export async function scanBranches(
  branches: BranchState[],
  deriver: AddressDeriver,
  backend: Backend,
  gap: number,
  hooks: ScanHooks,
  signal: AbortSignal,
): Promise<void> {
  await Promise.all(
    branches.map(async (b) => {
      if (b.unusedRun >= gap) {
        b.status = 'done';
        hooks.onBranch(b);
        return;
      }
      b.status = 'scanning';
      b.error = undefined;
      hooks.onBranch(b);
      try {
        while (b.unusedRun < gap) {
          if (signal.aborted) throw signal.reason;
          const size = Math.min(BATCH, gap - b.unusedRun);
          const start = b.next;
          const derived = Array.from({ length: size }, (_, k) =>
            deriver.derive(b.spec.scriptType, b.spec.prefix, start + k),
          );
          const results = await Promise.all(
            derived.map((d) =>
              backend.stats(d, signal).then((s) => {
                hooks.onQuery();
                return s;
              }),
            ),
          );
          for (let k = 0; k < size; k++) {
            const s = results[k];
            b.scanned++;
            if (s.txCount > 0) {
              b.used++;
              b.unusedRun = 0;
              b.lastUsed = derived[k].index;
              hooks.onAddress({ ...derived[k], branchId: b.id, stats: s });
            } else {
              b.unusedRun++;
            }
          }
          b.next = start + size;
          hooks.onBranch(b);
        }
        b.status = 'done';
      } catch (e) {
        if (isAbort(e) || signal.aborted) {
          b.status = 'stopped';
        } else {
          b.status = 'error';
          b.error = e instanceof Error ? e.message : String(e);
        }
      }
      hooks.onBranch(b);
    }),
  );
}
