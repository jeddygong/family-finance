import { describe, expect, it } from 'vitest';
import {
  MESSAGES,
  aggregateHoldingReturns,
  computeHoldingReturns,
  computeHoldingSummary,
  quoteToValuation,
  replayHoldingEvents,
  unitValueCents,
  validateDeleteHoldingEvent,
  validateEditHoldingEvent,
  validateHoldingDraft,
  validateNewHoldingEvent,
  type HoldingEventRecord,
  type MarketDataProvider,
  type MarketQuote,
  type QuoteRequest,
} from '../src/index';

const holding = { id: 'h', firstBoughtOn: '2026-01-01', type: 'fund', maturityOn: null } as const;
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
