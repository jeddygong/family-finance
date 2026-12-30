import { describe, expect, it } from 'vitest';
import {
  MESSAGES,
  canMemberEditHolding,
  canMemberEditTransaction,
  computeHoldingSummary,
  formatMoney,
  formatSignedProfit,
  getBackdatedBeforeValuationHint,
  sumActiveHoldingsOverview,
  validateDeleteHoldingEvent,
  validateEditHoldingEvent,
  validateNewHoldingEvent,
  validateResultingEventSequence,
  type HoldingEventRecord,
  type HoldingRecord,
} from '../src/index';

const baseHolding: HoldingRecord = {
  id: 'hold-1',
  name: '朝朝宝',
  institutionId: 'inst-cmb',
  type: 'demand',
  ownerUserId: 'user-admin',
  firstBoughtOn: '2026-03-01',
  maturityOn: null,
  note: '',
  createdBy: 'user-admin',
  updatedBy: 'user-admin',
  version: 1,
  deletedAt: null,
  createdAt: '2026-03-01T10:00:00',
  updatedAt: '2026-03-01T10:00:00',
};

function makeEvent(
  partial: Pick<HoldingEventRecord, 'id' | 'type' | 'amountCents' | 'occurredOn' | 'seq'>,
): HoldingEventRecord {
  return {
    ...partial,
    holdingId: baseHolding.id,
    createdBy: 'user-admin',
    version: 1,
    deletedAt: null,
    createdAt: `${partial.occurredOn}T10:00:00`,
    updatedAt: `${partial.occurredOn}T10:00:00`,
  };
}

describe('holding calculation engine and rules (Section 5.4–5.6 & TF10–TF12)', () => {
  it('matches all 6 steps of section 5.6 worked example and blocks excess partial redemption', () => {
    const events: HoldingEventRecord[] = [
      makeEvent({
        id: 'ev-1',
        type: 'buy_initial',
        occurredOn: '2026-03-01',
        amountCents: 1_000_000,
        seq: 1,
      }),
    ];

    const step1 = computeHoldingSummary(baseHolding, events, '2026-03-01');
    expect(formatMoney(step1.currentMarketCents)).toBe('¥10,000.00');
    expect(formatMoney(step1.totalBoughtCents)).toBe('¥10,000.00');
    expect(formatMoney(step1.totalRedeemedCents)).toBe('¥0.00');
    expect(formatSignedProfit(step1.cumulativeGainCents)).toBe('¥0.00');

    events.push(
      makeEvent({
        id: 'ev-2',
        type: 'valuation',
        occurredOn: '2026-03-31',
        amountCents: 1_005_000,
        seq: 2,
      }),
    );
    const step2 = computeHoldingSummary(baseHolding, events, '2026-03-31');
    expect(step2.hasBuyMore).toBe(false);
    expect(formatMoney(step2.currentMarketCents)).toBe('¥10,050.00');
    expect(formatSignedProfit(step2.cumulativeGainCents)).toBe('+¥50.00');

    events.push(
      makeEvent({
        id: 'ev-3',
        type: 'buy_more',
        occurredOn: '2026-04-02',
        amountCents: 100_000,
        seq: 3,
      }),
    );
    const step3 = computeHoldingSummary(baseHolding, events, '2026-04-02');
    expect(step3.hasBuyMore).toBe(true);
    const deletedPurchase = events.map(event => event.type === 'buy_more'
      ? { ...event, deletedAt: '2026-04-02T10:00:00Z' }
      : event);
    expect(computeHoldingSummary(baseHolding, deletedPurchase, '2026-04-02').hasBuyMore).toBe(false);
    expect(formatMoney(step3.currentMarketCents)).toBe('¥11,050.00');
    expect(formatMoney(step3.totalBoughtCents)).toBe('¥11,000.00');
    expect(formatSignedProfit(step3.cumulativeGainCents)).toBe('+¥50.00');

    events.push(
      makeEvent({
        id: 'ev-4',
        type: 'redeem_part',
        occurredOn: '2026-04-10',
        amountCents: 500_000,
        seq: 4,
      }),
    );
    const step4 = computeHoldingSummary(baseHolding, events, '2026-04-10');
    expect(step4.hasBuyMore).toBe(true);
    expect(formatMoney(step4.currentMarketCents)).toBe('¥6,050.00');
    expect(formatMoney(step4.totalRedeemedCents)).toBe('¥5,000.00');
    expect(formatSignedProfit(step4.cumulativeGainCents)).toBe('+¥50.00');

    const excessRedeemErrors = validateNewHoldingEvent({
      holding: baseHolding,
      existingEvents: events,
      draft: {
        type: 'redeem_part',
        occurredOn: '2026-04-11',
        amount: '7000',
      },
      today: '2026-04-11',
    });
    expect(excessRedeemErrors).toEqual([
      { field: 'amount', message: MESSAGES.holdingRedeemExceedsMarket },
    ]);

    events.push(
      makeEvent({
        id: 'ev-5',
        type: 'valuation',
        occurredOn: '2026-04-30',
        amountCents: 608_000,
        seq: 5,
      }),
    );
    const step5 = computeHoldingSummary(baseHolding, events, '2026-04-30');
    expect(formatMoney(step5.currentMarketCents)).toBe('¥6,080.00');
    expect(formatSignedProfit(step5.cumulativeGainCents)).toBe('+¥80.00');

    events.push(
      makeEvent({
        id: 'ev-6',
        type: 'redeem_all',
        occurredOn: '2026-05-06',
        amountCents: 609_000,
        seq: 6,
      }),
    );
    const step6 = computeHoldingSummary(baseHolding, events, '2026-05-06');
    expect(step6.status).toBe('settled');
    expect(formatMoney(step6.currentMarketCents)).toBe('¥0.00');
    expect(formatMoney(step6.totalBoughtCents)).toBe('¥11,000.00');
    expect(formatMoney(step6.totalRedeemedCents)).toBe('¥11,090.00');
    expect(formatSignedProfit(step6.cumulativeGainCents)).toBe('+¥90.00');

    const overviewTotals = sumActiveHoldingsOverview([step5, step6]);
    expect(overviewTotals).toEqual({
      totalMarketCents: 608_000,
      totalGainCents: 8_000,
    });
  });

  it('enforces non-negative market value on edit/delete and provides backdate hint', () => {
    const events: HoldingEventRecord[] = [
      makeEvent({
        id: 'ev-1',
        type: 'buy_initial',
        occurredOn: '2026-03-01',
        amountCents: 1_000_000,
        seq: 1,
      }),
      makeEvent({
        id: 'ev-2',
        type: 'valuation',
        occurredOn: '2026-03-31',
        amountCents: 400_000,
        seq: 2,
      }),
      makeEvent({
        id: 'ev-3',
        type: 'buy_more',
        occurredOn: '2026-04-05',
        amountCents: 300_000,
        seq: 3,
      }),
      makeEvent({
        id: 'ev-4',
        type: 'redeem_part',
        occurredOn: '2026-04-10',
        amountCents: 500_000,
        seq: 4,
      }),
    ];

    expect(getBackdatedBeforeValuationHint('2026-03-15', events)).toBe(
      MESSAGES.holdingBackdatedBeforeValuationHint,
    );
    expect(getBackdatedBeforeValuationHint('2026-04-01', events)).toBe('');

    const deleteErrors = validateDeleteHoldingEvent({
      holding: baseHolding,
      existingEvents: events,
      targetEventId: 'ev-3',
      today: '2026-04-12',
    });
    expect(deleteErrors).toEqual([
      { field: 'amount', message: MESSAGES.holdingMutationNegativeMarket },
    ]);

    const editErrors = validateEditHoldingEvent({
      holding: baseHolding,
      existingEvents: events,
      targetEventId: 'ev-2',
      occurredOn: '2026-03-31',
      amount: '1000',
      today: '2026-04-12',
    });
    expect(editErrors).toEqual([
      { field: 'amount', message: MESSAGES.holdingMutationNegativeMarket },
    ]);
  });

  it('flags 30-day maturity and 30-day stale valuation reminders and checks permissions (TF12)', () => {
    const fixedHolding: HoldingRecord = {
      ...baseHolding,
      type: 'fixed',
      firstBoughtOn: '2026-01-01',
      maturityOn: '2026-11-15',
    };
    const events: HoldingEventRecord[] = [
      makeEvent({
        id: 'ev-1',
        type: 'buy_initial',
        occurredOn: '2026-01-01',
        amountCents: 5_000_000,
        seq: 1,
      }),
    ];

    const summary = computeHoldingSummary(fixedHolding, events, '2026-10-28');
    expect(summary.daysUntilMaturity).toBe(18);
    expect(summary.isMaturingSoonOrOverdue).toBe(true);
    expect(summary.isValuationStale).toBe(true);

    const maturingWealth: HoldingRecord = {
      ...baseHolding,
      type: 'bank_wealth',
      firstBoughtOn: '2026-01-01',
      maturityOn: '2026-11-10',
    };
    const wealthSummary = computeHoldingSummary(maturingWealth, events, '2026-10-28');
    expect(wealthSummary.daysUntilMaturity).toBe(13);
    expect(wealthSummary.isMaturingSoonOrOverdue).toBe(true);
    expect(
      validateResultingEventSequence(
        { type: 'bank_wealth', firstBoughtOn: '2026-11-10', maturityOn: '2026-11-10' },
        [makeEvent({ id: 'ev-1', type: 'buy_initial', occurredOn: '2026-11-10', amountCents: 10000, seq: 1 })],
        '2026-11-15',
      ),
    ).toEqual([{ field: 'occurred-on', message: MESSAGES.initialDateMaturity }]);

    expect(
      canMemberEditHolding({
        actorUserId: 'user-member',
        actorRole: 'member',
        holding: fixedHolding,
      }),
    ).toBe(false);
    expect(
      canMemberEditHolding({
        actorUserId: 'user-admin',
        actorRole: 'member',
        holding: fixedHolding,
      }),
    ).toBe(true);
    expect(
      canMemberEditTransaction({
        actorUserId: 'user-member',
        actorRole: 'member',
        transactionCreatedBy: 'user-admin',
      }),
    ).toBe(false);
  });
});
