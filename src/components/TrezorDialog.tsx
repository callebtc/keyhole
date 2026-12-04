import { useEffect, useState } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { NETWORKS, type NetworkId } from '../lib/networks';
import { SCRIPT_TYPES } from '../lib/scriptTypes';
import { readTrezorAccounts, TREZOR_BATCH, type TrezorAccount } from '../lib/trezor';
import { useSettings } from '../state/settings';
import { Icon } from './ui';

/**
 * Reads the account keys of a Trezor (through Trezor Suite) in one request and loads the one the
 * user picks into the key input. The keys stay here for the session, so switching accounts needs
 * no new approval.
 */
export function TrezorDialog({
  open,
  onOpenChange,
  onKey,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onKey: (key: string) => void;
}) {
  const network = useSettings((s) => s.network);
  const [read, setRead] = useState<{ network: NetworkId; accounts: TrezorAccount[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  // keys differ per network (coin type and encoding), so another network starts over
  const accounts = read?.network === network ? read.accounts : [];
  const numbers = [...new Set(accounts.map((a) => a.account))];
  const next = numbers.length ? numbers[numbers.length - 1] + 1 : 1;

  const readMore = async () => {
    setBusy(true);
    setError(null);
    try {
      const more = await readTrezorAccounts(NETWORKS[network], next);
      if (more) setRead({ network, accounts: [...accounts, ...more] });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="backdrop" />
        <Dialog.Popup className="dialog dialog-narrow">
          <div className="dialog-head">
            <div>
              <Dialog.Title className="dialog-title">Import from Trezor</Dialog.Title>
              <Dialog.Description className="dialog-desc">
                {numbers.length
                  ? 'Pick the account to scan. The keys stay on this page, so you can switch accounts without asking the Trezor again.'
                  : `Reads the public keys of accounts #1–${TREZOR_BATCH} of every account type in one request.`}
              </Dialog.Description>
            </div>
            <Dialog.Close className="btn btn-icon" aria-label="Close">
              <Icon.x />
            </Dialog.Close>
          </div>

          <div className="dialog-body privacy-body">
            {numbers.length === 0 && (
              <div className="notice" data-tone="ok">
                <Icon.shield />
                <span>
                  Trezor Suite asks you to approve sharing these public keys. Nothing else leaves the device, and nothing
                  is looked up until you scan.
                </span>
              </div>
            )}
            {numbers.map((n) => (
              <div key={n} className="field">
                <span className="field-title">Account #{n}</span>
                <div className="preset-grid">
                  {accounts
                    .filter((a) => a.account === n)
                    .map((a) => (
                      <button
                        key={a.path}
                        type="button"
                        className="preset-card"
                        title={a.key}
                        onClick={() => {
                          onKey(a.key);
                          onOpenChange(false);
                        }}
                      >
                        <span className="preset-title">{SCRIPT_TYPES[a.type].label}</span>
                        <span className="preset-sub mono">{a.path}</span>
                      </button>
                    ))}
                </div>
              </div>
            ))}
            {error && (
              <div className="notice" data-tone="danger" role="alert">
                <Icon.alert />
                <span>{error}</span>
              </div>
            )}
          </div>

          <div className="dialog-foot">
            <Dialog.Close className="btn btn-ghost">{numbers.length ? 'Close' : 'Cancel'}</Dialog.Close>
            <button type="button" className={numbers.length ? 'btn' : 'btn btn-primary'} disabled={busy} onClick={readMore}>
              {busy ? 'Waiting for Trezor…' : numbers.length ? `Read accounts #${next}–${next + TREZOR_BATCH - 1}` : 'Read accounts'}
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
