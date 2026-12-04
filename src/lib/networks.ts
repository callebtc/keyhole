export interface BTC_NETWORK { bech32: string; pubKeyHash: number; scriptHash: number; wif: number }

export type NetworkId = 'mainnet' | 'testnet' | 'testnet4' | 'signet' | 'mutinynet' | 'regtest';

/**
 * Browsers can't open TCP sockets, so plain host:port Electrum servers are reached
 * through a WebSocket bridge that only exists when Keyhole runs on its own server
 * (npm run dev / preview). Static builds (GitHub Pages) set VITE_ELECTRUM_BRIDGE=off
 * and can only use servers that speak Electrum over WebSocket directly.
 */
export const HAS_ELECTRUM_BRIDGE = import.meta.env.VITE_ELECTRUM_BRIDGE !== 'off';

export const isDirectElectrum = (server: string) => /^wss?:\/\//i.test(server.trim());

export interface ElectrumPreset {
  /** host:port, or a full ws:// / wss:// URL for servers that speak Electrum over WebSocket */
  server: string;
  tls: boolean;
  note?: string;
}

export interface NetworkDef {
  id: NetworkId;
  label: string;
  short: string;
  /** true for every network that uses tpub/tb1-style encodings */
  isTest: boolean;
  btc: BTC_NETWORK;
  /** default Esplora (mempool.space-compatible) REST base, ending in /api */
  esplora: string;
  esploraPresets: { label: string; url: string }[];
  /** block explorer used for "view address" links */
  explorer: string;
  electrumPresets: ElectrumPreset[];
  /** public Blockbook servers (the indexer behind Trezor Suite), where there are any */
  blockbookPresets: { label: string; url: string }[];
  /** BIP44 coin type used to suggest derivation paths */
  coinType: 0 | 1;
  /** genesis block hash, used to make sure a server is on the selected network (all signets share one) */
  genesis: string;
}

const MAIN: BTC_NETWORK = { bech32: 'bc', pubKeyHash: 0x00, scriptHash: 0x05, wif: 0x80 };
const TEST: BTC_NETWORK = { bech32: 'tb', pubKeyHash: 0x6f, scriptHash: 0xc4, wif: 0xef };
const REGTEST: BTC_NETWORK = { bech32: 'bcrt', pubKeyHash: 0x6f, scriptHash: 0xc4, wif: 0xef };

export const NETWORKS: Record<NetworkId, NetworkDef> = {
  mainnet: {
    id: 'mainnet',
    label: 'Mainnet',
    short: 'main',
    isTest: false,
    btc: MAIN,
    esplora: 'https://mempool.space/api',
    esploraPresets: [
      { label: 'mempool.space', url: 'https://mempool.space/api' },
      { label: 'blockstream.info', url: 'https://blockstream.info/api' },
      { label: 'Local mempool (Umbrel / Start9)', url: 'http://localhost:3006/api' },
    ],
    explorer: 'https://mempool.space',
    electrumPresets: [
      { server: 'electrum.blockstream.info:50002', tls: true, note: 'Blockstream' },
      { server: 'electrum.emzy.de:50002', tls: true, note: 'Emzy (Fulcrum)' },
      { server: 'fulcrum.sethforprivacy.com:50002', tls: true, note: 'Seth for Privacy (Fulcrum)' },
      { server: 'bitcoin.lu.ke:50002', tls: true, note: 'Luke (Fulcrum)' },
      { server: 'electrum.bitaroo.net:50002', tls: true, note: 'Bitaroo' },
      { server: 'wss://blackie.c3-soft.com:57004', tls: true, note: 'c3-soft · WebSocket, no bridge' },
      { server: '127.0.0.1:50001', tls: false, note: 'Your own node' },
    ],
    blockbookPresets: [
      { label: 'Trezor', url: 'https://btc1.trezor.io' },
      { label: 'Trezor', url: 'https://btc2.trezor.io' },
    ],
    coinType: 0,
    genesis: '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f',
  },
  testnet: {
    id: 'testnet',
    label: 'Testnet3',
    short: 'test3',
    isTest: true,
    btc: TEST,
    esplora: 'https://mempool.space/testnet/api',
    esploraPresets: [
      { label: 'mempool.space', url: 'https://mempool.space/testnet/api' },
      { label: 'blockstream.info', url: 'https://blockstream.info/testnet/api' },
    ],
    explorer: 'https://mempool.space/testnet',
    electrumPresets: [
      { server: 'electrum.blockstream.info:60002', tls: true, note: 'Blockstream' },
      { server: 'testnet.aranguren.org:51002', tls: true, note: 'Aranguren' },
      { server: 'blackie.c3-soft.com:57006', tls: true, note: 'c3-soft' },
    ],
    blockbookPresets: [
      { label: 'Trezor', url: 'https://tbtc1.trezor.io' },
      { label: 'Trezor', url: 'https://tbtc2.trezor.io' },
    ],
    coinType: 1,
    genesis: '000000000933ea01ad0ee984209779baaec3ced90fa3f408719526f8d77f4943',
  },
  testnet4: {
    id: 'testnet4',
    label: 'Testnet4',
    short: 'test4',
    isTest: true,
    btc: TEST,
    esplora: 'https://mempool.space/testnet4/api',
    esploraPresets: [{ label: 'mempool.space', url: 'https://mempool.space/testnet4/api' }],
    explorer: 'https://mempool.space/testnet4',
    electrumPresets: [{ server: 'mempool.space:40002', tls: true, note: 'mempool.space' }],
    blockbookPresets: [{ label: 'Trezor', url: 'https://tbtc4.trezor.io' }],
    coinType: 1,
    genesis: '00000000da84f2bafbbc53dee25a72ae507ff4914b867c565be350b0da8bf043',
  },
  signet: {
    id: 'signet',
    label: 'Signet',
    short: 'signet',
    isTest: true,
    btc: TEST,
    esplora: 'https://mempool.space/signet/api',
    esploraPresets: [
      { label: 'mempool.space', url: 'https://mempool.space/signet/api' },
      { label: 'blockstream.info', url: 'https://blockstream.info/signet/api' },
    ],
    explorer: 'https://mempool.space/signet',
    electrumPresets: [{ server: 'mempool.space:60602', tls: true, note: 'mempool.space' }],
    blockbookPresets: [],
    coinType: 1,
    genesis: '00000008819873e925422c1ff0f99f7cc9bbb232af63a077a480a3633bee1ef6',
  },
  mutinynet: {
    id: 'mutinynet',
    label: 'Mutinynet',
    short: 'mutiny',
    isTest: true,
    btc: TEST,
    esplora: 'https://mutinynet.com/api',
    esploraPresets: [{ label: 'mutinynet.com', url: 'https://mutinynet.com/api' }],
    explorer: 'https://mutinynet.com',
    electrumPresets: [{ server: 'electrum.mutinynet.com:50002', tls: true, note: 'Mutinynet' }],
    blockbookPresets: [],
    coinType: 1,
    genesis: '00000008819873e925422c1ff0f99f7cc9bbb232af63a077a480a3633bee1ef6',
  },
  regtest: {
    id: 'regtest',
    label: 'Regtest',
    short: 'regtest',
    isTest: true,
    btc: REGTEST,
    esplora: 'http://localhost:3002/api',
    esploraPresets: [
      { label: 'Local esplora (Polar / Nigiri)', url: 'http://localhost:3002/api' },
      { label: 'Local mempool', url: 'http://localhost:8999/api' },
    ],
    explorer: 'http://localhost:5000',
    electrumPresets: [{ server: '127.0.0.1:50000', tls: false, note: 'Nigiri electrs' }],
    blockbookPresets: [],
    coinType: 1,
    genesis: '0f9188f13cb7b2c71f2a335e3a4fc328bf5beb436012afca590b1a11466e2206',
  },
};

export const NETWORK_ORDER: NetworkId[] = ['mainnet', 'testnet4', 'testnet', 'signet', 'mutinynet', 'regtest'];

export function networkForGenesis(hash: string): NetworkDef | undefined {
  return NETWORK_ORDER.map((n) => NETWORKS[n]).find((n) => n.genesis === hash);
}

/** Electrum servers this build can actually reach. */
export function electrumPresetsFor(net: NetworkDef): ElectrumPreset[] {
  return HAS_ELECTRUM_BRIDGE ? net.electrumPresets : net.electrumPresets.filter((p) => isDirectElectrum(p.server));
}
