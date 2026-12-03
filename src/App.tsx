import { useMemo, useState } from 'react';
import { Toaster } from 'sonner';
import NumberFlow from '@number-flow/react';
import { NETWORKS } from './lib/networks';
import { formatBtc } from './lib/format';
import { analyzeAll, summarize, type ReportInput } from './lib/report';
import { resetScan, useScan } from './state/scan';
import { useSettings } from './state/settings';
import { XpubForm } from './components/XpubForm';
import { ScanProgress } from './components/ScanProgress';
import { Results } from './components/Results';
import { ContinuePanel } from './components/ContinuePanel';
import { ReportDialog } from './components/ReportDialog';
import { SettingsDialog } from './components/SettingsDialog';
import { Icon } from './components/ui';

export function App() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const network = useSettings((s) => s.network);
  const backend = useSettings((s) => s.backend);
  const unit = useSettings((s) => s.unit);
  const taprootExposed = useSettings((s) => s.taprootExposed);

  const phase = useScan((s) => s.phase);
  const found = useScan((s) => s.found);
  const branches = useScan((s) => s.branches);
  const order = useScan((s) => s.branchOrder);
  const xpub = useScan((s) => s.xpub);
  const reportOpen = useScan((s) => s.reportOpen);

  const rows = useMemo(() => analyzeAll(found, { taprootExposed }), [found, taprootExposed]);
  const branchList = useMemo(() => order.map((id) => branches[id]), [order, branches]);
  const summary = useMemo(() => summarize(rows, branchList), [rows, branchList]);

  const reportInput: ReportInput | null = useMemo(() => {
    const s = useScan.getState();
    if (!xpub) return null;
    return {
      xpub,
      network: s.network,
      backendLabel: s.backendLabel,
      gap: s.gap,
      elapsedMs: s.elapsedMs,
      finishedAt: s.finishedAt,
      branches: branchList,
      rows,
      summary,
      taprootExposed,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [xpub, rows, summary, branchList, taprootExposed, reportOpen]);

  const started = phase !== 'idle';
  const finished = phase === 'done' || phase === 'stopped' || phase === 'error';
  const net = NETWORKS[network];

  return (
    <>
      <div className="shell">
        <header className="topbar">
          <div className="brand">
            <div className="brand-mark" aria-hidden>
              <Icon.keyhole />
            </div>
            <div>
              <div className="brand-name">Keyhole</div>
              <div className="brand-sub">Bitcoin address reuse & public key exposure scanner</div>
            </div>
          </div>
          <div className="topbar-actions">
            <button
              type="button"
              className="net-pill"
              data-test={net.isTest}
              onClick={() => setSettingsOpen(true)}
              title="Change network and data source"
            >
              <span className="dot" />
              {net.label} · {backend === 'esplora' ? 'Esplora' : 'Electrum'}
            </button>
            {started && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={resetScan}>
                New scan
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={() => setSettingsOpen(true)}>
              <Icon.settings /> Settings
            </button>
          </div>
        </header>

        {!started && (
          <div className="hero">
            <h1>Find coins sitting behind exposed public keys.</h1>
            <p>
              Paste your wallet's extended public key. Keyhole derives every common address type, checks which ones were
              used, and flags addresses that were reused — especially those still holding funds after a spend revealed
              their public key.
            </p>
          </div>
        )}

        <div className={started ? 'section' : undefined}>
          <XpubForm onOpenSettings={() => setSettingsOpen(true)} />
        </div>

        {started && (
          <>
            <div className="section">
              <ScanProgress onReport={() => useScan.setState({ reportOpen: true })} />
            </div>

            <div className="stats">
              <div className="card stat">
                <span className="stat-label">Addresses with activity</span>
                <span className="stat-value">
                  <NumberFlow value={summary.used} />
                </span>
                <span className="stat-sub">of {summary.scanned.toLocaleString('en-US')} checked</span>
              </div>
              <div className="card stat" data-tone="warn" data-active={summary.reused > 0}>
                <span className="stat-label">Reused addresses</span>
                <span className="stat-value">
                  <NumberFlow value={summary.reused} />
                </span>
                <span className="stat-sub">received more than once</span>
              </div>
              <div className="card stat" data-tone="danger" data-active={summary.danger > 0}>
                <span className="stat-label">
                  <Icon.alert /> In danger
                </span>
                <span className="stat-value">
                  <NumberFlow value={summary.danger} />
                </span>
                <span className="stat-sub">funded with an exposed key</span>
              </div>
              <div className="card stat" data-tone="danger" data-active={summary.dangerBalance > 0}>
                <span className="stat-label">Balance at risk</span>
                <span className="stat-value stat-value-amount">
                  <NumberFlow
                    value={unit === 'btc' ? summary.dangerBalance / 1e8 : summary.dangerBalance}
                    format={unit === 'btc' ? { minimumFractionDigits: 8, maximumFractionDigits: 8 } : undefined}
                  />
                  <small>{unit === 'btc' ? 'BTC' : 'sat'}</small>
                </span>
                <span className="stat-sub">
                  of {formatBtc(summary.totalBalance, unit)} found
                </span>
              </div>
            </div>

            <Results rows={rows} />

            {finished && xpub && <ContinuePanel key={useScan.getState().runs} />}
          </>
        )}

        {!started && (
          <div className="explainer">
            <div className="card">
              <span className="badge" data-risk="danger">
                Exposed by output
              </span>
              <h3>P2PK & Taproot</h3>
              <p>
                Bare pay-to-pubkey outputs and Taproot addresses carry the public key itself. It's public the moment coins
                arrive.
              </p>
            </div>
            <div className="card">
              <span className="badge" data-risk="latent">
                Exposed by spending
              </span>
              <h3>P2PKH, P2SH-P2WPKH, P2WPKH</h3>
              <p>
                These only publish a hash. The public key appears on-chain with the first spend — anything left on the
                address after that sits behind a known key.
              </p>
            </div>
            <div className="card">
              <span className="badge" data-risk="reused">
                Reuse
              </span>
              <h3>Why it matters</h3>
              <p>
                Receiving twice to one address links payments together and is how coins end up behind revealed keys —
                the property a future quantum attacker would need.
              </p>
            </div>
          </div>
        )}

        <footer className="footer">
          Read-only: Keyhole never asks for private keys or seeds and cannot move funds.
        </footer>
      </div>

      <ReportDialog
        open={reportOpen}
        onOpenChange={(o) => useScan.setState({ reportOpen: o })}
        input={reportInput}
        unit={unit}
      />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      <Toaster position="bottom-right" richColors closeButton theme="system" />
    </>
  );
}
