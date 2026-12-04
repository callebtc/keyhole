import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { electrumPresetsFor, NETWORKS, type NetworkId } from '../lib/networks';
import type { ScriptType } from '../lib/scriptTypes';

export type BackendKind = 'esplora' | 'electrum' | 'blockbook';

export interface ElectrumSetting {
  server: string;
  tls: boolean;
}

export interface Settings {
  network: NetworkId;
  backend: BackendKind;
  esploraUrl: Record<NetworkId, string>;
  electrum: Record<NetworkId, ElectrumSetting>;
  blockbookUrl: Record<NetworkId, string>;
  gap: number;
  concurrency: number;
  scriptTypes: ScriptType[];
  paths: string[];
  taprootExposed: boolean;
  unit: 'btc' | 'sats';
}

export const MAX_GAP = 500;

const ids = Object.keys(NETWORKS) as NetworkId[];

export const DEFAULT_SETTINGS: Settings = {
  network: 'mainnet',
  backend: 'esplora',
  esploraUrl: Object.fromEntries(ids.map((n) => [n, NETWORKS[n].esplora])) as Record<NetworkId, string>,
  electrum: Object.fromEntries(
    ids.map((n) => {
      const p = electrumPresetsFor(NETWORKS[n])[0];
      return [n, { server: p?.server ?? '', tls: p?.tls ?? true }];
    }),
  ) as Record<NetworkId, ElectrumSetting>,
  blockbookUrl: Object.fromEntries(ids.map((n) => [n, NETWORKS[n].blockbookPresets[0]?.url ?? ''])) as Record<NetworkId, string>,
  gap: 10,
  concurrency: 2,
  scriptTypes: ['p2wpkh', 'p2tr', 'p2sh-p2wpkh', 'p2pkh', 'p2pk'],
  paths: ['0/*', '1/*'],
  taprootExposed: true,
  unit: 'btc',
};

interface SettingsStore extends Settings {
  set: (patch: Partial<Settings>) => void;
  reset: () => void;
}

export const useSettings = create<SettingsStore>()(
  persist(
    (set) => ({
      ...DEFAULT_SETTINGS,
      set: (patch) => set(patch),
      reset: () => set(DEFAULT_SETTINGS),
    }),
    {
      name: 'reuse-scanner.settings',
      version: 1,
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<Settings>;
        return {
          ...current,
          ...p,
          esploraUrl: { ...current.esploraUrl, ...p.esploraUrl },
          electrum: { ...current.electrum, ...p.electrum },
          blockbookUrl: { ...current.blockbookUrl, ...p.blockbookUrl },
        };
      },
    },
  ),
);

export const clampGap = (n: number) => Math.max(1, Math.min(MAX_GAP, Math.round(n) || 1));
