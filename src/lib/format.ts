export function formatBtc(sats: number, unit: 'btc' | 'sats' = 'btc'): string {
  if (unit === 'sats') return `${sats.toLocaleString('en-US')} sat`;
  const neg = sats < 0;
  const s = Math.abs(sats).toString().padStart(9, '0');
  const whole = s.slice(0, -8);
  const frac = s.slice(-8);
  return `${neg ? '-' : ''}${Number(whole).toLocaleString('en-US')}.${frac} BTC`;
}

/** Like formatBtc, but drops trailing zeros: "0.0412 BTC", "0 BTC". For headline amounts, not tables. */
export function formatBtcTrimmed(sats: number, unit: 'btc' | 'sats' = 'btc'): string {
  const s = formatBtc(sats, unit);
  return unit === 'sats' ? s : s.replace(/\.?0+ BTC$/, ' BTC');
}

/** "bc1qcr8te4kr…z306fyu" — keeps both ends visible, which is what people compare */
export function middle(s: string, head = 10, tail = 8): string {
  return s.length <= head + tail + 1 ? s : `${s.slice(0, head)}…${s.slice(-tail)}`;
}

const plural = new Intl.PluralRules('en-US');
export function pluralize(n: number, one: string, many = one + 's'): string {
  return `${n.toLocaleString('en-US')} ${plural.select(n) === 'one' ? one : many}`;
}

export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}
