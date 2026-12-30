import { describe, expect, it } from 'vitest';
import { exchangeCode, mainlandListing, marketRoute, validInstrumentField } from '../src';

const east = { chinaEnabled: true, globalProvider: 'off' } as const;
const custom = { ...east, globalProvider: 'custom' } as const;
const us = { chinaEnabled: false, globalProvider: 'alpha' } as const;

describe('price source selection', () => {
  it('requires an explicit CNY bank link and never falls through to a global provider', () => {
    const config = { ...custom, chinaEnabled: false, chinaWealthEnabled: true };
    const linked = { type: 'bank_wealth', symbol: '133064A', chinaWealthRegCode: 'Z7001626000529', exchange: '' } as const;
    expect(marketRoute(config, linked, 'CNY')).toEqual({ mode: 'ready', provider: 'chinawealth' });
    expect(marketRoute(custom, linked, 'CNY')).toEqual({ mode: 'off', provider: null });
    expect(marketRoute(config, linked, 'USD').mode).toBe('manual');
    for (const change of [{ chinaWealthRegCode: '' }, { chinaWealthRegCode: '133064A' },
      { symbol: '' }, { symbol: '133064A?' }, { currency: 'USD' }, { type: 'usd_wealth' }] as const) {
      expect(marketRoute(config, { ...linked, ...change }, 'CNY')).toEqual({ mode: 'manual', provider: null });
    }
  });

  it('keeps reference codes local for bank products and USD investments', () => {
    for (const type of ['bank_wealth', 'usd_wealth'] as const) {
      const product = { type, symbol: '000001', exchange: 'CN' };
      for (const config of [east, custom, us]) {
        expect(marketRoute(config, product, 'CNY')).toEqual({ mode: 'manual', provider: null });
      }
      expect(marketRoute(custom, product, 'USD')).toEqual({ mode: 'manual', provider: null });
    }
  });

  it('distinguishes a fund, a listed security and a custom-only product with the same code', () => {
    const fields = { symbol: '000001', exchange: '' };
    expect(mainlandListing({ ...fields, type: 'stock' })).toBe('XSHE');
    expect(mainlandListing({ ...fields, type: 'fund' })).toBeUndefined();
    for (const type of ['stock', 'fund'] as const) {
      expect(marketRoute(custom, { ...fields, type }, 'CNY').provider).toBe('eastmoney');
    }
    for (const type of ['money_market', 'demand', 'fixed', 'gold', 'bond', 'other'] as const) {
      const product = { ...fields, type };
      expect(marketRoute(east, product, 'CNY')).toEqual({ mode: 'unsupported', provider: null });
      expect(marketRoute(custom, product, 'CNY').provider).toBe('custom');
      expect(marketRoute(custom, { ...product, symbol: '' }, 'CNY').mode).toBe('manual');
    }
  });

  it('recognizes mainland market codes without changing the saved code', () => {
    const etf = { type: 'etf', symbol: '510300', exchange: 'sh' } as const;
    expect(exchangeCode('SH')).toBe('XSHG');
    expect(mainlandListing(etf)).toBe('XSHG');
    expect(marketRoute(east, etf, 'CNY').provider).toBe('eastmoney');
    expect(marketRoute(east, { ...etf, exchange: 'SZ' }, 'CNY')).toEqual({ mode: 'unsupported', provider: null });
    expect(marketRoute(east, etf, 'USD').provider).toBeNull();
    expect(etf.exchange).toBe('sh');
  });

  it('respects Alpha Vantage symbol and market restrictions before requesting prices', () => {
    const stock = { type: 'stock', symbol: 'AAPL', exchange: 'NASDAQ' } as const;
    expect(marketRoute(us, stock, 'USD').provider).toBe('alpha');
    expect(marketRoute(us, { ...stock, exchange: 'LSE' }, 'USD').mode).toBe('unsupported');
    expect(marketRoute(us, { ...stock, symbol: '133064A' }, 'USD').mode).toBe('unsupported');
    expect(marketRoute(us, stock, 'HKD').mode).toBe('unsupported');
  });

  it('accepts custom identifiers while rejecting invalid market input', () => {
    expect(validInstrumentField('  My-Market  ')).toBe(true);
    expect(validInstrumentField('市'.repeat(32))).toBe(true);
    expect(validInstrumentField('市'.repeat(33))).toBe(false);
    expect(validInstrumentField('X\tY')).toBe(false);
  });
});
