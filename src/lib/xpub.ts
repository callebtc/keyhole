import { HDKey } from '@scure/bip32';
import { createBase58check } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import type { ScriptType } from './scriptTypes';

const b58c = createBase58check(sha256);

type Family = 'main' | 'test';

interface VersionInfo {
  family: Family;
  hint: ScriptType | null;
  multisig?: boolean;
  label: string;
}

/** SLIP-132 public version bytes */
const PUB_VERSIONS: Record<number, VersionInfo> = {
  0x0488b21e: { family: 'main', hint: null, label: 'xpub' },
  0x049d7cb2: { family: 'main', hint: 'p2sh-p2wpkh', label: 'ypub' },
  0x04b24746: { family: 'main', hint: 'p2wpkh', label: 'zpub' },
  0x0295b43f: { family: 'main', hint: null, multisig: true, label: 'Ypub' },
  0x02aa7ed3: { family: 'main', hint: null, multisig: true, label: 'Zpub' },
  0x043587cf: { family: 'test', hint: null, label: 'tpub' },
  0x044a5262: { family: 'test', hint: 'p2sh-p2wpkh', label: 'upub' },
  0x045f1cf6: { family: 'test', hint: 'p2wpkh', label: 'vpub' },
  0x024289ef: { family: 'test', hint: null, multisig: true, label: 'Upub' },
  0x02575483: { family: 'test', hint: null, multisig: true, label: 'Vpub' },
};

const PRIV_VERSIONS = new Set([
  0x0488ade4, 0x049d7878, 0x04b2430c, 0x0295b005, 0x02aa7a99, 0x04358394, 0x044a4e28, 0x045f18bc, 0x024285b5,
  0x02575048,
]);

const STD = {
  main: { public: 0x0488b21e, private: 0x0488ade4 },
  test: { public: 0x043587cf, private: 0x04358394 },
};

export interface ParsedXpub {
  input: string;
  /** canonical xpub / tpub encoding */
  key: string;
  family: Family;
  /** prefix the user pasted (xpub, zpub, vpub, ...) */
  prefix: string;
  /** script type implied by the prefix or descriptor, if any */
  hint: ScriptType | null;
  depth: number;
  hdkey: HDKey;
  /** key origin from a descriptor / [fingerprint/path] prefix, e.g. "m/84'/0'/0'" */
  originPath: string | null;
  fingerprint: string;
}

export class XpubError extends Error {}

const DESCRIPTOR_HINT: [RegExp, ScriptType][] = [
  [/^sh\(\s*wpkh\(/i, 'p2sh-p2wpkh'],
  [/^wpkh\(/i, 'p2wpkh'],
  [/^pkh\(/i, 'p2pkh'],
  [/^tr\(/i, 'p2tr'],
  [/^pk\(/i, 'p2pk'],
];

/** Accepts a bare extended public key, a [fp/path]xpub key expression, or a single-key output descriptor. */
export function parseXpub(raw: string): ParsedXpub {
  const input = raw.trim();
  if (!input) throw new XpubError('Paste an extended public key to begin.');

  if (/(^|[\s(\],])[xyztuvYZUV]prv[1-9A-HJ-NP-Za-km-z]{20,}/.test(input)) {
    throw new XpubError('That is a private key. Never paste a private key into any website — use the matching public key (xpub/ypub/zpub) instead.');
  }

  let hint: ScriptType | null = null;
  for (const [re, t] of DESCRIPTOR_HINT) if (re.test(input)) hint = t;
  if (/^(sh\(\s*)?(wsh\(\s*)?(sorted)?multi/i.test(input) || /multi(_a)?\(/i.test(input)) {
    throw new XpubError('Multisig descriptors are not supported. Scan each cosigner key separately to find single-key reuse.');
  }

  const originMatch = input.match(/\[([0-9a-fA-F]{8})((?:\/[0-9]+['hH]?)*)\]/);
  const originPath = originMatch ? 'm' + originMatch[2].replace(/[hH]/g, "'") : null;

  const keyMatch = input.match(/[a-zA-Z]{4}[1-9A-HJ-NP-Za-km-z]{100,112}/);
  if (!keyMatch) throw new XpubError('Could not find an extended public key (xpub, ypub, zpub, tpub, upub or vpub) in the input.');
  const keyStr = keyMatch[0];

  let payload: Uint8Array;
  try {
    payload = b58c.decode(keyStr);
  } catch {
    throw new XpubError('Invalid checksum — the key looks mistyped or truncated.');
  }
  if (payload.length !== 78) throw new XpubError('Unexpected key length. Is this an extended public key?');

  const version = new DataView(payload.buffer, payload.byteOffset, 4).getUint32(0);
  if (PRIV_VERSIONS.has(version)) {
    throw new XpubError('That is a private key. Never paste a private key into any website — use the matching public key instead.');
  }
  const info = PUB_VERSIONS[version];
  if (!info) throw new XpubError(`Unknown key version 0x${version.toString(16).padStart(8, '0')}.`);
  if (info.multisig) {
    throw new XpubError(`${info.label} is a multisig key format. Multisig scanning is not supported yet — scan single-sig wallets.`);
  }

  const normalized = new Uint8Array(payload);
  new DataView(normalized.buffer).setUint32(0, STD[info.family].public);
  const key = b58c.encode(normalized);
  const hdkey = HDKey.fromExtendedKey(key, STD[info.family]);

  return {
    input,
    key,
    family: info.family,
    prefix: info.label,
    hint: hint ?? info.hint,
    depth: hdkey.depth,
    hdkey,
    originPath,
    fingerprint: hdkey.fingerprint.toString(16).padStart(8, '0'),
  };
}

/** Best guess of the account path an xpub came from, for display only. */
export function describeOrigin(x: ParsedXpub, coinType: number): string {
  if (x.originPath) return x.originPath;
  if (x.depth === 3) {
    const purpose = x.hint === 'p2wpkh' ? 84 : x.hint === 'p2sh-p2wpkh' ? 49 : x.hint === 'p2tr' ? 86 : 44;
    const acct = x.hdkey.index >= 0x80000000 ? x.hdkey.index - 0x80000000 : x.hdkey.index;
    return `m/${purpose}'/${coinType}'/${acct}'`;
  }
  return `depth ${x.depth}`;
}
