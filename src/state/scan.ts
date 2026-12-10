import { create } from 'zustand';
import { toast } from 'sonner';
import { Deriver, MultisigDeriver, type AddressDeriver } from '../lib/derive';
import { NETWORKS, networkForGenesis, type NetworkId } from '../lib/networks';
import { parseWallet, scanPlan, type ParsedWallet } from '../lib/xpub';
import type { Backend } from '../lib/backends/types';
import { EsploraBackend } from '../lib/backends/esplora';
import { ElectrumBackend } from '../lib/backends/electrum';
import { BlockbookBackend } from '../lib/backends/blockbook';
import { isAbort } from '../lib/backends/limiter';
import {
  branchId,
  newBranch,
  parseTemplate,
  scanBranches,
  type BranchSpec,
  type BranchState,
  type FoundAddress,
} from '../lib/scanner';
import type { ScriptType } from '../lib/scriptTypes';
import { clampGap, useSettings, type Settings } from './settings';

export type Phase = 'idle' | 'connecting' | 'scanning' | 'done' | 'stopped' | 'error';

export interface ScanState {
  phase: Phase;
  error: string | null;
  xpub: ParsedWallet | null;
  network: NetworkId;
  backendLabel: string;
  backendKind: Settings['backend'];
  tip: number | null;
  gap: number;
  branches: Record<string, BranchState>;
  branchOrder: string[];
  found: FoundAddress[];
  queries: number;
  /** accumulated scan time across continue runs */
  elapsedMs: number;
  runStartedAt: number | null;
  finishedAt: number | null;
  throttledAt: number | null;
  reportOpen: boolean;
  runs: number;
}

const initial: ScanState = {
  phase: 'idle',
  error: null,
  xpub: null,
  network: 'mainnet',
  backendLabel: '',
  backendKind: 'esplora',
  tip: null,
  gap: 10,
  branches: {},
  branchOrder: [],
  found: [],
  queries: 0,
  elapsedMs: 0,
  runStartedAt: null,
  finishedAt: null,
  throttledAt: null,
  reportOpen: false,
  runs: 0,
};

export const useScan = create<ScanState>()(() => initial);

// ---- controller (module scope, not React state) ----

let abort: AbortController | null = null;
let backend: Backend | null = null;
let deriver: AddressDeriver | null = null;

function makeBackend(s: Settings, network: NetworkId): Backend {
  if (s.backend === 'electrum') return new ElectrumBackend(s.electrum[network], s.concurrency);
  if (s.backend === 'blockbook') return new BlockbookBackend(s.blockbookUrl[network], NETWORKS[network].btc, s.concurrency);
  return new EsploraBackend(s.esploraUrl[network], s.concurrency, () =>
    useScan.setState({ throttledAt: Date.now() }),
  );
}

function specsFor(types: ScriptType[], templates: string[]): BranchSpec[] {
  const out: BranchSpec[] = [];
  for (const t of templates) {
    const prefix = parseTemplate(t);
    for (const scriptType of types) out.push({ scriptType, prefix });
  }
  return out;
}

/** Batches the flood of scanner callbacks into ~10 store updates per second. */
function makeFlusher(isCurrent: () => boolean) {
  let foundBuf: FoundAddress[] = [];
  let dirty = new Set<BranchState>();
  let q = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    if (!isCurrent()) return;
    const s = useScan.getState();
    const branches = { ...s.branches };
    for (const b of dirty) branches[b.id] = { ...b };
    useScan.setState({
      branches,
      found: foundBuf.length ? [...s.found, ...foundBuf] : s.found,
      queries: s.queries + q,
    });
    foundBuf = [];
    dirty = new Set();
    q = 0;
  };
  const schedule = () => {
    if (!timer) timer = setTimeout(flush, 100);
  };
  return {
    hooks: {
      onAddress: (a: FoundAddress) => {
        foundBuf.push(a);
        schedule();
      },
      onBranch: (b: BranchState) => {
        dirty.add(b);
        schedule();
      },
      onQuery: () => {
        q++;
        schedule();
      },
    },
    flushNow: () => {
      if (timer) clearTimeout(timer);
      flush();
    },
  };
}

async function run(branchIds: string[]) {
  const st = useScan.getState();
  const settings = useSettings.getState();
  const controller = new AbortController();
  abort = controller;
  const signal = controller.signal;
  // A reset or a newer scan replaces `abort`; from then on this run must not touch the store.
  const isCurrent = () => abort === controller;
  useScan.setState({ phase: 'connecting', error: null, runStartedAt: Date.now(), finishedAt: null, throttledAt: null });

  try {
    backend?.close();
    backend = makeBackend(settings, st.network);
    useScan.setState({ backendLabel: backend.label, backendKind: backend.kind });
    const tip = await backend.init(signal);
    const genesis = await backend.genesis(signal);
    if (!isCurrent()) return;
    const expected = NETWORKS[st.network];
    if (genesis && genesis !== expected.genesis) {
      const other = networkForGenesis(genesis);
      throw new Error(
        `${backend.label} is a ${other ? other.label : 'different-network'} server, but the scan is set to ${expected.label}. Pick a ${expected.label} server in settings.`,
      );
    }
    useScan.setState({ tip, phase: 'scanning', runs: useScan.getState().runs + 1 });

    // live branch objects: the scanner mutates these; the flusher copies them into the store
    const live = branchIds.map((id) => ({ ...useScan.getState().branches[id] }));
    const { hooks, flushNow } = makeFlusher(isCurrent);
    await scanBranches(live, deriver!, backend, useScan.getState().gap, hooks, signal);
    flushNow();
    if (!isCurrent()) return;

    const after = useScan.getState();
    const now = Date.now();
    const elapsedMs = after.elapsedMs + (now - (after.runStartedAt ?? now));
    if (signal.aborted) {
      useScan.setState({ phase: 'stopped', elapsedMs, runStartedAt: null, finishedAt: now });
      return;
    }
    const failed = Object.values(after.branches).filter((b) => b.status === 'error');
    useScan.setState({
      phase: 'done',
      elapsedMs,
      runStartedAt: null,
      finishedAt: now,
      reportOpen: true,
      error: failed.length
        ? `${failed.length} path${failed.length > 1 ? 's' : ''} failed: ${failed[0].error}. Continue the scan to retry.`
        : null,
    });
  } catch (e) {
    if (!isCurrent()) return;
    const now = Date.now();
    const s = useScan.getState();
    const elapsedMs = s.elapsedMs + (now - (s.runStartedAt ?? now));
    if (isAbort(e) || signal.aborted) {
      useScan.setState({ phase: 'stopped', elapsedMs, runStartedAt: null });
      return;
    }
    const msg = e instanceof Error ? e.message : String(e);
    useScan.setState({ phase: 'error', error: msg, elapsedMs, runStartedAt: null });
    toast.error('Scan failed', { description: msg });
  }
}

export function validateXpub(input: string): { xpub: ParsedWallet | null; error: string | null } {
  try {
    return { xpub: parseWallet(input), error: null };
  } catch (e) {
    return { xpub: null, error: e instanceof Error ? e.message : String(e) };
  }
}

export function startScan(input: string) {
  const settings = useSettings.getState();
  const xpub = parseWallet(input);
  const net = NETWORKS[settings.network];
  if ((xpub.family === 'test') !== net.isTest) {
    const what = xpub.kind === 'multi' ? 'wallet' : 'key';
    throw new Error(
      xpub.family === 'test'
        ? `This is a test-network ${what} (${xpub.prefix}). Switch the network to a testnet in settings.`
        : `This is a mainnet ${what} (${xpub.prefix}). Switch the network to Mainnet in settings.`,
    );
  }
  abort?.abort();

  deriver =
    xpub.kind === 'multi'
      ? new MultisigDeriver({ threshold: xpub.threshold, sorted: xpub.sorted, cosigners: xpub.cosigners.map((c) => c.hdkey) }, net.btc)
      : new Deriver(xpub.hdkey, net.btc);
  const plan = scanPlan(xpub, settings);
  const branches: Record<string, BranchState> = {};
  const order: string[] = [];
  for (const spec of specsFor(plan.types, plan.paths)) {
    const b = newBranch(spec);
    if (!branches[b.id]) order.push(b.id);
    branches[b.id] = b;
  }
  useScan.setState({
    ...initial,
    xpub,
    network: settings.network,
    gap: clampGap(settings.gap),
    branches,
    branchOrder: order,
  });
  void run(order);
}

export function stopScan() {
  abort?.abort(new DOMException('Stopped', 'AbortError'));
}

export interface ContinueOptions {
  gap: number;
  templates: string[];
  scriptTypes: ScriptType[];
}

/** Raises the gap and/or adds derivation paths, then resumes every branch that isn't finished. */
export function continueScan(opts: ContinueOptions) {
  const s = useScan.getState();
  if (!s.xpub || !deriver) return;
  const gap = clampGap(opts.gap);
  const branches = { ...s.branches };
  const order = [...s.branchOrder];
  for (const spec of specsFor(opts.scriptTypes, opts.templates)) {
    const id = branchId(spec);
    if (!branches[id]) {
      branches[id] = newBranch(spec);
      order.push(id);
    }
  }
  const toRun = order.filter((id) => {
    const b = branches[id];
    return b.status !== 'done' || b.unusedRun < gap;
  });
  if (toRun.length === 0) {
    toast('Nothing new to scan', { description: 'Every path has already reached this gap limit.' });
    return;
  }
  useScan.setState({ branches, branchOrder: order, gap, reportOpen: false });
  void run(toRun);
}

export function resetScan() {
  abort?.abort();
  abort = null;
  backend?.close();
  backend = null;
  deriver = null;
  useScan.setState(initial);
}

export function getBackend(): Backend | null {
  return backend;
}
