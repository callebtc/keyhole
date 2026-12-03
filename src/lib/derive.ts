import { HDKey } from '@scure/bip32';
import { hex } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { p2pk, p2pkh, p2sh, p2tr, p2wpkh } from '@scure/btc-signer';
import type { BTC_NETWORK } from './networks';
import type { ScriptType } from './scriptTypes';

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
  /** compressed (or uncompressed, for the -u variants) ECDSA public key that unlocks the output */
  publicKey: string;
  /** Taproot only: x-only output key that appears in the address */
  taprootOutputKey?: string;
  /** Taproot only: x-only internal key (BIP86, no script tree) */
  taprootInternalKey?: string;
}

/** Derives a non-hardened child chain from the xpub, caching intermediate keys. */
export class Deriver {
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
    const child = this.chainKey(prefix).deriveChild(index);
    const pub = child.publicKey!;
    const path = [...prefix, index].join('/');
    return buildAddress(scriptType, pub, this.net, path, index);
  }
}

export function buildAddress(
  scriptType: ScriptType,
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
