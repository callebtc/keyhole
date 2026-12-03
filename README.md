# Keyhole: Bitcoin address reuse scanner

Paste an extended public key (xpub / ypub / zpub / tpub / upub / vpub, or a single-key descriptor).
Keyhole derives addresses for **every** common script type from the same keys, checks which ones
were ever used, and flags:

| Status | Meaning |
| --- | --- |
| **In danger** | Coins are still sitting behind a public key that is already on-chain, either because the address was spent from (P2PKH / P2SH-P2WPKH / P2WPKH) or because the output type contains the key itself (P2PK, and Taproot, which you can switch off in settings) |
| **Reused · funded** | Received several times and still funded. The key is still hidden, but the next spend reveals it for whatever is left |
| **Reused** | Received more than once, now empty |
| **Clean** | Used once |

For every flagged address you can copy the exposed public key (for Taproot, the on-chain output key).
When a scan finishes, a report opens, and you can export it as Markdown, CSV or JSON.

## Run

```bash
npm install
npm run dev          # http://localhost:5199
```

Production build: `npm run build && npm run preview`. Both servers include the Electrum bridge.

## Scanning

- **Script types:** P2WPKH (BIP84), P2TR (BIP86), P2SH-P2WPKH (BIP49), P2PKH (BIP44), bare P2PK,
  plus optional uncompressed P2PKH/P2PK for very old wallets.
- **Paths:** `0/*` (receive) and `1/*` (change) by default. With **Keep scanning** you can raise the
  gap limit (max 500) or add more paths (`*`, `2/*`, `0/0/*` sub-wallets, or any custom non-hardened
  template). Each path resumes where it stopped, so nothing is scanned twice.
- **Gap limit:** a path stops after N unused addresses in a row (default 10).
- **Networks:** Mainnet, Testnet3, Testnet4, Signet, Mutinynet, Regtest. Every scan checks the
  server's genesis block hash, so a server on the wrong network is reported instead of looking like an empty wallet.

## Backends

- **Esplora / mempool.space REST.** Point it at mempool.space, blockstream.info, or your own
  mempool/electrs instance (it must allow browser requests via CORS). Lookups go through
  `/scripthash/:hash`, so bare P2PK outputs work too. Public servers rate-limit hard: the client
  backs off and adapts its parallelism automatically. Keep "Parallel requests" at 2–3 for mempool.space.
- **Electrum.** Browsers can't open TCP sockets, so `host:port` servers go through a small WebSocket→TCP/TLS
  bridge served at `/electrum` by the dev/preview server (same-origin only).
  Fulcrum servers with WebSocket enabled can be used directly with a `wss://` URL.
  Electrum is much faster than public REST APIs.

Suggested public Electrum servers (all verified working):

| Network | Server |
| --- | --- |
| Mainnet | `electrum.blockstream.info:50002`, `electrum.emzy.de:50002`, `fulcrum.sethforprivacy.com:50002`, `bitcoin.lu.ke:50002`, `electrum.bitaroo.net:50002`, `wss://blackie.c3-soft.com:57004` (direct) |
| Testnet3 | `electrum.blockstream.info:60002`, `testnet.aranguren.org:51002`, `blackie.c3-soft.com:57006` |
| Testnet4 | `mempool.space:40002` |
| Signet | `mempool.space:60602` |
| Mutinynet | `electrum.mutinynet.com:50002` |

## Privacy

Keys are derived in the browser and never leave it. However, every derived address is looked up on
the server you pick, and that server can link the addresses together. For full privacy, use your own node.

## Tests

```bash
npm test                                    # unit tests: derivation vectors, parsing, risk rules, gap/resume logic
LIVE=1 npx vitest run test/scan.live.test.ts  # end-to-end scans on every network, both backends
```
