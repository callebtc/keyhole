import { HDKey } from '@scure/bip32';
import { hex } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { p2ms, p2pk, p2pkh, p2sh, p2tr, p2wpkh, p2wsh } from '@scure/btc-signer';
import type { BTC_NETWORK } from './networks';
import { SCRIPT_TYPES, type MultisigType, type ScriptType, type SingleSigType } from './scriptTypes';

export interface DerivedAddress {
  scriptType: ScriptType;
  /** relative path below the xpub, e.g. "0/12" */
  path: string;
  index: number;
  /** address string; for P2PK this is the hex public key (there is no address format) */
  address: string;
  hasAddressFormat: boolean;
  scriptPubKey: string;
  /** sha256(script) as used by Esplora */
  esploraScripthash: string;
  /** byte-reversed sha256(script) as used by Electrum */
  electrumScripthash: string;
  /**
   * compressed (or uncompressed, for the -u variants) ECDSA public key that unlocks the output.
   * Multisig: every cosigner key in script order, separated by spaces.
   */
  publicKey: string;
  /** Multisig only: cosigner public keys in the order they appear in the script */
  publicKeys?: string[];
  /** Multisig only: the witness script (P2WSH, P2SH-P2WSH) or redeem script (P2SH) revealed when spending */
  script?: string;
  /** Taproot only: x-only output key that appears in the address */
  taprootOutputKey?: string;
  /** Taproot only: x-only internal key (BIP86, no script tree) */
  taprootInternalKey?: string;
}

export interface AddressDeriver {
  derive(scriptType: ScriptType, prefix: number[], index: number): DerivedAddress;
}

/** Derives a non-hardened child chain from the xpub, caching intermediate keys. */
export class Deriver implements AddressDeriver {
  private cache = new Map<string, HDKey>();
  constructor(
    private root: HDKey,
    private net: BTC_NETWORK,
  ) {}

  chainKey(prefix: number[]): HDKey {
    const id = prefix.join('/');
    let k = this.cache.get(id);
    if (!k) {
      k = this.root;
      for (const i of prefix) k = k.deriveChild(i);
      this.cache.set(id, k);
    }
    return k;
  }

  derive(scriptType: ScriptType, prefix: number[], index: number): DerivedAddress {
    if (SCRIPT_TYPES[scriptType].multisig) throw new Error(`${SCRIPT_TYPES[scriptType].short} needs every cosigner key`);
    const pub = this.pubAt(prefix, index);
    const path = [...prefix, index].join('/');
    return buildAddress(scriptType as SingleSigType, pub, this.net, path, index);
  }

  pubAt(prefix: number[], index: number): Uint8Array {
    return this.chainKey(prefix).deriveChild(index).publicKey!;
  }
}

export interface MultisigPolicy {
  threshold: number;
  /** sortedmulti (BIP67): keys are sorted at every index. multi: keys stay in the order given. */
  sorted: boolean;
  cosigners: HDKey[];
}

/** Derives every cosigner key at the same path and combines them into an M-of-N script. */
export class MultisigDeriver implements AddressDeriver {
  private keys: Deriver[];
  constructor(
    private policy: MultisigPolicy,
    private net: BTC_NETWORK,
  ) {
    this.keys = policy.cosigners.map((k) => new Deriver(k, net));
  }

  derive(scriptType: ScriptType, prefix: number[], index: number): DerivedAddress {
    if (!SCRIPT_TYPES[scriptType].multisig) throw new Error(`${SCRIPT_TYPES[scriptType].short} is a single-key script type`);
    const pubs = this.keys.map((k) => k.pubAt(prefix, index));
    const path = [...prefix, index].join('/');
    return buildMultisigAddress(scriptType as MultisigType, this.policy.threshold, pubs, this.policy.sorted, this.net, path, index);
  }
}

/** BIP67: sort compressed public keys by their bytes. */
export function sortPubkeys(keys: Uint8Array[]): Uint8Array[] {
  return [...keys].sort((a, b) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
    return a.length - b.length;
  });
}

export function buildMultisigAddress(
  scriptType: MultisigType,
  threshold: number,
  pubkeys: Uint8Array[],
  sorted: boolean,
  net: BTC_NETWORK,
  path: string,
  index: number,
): DerivedAddress {
  const keys = sorted ? sortPubkeys(pubkeys) : pubkeys;
  const ms = p2ms(threshold, keys);
  const out = scriptType === 'p2wsh' ? p2wsh(ms, net) : scriptType === 'p2sh-p2wsh' ? p2sh(p2wsh(ms, net), net) : p2sh(ms, net);
  const h = sha256(out.script);
  const publicKeys = keys.map((k) => hex.encode(k));
  return {
    scriptType,
    path,
    index,
    address: out.address!,
    hasAddressFormat: true,
    scriptPubKey: hex.encode(out.script),
    esploraScripthash: hex.encode(h),
    electrumScripthash: hex.encode(h.slice().reverse()),
    publicKey: publicKeys.join(' '),
    publicKeys,
    script: hex.encode(ms.script),
  };
}

export function buildAddress(
  scriptType: SingleSigType,
  compressedPub: Uint8Array,
  net: BTC_NETWORK,
  path: string,
  index: number,
): DerivedAddress {
  let script: Uint8Array;
  let address: string;
  let hasAddressFormat = true;
  let publicKey = hex.encode(compressedPub);
  let taprootOutputKey: string | undefined;
  let taprootInternalKey: string | undefined;

  switch (scriptType) {
    case 'p2pk': {
      const p = p2pk(compressedPub, net);
      script = p.script;
      address = publicKey;
      hasAddressFormat = false;
      break;
    }
    case 'p2pk-u': {
      const u = uncompressed(compressedPub);
      publicKey = hex.encode(u);
      script = p2pk(u, net).script;
      address = publicKey;
      hasAddressFormat = false;
      break;
    }
    case 'p2pkh': {
      const p = p2pkh(compressedPub, net);
      script = p.script;
      address = p.address!;
      break;
    }
    case 'p2pkh-u': {
      const u = uncompressed(compressedPub);
      publicKey = hex.encode(u);
      const p = p2pkh(u, net);
      script = p.script;
      address = p.address!;
      break;
    }
    case 'p2sh-p2wpkh': {
      const p = p2sh(p2wpkh(compressedPub, net), net);
      script = p.script;
      address = p.address!;
      break;
    }
    case 'p2wpkh': {
      const p = p2wpkh(compressedPub, net);
      script = p.script;
      address = p.address!;
      break;
    }
    case 'p2tr': {
      const xOnly = compressedPub.slice(1);
      const p = p2tr(xOnly, undefined, net);
      script = p.script;
      address = p.address!;
      taprootOutputKey = hex.encode(p.tweakedPubkey);
      taprootInternalKey = hex.encode(xOnly);
      break;
    }
  }

  const h = sha256(script);
  return {
    scriptType,
    path,
    index,
    address,
    hasAddressFormat,
    scriptPubKey: hex.encode(script),
    esploraScripthash: hex.encode(h),
    electrumScripthash: hex.encode(h.slice().reverse()),
    publicKey,
    taprootOutputKey,
    taprootInternalKey,
  };
}

function uncompressed(pub: Uint8Array): Uint8Array {
  return secp256k1.Point.fromBytes(pub).toBytes(false);
}
