import { describe, expect, it } from 'vitest';
import { duration, formatBtc, formatBtcTrimmed } from '../src/lib/format';

describe('formatBtc', () => {
  it('always shows eight decimals', () => {
    expect(formatBtc(4_120_000)).toBe('0.04120000 BTC');
    expect(formatBtc(0)).toBe('0.00000000 BTC');
    expect(formatBtc(150_000_000_000)).toBe('1,500.00000000 BTC');
  });
});

describe('formatBtcTrimmed', () => {
  it('drops trailing zeros and a bare decimal point', () => {
    expect(formatBtcTrimmed(4_120_000)).toBe('0.0412 BTC');
    expect(formatBtcTrimmed(0)).toBe('0 BTC');
    expect(formatBtcTrimmed(100_000_000)).toBe('1 BTC');
    expect(formatBtcTrimmed(1_000_000_000)).toBe('10 BTC');
    expect(formatBtcTrimmed(150_050_000_000)).toBe('1,500.5 BTC');
  });

  it('keeps every significant digit', () => {
    expect(formatBtcTrimmed(1)).toBe('0.00000001 BTC');
    expect(formatBtcTrimmed(-4_120_000)).toBe('-0.0412 BTC');
  });

  it('leaves sats alone', () => {
    expect(formatBtcTrimmed(4_120_000, 'sats')).toBe('4,120,000 sat');
  });
});

describe('duration', () => {
  it('reads naturally from seconds to hours', () => {
    expect(duration(42_000)).toBe('42s');
    expect(duration(83_000)).toBe('1m 23s');
    expect(duration((4 * 3600 + 7 * 60 + 31) * 1000)).toBe('4h 07m');
  });
});
