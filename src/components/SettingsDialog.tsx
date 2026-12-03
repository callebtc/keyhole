import { useState } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Select } from '@base-ui/react/select';
import { NETWORKS, NETWORK_ORDER, type NetworkId } from '../lib/networks';
import { SCRIPT_ORDER, SCRIPT_TYPES } from '../lib/scriptTypes';
import { clampGap, MAX_GAP, useSettings } from '../state/settings';
import { useScan } from '../state/scan';
import { Check, Icon, Toggle } from './ui';

export function NetworkSelect({ value, onChange }: { value: NetworkId; onChange: (n: NetworkId) => void }) {
  const items = Object.fromEntries(NETWORK_ORDER.map((n) => [n, NETWORKS[n].label]));
  return (
    <Select.Root items={items} value={value} onValueChange={(v) => v && onChange(v as NetworkId)}>
      <Select.Trigger className="select-trigger" aria-label="Network">
        <Select.Value />
        <Select.Icon>
          <Icon.down />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner sideOffset={6} alignItemWithTrigger={false} style={{ zIndex: 60 }}>
          <Select.Popup className="select-popup">
            <Select.List>
              {NETWORK_ORDER.map((n) => (
                <Select.Item key={n} value={n} className="select-item">
                  <Select.ItemText>{NETWORKS[n].label}</Select.ItemText>
                  <small>{NETWORKS[n].isTest ? 'test' : 'real coins'}</small>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

export function SettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const st = useSettings();
  const scanning = useScan((s) => s.phase === 'scanning' || s.phase === 'connecting');
  const net = NETWORKS[st.network];
  const [gapDraft, setGapDraft] = useState<string | null>(null);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="backdrop" />
        <Dialog.Popup className="dialog">
          <div className="dialog-head">
            <div>
              <Dialog.Title className="dialog-title">Settings</Dialog.Title>
              <Dialog.Description className="dialog-desc">
                Saved in this browser. Changes apply to the next scan or continue.
              </Dialog.Description>
            </div>
            <Dialog.Close className="btn btn-icon" aria-label="Close">
              <Icon.x />
            </Dialog.Close>
          </div>

          <div className="dialog-body">
            <div className="setting-row">
              <div>
                <span className="field-label">Network</span>
                <div className="field-hint" style={{ marginTop: 2 }}>
                  Test networks use tpub / vpub keys and tb1 addresses.
                </div>
              </div>
              <NetworkSelect value={st.network} onChange={(network) => st.set({ network })} />
            </div>

            <div className="setting">
              <div className="setting-row">
                <span className="field-label">Data source</span>
                <div className="segmented" role="radiogroup" aria-label="Backend">
                  {(['esplora', 'electrum'] as const).map((b) => (
                    <button
                      key={b}
                      type="button"
                      role="radio"
                      aria-checked={st.backend === b}
                      data-on={st.backend === b}
                      onClick={() => st.set({ backend: b })}
                    >
                      {b === 'esplora' ? 'mempool / Esplora' : 'Electrum'}
                    </button>
                  ))}
                </div>
              </div>

              {st.backend === 'esplora' ? (
                <>
                  <input
                    className="text-input mono"
                    value={st.esploraUrl[st.network]}
                    spellCheck={false}
                    onChange={(e) => st.set({ esploraUrl: { ...st.esploraUrl, [st.network]: e.target.value } })}
                    aria-label="Esplora API URL"
                  />
                  <div className="presets">
                    {net.esploraPresets.map((p) => (
                      <button
                        key={p.url}
                        type="button"
                        className="preset"
                        data-on={st.esploraUrl[st.network] === p.url}
                        onClick={() => st.set({ esploraUrl: { ...st.esploraUrl, [st.network]: p.url } })}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <div className="field-hint">
                    Any mempool.space or Esplora REST API base URL ending in <span className="mono">/api</span>. Your
                    own instance must allow browser requests (CORS).
                  </div>
                </>
              ) : (
                <>
                  <div className="inline-input">
                    <input
                      className="text-input mono"
                      value={st.electrum[st.network].server}
                      spellCheck={false}
                      placeholder="host:port or wss://host:port"
                      onChange={(e) =>
                        st.set({
                          electrum: { ...st.electrum, [st.network]: { ...st.electrum[st.network], server: e.target.value } },
                        })
                      }
                      aria-label="Electrum server"
                    />
                    <Check
                      on={st.electrum[st.network].tls}
                      title="Use the server's SSL/TLS port (usually 50002)"
                      onChange={(tls) =>
                        st.set({ electrum: { ...st.electrum, [st.network]: { ...st.electrum[st.network], tls } } })
                      }
                    >
                      TLS
                    </Check>
                  </div>
                  <div className="presets">
                    {net.electrumPresets.map((p) => (
                      <button
                        key={p.server}
                        type="button"
                        className="preset"
                        data-on={st.electrum[st.network].server === p.server}
                        onClick={() => st.set({ electrum: { ...st.electrum, [st.network]: { server: p.server, tls: p.tls } } })}
                        title={p.note}
                      >
                        {p.server} {p.note && <small>{p.note}</small>}
                      </button>
                    ))}
                  </div>
                  <div className="field-hint">
                    Browsers can't open TCP sockets, so <span className="mono">host:port</span> servers are reached
                    through the small bridge built into this app's server. Fulcrum servers with WebSocket enabled can be
                    used directly with a <span className="mono">wss://</span> URL.
                  </div>
                </>
              )}
            </div>

            <div className="setting-row">
              <div>
                <span className="field-label">Gap limit</span>
                <div className="field-hint" style={{ marginTop: 2 }}>
                  Stop a path after this many unused addresses in a row (1–{MAX_GAP}).
                </div>
              </div>
              <input
                className="number-input"
                style={{ width: 96 }}
                type="number"
                min={1}
                max={MAX_GAP}
                value={gapDraft ?? st.gap}
                onChange={(e) => setGapDraft(e.target.value)}
                onBlur={() => {
                  if (gapDraft != null) st.set({ gap: clampGap(Number(gapDraft)) });
                  setGapDraft(null);
                }}
              />
            </div>

            <div className="setting-row">
              <div>
                <span className="field-label">Parallel requests</span>
                <div className="field-hint" style={{ marginTop: 2 }}>
                  Public servers rate-limit hard — keep 2–3 for mempool.space. Your own node can take 16+.
                </div>
              </div>
              <input
                className="number-input"
                style={{ width: 96 }}
                type="number"
                min={1}
                max={32}
                value={st.concurrency}
                onChange={(e) => st.set({ concurrency: Math.max(1, Math.min(32, Number(e.target.value) || 1)) })}
              />
            </div>

            <div className="setting">
              <span className="field-label" style={{ margin: 0 }}>
                Script types to derive
              </span>
              <div className="checks">
                {SCRIPT_ORDER.map((t) => (
                  <Check
                    key={t}
                    on={st.scriptTypes.includes(t)}
                    title={SCRIPT_TYPES[t].description}
                    onChange={(on) =>
                      st.set({
                        scriptTypes: on
                          ? SCRIPT_ORDER.filter((x) => x === t || st.scriptTypes.includes(x))
                          : st.scriptTypes.filter((x) => x !== t),
                      })
                    }
                  >
                    {SCRIPT_TYPES[t].short}
                    <span className="faint">{SCRIPT_TYPES[t].bip}</span>
                  </Check>
                ))}
              </div>
              <div className="field-hint">
                Every type is derived from the same keys, so coins sent to any format are found regardless of what the
                wallet uses. Uncompressed variants only matter for very old wallets.
              </div>
            </div>

            <div className="setting-row">
              <div>
                <span className="field-label">Count Taproot keys as exposed</span>
                <div className="field-hint" style={{ marginTop: 2, maxWidth: '52ch' }}>
                  A Taproot address contains its (tweaked) public key, like P2PK. Turn off if you don't consider that a
                  risk.
                </div>
              </div>
              <Toggle label="Taproot exposed" checked={st.taprootExposed} onChange={(taprootExposed) => st.set({ taprootExposed })} />
            </div>

            <div className="setting-row">
              <span className="field-label">Amounts in</span>
              <div className="segmented">
                {(['btc', 'sats'] as const).map((u) => (
                  <button key={u} type="button" data-on={st.unit === u} onClick={() => st.set({ unit: u })}>
                    {u === 'btc' ? 'BTC' : 'sats'}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="dialog-foot">
            <button type="button" className="btn btn-ghost" onClick={() => st.reset()} disabled={scanning}>
              Reset to defaults
            </button>
            <Dialog.Close className="btn btn-primary">Done</Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
