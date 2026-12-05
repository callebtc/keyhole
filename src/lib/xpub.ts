import { HDKey } from '@scure/bip32';
import { createBase58check, hex } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { MULTISIG_ORDER, SCRIPT_TYPES, type MultisigType, type ScriptType } from './scriptTypes';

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
  kind: 'single';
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

export interface Cosigner {
  /** canonical xpub / tpub encoding */
  key: string;
  /** prefix as pasted (xpub, Zpub, ...) */
  prefix: string;
  hdkey: HDKey;
  /** master fingerprint from the key origin when given, otherwise the key's own fingerprint */
  fingerprint: string;
  originPath: string | null;
  family: Family;
}

export interface ParsedMultisig {
  kind: 'multi';
  input: string;
  family: Family;
  /** cosigner key prefix, for messages ("This Zpub is a mainnet key") */
  prefix: string;
  threshold: number;
  sorted: boolean;
  cosigners: Cosigner[];
  /** script type the descriptor or config states; null when only keys and a threshold were given */
  scriptType: MultisigType | null;
  hint: MultisigType | null;
  /** paths below the keys that the descriptor states, e.g. ["0/*", "1/*"]; empty when it doesn't say */
  paths: string[];
  /** cosigner fingerprints joined, for file names */
  fingerprint: string;
}

/** What the input box accepts: one extended key, or a whole multisig wallet. */
export type ParsedWallet = ParsedXpub | ParsedMultisig;

export class XpubError extends Error {}

const B58 = '1-9A-HJ-NP-Za-km-z';
const EXT_KEY = new RegExp(`[a-zA-Z]{4}[${B58}]{100,112}`, 'g');
const PRIVATE_KEY = /(^|[\s(\],'"])[xyztuvYZUV]prv[1-9A-HJ-NP-Za-km-z]{20,}/;

interface DecodedKey {
  key: string;
  family: Family;
  info: VersionInfo;
  hdkey: HDKey;
}

function decodeKey(keyStr: string): DecodedKey {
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

  const normalized = new Uint8Array(payload);
  new DataView(normalized.buffer).setUint32(0, STD[info.family].public);
  const key = b58c.encode(normalized);
  return { key, family: info.family, info, hdkey: HDKey.fromExtendedKey(key, STD[info.family]) };
}

const hexFp = (n: number) => n.toString(16).padStart(8, '0');
const originToPath = (steps: string) => 'm' + steps.replace(/[hH]/g, "'");

/**
 * Entry point for the input box. Recognises, in this order:
 * a multisig descriptor, a multisig config or key list with a threshold, then a single key or single-key descriptor.
 */
export function parseWallet(raw: string): ParsedWallet {
  const input = raw.trim();
  if (!input) throw new XpubError('Paste an extended public key to begin.');
  if (PRIVATE_KEY.test(input)) {
    throw new XpubError('That is a private key. Never paste a private key into any website — use the matching public key (xpub/ypub/zpub) instead.');
  }
  if (/multi_a\(/i.test(input)) {
    throw new XpubError('Taproot multisig (multi_a) is not supported yet. Native SegWit, nested SegWit and legacy multisig are.');
  }

  const desc = findMultisigDescriptor(input);
  if (desc) return parseMultisigDescriptor(input, desc);

  if (/(^|[^a-z])wsh\(/i.test(input) || /(^|[^a-z])sh\((?!\s*wpkh\()/i.test(input)) {
    throw new XpubError(
      'Only single-key and multisig descriptors are supported. Policies with timelocks or other conditions (miniscript) are not.',
    );
  }
  if (/(^|[^a-z_])(sorted)?multi\(/i.test(input)) {
    throw new XpubError(
      'That multi() has no wsh() or sh() around it, so the address type is unknown. Paste the full descriptor, like wsh(sortedmulti(…)).',
    );
  }

  const keys = [...input.matchAll(EXT_KEY)].map((m) => m[0]);
  const threshold = findThreshold(input);
  const multisigPrefix = keys.some((k) => {
    try {
      return decodeKey(k).info.multisig;
    } catch {
      return false;
    }
  });
  if (threshold || multisigPrefix) return parseKeyList(input, keys, threshold);

  return parseXpub(input);
}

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
  if (PRIVATE_KEY.test(input)) {
    throw new XpubError('That is a private key. Never paste a private key into any website — use the matching public key (xpub/ypub/zpub) instead.');
  }

  let hint: ScriptType | null = null;
  for (const [re, t] of DESCRIPTOR_HINT) if (re.test(input)) hint = t;
  if (/(^|[^a-z])tr\([^()]*,/i.test(input)) {
    throw new XpubError('Taproot descriptors with script paths are not supported. Paste a key-path-only tr() descriptor or the xpub.');
  }

  const originMatch = input.match(/\[([0-9a-fA-F]{8})((?:\/[0-9]+['hH]?)*)\]/);
  const originPath = originMatch ? originToPath(originMatch[2]) : null;

  const keyMatch = input.match(new RegExp(`[a-zA-Z]{4}[${B58}]{100,112}`));
  if (!keyMatch) throw new XpubError('Could not find an extended public key (xpub, ypub, zpub, tpub, upub or vpub) in the input.');

  const { key, family, info, hdkey } = decodeKey(keyMatch[0]);
  if (info.multisig) {
    throw new XpubError(
      `A ${info.label} is one cosigner’s key. Multisig addresses are built from every cosigner’s key, so paste the wallet’s descriptor, or all cosigner keys with the threshold, like “2 of 3”.`,
    );
  }

  return {
    kind: 'single',
    input,
    key,
    family,
    prefix: info.label,
    hint: hint ?? info.hint,
    depth: hdkey.depth,
    hdkey,
    originPath,
    fingerprint: hexFp(hdkey.fingerprint),
  };
}

// ---- multisig ----

interface DescriptorMatch {
  scriptType: MultisigType;
  sorted: boolean;
  /** text between the parentheses of multi( / sortedmulti( */
  args: string;
}

/** Finds the first wsh(…multi…), sh(wsh(…multi…)) or sh(…multi…) in the text, e.g. inside a Sparrow export file or Bitcoin Core JSON. */
function findMultisigDescriptor(input: string): DescriptorMatch | null {
  const m = /(sh\(\s*wsh\(|wsh\(|sh\()\s*(sortedmulti|multi)\(/i.exec(input);
  if (!m) return null;
  const wrapper = m[1].replace(/\s+/g, '').toLowerCase();
  const open = m.index + m[0].length;
  let depth = 1;
  let i = open;
  for (; i < input.length && depth > 0; i++) {
    if (input[i] === '(') depth++;
    else if (input[i] === ')') depth--;
  }
  if (depth > 0) throw new XpubError('The multisig descriptor is cut off: a closing parenthesis is missing.');
  return {
    scriptType: wrapper === 'wsh(' ? 'p2wsh' : wrapper === 'sh(' ? 'p2sh' : 'p2sh-p2wsh',
    sorted: m[2].toLowerCase() === 'sortedmulti',
    args: input.slice(open, i - 1),
  };
}

const KEY_EXPR = new RegExp(
  `^(?:\\[([0-9a-fA-F]{8})((?:/[0-9]+['hH]?)*)\\])?([${B58}]+)((?:/(?:[0-9]+['hH]?|<[0-9;]+>|\\*\\*|\\*))*)$`,
);

function parseMultisigDescriptor(input: string, d: DescriptorMatch): ParsedMultisig {
  const [first, ...exprs] = d.args.replace(/\s+/g, '').split(',');
  const threshold = Number(first);
  if (!/^\d+$/.test(first)) throw new XpubError('The descriptor’s threshold is not a number.');

  const suffixes = new Set<string>();
  const cosigners = exprs.map((expr, n) => {
    const m = expr.match(KEY_EXPR);
    if (!m || m[3].length < 100) {
      if (/^(\[[^\]]*\])?(0[23][0-9a-f]{64}|04[0-9a-f]{128})$/i.test(expr)) {
        throw new XpubError(
          `Cosigner ${n + 1} is a single public key. Every cosigner needs an extended public key (xpub) to derive addresses.`,
        );
      }
      throw new XpubError(`Could not read cosigner ${n + 1} in the descriptor.`);
    }
    const [, fp, origin, keyStr, suffix] = m;
    if (/\/[0-9]+['hH]/.test(suffix)) {
      throw new XpubError(`Cosigner ${n + 1} has a hardened step after the key, which a public key cannot derive.`);
    }
    suffixes.add(suffix);
    return cosigner(keyStr, fp ?? null, origin !== undefined && fp ? originToPath(origin) : null);
  });
  if (suffixes.size > 1) {
    throw new XpubError('The cosigners use different derivation paths after their keys. Keyhole needs them to match.');
  }
  return multisig(input, threshold, d.sorted, cosigners, d.scriptType, suffixPaths([...suffixes][0] ?? ''));
}

/**
 * Turns the path after the keys into scan templates: "/<0;1>/*" and "/**" (BIP389, BIP129) give
 * ["0/*", "1/*"]. A receive-only "/0/*" (or change-only "/1/*") adds its sibling, so pasting either
 * Bitcoin Core descriptor still scans both chains. An empty suffix leaves the choice to the settings.
 */
function suffixPaths(suffix: string): string[] {
  if (!suffix) return [];
  const steps = suffix.replace(/\/\*\*$/, '/<0;1>/*').split('/').filter(Boolean);
  if (steps[steps.length - 1] !== '*' || steps.slice(0, -1).includes('*')) {
    throw new XpubError('The path after the keys must end in /* so Keyhole can scan a range of addresses.');
  }
  const multi = steps.filter((s) => s.startsWith('<'));
  if (multi.length > 1) throw new XpubError('The path after the keys has more than one <a;b> group.');
  for (const s of steps.slice(0, -1)) {
    for (const n of s.replace(/[<>]/g, '').split(';')) {
      if (!/^\d+$/.test(n) || Number(n) >= 0x80000000) throw new XpubError(`“${s}” is not a valid step in the path after the keys.`);
    }
  }

  const fixed = steps.slice(0, -1);
  let variants: string[][];
  const at = fixed.findIndex((s) => s.startsWith('<'));
  if (at >= 0) {
    variants = fixed[at]
      .slice(1, -1)
      .split(';')
      .map((v) => fixed.map((s, i) => (i === at ? v : s)));
  } else {
    variants = [fixed];
    const last = fixed[fixed.length - 1];
    if (last === '0' || last === '1') variants.push([...fixed.slice(0, -1), last === '0' ? '1' : '0']);
  }
  return [...new Set(variants.map((v) => [...v, '*'].join('/')))];
}

/** "Policy: 2 of 3" first, so a wallet name like "2of2 spare" can't win; otherwise any bounded "M of N". */
function findThreshold(input: string): [number, number] | null {
  const m =
    input.match(/Policy:\s*(\d{1,2})\s*-?\s*of\s*-?\s*(\d{1,2})(?![0-9])/i) ??
    // Bounded on both sides so "7of9" inside a base58 key never reads as a threshold.
    input.match(/(?<![a-z0-9])(\d{1,2})\s*-?\s*of\s*-?\s*(\d{1,2})(?![a-z0-9])/i);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

const FORMATS: Record<string, MultisigType> = {
  p2wsh: 'p2wsh',
  'p2sh-p2wsh': 'p2sh-p2wsh',
  'p2wsh-p2sh': 'p2sh-p2wsh',
  p2sh: 'p2sh',
};

/** The "Format:" line first, so a wallet name mentioning P2SH can't win; otherwise a bounded mention anywhere. */
function findFormat(input: string): MultisigType | null {
  const labelled = input.match(/Format:\s*([a-z0-9]+(?:[-_][a-z0-9]+)*)/i)?.[1];
  if (labelled) {
    const t = FORMATS[labelled.toLowerCase().replace(/_/g, '-')];
    if (!t) throw new XpubError(`The format “${labelled}” is not one Keyhole can scan. It supports P2WSH, P2SH-P2WSH and P2SH.`);
    return t;
  }
  const loose = input.match(/(?:^|[^a-z0-9])(p2wsh[-_]p2sh|p2sh[-_]p2wsh|p2wsh|p2sh)(?![a-z0-9_-])/i)?.[1];
  return loose ? FORMATS[loose.toLowerCase().replace(/_/g, '-')] : null;
}

/**
 * A Coldcard-style multisig config ("Policy: 2 of 3", "Format: P2WSH", "XFP: key" lines), which Sparrow,
 * Nunchuk and others also export, or simply the cosigner keys with the threshold, as Electrum shows them.
 * Keys are sorted (BIP67), as all of these wallets do.
 */
function parseKeyList(input: string, keys: string[], threshold: [number, number] | null): ParsedMultisig {
  const unique = [...new Set(keys)];
  if (!threshold) {
    if (unique.length === 1) {
      const label = decodeKey(unique[0]).info.label;
      throw new XpubError(
        `A ${label} is one cosigner’s key. Multisig addresses are built from every cosigner’s key, so paste the wallet’s descriptor, or all cosigner keys with the threshold, like “2 of 3”.`,
      );
    }
    throw new XpubError(`Found ${unique.length} cosigner keys. Add the threshold, like “2 of ${unique.length}”, or paste the wallet’s descriptor.`);
  }
  const [m, n] = threshold;
  if (unique.length !== n) {
    throw new XpubError(
      unique.length === 0
        ? `That reads as a ${m}-of-${n} multisig, but no cosigner keys were found. Paste all ${n} keys too.`
        : `That reads as a ${m}-of-${n} multisig, but ${unique.length} cosigner ${unique.length === 1 ? 'key was' : 'keys were'} found.`,
    );
  }

  const fromFormat = findFormat(input);

  const cosigners = unique.map((k) => {
    // Coldcard lines read "C0FFEE00: xpub…", each optionally after its own "Derivation:" line.
    const fp = input.match(new RegExp(`([0-9a-fA-F]{8})\\s*:\\s*${k}`))?.[1] ?? null;
    const derivations = [...input.slice(0, input.indexOf(k)).matchAll(/Derivation:\s*m((?:\/[0-9]+['hH]?)+)/gi)];
    const derivation = derivations[derivations.length - 1]?.[1];
    return cosigner(k, fp, fp && derivation ? originToPath(derivation) : null);
  });

  // Without a stated format, the SLIP-132 prefixes tell: Zpub/Vpub native, Ypub/Upub nested.
  const hints = new Set(unique.map((k) => decodeKey(k).info.label));
  const fromPrefix: MultisigType | null =
    hints.size === 1 && (hints.has('Zpub') || hints.has('Vpub'))
      ? 'p2wsh'
      : hints.size === 1 && (hints.has('Ypub') || hints.has('Upub'))
        ? 'p2sh-p2wsh'
        : null;

  return multisig(input, m, true, cosigners, fromFormat ?? fromPrefix, []);
}

function cosigner(keyStr: string, masterFp: string | null, originPath: string | null): Cosigner {
  const { key, family, info, hdkey } = decodeKey(keyStr);
  return {
    key,
    family,
    prefix: info.label,
    hdkey,
    fingerprint: masterFp?.toLowerCase() ?? hexFp(hdkey.fingerprint),
    originPath,
  };
}

function multisig(
  input: string,
  threshold: number,
  sorted: boolean,
  cosigners: Cosigner[],
  scriptType: MultisigType | null,
  paths: string[],
): ParsedMultisig {
  const n = cosigners.length;
  if (n < 2) throw new XpubError('A multisig wallet needs at least two cosigner keys.');
  if (threshold < 1 || threshold > n) throw new XpubError(`A threshold of ${threshold} does not fit ${n} cosigners.`);
  const max = scriptType === 'p2sh' ? MAX_P2SH_KEYS : 16;
  if (n > max) throw new XpubError(`${n} cosigners is more than ${SCRIPT_TYPES[scriptType ?? 'p2wsh'].short} multisig allows (${max}).`);
  // Compare the key material, not the encoding: depth and parent fingerprint can differ between exports.
  const material = cosigners.map((c) => hex.encode(c.hdkey.publicKey!) + hex.encode(c.hdkey.chainCode!));
  if (new Set(material).size !== n) throw new XpubError('The same cosigner key appears twice.');

  const families = new Set(cosigners.map((c) => c.family));
  if (families.size > 1) throw new XpubError('The cosigner keys mix mainnet and test-network keys.');
  const family = [...families][0];

  return {
    kind: 'multi',
    input,
    family,
    prefix: cosigners[0].prefix,
    threshold,
    sorted,
    cosigners,
    scriptType,
    hint: scriptType,
    paths,
    fingerprint: cosigners.map((c) => c.fingerprint).join('-'),
  };
}

/** A P2SH redeem script is capped at 520 bytes, which fits 15 compressed keys. */
const MAX_P2SH_KEYS = 15;

/** Multisig script types an N-key wallet can use. */
export function multisigTypesFor(n: number): MultisigType[] {
  return MULTISIG_ORDER.filter((t) => t !== 'p2sh' || n <= MAX_P2SH_KEYS);
}

/** Script types and paths to scan for a wallet, given the settings' defaults. */
export function scanPlan(x: ParsedWallet, defaults: { scriptTypes: ScriptType[]; paths: string[] }) {
  if (x.kind === 'single') {
    // Put the script type the key's prefix points at first so its results show up first.
    const types = [...defaults.scriptTypes].sort((a, b) => Number(b === x.hint) - Number(a === x.hint));
    return { types, paths: defaults.paths };
  }
  // A descriptor states its script type; a bare key list doesn't, so try every type the key count fits.
  // Paths the descriptor states come first; the defaults are kept so nothing is scanned less than before.
  return {
    types: x.scriptType ? [x.scriptType] : multisigTypesFor(x.cosigners.length),
    paths: [...new Set([...x.paths, ...defaults.paths])],
  };
}

/** "2-of-3 multisig P2WSH", for headings and reports. */
export function multisigLabel(x: ParsedMultisig): string {
  const type = x.scriptType ? ` ${SCRIPT_TYPES[x.scriptType].short}` : '';
  return `${x.threshold}-of-${x.cosigners.length} multisig${type}`;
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
