import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { Toaster } from 'sonner';
import NumberFlow from '@number-flow/react';
import { NETWORKS } from './lib/networks';
import { serverHost } from './lib/server';
import { formatBtcTrimmed } from './lib/format';
import { analyzeAll, summarize, type ReportInput } from './lib/report';
import { resetScan, useScan } from './state/scan';
import { useSettings } from './state/settings';
import { XpubForm } from './components/XpubForm';
import { ScanProgress } from './components/ScanProgress';
import { Results } from './components/Results';
import { ContinuePanel } from './components/ContinuePanel';
import { ReportDialog } from './components/ReportDialog';
import { SettingsDialog } from './components/SettingsDialog';
import { ServerDialog } from './components/ServerDialog';
import { Icon } from './components/ui';
import { LearnMore } from './components/LearnMore';
import { ThemeButton } from './components/ThemeButton';
import { GitHubWithHint } from './components/LocalHint';
import { useTheme } from './state/theme';

export function App() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [serverOpen, setServerOpen] = useState(false);
  const [themeHint, setThemeHint] = useState<string | null>(null);
  const hintTimer = useRef<number | undefined>(undefined);
  const showThemeHint = (hint: string) => {
    setThemeHint(hint);
    clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setThemeHint(null), 1600);
  };
  const resolvedTheme = useTheme((s) => s.resolved);
  const network = useSettings((s) => s.network);
  const backend = useSettings((s) => s.backend);
  const configuredServer = useSettings((s) => (s.backend === 'electrum' ? s.electrum[s.network].server : s.esploraUrl[s.network]));
  const scanServer = useScan((s) => s.backendLabel);
  const scanNetwork = useScan((s) => s.network);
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
  // The server in the top bar: the one the current results came from, otherwise the one the next scan will use.
  const shownNet = started && scanServer ? NETWORKS[scanNetwork] : net;
  const shownHost = serverHost(started && scanServer ? scanServer : configuredServer) || (backend === 'esplora' ? 'Esplora' : 'Electrum');

  // The background glow follows the scan: warm on the landing page, grey while scanning,
  // then the verdict. Reused-only results get the reuse colour rather than an all-clear green.
  const glow = !started
    ? 'idle'
    : !finished || phase === 'error'
      ? 'scanning'
      : summary.danger > 0
        ? 'danger'
        : summary.reused > 0
          ? 'reused'
          : 'clean';

  return (
    <>
      <div className="glow" data-glow={glow} aria-hidden>
        <i />
      </div>
      <div className="shell">
        <header className="topbar">
          <div className="brand">
            <ThemeButton onChange={showThemeHint} />
            <button type="button" className="brand-name" onClick={() => { resetScan(); window.scrollTo({ top: 0 }); }}>
              Keyhole
            </button>
            <span className="brand-sub" key={themeHint ?? 'sub'} data-hint={themeHint ? true : undefined}>
              {themeHint ?? 'Bitcoin address reuse scanner'}
            </span>
          </div>
          <div className="topbar-actions">
            <button
              type="button"
              className="net-pill"
              data-test={shownNet.isTest}
              onClick={() => setServerOpen(true)}
              title={`${shownNet.label}, ${shownHost}`}
            >
              <span className="dot" />
              <span className="net-text">
                <span className="net-label">{shownNet.label}, </span>
                {shownHost}
              </span>
            </button>
            {started && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={resetScan}>
                New scan
              </button>
            )}
            <button type="button" className="btn btn-sm btn-ghost" aria-label="Settings" onClick={() => setSettingsOpen(true)}>
              <Icon.settings /> <span className="btn-label">Settings</span>
            </button>
            <GitHubWithHint show={!started} />
          </div>
        </header>

        {!started && (
          <div className="hero">
            <h1>Find coins sitting behind exposed public keys.</h1>
            <p>
              Paste your wallet's extended public key to find reused addresses and funds behind public keys that are
              already on-chain.
            </p>
          </div>
        )}

        <div className={started ? 'section' : undefined}>
          <XpubForm landing={!started} onOpenSettings={() => setServerOpen(true)} />
        </div>

        {started && (
          <>
            <div className="section">
              <ScanProgress onReport={() => useScan.setState({ reportOpen: true })} />
            </div>

            <div className="summary">
              <div className="summary-card summary-hero" data-tone="danger" data-active={summary.dangerBalance > 0}>
                <span className="stat-label">Balance at risk</span>
                <span
                  className="stat-value"
                  // Character count, so CSS can shrink long amounts to fit instead of cutting them off.
                  style={{ '--chars': formatBtcTrimmed(summary.dangerBalance, unit).length } as CSSProperties}
                >
                  <NumberFlow
                    value={unit === 'btc' ? summary.dangerBalance / 1e8 : summary.dangerBalance}
                    format={unit === 'btc' ? { minimumFractionDigits: 0, maximumFractionDigits: 8 } : undefined}
                  />
                  <small>{unit === 'btc' ? 'BTC' : 'sat'}</small>
                </span>
                <span className="stat-sub">of {formatBtcTrimmed(summary.totalBalance, unit)} found</span>
              </div>
              <div className="summary-card" data-tone="danger" data-active={summary.danger > 0}>
                <span className="stat-label">In danger</span>
                <span className="stat-value">
                  <NumberFlow value={summary.danger} />
                </span>
                <span className="stat-sub">funded with an exposed key</span>
              </div>
              <div className="summary-card" data-tone="warn" data-active={summary.reused > 0}>
                <span className="stat-label">Reused addresses</span>
                <span className="stat-value">
                  <NumberFlow value={summary.reused} />
                </span>
                <span className="stat-sub">received more than once</span>
              </div>
              <div className="summary-card">
                <span className="stat-label">Addresses with activity</span>
                <span className="stat-value">
                  <NumberFlow value={summary.used} />
                </span>
                <span className="stat-sub">of {summary.scanned.toLocaleString('en-US')} checked</span>
              </div>
            </div>

            <Results rows={rows} />

            {finished && xpub && <ContinuePanel key={useScan.getState().runs} />}
          </>
        )}

        {!started && <LearnMore />}

        <footer className="footer">
          <Icon.shield />
          Runs locally in your browser.
        </footer>
      </div>

      <ReportDialog
        open={reportOpen}
        onOpenChange={(o) => useScan.setState({ reportOpen: o })}
        input={reportInput}
        unit={unit}
      />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      <ServerDialog
        open={serverOpen}
        onOpenChange={setServerOpen}
        onOpenSettings={() => {
          setServerOpen(false);
          setSettingsOpen(true);
        }}
      />
      <Toaster position="bottom-right" richColors closeButton theme={resolvedTheme} />
    </>
  );
}
