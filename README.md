# Keyhole

**Check your Bitcoin wallet for address reuse and exposed public keys.**

**→ [callebtc.github.io/keyhole](https://callebtc.github.io/keyhole/)**

Paste an extended public key. Keyhole derives addresses for every common script type, checks which
ones were ever used, and flags the coins that sit behind a public key that is already on-chain.
It runs entirely in your browser and never asks for private keys or seeds.

## Why it matters

Most Bitcoin addresses commit to a *hash* of a public key. The key itself only appears on-chain when
coins are spent from the address. Some output types publish the key immediately:

| Exposed | Script types |
| --- | --- |
| As soon as coins arrive | P2PK (bare pay-to-pubkey), P2TR (Taproot, which contains a tweaked key) |
| Once the address is spent from | P2PKH, P2SH-P2WPKH, P2WPKH |

Reusing an address links your payments together. Worse, if you spend from an address and later
receive to it again, the new coins sit behind a public key that is already public. That is the
property a future quantum attacker would need.

Keyhole marks every address that ever held funds:

| Status | Meaning |
| --- | --- |
| **In danger** | Still funded, and its public key is already on-chain (spent from, P2PK, or Taproot) |
| **Reused, funded** | Received several times and still funded; the next spend reveals the key for what's left |
| **Reused** | Received more than once, now empty |
| **Clean** | Used once |

For every exposed address you can copy the public key. When a scan finishes, a report opens, and you
can export it as Markdown, CSV or JSON.

## Features

- **Keys:** xpub, ypub, zpub, tpub, upub, vpub (SLIP-132), and single-key descriptors with key origin
  such as `wpkh([fp/84h/0h/0h]xpub…/0/*)`. Private keys are rejected.
- **Multisig:** `wsh(sortedmulti(…))`, `sh(wsh(…))` and `sh(multi(…))` descriptors, also pasted as a
  whole Sparrow export file; Coldcard-style setup files (`Policy: 2 of 3`, `Format: P2WSH`); or the
  cosigner keys (Ypub, Zpub, xpub) with the threshold, like `2 of 3 Zpub… Zpub… Zpub…`. Every cosigner
  key is derived at the same index and combined into the M-of-N address. Taproot multisig and
  miniscript policies are not supported yet.
- **Script types:** P2WPKH (BIP84), P2TR (BIP86), P2SH-P2WPKH (BIP49), P2PKH (BIP44), bare P2PK, plus
  optional uncompressed P2PKH / P2PK for very old wallets. Every type is derived from the same keys,
  so coins sent to any format are found.
- **Paths and gap limit:** `0/*` (receive) and `1/*` (change) by default. A path stops after 10
  unused addresses in a row. **Keep scanning** raises the gap (up to 500) or adds paths (`*`, `2/*`,
  `0/0/*` sub-wallets, or any custom template) and resumes where each path stopped.
- **Networks:** Mainnet, Testnet3, Testnet4, Signet, Mutinynet, Regtest. Every scan checks the
  server's genesis block, so a server on the wrong network is reported instead of looking like an
  empty wallet.
- **Backends:** mempool.space / Esplora REST, or Electrum (see below). Lookups go by script hash,
  so bare P2PK outputs are found too.

## Privacy

Your key never leaves the browser, but **every derived address is sent to the server you choose**.
That server can see that the addresses belong together, which reveals your wallet's history and
balance, and it sees the IP address the requests come from. Before a mainnet scan, Keyhole asks you
to confirm that you understand this.

- Use a **VPN or Tor** while scanning. Your IP address can often be linked to your real identity.
- Best: point Keyhole at **your own** mempool or Electrum server (Umbrel, Start9, your own node).
  See [Connecting your own node](#connecting-your-own-node).

## Backends

**mempool.space / Esplora.** Any mempool or Esplora REST API that allows browser requests (CORS),
for example `https://mempool.space/api`, `https://blockstream.info/api`, or your own instance.
Public servers rate-limit hard, so Keyhole backs off and adapts its parallelism automatically. Keep
"Parallel requests" at 2–3 for mempool.space.

**Electrum.** Much faster than public REST APIs. Browsers can't open TCP sockets, so:

- On the **hosted site** (GitHub Pages) only servers that speak Electrum over WebSocket work,
  entered as a `wss://host:port` address (for example `wss://blackie.c3-soft.com:57004`).
- When you **run Keyhole yourself**, the dev and preview servers include a small same-origin
  WebSocket→TCP/TLS bridge, so any `host:port` Electrum server works, including your own node.

Public Electrum servers that were checked to work when running locally:

| Network | Servers |
| --- | --- |
| Mainnet | `electrum.blockstream.info:50002`, `electrum.emzy.de:50002`, `fulcrum.sethforprivacy.com:50002`, `bitcoin.lu.ke:50002`, `electrum.bitaroo.net:50002`, `wss://blackie.c3-soft.com:57004` |
| Testnet3 | `electrum.blockstream.info:60002`, `testnet.aranguren.org:51002`, `blackie.c3-soft.com:57006` |
| Testnet4 | `mempool.space:40002` |
| Signet | `mempool.space:60602` |
| Mutinynet | `electrum.mutinynet.com:50002` |

## Run it yourself

Requires Node.js 22.12 or newer (CI uses Node 24).

```bash
git clone https://github.com/callebtc/keyhole.git
cd keyhole
npm install
npm run dev        # http://localhost:5199, with the Electrum bridge
```

Production build with the bridge: `npm run build && npm run preview`.

To build the static site the way GitHub Pages does (no bridge, served under `/keyhole/`):

```bash
VITE_ELECTRUM_BRIDGE=off BASE_PATH=/keyhole/ npm run build
```

## Connecting your own node

Looking addresses up on your own node keeps them away from third-party servers. The most reliable
route is your node's Electrum server (Electrs or Fulcrum) with Keyhole running on your computer,
because the hosted site can only reach `wss://` addresses.

1. [Run Keyhole yourself](#run-it-yourself) and open http://localhost:5199.
2. Click the server in the top right, choose **Electrum**, and enter your node's Electrum address,
   for example `umbrel.local:50001`.
3. Set **TLS** to match your node: off for port 50001 when its SSL setting is disabled, on for a
   TLS port such as 50002.
4. Raise **Parallel requests** (your own node can take 16 or more) and scan. Once the server
   answers, the progress line shows its name and the current block height.

### Troubleshooting

**My node's `.local` address won't connect.** Names like `umbrel.local` only resolve on the same
home network as the node. Away from home, use the address your VPN gives it. With Tailscale that's
the node's machine name, for example `umbrel:50001`, or its `100.x.x.x` address. Tailscale already
encrypts the connection, so TLS can stay off.

**Should TLS be on?** Match your node's Electrum settings. If SSL is disabled there, as it often is
on Umbrel, leave TLS off and use port 50001. Turn TLS on only for a TLS port, usually 50002.

**Can I use my node's Tor (`.onion`) address?** No. Keyhole can't connect through Tor. Use the
node's local or Tailscale address instead.

**`host:port` works when I run Keyhole myself, but not on the website.** Browsers can't open a raw
connection to an Electrum port. The dev and preview servers include a bridge that makes the
connection for the page. The hosted site has no bridge, so it only reaches Electrum servers with a
`wss://` address.

**The mempool app on my node can't be reached.** Check that the address ends in `/api`. The browser
also only lets Keyhole read from servers that allow requests from other sites (CORS). If yours
doesn't, connect to the node's Electrum server instead, which doesn't need that.

The same answers are in the app, under the server button in the top right.

## Tests

```bash
npm run typecheck
npm test                                       # derivation vectors, parsing, risk rules, gap/resume logic
LIVE=1 npx vitest run test/scan.live.test.ts   # end-to-end scans against public servers on every network
```

Live tests hit public servers and are skipped unless `LIVE=1` is set.

## Project

- `src/lib`: key parsing, derivation, backends, scanner and report logic (no React)
- `src/state`: zustand stores for settings and the running scan
- `src/components`: UI
- `server/electrumBridge.ts`: the WebSocket→TCP bridge used by the dev and preview servers
- `.github/workflows`: CI on every push and pull request; deploy to GitHub Pages from `main`

Contributors and coding agents: read [AGENTS.md](AGENTS.md) first.

## License

[MIT](LICENSE)
