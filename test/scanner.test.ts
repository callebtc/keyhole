import { describe, expect, it } from 'vitest';
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import { Deriver, type DerivedAddress } from '../src/lib/derive';
import { NETWORKS } from '../src/lib/networks';
import { EMPTY_STATS, type Backend } from '../src/lib/backends/types';
import { newBranch, scanBranches, type FoundAddress } from '../src/lib/scanner';

const root = HDKey.fromMasterSeed(mnemonicToSeedSync('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'));
const deriver = new Deriver(root.derive("m/84'/0'/0'"), NETWORKS.mainnet.btc);

/** Fake chain: the given receive indexes have one tx each. */
function fake(used: number[]): Backend & { calls: number } {
  const set = new Set(used);
  const b = {
    kind: 'esplora' as const,
    label: 'fake',
    calls: 0,
    init: async () => 1,
    genesis: async () => null,
    history: async () => [],
    close() {},
    async stats(a: DerivedAddress) {
      b.calls++;
      await new Promise((r) => setTimeout(r, 0));
      return set.has(a.index) && a.path.startsWith('0/') ? { ...EMPTY_STATS, txCount: 1, fundedTxoCount: 1 } : { ...EMPTY_STATS };
    },
  };
  return b;
}

const run = async (backend: Backend, branches: ReturnType<typeof newBranch>[], gap: number, signal = new AbortController().signal) => {
  const found: FoundAddress[] = [];
  await scanBranches(branches, deriver, backend, gap, { onAddress: (a) => found.push(a), onBranch: () => {}, onQuery: () => {} }, signal);
  return found;
};

describe('gap-limit scanning', () => {
  it('stops after `gap` unused in a row and finds activity before it', async () => {
    const be = fake([0, 3, 9]);
    const b = newBranch({ scriptType: 'p2wpkh', prefix: [0] });
    const found = await run(be, [b], 5);
    expect(found.map((f) => f.index)).toEqual([0, 3]); // 4..8 is a gap of 5 → index 9 is never reached
    expect(b.status).toBe('done');
    expect(b.unusedRun).toBeGreaterThanOrEqual(5);
  });

  it('raising the gap resumes without rescanning', async () => {
    const be = fake([0, 3, 9, 25]);
    const b = newBranch({ scriptType: 'p2wpkh', prefix: [0] });
    await run(be, [b], 5);
    const before = b.scanned;
    const callsBefore = be.calls;
    const found = await run(be, [b], 20);
    expect(found.map((f) => f.index)).toEqual([9, 25]);
    expect(be.calls - callsBefore).toBe(b.scanned - before); // every new query was a new index
    expect(b.next).toBe(b.scanned);
  });

  it('a stopped branch resumes where it left off', async () => {
    const be = fake(Array.from({ length: 200 }, (_, i) => i));
    const b = newBranch({ scriptType: 'p2wpkh', prefix: [0] });
    const ac = new AbortController();
    setTimeout(() => ac.abort(new DOMException('Stopped', 'AbortError')), 5);
    await run(be, [b], 10, ac.signal);
    expect(b.status).toBe('stopped');
    const at = b.next;
    expect(at).toBeGreaterThan(0);
    const found = await run(be, [b], 10);
    expect(found[0].index).toBe(at);
    expect(b.status).toBe('done');
    expect(b.lastUsed).toBe(199);
  });

  it('records errors per branch without failing the others', async () => {
    const be = fake([0]);
    const orig = be.stats.bind(be);
    be.stats = async (a, s) => {
      if (a.scriptType === 'p2tr') throw new Error('boom');
      return orig(a, s);
    };
    const ok = newBranch({ scriptType: 'p2wpkh', prefix: [0] });
    const bad = newBranch({ scriptType: 'p2tr', prefix: [0] });
    await run(be, [ok, bad], 5);
    expect(ok.status).toBe('done');
    expect(bad.status).toBe('error');
    expect(bad.error).toBe('boom');
  });
});
