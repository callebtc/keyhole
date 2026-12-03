import { describe, expect, it } from 'vitest';
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync } from '@scure/bip39';
import { Deriver } from '../src/lib/derive';
import { NETWORKS } from '../src/lib/networks';
import { parseXpub, XpubError } from '../src/lib/xpub';

const MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const seed = mnemonicToSeedSync(MNEMONIC);
const root = HDKey.fromMasterSeed(seed);
const acct = (p: string) => root.derive(p);

describe('derivation matches BIP test vectors', () => {
  const net = NETWORKS.mainnet.btc;
  it('BIP44', () => {
    const d = new Deriver(acct("m/44'/0'/0'"), net);
    expect(d.derive('p2pkh', [0], 0).address).toBe('1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA');
  });
  it('BIP49', () => {
    const d = new Deriver(acct("m/49'/0'/0'"), net);
    expect(d.derive('p2sh-p2wpkh', [0], 0).address).toBe('37VucYSaXLCAsxYyAPfbSi9eh4iEcbShgf');
  });
  it('BIP84', () => {
    const d = new Deriver(acct("m/84'/0'/0'"), net);
    expect(d.derive('p2wpkh', [0], 0).address).toBe('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
    expect(d.derive('p2wpkh', [1], 0).address).toBe('bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el');
  });
  it('BIP86', () => {
    const d = new Deriver(acct("m/86'/0'/0'"), net);
    const a = d.derive('p2tr', [0], 0);
    expect(a.address).toBe('bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr');
    expect(a.taprootOutputKey).toBe('a60869f0dbcf1dc659c9cecbaf8050135ea9e8cdc487053f1dc6880949dc684c');
  });
  it('P2PK script + scripthashes', () => {
    const d = new Deriver(acct("m/84'/0'/0'"), net);
    const a = d.derive('p2pk', [0], 0);
    expect(a.scriptPubKey).toBe('21' + a.publicKey + 'ac');
    expect(a.electrumScripthash).toBe(a.esploraScripthash.match(/../g)!.reverse().join(''));
  });
});

describe('parseXpub', () => {
  it('accepts zpub and maps to xpub', () => {
    const z = 'zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs';
    const p = parseXpub(z);
    expect(p.hint).toBe('p2wpkh');
    expect(p.family).toBe('main');
    expect(p.key).toBe(acct("m/84'/0'/0'").publicExtendedKey);
  });
  it('accepts descriptors with origin', () => {
    const x = acct("m/86'/0'/0'").publicExtendedKey;
    const p = parseXpub(`tr([73c5da0a/86h/0h/0h]${x}/0/*)#abcd`);
    expect(p.hint).toBe('p2tr');
    expect(p.originPath).toBe("m/86'/0'/0'");
  });
  it('rejects private keys', () => {
    expect(() => parseXpub(root.privateExtendedKey)).toThrow(XpubError);
  });
});
