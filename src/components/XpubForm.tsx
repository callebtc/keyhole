import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { NETWORKS } from '../lib/networks';
import { SCRIPT_TYPES } from '../lib/scriptTypes';
import { describeOrigin } from '../lib/xpub';
import { startScan, useScan, validateXpub } from '../state/scan';
import { useSettings } from '../state/settings';
import { NetworkSelect } from './SettingsDialog';
import { Icon } from './ui';
import { PrivacyDialog } from './PrivacyDialog';

/** BIP84 account keys of the public "abandon … about" test mnemonic — heavily reused by people testing wallets. */
const EXAMPLES = {
  main: 'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs',
  test: 'vpub5Y6cjg78GGuNLsaPhmYsiw4gYX3HoQiRBiSwDaBXKUafCt9bNwWQiitDk5VZ5BVxYnQdwoTyXSs2JHRPAgjAvtbBrf8ZhDYe2jWAqvZVnsc',
};

export function XpubForm({ onOpenSettings }: { onOpenSettings: () => void }) {
  const [input, setInput] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const network = useSettings((s) => s.network);
  const setSettings = useSettings((s) => s.set);
  const phase = useScan((s) => s.phase);
  const busy = phase === 'scanning' || phase === 'connecting';
  const net = NETWORKS[network];

  const parsed = useMemo(() => (input.trim() ? validateXpub(input) : null), [input]);
  const x = parsed?.xpub ?? null;
  const mismatch = x ? (x.family === 'test') !== net.isTest : false;

  const scan = () => {
    try {
      startScan(input);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const submit = () => {
    if (!x || mismatch || busy) return;
    // Real addresses get looked up on a third-party server: make the user acknowledge that first.
    if (network === 'mainnet') setConfirmOpen(true);
    else scan();
  };

  return (
    <div className="card xpub-card">
      <label className="xpub-label" htmlFor="xpub">
        <span>Extended public key</span>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          style={{ height: 22, marginRight: -8 }}
          onClick={() => setInput(net.isTest ? EXAMPLES.test : EXAMPLES.main)}
          title="The well-known “abandon … about” test wallet. Its addresses are reused by thousands of people."
        >
          Use an example key
        </button>
      </label>
      <div className="xpub-row">
        <textarea
          id="xpub"
          className="textarea"
          placeholder="xpub…, ypub…, zpub…, tpub…, vpub… or a descriptor like wpkh([fp/84h/0h/0h]xpub…/0/*)"
          value={input}
          spellCheck={false}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
        />
        <div className="xpub-actions">
          <button type="button" className="btn btn-primary btn-lg" disabled={!x || mismatch || busy} onClick={submit}>
            {busy ? 'Scanning…' : 'Scan wallet'}
          </button>
          <span className="faint" style={{ fontSize: 11.5, textAlign: 'center' }}>
            {net.label}
          </span>
        </div>
      </div>

      <div className="xpub-meta" aria-live="polite">
        {parsed?.error && <span className="input-error">{parsed.error}</span>}
        {x && !mismatch && (
          <>
            <span className="chip">
              <b>{x.prefix}</b> {x.family === 'main' ? 'mainnet' : 'test network'}
            </span>
            <span className="chip">
              origin <b className="mono">{describeOrigin(x, net.coinType)}</b>
            </span>
            <span className="chip">
              fingerprint <b className="mono">{x.fingerprint}</b>
            </span>
            {x.hint && (
              <span className="chip">
                prefix suggests <b>{SCRIPT_TYPES[x.hint].label}</b>
              </span>
            )}
            {x.depth !== 3 && (
              <span className="chip" title="Most wallets export account-level keys at depth 3 (m/purpose'/coin'/account').">
                depth <b>{x.depth}</b>
              </span>
            )}
          </>
        )}
        {x && mismatch && (
          <span className="input-warn">
            <Icon.alert />
            {x.family === 'test'
              ? `This ${x.prefix} is a test-network key.`
              : `This ${x.prefix} is a mainnet key.`}
            {x.family === 'test' ? (
              <NetworkSelect value={network} onChange={(n) => setSettings({ network: n })} />
            ) : (
              <button type="button" className="btn btn-sm" onClick={() => setSettings({ network: 'mainnet' })}>
                Switch to Mainnet
              </button>
            )}
          </span>
        )}
      </div>

      <div className="privacy-note">
        <Icon.shield />
        <span>
          Keys are derived in your browser and never sent anywhere. Each derived address is looked up on the server you
          choose, which can link them together and to your IP address. Use a VPN or Tor, or your own mempool or
          Electrum server, for full privacy.
        </span>
      </div>

      <PrivacyDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirm={() => {
          setConfirmOpen(false);
          scan();
        }}
        onOpenSettings={() => {
          setConfirmOpen(false);
          onOpenSettings();
        }}
      />
    </div>
  );
}
