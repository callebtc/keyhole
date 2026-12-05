import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Tabs } from '@base-ui/react/tabs';
import { Virtuoso } from 'react-virtuoso';
import type { Risk } from '../lib/analysis';
import type { HistoryItem } from '../lib/backends/types';
import { formatBtcTrimmed as formatBtc, pluralize } from '../lib/format';
import { NETWORKS } from '../lib/networks';
import type { Row } from '../lib/report';
import { SCRIPT_TYPES } from '../lib/scriptTypes';
import { getBackend, useScan } from '../state/scan';
import { useSettings } from '../state/settings';
import { CopyButton, Icon, MiddleTruncate, RISK_LABEL, RiskBadge } from './ui';

type Filter = 'all' | 'danger' | 'reused' | 'clean';

const matches = (f: Filter, r: Row) =>
  f === 'all' ||
  (f === 'danger' && r.analysis.risk === 'danger') ||
  (f === 'reused' && r.analysis.reused) ||
  (f === 'clean' && r.analysis.risk === 'clean');

const RISK_ORDER: Risk[] = ['danger', 'latent', 'reused', 'clean'];

const rowId = (r: Row) => `${r.branchId}#${r.index}`;

/** Receipt counts in the 36px avatar: 1,284 becomes 1.3K. The exact count is in the tooltip. */
const COMPACT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

type Item = { kind: 'head'; risk: Risk; count: number } | { kind: 'row'; row: Row };

/**
 * Wide windows keep the details panel beside the list; narrow ones open it as a full-screen sheet.
 * Same query as the CSS (@media (max-width: 960px)), so the two can never disagree.
 */
const NARROW = '(max-width: 960px)';
function useWide() {
  const [wide, setWide] = useState(() => !window.matchMedia(NARROW).matches);
  useEffect(() => {
    const mq = window.matchMedia(NARROW);
    const onChange = () => setWide(!mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return wide;
}

export function Results({ rows }: { rows: Row[] }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const query = useDeferredValue(q.trim().toLowerCase());
  const [picked, setPicked] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const wide = useWide();
  // Not 'error': a scan that failed may not have checked anything, so "none were found" would mislead.
  const scanEnded = useScan((s) => s.phase === 'done' || s.phase === 'stopped');

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: rows.length, danger: 0, reused: 0, clean: 0 };
    for (const r of rows) for (const f of ['danger', 'reused', 'clean'] as const) if (matches(f, r)) c[f]++;
    return c;
  }, [rows]);

  const visible = useMemo(
    () =>
      rows.filter(
        (r) =>
          matches(filter, r) &&
          (!query || r.address.toLowerCase().includes(query) || r.path.includes(query) || r.publicKey.includes(query)),
      ),
    [rows, filter, query],
  );

  // Group under a heading per risk, keeping the incoming order (risk, then balance) inside each group.
  const items = useMemo(() => {
    const groups = new Map<Risk, Row[]>(RISK_ORDER.map((k) => [k, []]));
    for (const r of visible) groups.get(r.analysis.risk)!.push(r);
    const out: Item[] = [];
    for (const [risk, list] of groups) {
      if (!list.length) continue;
      out.push({ kind: 'head', risk, count: list.length });
      for (const row of list) out.push({ kind: 'row', row });
    }
    return out;
  }, [visible]);

  // Keep the first address selected once one appears, so the panel isn't empty and doesn't jump
  // to a new top row (and fetch its history) every time the scan finds another one.
  useEffect(() => {
    if (picked === null && visible.length) setPicked(rowId(visible[0]));
  }, [picked, visible]);

  const selected = useMemo(() => visible.find((r) => rowId(r) === picked) ?? visible[0], [visible, picked]);
  const showDetail = !!selected && (wide || sheetOpen);

  const pick = useCallback((id: string) => {
    setPicked(id);
    if (window.matchMedia(NARROW).matches) setSheetOpen(true);
  }, []);

  useEffect(() => {
    if (wide) setSheetOpen(false);
  }, [wide]);

  return (
    <section>
      <div className="section-head">
        <h2>Addresses that ever held funds</h2>
        <span className="faint num" style={{ fontSize: 13 }}>
          sorted by risk, then balance
        </span>
      </div>
      <div className="toolbar">
        <Tabs.Root value={filter} onValueChange={(v) => setFilter(v as Filter)}>
          <Tabs.List className="tabs">
            {(
              [
                ['all', 'All'],
                ['danger', 'In danger'],
                ['reused', 'Reused'],
                ['clean', 'Clean'],
              ] as const
            ).map(([v, label]) => (
              <Tabs.Tab key={v} value={v} className="tab">
                {label} <span className="count">{counts[v].toLocaleString('en-US')}</span>
              </Tabs.Tab>
            ))}
            <Tabs.Indicator className="tab-indicator" />
          </Tabs.List>
        </Tabs.Root>
        <input
          className="search"
          placeholder="Filter by address, path or key"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          enterKeyHint="search"
        />
      </div>

      <div className="results-split" data-single={!selected || undefined}>
        <div className="results-list">
          {visible.length === 0 ? (
            <div className="empty">
              {rows.length > 0
                ? 'Nothing matches this filter.'
                : scanEnded
                  ? 'No addresses with activity were found.'
                  : 'Addresses with on-chain activity will appear here as they are found.'}
            </div>
          ) : (
            <Virtuoso
              useWindowScroll
              data={items}
              computeItemKey={(_, it) => (it.kind === 'head' ? `h:${it.risk}` : rowId(it.row))}
              increaseViewportBy={400}
              itemContent={(_, it) =>
                it.kind === 'head' ? (
                  <h3 className="group-head">
                    {RISK_LABEL[it.risk]} <small>{it.count.toLocaleString('en-US')}</small>
                  </h3>
                ) : (
                  <AddressItem row={it.row} selected={wide && rowId(it.row) === rowId(selected!)} onPick={pick} />
                )
              }
            />
          )}
        </div>
        {showDetail && (
          <Detail key={rowId(selected)} r={selected} sheet={!wide} onClose={() => setSheetOpen(false)} />
        )}
      </div>
    </section>
  );
}

const AddressItem = memo(function AddressItem({
  row: r,
  selected,
  onPick,
}: {
  row: Row;
  selected: boolean;
  onPick: (id: string) => void;
}) {
  const unit = useSettings((s) => s.unit);
  const risk = r.analysis.risk;
  return (
    <button type="button" className="item" aria-pressed={selected} onClick={() => onPick(rowId(r))}>
      <span className="avatar" data-risk={risk} aria-hidden>
        {risk === 'danger' ? (
          <Icon.alert />
        ) : risk === 'clean' ? (
          <Icon.check />
        ) : (
          <b className="num" title={`Received ${r.stats.fundedTxoCount.toLocaleString('en-US')} times`}>
            {r.stats.fundedTxoCount < 1000 ? r.stats.fundedTxoCount : COMPACT.format(r.stats.fundedTxoCount)}
          </b>
        )}
      </span>
      <span className="item-main">
        <MiddleTruncate className="item-title mono" text={r.address} />
        <span className="item-sub">
          {SCRIPT_TYPES[r.scriptType].short} {r.path}, {r.analysis.headline}
        </span>
      </span>
      <span className="item-aside">
        <span className="item-amount" data-empty={r.stats.balance === 0}>
          {formatBtc(r.stats.balance, unit)}
        </span>
        <small className="num">{pluralize(r.stats.txCount, 'tx')}</small>
      </span>
    </button>
  );
});

function Detail({ r, sheet, onClose }: { r: Row; sheet: boolean; onClose: () => void }) {
  const unit = useSettings((s) => s.unit);
  const network = useScan((s) => s.network);
  const def = SCRIPT_TYPES[r.scriptType];
  const explorer = NETWORKS[network].explorer;
  const exposed = r.scriptType === 'p2tr' ? r.taprootOutputKey! : (r.publicKeys?.join('\n') ?? r.publicKey);
  const link = r.hasAddressFormat ? `${explorer}/address/${r.address}` : null;

  const [hist, setHist] = useState<HistoryItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const b = getBackend();
    if (!b) return;
    const ac = new AbortController();
    b.history(r, ac.signal)
      .then(setHist)
      .catch((e) => !ac.signal.aborted && setErr(e instanceof Error ? e.message : String(e)));
    return () => ac.abort();
    // Keyed on the script, not the row object: rows are rebuilt each time the scan finds another address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.electrumScripthash]);

  const content = (
    <>
      <div className="detail-top">
        <RiskBadge risk={r.analysis.risk} />
        {sheet && (
          <Dialog.Close className="btn btn-icon detail-close" aria-label="Close">
            <Icon.x />
          </Dialog.Close>
        )}
      </div>
      <div className="detail-type">
        {def.label} {r.path}
      </div>
      <div className="detail-amount">{formatBtc(r.stats.balance, unit)}</div>
      <p className="detail-text">{r.analysis.detail}</p>

      <dl className="kv detail-kv">
        {r.hasAddressFormat && (
          <div>
            <dt>Address</dt>
            <dd className="mono">{r.address}</dd>
            <CopyButton value={r.address} label="Copy address" />
          </div>
        )}
        {r.publicKeys ? (
          <>
            <div>
              <dt>Cosigner keys</dt>
              <dd className="mono">
                {r.publicKeys.map((k) => (
                  <div key={k}>{k}</div>
                ))}
              </dd>
              <CopyButton value={exposed} label="Copy public keys" icon="key" />
            </div>
            <div>
              <dt>{r.scriptType === 'p2sh' ? 'Redeem script' : 'Witness script'}</dt>
              <dd className="mono">{r.script}</dd>
              <CopyButton value={r.script!} label={r.scriptType === 'p2sh' ? 'Copy redeem script' : 'Copy witness script'} />
            </div>
          </>
        ) : (
          <div>
            <dt>{r.scriptType === 'p2tr' ? 'Internal key' : 'Public key'}</dt>
            <dd className="mono">{r.scriptType === 'p2tr' ? r.taprootInternalKey : r.publicKey}</dd>
            <CopyButton
              value={r.scriptType === 'p2tr' ? r.taprootInternalKey! : r.publicKey}
              label="Copy public key"
              icon="key"
            />
          </div>
        )}
        {r.scriptType === 'p2tr' && (
          <div>
            <dt>Output key (on-chain)</dt>
            <dd className="mono">{exposed}</dd>
            <CopyButton value={exposed} label="Copy output key" icon="key" />
          </div>
        )}
        <div>
          <dt>scriptPubKey</dt>
          <dd className="mono">{r.scriptPubKey}</dd>
          <CopyButton value={r.scriptPubKey} label="Copy script" />
        </div>
        <div>
          <dt>{r.publicKeys ? 'Keys on-chain' : 'Key on-chain'}</dt>
          <dd>
            {r.analysis.revealedBy === 'output'
              ? 'Yes — part of the output script'
              : r.analysis.revealedBy === 'spend'
                ? `Yes — revealed by ${pluralize(r.stats.spentTxoCount, 'spend')}`
                : 'No — only its hash is public'}
          </dd>
        </div>
        <div>
          <dt>Activity</dt>
          <dd className="num">
            {pluralize(r.stats.txCount, 'transaction')}, received {formatBtc(r.stats.fundedSum, unit)} in{' '}
            {pluralize(r.stats.fundedTxoCount, 'output')}, spent {r.stats.spentTxoCount}
            {r.stats.mempoolTxCount > 0 && `, ${r.stats.mempoolTxCount} unconfirmed`}
            {r.stats.partial && ', history truncated, counts are lower bounds'}
          </dd>
        </div>
      </dl>

      <div className="history">
        {link && (
          <a href={link} target="_blank" rel="noreferrer">
            Open in explorer
          </a>
        )}
        {err && <span className="input-error">{err}</span>}
        {!hist && !err && <span className="faint">Loading transactions…</span>}
        {hist?.slice(0, 40).map((h) => (
          <a key={h.txid} href={`${explorer}/tx/${h.txid}`} target="_blank" rel="noreferrer" className="mono" title={h.txid}>
            {h.txid.slice(0, 8)}…
            {h.height ? <span className="faint"> #{h.height}</span> : <span className="faint"> mempool</span>}
          </a>
        ))}
        {hist && hist.length > 40 && <span className="faint">+{hist.length - 40} more</span>}
      </div>
    </>
  );

  if (!sheet) {
    return (
      <aside className="detail" data-risk={r.analysis.risk} aria-label={r.address}>
        {content}
      </aside>
    );
  }
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Popup className="detail" data-risk={r.analysis.risk} aria-label={r.address}>
          {content}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
