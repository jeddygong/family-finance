import { describe, expect, it } from 'vitest';
import {
  computeHoldingSummary,
  convertForeignCents,
  dailyGainBasis,
  dailyGainPlan,
  holdingEventCurrency,
  isUsdCnyRate,
  marketRoute,
  MAX_CENTS,
  MESSAGES,
  replayHoldingEvents,
  resolveHoldingCurrency,
  settlementAmounts,
  usdToCnyCents,
  validateEditHoldingEvent,
  validateHoldingDraft,
  validateNewHoldingEvent,
  type HoldingEventRecord,
} from '../src';

describe('USD to CNY settlement', () => {
  it('rounds half a fen up and keeps eight rate decimals even for large USD amounts', () => {
    expect(usdToCnyCents(1, '7.49999999')).toBe(7);
    expect(usdToCnyCents(1, '7.50000000')).toBe(8);
    expect(usdToCnyCents(1_000_000_000, '7.12345678')).toBe(7_123_456_780);
    expect(usdToCnyCents(0, '7.2')).toBe(0);
    expect(usdToCnyCents(MAX_CENTS, '7')).toBeNull();
    expect(usdToCnyCents(1, '0.3')).toBeNull();
  });

  it('preserves gross amount, fee and transaction-specific rate independently of CNY', () => {
    expect(settlementAmounts('1,000.00', '2', ' 7.20 ')).toEqual({
      amountCents: 720000, feeCents: 1440, usdCnyRate: '7.20', usdAmountCents: 100000, usdFeeCents: 200,
    });
    for (const rate of ['', '0', '7,2', 'NaN', '7e2', '-1', '7.123456789']) {
      expect(isUsdCnyRate(rate)).toBe(false);
      expect(usdToCnyCents(100, rate)).toBeNull();
    }
  });

  it('converts arbitrary foreign currencies with target ledger precision', () => {
    expect(convertForeignCents(100, '150.49', 'JPY')).toBe(15000);
    expect(convertForeignCents(100, '150.50', 'JPY')).toBe(15100);
    expect(convertForeignCents(1, '40', 'JPY')).toBeNull();
    expect(convertForeignCents(0, '150', 'JPY')).toBe(0);
    expect(convertForeignCents(10000, '0.0485', 'CNY')).toBe(485);
    expect(settlementAmounts('100', '1', '150.5', 'JPY')).toEqual({
      amountCents: 1505000,
      feeCents: 15100,
      usdAmountCents: 10000,
      usdFeeCents: 100,
      usdCnyRate: '150.5',
    });
    expect(resolveHoldingCurrency({ type: 'usd_wealth' }, 'EUR')).toBe('USD');
    expect(resolveHoldingCurrency({ type: 'fund', currency: 'HKD' }, 'CNY')).toBe('HKD');
    expect(resolveHoldingCurrency({ type: 'fund' }, 'EUR')).toBe('EUR');
  });

  it('validates multi-currency drafts, dual-currency principal and foreign units × unit price', () => {
    const base = {
      name: 'Global Income Plan',
      institutionId: 'inst-1',
      type: 'fund' as const,
      currency: 'USD' as const,
      ownerUserId: 'user-1',
      initialAmount: '70000',
      initialAmountCurrency: 'CNY' as const,
      firstBoughtOn: '2026-04-01',
      maturityOn: '',
      initialValuation: '',
      note: '',
    };

    // Base-currency principal without initial valuation needs no rate
    expect(validateHoldingDraft(base, { today: '2026-05-10', currency: 'CNY' })).toEqual([]);
    // Base-currency principal rejects buy-time rate
    expect(validateHoldingDraft({ ...base, usdCnyRate: '7.1' }, { today: '2026-05-10', currency: 'CNY' }))
      .toContainEqual({ field: 'usdCnyRate', message: MESSAGES.usdRateUnexpected });
    // Base-currency principal + foreign units × unitPrice requires valuationUsdCnyRate
    expect(validateHoldingDraft({
      ...base, initialQuantity: '10000', initialUnitPrice: '1.05',
    }, { today: '2026-05-10', currency: 'CNY' }))
      .toContainEqual({ field: 'usdCnyRate', message: MESSAGES.usdRateInvalid });
    expect(validateHoldingDraft({
      ...base, initialQuantity: '10000', initialUnitPrice: '1.05', valuationUsdCnyRate: '7.2',
    }, { today: '2026-05-10', currency: 'CNY' })).toEqual([]);
    // Foreign principal + foreign units × unitPrice works with usdCnyRate (and optional separate valuation rate)
    expect(validateHoldingDraft({
      ...base, initialAmount: '10000', initialAmountCurrency: 'USD', usdCnyRate: '7.1',
      initialQuantity: '10000', initialUnitPrice: '1.05', valuationUsdCnyRate: '7.25',
    }, { today: '2026-05-10', currency: 'CNY' })).toEqual([]);
    // Rejects a 3rd currency for initial principal
    expect(validateHoldingDraft({ ...base, initialAmountCurrency: 'EUR' }, { today: '2026-05-10', currency: 'CNY' }))
      .toContainEqual({ field: 'initial-amount', message: MESSAGES.initialCurrencyInvalid });
    // usd_wealth allows non-USD household (e.g. EUR) but rejects USD household and non-USD holding currency
    expect(validateHoldingDraft({
      ...base, type: 'usd_wealth', currency: 'USD', initialAmountCurrency: 'EUR',
    }, { today: '2026-05-10', currency: 'EUR' })).toEqual([]);
    expect(validateHoldingDraft({
      ...base, type: 'usd_wealth', currency: 'USD', initialAmountCurrency: 'USD', usdCnyRate: '1',
    }, { today: '2026-05-10', currency: 'USD' }))
      .toContainEqual({ field: 'usdCnyRate', message: MESSAGES.usdCnyOnly });
    expect(validateHoldingDraft({
      ...base, type: 'usd_wealth', currency: 'EUR', initialAmountCurrency: 'CNY',
    }, { today: '2026-05-10', currency: 'CNY' }))
      .toContainEqual({ field: 'currency', message: MESSAGES.usdTypeLocked });
  });

  it('replays foreign unit valuations, backdated quantity repricing and base-currency initial cost', () => {
    const holding = {
      id: 'h-1', type: 'fund' as const, currency: 'USD' as const, firstBoughtOn: '2026-04-01', maturityOn: null,
    };
    const events: HoldingEventRecord[] = [
      {
        id: 'e-1', holdingId: 'h-1', type: 'buy_initial', amountCents: 7000000, feeCents: 0,
        usdAmountCents: null, usdFeeCents: null, usdCnyRate: null, quantity: '10000', unitPrice: null,
        occurredOn: '2026-04-01', seq: 1, createdBy: 'u', version: 1, deletedAt: null,
        createdAt: '2026-04-01T00:00:00Z', updatedAt: '2026-04-01T00:00:00Z',
      },
      {
        id: 'e-2', holdingId: 'h-1', type: 'buy_more', amountCents: 1420000, feeCents: 0,
        usdAmountCents: 200000, usdFeeCents: 0, usdCnyRate: '7.1', quantity: '2000', unitPrice: null,
        occurredOn: '2026-04-10', seq: 2, createdBy: 'u', version: 1, deletedAt: null,
        createdAt: '2026-04-10T00:00:00Z', updatedAt: '2026-04-10T00:00:00Z',
      },
      {
        id: 'e-3', holdingId: 'h-1', type: 'valuation', amountCents: 0, feeCents: 0,
        usdAmountCents: 0, usdFeeCents: 0, usdCnyRate: '7.2', quantity: null, unitPrice: '1.05',
        occurredOn: '2026-05-01', seq: 3, createdBy: 'u', version: 1, deletedAt: null,
        createdAt: '2026-05-01T00:00:00Z', updatedAt: '2026-05-01T00:00:00Z',
      },
    ];

    // Before the valuation, base-currency initial + foreign buy_more keeps cumulative CNY market value intact
    const beforeVal = computeHoldingSummary(holding, events.slice(0, 2), '2026-04-15', 'CNY');
    expect(beforeVal).toMatchObject({
      totalBoughtCents: 8420000,
      currentMarketCents: 8420000,
      cumulativeGainCents: 0,
      quantity: '12000',
      lastUsdCnyRate: '7.1',
    });
    expect(beforeVal.usdMarketCents).toBeUndefined();

    // After valuation by unit price: 12000 * 1.05 = $12,600.00 -> * 7.2 = ¥90,720.00
    const replay = replayHoldingEvents(events, 'CNY', 'USD');
    expect(replay.errors).toEqual([]);
    expect(replay.events[2]).toMatchObject({ usdAmountCents: 1260000, amountCents: 9072000 });
    const summary = computeHoldingSummary(holding, events, '2026-05-01', 'CNY');
    expect(summary).toMatchObject({
      totalBoughtCents: 8420000,
      currentMarketCents: 9072000,
      usdMarketCents: 1260000,
      lastUsdCnyRate: '7.2',
      quantity: '12000',
      lastUnitPrice: '1.05',
      cumulativeGainCents: 652000,
    });

    // Editing base-currency buy_initial does not require an FX rate
    expect(validateEditHoldingEvent({
      holding, existingEvents: events, targetEventId: 'e-1', occurredOn: '2026-04-01',
      amount: '71000', quantity: '10000', currency: 'CNY', today: '2026-05-10',
    })).toEqual([]);

    // Adding a new foreign valuation by unitPrice validates cleanly
    expect(validateNewHoldingEvent({
      holding, existingEvents: events, currency: 'CNY', today: '2026-05-10',
      draft: { type: 'valuation', occurredOn: '2026-05-10', amount: '', unitPrice: '1.08', usdCnyRate: '7.25' },
    })).toEqual([]);
  });

  it('does not reuse a backdated USD balance after a later legacy base-currency entry', () => {
    const event = (seq: number, type: HoldingEventRecord['type'], amount: string, rate?: string): HoldingEventRecord => ({
      id: String(seq), holdingId: 'h', seq, type, ...settlementAmounts(amount, undefined, rate),
      occurredOn: '2026-05-0' + seq, createdBy: 'u', version: 1, deletedAt: null,
      createdAt: '2026-05-09T00:00:00Z', updatedAt: '2026-05-09T00:00:00Z',
    });
    const cost = event(1, 'buy_initial', '680');
    const backfill = event(2, 'valuation', '100', '7');
    const trade = event(3, 'buy_more', '70');
    const later = event(4, 'buy_more', '5', '7');
    expect(holdingEventCurrency(trade, 'CNY', 'USD')).toBe('CNY');
    expect(holdingEventCurrency(backfill, 'CNY', 'USD')).toBe('USD');
    for (const oldEntry of [trade, event(3, 'valuation', '770')]) {
      const mixed = [cost, backfill, oldEntry];
      expect(replayHoldingEvents(mixed, 'CNY', 'USD')).toMatchObject({
        errors: [], currentMarketCents: 77000, usdMarketCents: null, lastUsdCnyRate: undefined,
      });
      expect(replayHoldingEvents([...mixed, later], 'CNY', 'USD')).toMatchObject({
        errors: [], currentMarketCents: 80500, usdMarketCents: null,
      });
      expect(replayHoldingEvents([...mixed, later, event(5, 'valuation', '115', '7.1')], 'CNY', 'USD'))
        .toMatchObject({ errors: [], currentMarketCents: 81650, usdMarketCents: 11500 });
    }
    const dividend = event(3, 'dividend', '70');
    expect(replayHoldingEvents([cost, backfill, dividend], 'CNY', 'USD').usdMarketCents).toBe(10000);
    expect(replayHoldingEvents([cost, backfill, { ...dividend, reinvest: true }], 'CNY', 'USD').usdMarketCents).toBeNull();
  });

  it('handles multi-currency daily gain and keeps foreign holdings on manual market routing', () => {
    const events: HoldingEventRecord[] = [
      {
        id: 'e-1', holdingId: 'h-eur', type: 'buy_initial', amountCents: 80000, feeCents: 0,
        usdAmountCents: null, usdFeeCents: null, usdCnyRate: null, quantity: null, unitPrice: null,
        occurredOn: '2026-05-09', seq: 1, createdBy: 'u', version: 1, deletedAt: null,
        createdAt: '2026-05-09T00:00:00Z', updatedAt: '2026-05-09T00:00:00Z',
      },
    ];
    // Without a foreign close yesterday, dailyGainBasis requires entering yesterday's foreign value & rate
    const basis = dailyGainBasis(events, '2026-05-10', 'CNY', 'EUR');
    expect(basis.hasClose).toBe(false);
    expect(dailyGainPlan(basis, { gain: '10', previousValue: '100', previousRate: '7.8', usdCnyRate: '7.9' }, 'CNY', 'EUR'))
      .toEqual({ amount: '110.00', marketCents: 86900, dailyGainCents: 8900 });

    expect(marketRoute(
      { chinaEnabled: true, globalProvider: 'yahoo' },
      { type: 'fund', symbol: '000001', exchange: '', currency: 'USD' },
      'CNY',
    )).toEqual({ mode: 'manual', provider: null });
  });
});
