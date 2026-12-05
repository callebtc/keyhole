import type { ReactNode } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { ConcurrencyField, ConnectionGroup, Group } from './SettingsDialog';
import { Icon } from './ui';

/** Common problems when pointing Keyhole at your own node, most of them about reaching it at all. */
const FAQ: { q: string; a: ReactNode }[] = [
  {
    q: 'My node’s .local address won’t connect',
    a: (
      <>
        Names like <span className="mono">umbrel.local</span> only work on the same home network as the node. Away from
        home, use the address your VPN gives it. With Tailscale that’s the node’s machine name, for example{' '}
        <span className="mono">umbrel:50001</span>, or its 100.x.x.x address.
      </>
    ),
  },
  {
    q: 'Should TLS be on?',
    a: (
      <>
        Match your node’s Electrum settings. If SSL is disabled there, as it often is on Umbrel, leave TLS off and use
        port 50001. Turn TLS on only for a TLS port, usually 50002. Over Tailscale the connection is already encrypted.
      </>
    ),
  },
  {
    q: 'Can I use my node’s Tor (.onion) address?',
    a: <>No. Keyhole can’t connect through Tor. Use the node’s local or Tailscale address instead.</>,
  },
  {
    q: 'host:port works when I run Keyhole myself, but not on the website',
    a: (
      <>
        Browsers can’t open a raw connection to an Electrum port. Keyhole running on your own computer has a built-in
        bridge that makes the connection for it. The website can only reach Electrum servers with a{' '}
        <span className="mono">wss://</span> address.
      </>
    ),
  },
  {
    q: 'The mempool app on my node can’t be reached',
    a: (
      <>
        Check that the address ends in <span className="mono">/api</span>. The browser also only lets Keyhole read from
        servers that allow requests from other sites (CORS). If yours doesn’t, connect to the node’s Electrum server
        instead, which doesn’t need that.
      </>
    ),
  },
  {
    q: 'How do I know it’s connected?',
    a: <>Start a scan. Once the server answers, the progress line shows its name and the current block height.</>,
  },
];

/** Opened from the server pill in the top bar: just where lookups go, plus help reaching your own node. */
export function ServerDialog({
  open,
  onOpenChange,
  onOpenSettings,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onOpenSettings: () => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="backdrop" />
        <Dialog.Popup className="dialog">
          <div className="dialog-head">
            <div>
              <Dialog.Title className="dialog-title">Server</Dialog.Title>
              <Dialog.Description className="dialog-desc">
                Where Keyhole looks up your addresses. Changes apply to the next scan.
              </Dialog.Description>
            </div>
            <Dialog.Close className="btn btn-icon" aria-label="Close">
              <Icon.x />
            </Dialog.Close>
          </div>

          <div className="dialog-body settings">
            <ConnectionGroup>
              <ConcurrencyField />
            </ConnectionGroup>

            <Group title="Troubleshooting">
              <div className="faq">
                {FAQ.map((f) => (
                  <details key={f.q} className="faq-item">
                    <summary>
                      {f.q}
                      <Icon.down />
                    </summary>
                    <p>{f.a}</p>
                  </details>
                ))}
              </div>
            </Group>
          </div>

          <div className="dialog-foot">
            <button type="button" className="btn btn-ghost" onClick={onOpenSettings}>
              All settings
            </button>
            <Dialog.Close className="btn btn-primary">Done</Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
