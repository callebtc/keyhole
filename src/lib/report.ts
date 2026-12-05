import { analyze, RISK_ORDER, type Analysis, type AnalysisOptions, type Risk } from './analysis';
import { formatBtc, duration } from './format';
import { NETWORKS, type NetworkId } from './networks';
import type { BranchState, FoundAddress } from './scanner';
import { templateOf } from './scanner';
import { SCRIPT_TYPES, type ScriptType } from './scriptTypes';
import { multisigLabel, type ParsedWallet } from './xpub';

export interface Row extends FoundAddress {
  analysis: Analysis;
}

export function analyzeAll(found: FoundAddress[], opts: AnalysisOptions): Row[] {
  return found
    .map((f) => ({ ...f, analysis: analyze(f, f.stats, opts) }))
    .sort(
      (a, b) =>
        RISK_ORDER[a.analysis.risk] - RISK_ORDER[b.analysis.risk] ||
        b.stats.balance - a.stats.balance ||
        b.stats.fundedTxoCount - a.stats.fundedTxoCount,
    );
}

export interface Summary {
  used: number;
  reused: number;
  danger: number;
  latent: number;
  revealed: number;
  totalBalance: number;
  dangerBalance: number;
  latentBalance: number;
  scanned: number;
  byType: { type: ScriptType; used: number; reused: number; danger: number; balance: number }[];
  counts: Record<Risk, number>;
}

export function summarize(rows: Row[], branches: BranchState[]): Summary {
  const counts: Record<Risk, number> = { danger: 0, latent: 0, reused: 0, clean: 0 };
  const byTypeMap = new Map<ScriptType, Summary['byType'][number]>();
  let totalBalance = 0;
  let dangerBalance = 0;
  let latentBalance = 0;
  let revealed = 0;
  for (const r of rows) {
    counts[r.analysis.risk]++;
    totalBalance += r.stats.balance;
    if (r.analysis.risk === 'danger') dangerBalance += r.stats.balance;
    if (r.analysis.risk === 'latent') latentBalance += r.stats.balance;
    if (r.analysis.keyRevealed) revealed++;
    let t = byTypeMap.get(r.scriptType);
    if (!t) byTypeMap.set(r.scriptType, (t = { type: r.scriptType, used: 0, reused: 0, danger: 0, balance: 0 }));
    t.used++;
    if (r.analysis.reused) t.reused++;
    if (r.analysis.risk === 'danger') t.danger++;
    t.balance += r.stats.balance;
  }
  return {
    used: rows.length,
    reused: rows.filter((r) => r.analysis.reused).length,
    danger: counts.danger,
    latent: counts.latent,
    revealed,
    totalBalance,
    dangerBalance,
    latentBalance,
    scanned: branches.reduce((n, b) => n + b.scanned, 0),
    byType: [...byTypeMap.values()].sort((a, b) => b.used - a.used),
    counts,
  };
}

export interface ReportInput {
  xpub: ParsedWallet;
  network: NetworkId;
  backendLabel: string;
  gap: number;
  elapsedMs: number;
  finishedAt: number | null;
  branches: BranchState[];
  rows: Row[];
  summary: Summary;
  taprootExposed: boolean;
}

export function verdict(s: Summary): { tone: 'danger' | 'warn' | 'ok' | 'empty'; title: string; body: string } {
  if (s.used === 0)
    return {
      tone: 'empty',
      title: 'No activity found',
      body: 'None of the scanned addresses have ever received coins. Check the network and derivation paths, or raise the gap limit.',
    };
  if (s.danger > 0)
    return {
      tone: 'danger',
      title: `${s.danger} ${s.danger === 1 ? 'address has' : 'addresses have'} funds behind an exposed public key`,
      body: 'Move these coins to fresh, never-used addresses. Spend every UTXO of an exposed address in the same transaction so nothing is left behind.',
    };
  if (s.latent > 0)
    return {
      tone: 'warn',
      title: `${s.latent} reused ${s.latent === 1 ? 'address still holds' : 'addresses still hold'} funds`,
      body: 'Their public keys are not on-chain yet. When you spend from them, spend all of their coins together so nothing remains behind a revealed key.',
    };
  if (s.reused > 0)
    return {
      tone: 'warn',
      title: `${s.reused} reused ${s.reused === 1 ? 'address' : 'addresses'}, no funds at risk`,
      body: 'Address reuse links your payments together on-chain. Nothing is exposed now, but use a fresh address for every receive going forward.',
    };
  return {
    tone: 'ok',
    title: 'No address reuse found',
    body: 'Every address with activity was used once. Keep receiving to fresh addresses.',
  };
}

const exposedKey = (r: Row) => (r.scriptType === 'p2tr' ? r.taprootOutputKey! : r.publicKey);

export function toMarkdown(i: ReportInput): string {
  const v = verdict(i.summary);
  const net = NETWORKS[i.network];
  const s = i.summary;
  const L: string[] = [];
  L.push(`# Address reuse report`, '');
  L.push(`**${v.title}.** ${v.body}`, '');
  L.push(`| | |`, `|---|---|`);
  if (i.xpub.kind === 'multi') {
    const fps = i.xpub.cosigners.map((c) => `\`${c.fingerprint}\``).join(', ');
    L.push(`| Wallet | ${multisigLabel(i.xpub)}${i.xpub.sorted ? '' : ', keys in fixed order'}, cosigners ${fps} |`);
  } else {
    L.push(`| Key | \`${i.xpub.prefix}…${i.xpub.key.slice(-8)}\` (fingerprint ${i.xpub.fingerprint}) |`);
  }
  L.push(`| Network | ${net.label} |`);
  L.push(`| Backend | ${i.backendLabel} |`);
  L.push(`| Gap limit | ${i.gap} |`);
  L.push(`| Addresses checked | ${s.scanned.toLocaleString('en-US')} in ${duration(i.elapsedMs)} |`);
  L.push(`| Finished | ${i.finishedAt ? new Date(i.finishedAt).toISOString() : '—'} |`, '');
  L.push(`## Totals`, '');
  L.push(`- Addresses with activity: **${s.used}**`);
  L.push(`- Reused addresses: **${s.reused}**`);
  L.push(`- Funds behind an exposed key: **${s.danger}** addresses, **${formatBtc(s.dangerBalance)}**`);
  L.push(`- Reused & funded (key still hidden): **${s.latent}** addresses, ${formatBtc(s.latentBalance)}`);
  L.push(`- Total balance found: ${formatBtc(s.totalBalance)}`, '');
  const flagged = i.rows.filter((r) => r.analysis.risk !== 'clean');
  if (flagged.length) {
    L.push(`## Flagged addresses`, '');
    L.push(`| Status | Type | Path | Address | Txs | Received | Balance | Exposed key |`);
    L.push(`|---|---|---|---|---:|---:|---:|---|`);
    for (const r of flagged) {
      L.push(
        `| ${r.analysis.risk} | ${SCRIPT_TYPES[r.scriptType].short} | ${r.path} | \`${r.address}\` | ${r.stats.txCount} | ${r.stats.fundedTxoCount}× | ${formatBtc(r.stats.balance)} | ${r.analysis.keyRevealed ? '`' + exposedKey(r) + '`' : '—'} |`,
      );
    }
    L.push('');
  }
  L.push(`## Paths scanned`, '');
  L.push(`| Type | Path | Checked | Used | Last used | Status |`, `|---|---|---:|---:|---:|---|`);
  for (const b of i.branches) {
    L.push(
      `| ${SCRIPT_TYPES[b.spec.scriptType].short} | ${templateOf(b.spec.prefix)} | ${b.scanned} | ${b.used} | ${b.lastUsed >= 0 ? b.lastUsed : '—'} | ${b.status}${b.error ? ` (${b.error})` : ''} |`,
    );
  }
  L.push('', `_Taproot output keys counted as exposed: ${i.taprootExposed ? 'yes' : 'no'}._`);
  return L.join('\n');
}

export function toCSV(rows: Row[]): string {
  const head = [
    'status', 'script_type', 'path', 'address', 'tx_count', 'received_count', 'spent_count',
    'received_sats', 'balance_sats', 'key_revealed', 'revealed_by', 'public_key', 'taproot_output_key', 'multisig_script',
  ];
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = rows.map((r) =>
    [
      r.analysis.risk, r.scriptType, r.path, r.address, r.stats.txCount, r.stats.fundedTxoCount,
      r.stats.spentTxoCount, r.stats.fundedSum, r.stats.balance, r.analysis.keyRevealed,
      r.analysis.revealedBy ?? '', r.publicKey, r.taprootOutputKey ?? '', r.script ?? '',
    ].map(esc).join(','),
  );
  return [head.join(','), ...lines].join('\n');
}

export function toJSON(i: ReportInput): string {
  return JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      network: i.network,
      backend: i.backendLabel,
      gap: i.gap,
      key:
        i.xpub.kind === 'multi'
          ? {
              multisig: {
                threshold: i.xpub.threshold,
                sorted: i.xpub.sorted,
                scriptType: i.xpub.scriptType,
                cosigners: i.xpub.cosigners.map((c) => ({ prefix: c.prefix, fingerprint: c.fingerprint, origin: c.originPath })),
              },
            }
          : { prefix: i.xpub.prefix, fingerprint: i.xpub.fingerprint, origin: i.xpub.originPath },
      verdict: verdict(i.summary),
      summary: i.summary,
      branches: i.branches.map((b) => ({ ...b, path: templateOf(b.spec.prefix) })),
      addresses: i.rows.map((r) => ({
        status: r.analysis.risk,
        scriptType: r.scriptType,
        path: r.path,
        address: r.address,
        stats: r.stats,
        keyRevealed: r.analysis.keyRevealed,
        revealedBy: r.analysis.revealedBy,
        publicKey: r.publicKeys ? undefined : r.publicKey,
        publicKeys: r.publicKeys,
        script: r.script,
        taprootOutputKey: r.taprootOutputKey,
      })),
    },
    null,
    2,
  );
}

export function download(name: string, body: string, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
