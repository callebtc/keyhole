import { describe, expect, it } from 'vitest';
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import { createBase58check, hex } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { analyze } from '../src/lib/analysis';
import { EMPTY_STATS, type AddressStats } from '../src/lib/backends/types';
import { buildMultisigAddress, MultisigDeriver } from '../src/lib/derive';
import { NETWORKS } from '../src/lib/networks';
import { detectSecret } from '../src/lib/secrets';
import { parseWallet, scanPlan, XpubError, type ParsedMultisig } from '../src/lib/xpub';

const net = NETWORKS.mainnet.btc;

// BIP67 test vector 1. The P2WSH and P2SH-P2WSH addresses were computed independently (Python hashlib + reference bech32).
const A = hex.decode('02ff12471208c14bd580709cb2358d98975247d8765f92bc25eab3b2763ed605f8');
const B = hex.decode('02fe6f0a5a297eb38c391581c4413e084773ea23954d93f7753db7dc0adc188b2f');
const SORTED_SCRIPT =
  '522102fe6f0a5a297eb38c391581c4413e084773ea23954d93f7753db7dc0adc188b2f2102ff12471208c14bd580709cb2358d98975247d8765f92bc25eab3b2763ed605f852ae';

describe('multisig scripts', () => {
  it('sorts keys (BIP67) and matches the P2SH vector', () => {
    const a = buildMultisigAddress('p2sh', 2, [A, B], true, net, '0/0', 0);
    expect(a.script).toBe(SORTED_SCRIPT);
    expect(a.address).toBe('39bgKC7RFbpoCRbtD5KEdkYKtNyhpsNa3Z');
    expect(a.publicKeys).toEqual([hex.encode(B), hex.encode(A)]);
  });
  it('keeps the given order for multi()', () => {
    const a = buildMultisigAddress('p2sh', 2, [A, B], false, net, '0/0', 0);
    expect(a.publicKeys).toEqual([hex.encode(A), hex.encode(B)]);
    expect(a.address).toBe('3KMjeDSoEmNpingAmLC4PsCrvK7cVJdbSp');
  });
  it('wraps in P2WSH and P2SH-P2WSH', () => {
    const w = buildMultisigAddress('p2wsh', 2, [A, B], true, net, '0/0', 0);
    expect(w.address).toBe('bc1qknwt9mhqpd7hrjrvpqz57zjqk28xlp2h90te6v22en0m3uctnams3pq5ce');
    expect(w.scriptPubKey).toBe('0020' + hex.encode(sha256(hex.decode(SORTED_SCRIPT))));
    expect(w.electrumScripthash).toBe(w.esploraScripthash.match(/../g)!.reverse().join(''));
    expect(buildMultisigAddress('p2sh-p2wsh', 2, [A, B], true, net, '0/0', 0).address).toBe('3BBLivaThSP3C31jzmQJiMWBM7BLndaWfh');
    expect(buildMultisigAddress('p2wsh', 2, [A, B], true, NETWORKS.testnet4.btc, '0/0', 0).address).toBe(
      'tb1qknwt9mhqpd7hrjrvpqz57zjqk28xlp2h90te6v22en0m3uctnamsxfkmzk',
    );
  });
});

// Cosigners from the public "abandon … about" test mnemonic, BIP48 accounts 0-2 (script type 2' = P2WSH).
const root = HDKey.fromMasterSeed(mnemonicToSeedSync('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'));
const ACCOUNTS = [0, 1, 2].map((n) => root.derive(`m/48'/0'/${n}'/2'`));
const XPUBS = ACCOUNTS.map((k) => k.publicExtendedKey);
const FP = '73c5da0a';
const keyExpr = (n: number, suffix = '/<0;1>/*') => `[${FP}/48h/0h/${n}h/2h]${XPUBS[n]}${suffix}`;
const DESC = `wsh(sortedmulti(2,${keyExpr(0)},${keyExpr(1)},${keyExpr(2)}))#7kd2p5ld`;

const b58c = createBase58check(sha256);
function withVersion(xpub: string, version: number) {
  const raw = b58c.decode(xpub);
  new DataView(raw.buffer, raw.byteOffset).setUint32(0, version);
  return b58c.encode(raw);
}
const ZPUBS = XPUBS.map((x) => withVersion(x, 0x02aa7ed3));

const multi = (input: string) => {
  const w = parseWallet(input);
  expect(w.kind).toBe('multi');
  return w as ParsedMultisig;
};

describe('parseWallet: multisig descriptors', () => {
  it('reads wsh(sortedmulti) with origins and multipath suffixes', () => {
    const w = multi(DESC);
    expect(w.threshold).toBe(2);
    expect(w.sorted).toBe(true);
    expect(w.scriptType).toBe('p2wsh');
    expect(w.family).toBe('main');
    expect(w.cosigners.map((c) => c.key)).toEqual(XPUBS);
    expect(w.cosigners[1].originPath).toBe("m/48'/0'/1'/2'");
    expect(w.cosigners[0].fingerprint).toBe(FP);
  });

  it('derives each cosigner at the same path and combines them', () => {
    const w = multi(DESC);
    const d = new MultisigDeriver({ threshold: 2, sorted: true, cosigners: w.cosigners.map((c) => c.hdkey) }, net);
    const got = d.derive('p2wsh', [1], 7);
    const pubs = ACCOUNTS.map((k) => k.deriveChild(1).deriveChild(7).publicKey!);
    expect(got.address).toBe(buildMultisigAddress('p2wsh', 2, pubs, true, net, '1/7', 7).address);
    expect(got.path).toBe('1/7');
    expect(() => d.derive('p2wpkh', [0], 0)).toThrow();
  });

  it('reads sh(wsh(multi)) and sh(sortedmulti)', () => {
    const nested = multi(`sh(wsh(multi(1,${keyExpr(0, '/0/*')},${keyExpr(1, '/0/*')})))`);
    expect(nested.scriptType).toBe('p2sh-p2wsh');
    expect(nested.sorted).toBe(false);
    expect(nested.threshold).toBe(1);
    expect(multi(`sh(sortedmulti(2,${XPUBS[0]}/0/*,${XPUBS[1]}/0/*))`).scriptType).toBe('p2sh');
  });

  it('finds the descriptor inside a Sparrow export file pasted as one line', () => {
    const file = [
      '# Receive and change descriptor (BIP389):',
      DESC,
      '',
      '# Receive descriptor (Bitcoin Core):',
      DESC.replace(/<0;1>/g, '0'),
    ].join(' ');
    expect(multi(file).cosigners).toHaveLength(3);
    expect(detectSecret(file)).toBeNull();
  });

  it('rejects what it cannot scan', () => {
    const bad = (s: string, msg: RegExp) => expect(() => parseWallet(s)).toThrow(msg);
    bad(`wsh(sortedmulti(2,${keyExpr(0)},${keyExpr(1)}`, /cut off/);
    bad(`wsh(sortedmulti(3,${keyExpr(0)},${keyExpr(1)}))`, /threshold of 3/);
    bad(`wsh(sortedmulti(1,${keyExpr(0)},${keyExpr(0)}))`, /appears twice/);
    bad(`wsh(sortedmulti(1,${keyExpr(0, '/0/*')},${keyExpr(1, '/1/*')}))`, /different derivation paths/);
    bad(`wsh(sortedmulti(1,${XPUBS[0]}/0h/*,${XPUBS[1]}/0h/*))`, /hardened/);
    bad(`wsh(multi(1,${hex.encode(A)},${hex.encode(B)}))`, /extended public key/);
    bad(`tr(${XPUBS[0]}/0/*,sortedmulti_a(1,${XPUBS[1]}/0/*,${XPUBS[2]}/0/*))`, /Taproot multisig/);
    bad(`wsh(or_d(pk(${XPUBS[0]}/0/*),and_v(v:pkh(${XPUBS[1]}/0/*),older(52560))))`, /miniscript/);
    bad(`tr(${XPUBS[0]}/0/*,pk(${XPUBS[1]}/0/*))`, /script paths/);
    bad(`wsh(sortedmulti(1,${root.privateExtendedKey}/0/*,${XPUBS[1]}/0/*))`, /private key/);
    bad(`wsh(sortedmulti(1,${XPUBS[0]}/0/*,${withVersion(XPUBS[1], 0x043587cf)}/0/*))`, /mix mainnet/);
  });
});

describe('parseWallet: key lists and configs', () => {
  it('reads a Coldcard-style multisig config', () => {
    const config = [
      '# Coldcard Multisig setup file',
      'Name: test vault',
      'Policy: 2 of 3',
      "Derivation: m/48'/0'/0'/2'",
      'Format: P2SH-P2WSH',
      '',
      ...XPUBS.map((x, n) => `${['73C5DA0A', 'AABBCCDD', '01234567'][n]}: ${x}`),
    ].join(' ');
    const w = multi(config);
    expect(w.threshold).toBe(2);
    expect(w.scriptType).toBe('p2sh-p2wsh');
    expect(w.sorted).toBe(true);
    expect(w.cosigners.map((c) => c.fingerprint)).toEqual(['73c5da0a', 'aabbccdd', '01234567']);
    expect(w.cosigners[0].originPath).toBe("m/48'/0'/0'/2'");
    expect(detectSecret(config)).toBeNull();
  });

  it('reads cosigner Zpubs with a threshold, as Electrum shows them', () => {
    const w = multi(`2of3 ${ZPUBS.join(' ')}`);
    expect(w.scriptType).toBe('p2wsh');
    expect(w.prefix).toBe('Zpub');
    expect(w.cosigners.map((c) => c.key)).toEqual(XPUBS);
  });

  it('leaves the script type open when plain xpubs come without a format', () => {
    expect(multi(`2 of 3: ${XPUBS.join(', ')}`).scriptType).toBeNull();
  });

  it('explains what is missing', () => {
    expect(() => parseWallet(ZPUBS[0])).toThrow(/one cosigner’s key/);
    expect(() => parseWallet(ZPUBS.join(' '))).toThrow(/Add the threshold, like “2 of 3”/);
    expect(() => parseWallet(`2 of 3 ${ZPUBS.slice(0, 2).join(' ')}`)).toThrow(/2 cosigner keys were found/);
    expect(() => parseWallet('2 of 3')).toThrow(/no cosigner keys/);
    expect(() => parseWallet(`2 of 2 ${ZPUBS[0]} ${ZPUBS[0]}`)).toThrow(/2-of-2 multisig, but 1 cosigner key was found/);
  });

  it('still treats single keys and single-key descriptors as before', () => {
    const z = 'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';
    expect(parseWallet(z).kind).toBe('single');
    expect(parseWallet(`wpkh([${FP}/84h/0h/0h]${XPUBS[0]}/0/*)`).kind).toBe('single');
    expect(parseWallet(`sh(wpkh(${XPUBS[0]}/0/*))`).kind).toBe('single');
  });

  it('never reads a threshold out of the letters and digits inside a key', () => {
    // Base58 contains digits and lowercase o and f, so "7of9" can occur inside a real key.
    // The edit breaks the checksum, so the single-key path must report that rather than a multisig problem.
    const tampered = `${XPUBS[0].slice(0, 50)}7of9${XPUBS[0].slice(54)}`;
    expect(() => parseWallet(tampered)).toThrow(XpubError);
    expect(() => parseWallet(tampered)).toThrow(/checksum/);
  });
});

const DEFAULTS = { scriptTypes: ['p2wpkh' as const], paths: ['0/*', '1/*'] };
const pathsOf = (suffix: string) => multi(`wsh(sortedmulti(2,${XPUBS[0]}${suffix},${XPUBS[1]}${suffix}))`).paths;

describe('review fixes', () => {
  it('rejects a multi() without wsh() or sh() instead of scanning one key', () => {
    expect(() => parseWallet(`sortedmulti(2,${keyExpr(0)},${keyExpr(1)})`)).toThrow(/no wsh\(\) or sh\(\)/);
    expect(() => parseWallet(`multi(2,${keyExpr(0)},${keyExpr(1)})`)).toThrow(/no wsh\(\) or sh\(\)/);
  });

  it('scans the paths the descriptor states', () => {
    expect(pathsOf('/<0;1>/*')).toEqual(['0/*', '1/*']);
    expect(pathsOf('/**')).toEqual(['0/*', '1/*']);
    expect(pathsOf('/0/*')).toEqual(['0/*', '1/*']);
    expect(pathsOf('/1/*')).toEqual(['1/*', '0/*']);
    expect(pathsOf('/<2;3>/*')).toEqual(['2/*', '3/*']);
    expect(pathsOf('/*')).toEqual(['*']);
    expect(pathsOf('/2147483647/0/*')).toEqual(['2147483647/0/*', '2147483647/1/*']);
    expect(pathsOf('')).toEqual([]);
    expect(() => pathsOf('/0/5')).toThrow(/must end in \/\*/);
    expect(() => pathsOf('/<0;1>/<2;3>/*')).toThrow(/more than one/);
    expect(() => pathsOf('/2147483648/*')).toThrow(/not a valid step/);

    const bip45 = multi(`sh(sortedmulti(2,[${FP}/45h]${XPUBS[0]}/2147483647/0/*,[${FP}/45h]${XPUBS[1]}/2147483647/0/*))`);
    expect(scanPlan(bip45, DEFAULTS)).toEqual({ types: ['p2sh'], paths: ['2147483647/0/*', '2147483647/1/*', '0/*', '1/*'] });
    expect(scanPlan(multi(DESC), DEFAULTS).paths).toEqual(['0/*', '1/*']);
  });

  it('reads the Policy and Format lines before anything else in the text', () => {
    const cfg = (name: string, format = 'P2WSH') => `Name: ${name} Policy: 2 of 3 Format: ${format} ${XPUBS.join(' ')}`;
    expect(multi(cfg('P2SH backup')).scriptType).toBe('p2wsh');
    expect(multi(cfg('2of2 spare')).threshold).toBe(2);
    expect(multi(cfg('2of2 spare')).cosigners).toHaveLength(3);
    expect(multi(cfg('vault', 'P2SH_P2WSH')).scriptType).toBe('p2sh-p2wsh');
    expect(multi(cfg('vault', 'P2WSH-P2SH')).scriptType).toBe('p2sh-p2wsh');
    expect(multi(`2 of 3 script type: p2sh_p2wsh ${XPUBS.join(' ')}`).scriptType).toBe('p2sh-p2wsh');
    expect(() => multi(cfg('vault', 'P2TR'))).toThrow(/format “P2TR”/);
  });

  it('leaves P2SH out when a key list has too many keys for it', () => {
    const many = Array.from({ length: 16 }, (_, n) => root.derive(`m/48'/0'/${n}'/2'`).publicExtendedKey);
    const w = multi(`2 of 16 ${many.join(' ')}`);
    expect(w.scriptType).toBeNull();
    expect(scanPlan(w, DEFAULTS).types).toEqual(['p2wsh', 'p2sh-p2wsh']);
    const d = new MultisigDeriver({ threshold: 2, sorted: true, cosigners: w.cosigners.map((c) => c.hdkey) }, net);
    for (const t of scanPlan(w, DEFAULTS).types) expect(() => d.derive(t, [0], 0)).not.toThrow();
  });

  it('spots the same cosigner key exported with different metadata', () => {
    const raw = b58c.decode(XPUBS[0]);
    raw[4] = 0; // depth
    raw.fill(0, 5, 13); // parent fingerprint and child number
    const reencoded = b58c.encode(raw);
    expect(reencoded).not.toBe(XPUBS[0]);
    expect(() => parseWallet(`wsh(sortedmulti(1,${XPUBS[0]}/0/*,${reencoded}/0/*))`)).toThrow(/appears twice/);
  });

  it('catches Taproot script paths even after other text', () => {
    expect(() => parseWallet(`# export tr(${XPUBS[0]}/0/*,{pk(${XPUBS[1]}/0/*),pk(${XPUBS[2]}/0/*)})`)).toThrow(/script paths/);
  });

  it('uses each key’s own Derivation line in a config', () => {
    const w = multi(
      [
        'Policy: 2 of 2',
        'Format: P2WSH',
        "Derivation: m/48'/0'/0'/2'",
        `73C5DA0A: ${XPUBS[0]}`,
        "Derivation: m/48'/0'/1'/2'",
        `73C5DA0A: ${XPUBS[1]}`,
      ].join(' '),
    );
    expect(w.cosigners.map((c) => c.originPath)).toEqual(["m/48'/0'/0'/2'", "m/48'/0'/1'/2'"]);
  });
});

describe('risk classification for multisig', () => {
  const row = buildMultisigAddress('p2wsh', 2, [A, B], true, net, '0/0', 0);
  const st = (p: Partial<AddressStats>): AddressStats => ({ ...EMPTY_STATS, txCount: 1, fundedTxoCount: 1, ...p });
  const opts = { taprootExposed: true };

  it('keeps the keys hidden until a spend', () => {
    const a = analyze(row, st({ balance: 1000, fundedSum: 1000 }), opts);
    expect(a.risk).toBe('clean');
    expect(a.keyRevealed).toBe(false);
    expect(a.detail).toMatch(/public keys are still hidden/);
  });
  it('reused and funded is latent', () => {
    const a = analyze(row, st({ txCount: 2, fundedTxoCount: 2, balance: 2000 }), opts);
    expect(a.risk).toBe('latent');
    expect(a.detail).toMatch(/public keys are not on-chain yet/);
  });
  it('spent from and still funded is danger, revealed by the spend', () => {
    const a = analyze(row, st({ txCount: 3, fundedTxoCount: 2, spentTxoCount: 1, balance: 1000 }), opts);
    expect(a.risk).toBe('danger');
    expect(a.revealedBy).toBe('spend');
    expect(a.headline).toBe('Funds behind revealed public keys');
  });
});
