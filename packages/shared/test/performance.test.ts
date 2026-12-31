import { describe, expect, it } from 'vitest';
import {
  MESSAGES,
  aggregateHoldingReturns,
  computeHoldingReturns,
  computeHoldingSummary,
  dailyGainBasis,
  dailyGainPlan,
  holdingPeriodGains,
  investmentCashDelta,
  quoteToValuation,
  replayHoldingEvents,
  unitValueCents,
  validateDeleteHoldingEvent,
  validateEditHoldingEvent,
  validateHoldingDraft,
  validateInvestmentFee,
  validateNewHoldingEvent,
  type HoldingEventRecord,
  type MarketDataProvider,
  type MarketQuote,
  type QuoteRequest,
} from '../src/index';

const holding = { id: 'h', firstBoughtOn: '2026-01-01', type: 'fund', maturityOn: null } as const;
it('does not treat pre-switch local trades as zero USD cash flow when deriving a close', () => {
  const basis = dailyGainBasis([event(1, 1, 'buy_initial', 71000), event(2, 2, 'buy_more', 7100)], '2026-01-02', 'CNY', 'USD');
  expect(dailyGainPlan(basis, { gain: '5', previousValue: '100', previousRate: '7.1', usdCnyRate: '7.1' }, 'CNY', 'USD'))
    .toEqual({ error: 'mixedFlows' });
});

it('requires a real previous close, skips deleted marks and respects whole currency precision', () => {
  const basis = dailyGainBasis([
    event(1, 1, 'buy_initial', 10000),
    { ...event(2, 2, 'valuation', 10500), deletedAt: '2026-01-03' },
    event(3, 2, 'buy_more', 1000),
  ], '2026-01-03', 'JPY');
  expect(basis.hasClose).toBe(false);
  expect(dailyGainPlan(basis, { gain: '5' }, 'JPY', false)).toEqual({ error: 'previous' });
  expect(dailyGainPlan(basis, { gain: '-1.5', previousValue: '110' }, 'JPY', false)).toEqual({ error: 'gain' });
  expect(dailyGainPlan(basis, { gain: '−5', previousValue: '110' }, 'JPY', false))
    .toMatchObject({ amount: '105', dailyGainCents: -500 });
});

function event(
  seq: number,
  day: number,
  type: HoldingEventRecord['type'],
  cents: number,
  quantity?: string,
  unitPrice?: string,
): HoldingEventRecord {
  const date = '2026-01-' + String(day).padStart(2, '0');
  return {
    id: String(seq), holdingId: holding.id, seq, occurredOn: date, type, amountCents: cents,
    quantity, unitPrice, version: 1, createdBy: 'user', createdAt: date, updatedAt: date, deletedAt: null,
  };
}

describe('holding gain chart', () => {
  it('groups actual closes, including zero and a loss, without counting capital flows twice', () => {
    const points = computeHoldingReturns([
      { ...event(1, 1, 'buy_initial', 10000), feeCents: 10 },
      event(2, 2, 'buy_more', 2000),
      event(3, 2, 'valuation', 12050),
      event(4, 2, 'valuation', 12100),
      event(5, 3, 'valuation', 12100),
      event(6, 4, 'dividend', 50),
      event(7, 5, 'valuation', 12000),
      event(8, 6, 'redeem_all', 11800),
    ]);
    expect(holdingPeriodGains(points, 'day').map(b => b.gainCents)).toEqual([100, 0, -200]);
    // Jan 5 is Monday. The interval Jan 4–5 cannot be assigned to either week.
    expect(holdingPeriodGains(points, 'week')).toEqual([
      { periodStart: '2025-12-29', from: '2026-01-01', to: '2026-01-03', gainCents: 90 },
      { periodStart: '2026-01-05', from: '2026-01-06', to: '2026-01-06', gainCents: -200 },
    ]);
    expect(holdingPeriodGains(points, 'month')[0]?.gainCents).toBe(-160);
    expect(holdingPeriodGains(points, 'year')[0]?.gainCents).toBe(points.at(-1)?.cumulativeGainCents);
  });

  it('allows an exact boundary close and excludes gaps across a month or year', () => {
    const points = computeHoldingReturns([
      { ...event(1, 1, 'buy_initial', 1000), occurredOn: '2025-12-29' },
      event(2, 2, 'valuation', 1050),
      event(3, 31, 'valuation', 1080),
      { ...event(4, 1, 'valuation', 1150), occurredOn: '2026-02-02' },
    ]);
    expect(holdingPeriodGains(points, 'day')).toEqual([]);
    expect(holdingPeriodGains(points, 'month')).toEqual([
      { periodStart: '2026-01-01', from: '2026-01-03', to: '2026-01-31', gainCents: 30 },
      { periodStart: '2026-02-01', from: '2026-02-01', to: '2026-02-02', gainCents: 70 },
    ]);
    expect(holdingPeriodGains(points, 'year').map(b => b.gainCents)).toEqual([100]);
    expect(points.at(-1)?.cumulativeGainCents).toBe(150);
  });
});

describe('provider-confirmed daily returns', () => {
  const purchase = event(1, 2, 'buy_initial', 10000, '100');
  const friday = { ...event(2, 2, 'valuation', 10000, undefined, '1'), provider: 'eastmoney' as const };
  const monday = {
    ...event(3, 5, 'valuation', 10100, undefined, '1.01'),
    provider: 'eastmoney' as const, previousQuoteDate: friday.occurredOn,
  };

  it('counts one confirmed fund return on Monday and keeps the weekend empty', () => {
    const events = [monday, friday, purchase];
    const points = computeHoldingReturns(events);
    expect(points).toHaveLength(2);
    expect(points[1]).toMatchObject({
      date: monday.occurredOn, fromDate: friday.occurredOn, kind: 'daily', basis: 'trading',
      gainCents: 100, returnPct: 1, cumulativeGainCents: 100,
    });
    expect(computeHoldingSummary(holding, events, monday.occurredOn)).toMatchObject({
      dailyGainCents: 100, dailyReturnPct: 1, latestGain: points[1],
    });
    expect(holdingPeriodGains(points, 'day')).toEqual([
      { periodStart: monday.occurredOn, from: monday.occurredOn, to: monday.occurredOn, gainCents: 100 },
    ]);
    expect(holdingPeriodGains(points, 'week')).toEqual(holdingPeriodGains(points, 'day'));
    expect(aggregateHoldingReturns([points], monday.occurredOn).at(-1)).toMatchObject({
      dailyCount: 1, intervalCount: 0, dailyGainCents: 100, cumulativeGainCents: 100, dailyReturnPct: 1,
    });
    // A manual override still needs a real previous calendar-day close.
    expect(dailyGainBasis(events, monday.occurredOn, 'CNY').hasClose).toBe(false);
    const after = [...events, event(4, 6, 'dividend', 20)];
    expect(computeHoldingSummary(holding, after, '2026-01-06')).toMatchObject({
      dailyGainCents: null, dailyReturnPct: null, latestGain: points[1], cumulativeGainCents: 120,
    });
  });

  it('books the full bank disclosure on its NAV date across a year boundary, including same-day trades and FX', () => {
    const baseline = '2025-12-30';
    const points = computeHoldingReturns([
      { ...purchase, occurredOn: baseline, amountCents: 70000, usdAmountCents: 10000, usdCnyRate: '7' },
      { ...friday, provider: 'chinawealth', occurredOn: baseline, usdAmountCents: 10000, usdCnyRate: '7' },
      { ...event(4, 5, 'buy_more', 7100, '10'), usdAmountCents: 1000, usdCnyRate: '7.1', feeCents: 10 },
      { ...monday, seq: 5, provider: 'chinawealth', previousQuoteDate: baseline, usdCnyRate: '7.1' },
    ], 'CNY', 'USD');
    // 110 units × USD 1.01 × 7.1, less CNY 700 opening value and CNY 71.10 purchase.
    expect(points.at(-1)).toMatchObject({
      kind: 'daily', basis: 'disclosure', fromDate: baseline, marketCents: 78881, baseCents: 77110, gainCents: 1771,
    });
    for (const period of ['day', 'week', 'month', 'year'] as const) {
      expect(holdingPeriodGains(points, period)).toMatchObject([
        { from: monday.occurredOn, to: monday.occurredOn, gainCents: 1771 },
      ]);
    }
  });

  it('never infers a daily gain from gaps, provider switches, overridden marks or unpriced trades', () => {
    const gapCases: HoldingEventRecord[][] = [
      [friday, { ...monday, previousQuoteDate: undefined }],
      [friday, { ...monday, previousQuoteDate: '2026-01-04' }],
      [friday, { ...monday, occurredOn: '2026-01-13' }],
      [friday, { ...monday, provider: 'chinawealth' }],
      [friday, { ...monday, usdCnyRate: '7' }],
      [{ ...friday, provider: null }, monday],
      [friday, monday, event(4, 5, 'valuation', 10080)],
      [friday, event(4, 3, 'buy_more', 1000, '10'), monday],
      [friday, { ...event(4, 4, 'valuation', 10050), deletedAt: '2026-01-05' },
        { ...monday, previousQuoteDate: '2026-01-04' }],
      [{ ...friday, provider: 'xaus' }, { ...monday, provider: 'xaus' }],
    ];
    for (const items of gapCases) {
      const events = [purchase, ...items];
      const point = computeHoldingReturns(events).at(-1)!;
      expect(point.kind).toBe('interval');
      expect(point.basis).toBeUndefined();
      expect(holdingPeriodGains([point], 'day')).toEqual([]);
      expect(computeHoldingSummary(holding, events, point.date)).toMatchObject({
        dailyGainCents: null, dailyReturnPct: null, latestGain: point,
      });
    }
    const zero = { ...monday, occurredOn: '2026-01-12', unitPrice: '1' };
    expect(computeHoldingSummary(holding, [purchase, friday, zero], zero.occurredOn)).toMatchObject({
      dailyGainCents: 0, dailyReturnPct: 0, latestGain: { basis: 'trading', gainCents: 0 },
    });
  });

  it('splits a gold interval only after the missing quote is recorded and preserves cumulative gain', () => {
    const gold = { ...holding, type: 'gold' } as const;
    const events = [
      event(1, 1, 'buy_initial', 996270, '10'),
      event(2, 29, 'valuation', 775482),
      { ...event(3, 31, 'valuation', 767419, undefined, '767.419'), provider: 'xaus' as const },
    ];
    expect(computeHoldingSummary(gold, events, '2026-01-31')).toMatchObject({
      dailyGainCents: null, latestGain: { kind: 'interval', gainCents: -8063 }, cumulativeGainCents: -228851,
    });
    const filled = [...events, { ...event(4, 30, 'valuation', 770000, undefined, '770'), provider: 'xaus' as const }];
    expect(computeHoldingSummary(gold, filled, '2026-01-31')).toMatchObject({
      dailyGainCents: -2581, latestGain: { kind: 'daily', fromDate: '2026-01-30' }, cumulativeGainCents: -228851,
    });
  });
});

describe('unit valuations', () => {
  it('rounds only after multiplying exact decimals, including whole currencies', () => {
    expect(unitValueCents('3', '0.335')).toBe(101);
    expect(unitValueCents('0.00000001', '500000')).toBe(1);
    expect(unitValueCents('1', '1.005')).toBe(101);
    expect(unitValueCents('9.9', '0.15', 'JPY')).toBe(100);
    expect(unitValueCents('10', '0.15', 'JPY')).toBe(200);
    expect(unitValueCents('10000000', '9.99999999')).toBe(9999999990);
    expect(unitValueCents('2', '0')).toBe(0);
    for (const value of ['1e2', '1,25', '4.000000001', 'NaN', '-1', '0.1.2', '9999999999999', '']) {
      expect(unitValueCents(value, '1')).toBeNull();
      expect(unitValueCents('1', value)).toBeNull();
    }
    expect(unitValueCents('0', '2')).toBeNull();
    expect(unitValueCents('10000', '10000')).toBeNull();
  });

  it('validates instrument identifiers, initial units and mutually exclusive marks', () => {
    const draft = {
      ...holding, name: 'Portfolio', maturityOn: '', institutionId: 'bank', ownerUserId: 'a',
      initialAmount: '100', initialValuation: '', initialQuantity: '80', initialUnitPrice: '1.23456789',
      note: '', symbol: 'SAMPLE', exchange: 'XNAS',
    };
    const context = { today: holding.firstBoughtOn };
    expect(validateHoldingDraft(draft, context)).toEqual([]);
    expect(validateHoldingDraft({ ...draft, initialQuantity: '' }, context)[0]?.message).toBe(MESSAGES.quantityRequired);
    expect(validateHoldingDraft({ ...draft, initialValuation: '99' }, context)[0]?.message).toBe(MESSAGES.valuationConflict);
    expect(validateHoldingDraft({ ...draft, exchange: 'a'.repeat(33) }, context)[0]?.field).toBe('exchange');
    expect(validateHoldingDraft({ ...draft, symbol: 'a\u0000b' }, context)[0]?.field).toBe('symbol');
  });

  it('uses historical units after a backfill, preserves total overrides and excludes deleted events', () => {
    const events = [
      event(1, 1, 'buy_initial', 10000),
      event(2, 2, 'valuation', 0, '10.00000001', '10.1'),
      event(3, 4, 'valuation', 0, undefined, '9.5'),
      event(4, 5, 'valuation', 9700),
      event(5, 3, 'buy_more', 2000, '2'),
      { ...event(6, 3, 'buy_more', 100, '1'), deletedAt: '2026-01-05' },
    ];
    const replay = replayHoldingEvents(events);
    expect(replay.errors).toEqual([]);
    expect(replay.quantity).toBe('12.00000001');
    expect(replay.events.map((e) => e.amountCents)).toEqual([10000, 10100, 2000, 11400, 9700]);
    expect(events[2]?.amountCents).toBe(0);
    expect(replay.lastUnitPrice).toBeNull();
    expect(validateDeleteHoldingEvent({
      holding, existingEvents: events, targetEventId: '2', today: '2026-01-05',
    })[0]?.message).toBe(MESSAGES.trackingRequired);
  });

  it('rejects a conflicting amount, missing units, impossible edits and intermediate negative values', () => {
    const existingEvents = [event(1, 1, 'buy_initial', 1200, '1.3'), event(2, 2, 'redeem_part', 100, '0.3')];
    const opts = { holding, existingEvents, today: '2026-01-05' };
    expect(validateNewHoldingEvent({ ...opts, draft: {
      type: 'valuation', amount: '1', unitPrice: '2', occurredOn: opts.today,
    } })[0]?.message).toBe(MESSAGES.valuationConflict);
    expect(validateNewHoldingEvent({ ...opts, draft: {
      type: 'buy_more', amount: '1', occurredOn: opts.today,
    } })[0]?.message).toBe(MESSAGES.quantityRequired);
    expect(validateEditHoldingEvent({
      ...opts, targetEventId: '1', occurredOn: holding.firstBoughtOn, quantity: '0.3', amount: '12',
    })[0]?.message).toBe(MESSAGES.quantityExceeded);
    expect(validateNewHoldingEvent({ ...opts, existingEvents: [...existingEvents, event(3, 5, 'valuation', 1500)],
      draft: { type: 'redeem_part', occurredOn: '2026-01-03', quantity: '0.001', amount: '70' },
    })[0]?.message).toBe(MESSAGES.holdingRedeemExceedsMarket);
  });
});

describe('manual holding summaries', () => {
  const bank = { ...holding, type: 'bank_wealth' } as const;
  const first = event(1, 1, 'buy_initial', 100000);

  it('keeps legacy totals and first-day marks as a baseline without inventing NAV or returns', () => {
    const baseline = computeHoldingSummary(bank, [first, event(2, 1, 'valuation', 100300)], '2026-01-02');
    expect(baseline).toMatchObject({
      lastValuationOn: '2026-01-01', lastUnitPrice: null, quantity: null, dailyGainCents: null,
      currentMarketCents: 100300, cumulativeGainCents: 300,
    });
  });

  it('keeps historical prices and later cash flows out of today\'s gain', () => {
    const events = [
      first, event(2, 2, 'valuation', 0, '1000', '1.0000'),
      { ...event(3, 3, 'buy_more', 10000, '100'), feeCents: 10 },
      { ...event(4, 5, 'valuation', 0, undefined, '1.0010'), provider: 'custom' as const },
      event(5, 6, 'dividend', 200),
    ];
    const result = computeHoldingSummary(bank, events, '2026-01-06');
    expect(result).toMatchObject({
      lastValuationOn: '2026-01-05', lastUnitPrice: '1.0010', quantity: '1100',
      dailyGainCents: null, dailyReturnPct: null, cumulativeGainCents: 300,
    });
    const backfilled = computeHoldingSummary(bank, [...events, event(6, 4, 'valuation', 110110)], '2026-01-06');
    expect(backfilled.dailyGainCents).toBeNull();
  });

  it('uses the last active valuation on a date and omits the rate when the previous value was zero', () => {
    const quoted = { ...event(3, 3, 'valuation', 0, undefined, '1.01'), provider: 'custom' as const };
    const events = [
      { ...first, quantity: '1000' }, event(2, 2, 'valuation', 0), quoted,
      event(4, 3, 'valuation', 100000), { ...quoted, id: '5', seq: 5, deletedAt: '2026-01-03' },
    ];
    expect(computeHoldingSummary(bank, events.reverse(), '2026-01-03')).toMatchObject({
      lastValuationOn: '2026-01-03', lastUnitPrice: null, quantity: '1000',
      dailyGainCents: 100000, dailyReturnPct: null, cumulativeGainCents: 0,
    });
  });
});

describe('cash-flow adjusted returns', () => {
  it('combines same-day marks, cash payouts, deposits and redemptions in ledger order', () => {
    const events = [
      event(1, 1, 'buy_initial', 100000),
      event(2, 2, 'buy_more', 20000),
      event(3, 2, 'valuation', 125000),
      event(4, 2, 'redeem_part', 4000),
      event(5, 2, 'dividend', 200),
      event(6, 2, 'valuation', 117000),
    ];
    const points = computeHoldingReturns([...events].reverse());
    expect(points).toHaveLength(2);
    expect(points[0]).toMatchObject({ kind: 'initial', gainCents: null });
    expect(points[1]).toMatchObject({
      kind: 'daily', fromDate: '2026-01-01', gainCents: 1200, baseCents: 120000, returnPct: 1,
    });
    expect(computeHoldingSummary(holding, events, '2026-01-02')).toMatchObject({
      dailyGainCents: 1200, cumulativeGainCents: 1200, dailyReturnPct: 1,
      totalDividendCents: 200, cumulativeReturnPct: 1, currentMarketCents: 117000,
    });
    expect(computeHoldingSummary(holding, events, '2026-01-03').dailyGainCents).toBeNull();
  });

  it('keeps missing closes unpriced and reallocates an interval when the gap is filled', () => {
    const events = [
      event(1, 1, 'buy_initial', 10000),
      event(2, 2, 'buy_more', 2000),
      event(3, 3, 'valuation', 12120),
    ];
    const points = computeHoldingReturns(events);
    expect(points[1]).toMatchObject({ kind: 'pending', gainCents: null });
    expect(points[2]).toMatchObject({ kind: 'interval', gainCents: 120, returnPct: 1 });
    expect(computeHoldingSummary(holding, events, '2026-01-03').dailyGainCents).toBeNull();
    const backfilled = computeHoldingReturns([...events, event(4, 2, 'valuation', 12200)]);
    expect(backfilled[1]).toMatchObject({ kind: 'daily', gainCents: 200 });
    expect(backfilled[2]).toMatchObject({ kind: 'daily', gainCents: -80 });
  });

  it('keeps zero gains distinct from missing gains and avoids a rate on a zero base', () => {
    const points = computeHoldingReturns([
      event(1, 1, 'buy_initial', 100), event(2, 2, 'valuation', 100),
      event(3, 3, 'valuation', 0), event(4, 4, 'valuation', 100),
    ]);
    expect(points[1]).toMatchObject({ gainCents: 0, returnPct: 0 });
    expect(points[2]).toMatchObject({ gainCents: -100, returnPct: -100 });
    expect(points[3]).toMatchObject({ gainCents: 100, returnPct: null });
    expect(aggregateHoldingReturns([points], '2026-01-04').at(-1)?.dailyReturnPct).toBeNull();
  });

  it('weights by invested capital, reports partial coverage and retains closed gains', () => {
    const a = computeHoldingReturns([
      event(1, 1, 'buy_initial', 10000, '50'), event(2, 2, 'redeem_all', 12000),
    ]);
    const b = computeHoldingReturns([
      event(1, 1, 'buy_initial', 90000), event(2, 2, 'valuation', 89000), event(3, 3, 'valuation', 89100),
    ]);
    const c = computeHoldingReturns([event(1, 1, 'buy_initial', 10000), event(2, 3, 'valuation', 10500)]);
    const full = aggregateHoldingReturns([a, b], '2026-01-04');
    expect(a.at(-1)).toMatchObject({ settled: true, quantity: '0' });
    expect(full[1]).toMatchObject({ dailyGainCents: 1000, dailyReturnPct: 1, expectedCount: 2 });
    expect(full[2]).toMatchObject({ dailyGainCents: 100, expectedCount: 1, cumulativeGainCents: 1100 });
    expect(full[3]).toMatchObject({ dailyGainCents: null, dailyReturnPct: null, cumulativeGainCents: 1100 });
    expect(aggregateHoldingReturns([a, b, c], '2026-01-03').at(-1)).toMatchObject({
      expectedCount: 2, dailyCount: 1, intervalCount: 1, dailyGainCents: 100, dailyReturnPct: null,
    });
  });
});

describe('investment cash flows and fees', () => {
  const today = '2026-01-03';
  const first = event(1, 1, 'buy_initial', 10000);
  const options = { holding, today, existingEvents: [first] };

  it('charges fees once and reconciles returns with cash on settlement', () => {
    const events = [
      { ...first, feeCents: 100 },
      { ...event(2, 2, 'buy_more', 2000), feeCents: 30 },
      { ...event(3, 2, 'redeem_part', 1500), feeCents: 20 },
      { ...event(4, 2, 'dividend', 300), feeCents: 10 },
      event(5, 2, 'valuation', 10900),
      { ...event(6, 3, 'redeem_all', 11100), feeCents: 10 },
    ];
    const cash = events.map(investmentCashDelta);
    expect(cash).toEqual([-10100, -2030, 1480, 290, 0, 11090]);
    const replay = replayHoldingEvents(events);
    expect(replay.errors).toEqual([]);
    expect(replay.points[0]).toMatchObject({ marketCents: 10000, cumulativeGainCents: -100 });
    expect(replay.points[1]).toMatchObject({
      baseCents: 12030, marketCents: 10900, gainCents: 640, cumulativeGainCents: 540, returnPct: 64000 / 12030,
    });
    expect(computeHoldingSummary(holding, events, today)).toMatchObject({
      status: 'settled', currentMarketCents: 0, totalBoughtCents: 12130, totalRedeemedCents: 12570,
      totalDividendCents: 300, totalFeeCents: 170, dailyGainCents: 190,
      cumulativeGainCents: cash.reduce((sum, amount) => sum + amount, 0), cumulativeReturnPct: 73000 / 12130,
    });
  });

  it('reinvests the net dividend once and reprices later NAVs after a backfill or removal', () => {
    const buy = { ...first, quantity: '10' };
    const reinvestment = { ...event(3, 2, 'dividend', 1200, '1.00000001'), feeCents: 200, reinvest: true };
    const later = event(2, 3, 'valuation', 10000, undefined, '10');
    const events = [buy, later, reinvestment];
    expect(investmentCashDelta(reinvestment)).toBe(0);
    const replay = replayHoldingEvents(events);
    expect(replay.errors).toEqual([]);
    expect(replay.points[1]).toMatchObject({ kind: 'pending', marketCents: 11000, cumulativeGainCents: 1000 });
    expect(replay.points[2]).toMatchObject({
      quantity: '11.00000001', marketCents: 11000, cumulativeGainCents: 1000, returnPct: 10, baseCents: 10000,
    });
    expect(replay).toMatchObject({ totalFeeCents: 200, totalDividendCents: 1200, totalBoughtCents: 10000 });
    expect(replay.events[2]?.amountCents).toBe(11000);
    expect(later.amountCents).toBe(10000);
    const removed = [buy, later, { ...reinvestment, deletedAt: today }];
    expect(computeHoldingSummary(holding, removed, today)).toMatchObject({
      currentMarketCents: 10000, totalFeeCents: 0, totalDividendCents: 0, quantity: '10', cumulativeGainCents: 0,
    });
    expect(computeHoldingSummary(holding, [...events, event(4, 3, 'redeem_all', 11000)], today))
      .toMatchObject({ cumulativeGainCents: 1000, quantity: '0', cumulativeReturnPct: 10 });
  });

  it('treats reinvestment as an internal flow for amount-only positions and preserves old events', () => {
    const dividend = event(2, 2, 'dividend', 300);
    const legacy = computeHoldingSummary(holding, [first, dividend], today);
    expect(legacy).toMatchObject({ currentMarketCents: 10000, totalFeeCents: 0, cumulativeGainCents: 300 });
    const reinvested = { ...dividend, reinvest: true, feeCents: 30 };
    expect(computeHoldingSummary(holding, [first, reinvested], today)).toMatchObject({
      currentMarketCents: 10270, quantity: null, cumulativeGainCents: 270, cumulativeReturnPct: 2.7,
    });
    const points = computeHoldingReturns([first, reinvested, event(3, 2, 'valuation', 10100)]);
    expect(points[1]).toMatchObject({ kind: 'daily', cumulativeGainCents: 100, gainCents: 100, returnPct: 1 });
  });

  it('validates optional fees using the household currency and rejects invalid event combinations', () => {
    for (const value of [undefined, null, '', '  ', '0', '0.00', '0.01', '1,000.25']) {
      expect(validateInvestmentFee(value)).toBe('');
    }
    for (const value of ['-1', '0.001', '100000000', 'abc', 'Infinity']) {
      expect(validateInvestmentFee(value)).toBe(MESSAGES.invalidFee);
    }
    expect(validateInvestmentFee('0.01', 'JPY')).toBe(MESSAGES.amountWhole);
    expect(validateInvestmentFee('100', 'JPY')).toBe('');
    const initial = {
      ...holding, name: 'Fund', maturityOn: '', institutionId: 'bank', ownerUserId: 'a',
      initialAmount: '100', initialValuation: '', note: '', fee: '-1', reinvest: true,
    };
    expect(validateHoldingDraft(initial, { today })).toEqual([
      { field: 'fee', message: MESSAGES.invalidFee },
      { field: 'reinvest', message: MESSAGES.reinvestmentOnlyDividend },
    ]);
    const draft = { amount: '3', occurredOn: today };
    for (const type of ['redeem_part', 'redeem_all', 'dividend'] as const) {
      for (const fee of ['3', '3.01']) {
        expect(validateNewHoldingEvent({ ...options, draft: { ...draft, type, fee } }))
          .toEqual([{ field: 'fee', message: MESSAGES.feeExceedsProceeds }]);
      }
    }
    const valuation = { ...draft, type: 'valuation' } as const;
    expect(validateNewHoldingEvent({ ...options, draft: { ...valuation, fee: '0.01' } }))
      .toEqual([{ field: 'fee', message: MESSAGES.valuationFee }]);
    expect(validateNewHoldingEvent({ ...options, draft: { ...valuation, reinvest: true } }))
      .toEqual([{ field: 'reinvest', message: MESSAGES.reinvestmentOnlyDividend }]);
    expect(validateNewHoldingEvent({ ...options, draft: { ...draft, type: 'buy_more', fee: '0.123' } }))
      .toEqual([{ field: 'fee', message: MESSAGES.invalidFee }]);
  });

  it('validates changes in reinvestment mode, recorded fees and the resulting share history', () => {
    const buy = { ...first, quantity: '10' };
    const draft = { type: 'dividend', amount: '5', occurredOn: today, reinvest: true } as const;
    expect(validateNewHoldingEvent({ ...options, existingEvents: [buy], draft })[0]?.message)
      .toBe(MESSAGES.quantityRequired);
    expect(validateNewHoldingEvent({ ...options, draft: { ...draft, quantity: '1' } })[0]?.message)
      .toBe(MESSAGES.trackingRequired);
    const dividend = { ...event(2, 2, 'dividend', 500, '1'), reinvest: true, feeCents: 5 };
    const edit = { ...options, existingEvents: [buy, dividend], targetEventId: '2', amount: '5', occurredOn: today };
    expect(validateEditHoldingEvent({ ...edit, amount: '0.05' })[0]?.message).toBe(MESSAGES.feeExceedsProceeds);
    expect(validateEditHoldingEvent({ ...edit, amount: '0.05', fee: '' })).toEqual([]);
    expect(validateEditHoldingEvent({ ...edit, fee: '-1' })[0]?.message).toBe(MESSAGES.invalidFee);
    expect(validateEditHoldingEvent({ ...edit, reinvest: false })[0]?.message).toBe(MESSAGES.unexpectedQuantity);
    expect(validateEditHoldingEvent({ ...edit, reinvest: false, quantity: null })).toEqual([]);
    const sale = event(3, 3, 'redeem_part', 1000, '10.2');
    const existingEvents = [buy, dividend, sale];
    expect(validateDeleteHoldingEvent({ ...options, existingEvents, targetEventId: '2' })[0]?.message)
      .toBe(MESSAGES.quantityExceeded);
    expect(validateEditHoldingEvent({ ...edit, existingEvents, quantity: '0.2' })[0]?.message)
      .toBe(MESSAGES.quantityExceeded);
  });
});

it('accepts only matching confirmed prices from an offline fixture', async () => {
  const request: QuoteRequest = { symbol: 'DEMO', exchange: 'XNAS', currency: 'USD', date: '2026-01-02' };
  const fixture: MarketDataProvider = {
    id: 'fixture',
    async getQuote(key) { return { ...key, unitPrice: '12.05', kind: 'close', provider: this.id }; },
  };
  const quote = (await fixture.getQuote(request))!;
  expect(quoteToValuation(request, quote)).toEqual({ type: 'valuation', occurredOn: request.date, unitPrice: '12.05' });
  const mismatches: Partial<MarketQuote>[] = [
    { date: '2026-01-01' }, { currency: 'CNY' }, { symbol: 'OTHER' }, { exchange: 'X' },
    { kind: 'estimate' }, { unitPrice: '-0.01' },
  ];
  for (const patch of mismatches) expect(quoteToValuation(request, { ...quote, ...patch })).toBeNull();
  expect(quoteToValuation(request, null)).toBeNull();
});
