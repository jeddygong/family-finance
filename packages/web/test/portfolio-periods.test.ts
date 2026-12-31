import { describe, expect, it } from 'vitest';
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { createPinia } from 'pinia';
import { aggregateHoldingReturns, computeHoldingReturns, type HoldingEventRecord } from '@family-finance/shared';
import { dailySummary, portfolioPeriod } from '../src/views/holdings/portfolioPeriods';
import PortfolioReturns from '../src/views/holdings/PortfolioReturns.vue';
import { setLocale } from '../src/i18n';
import { sampleHoldings } from '../src/demo/fixtures';

function history(...records: Array<[string, HoldingEventRecord['type'], number, number?]>) {
  return computeHoldingReturns(records.map(([date, type, amountCents, feeCents = 0], seq) => ({
    id: String(seq), seq, holdingId: 'a', version: 1, amountCents, feeCents, type,
    occurredOn: date, createdBy: 'u', createdAt: date, updatedAt: date, deletedAt: null,
  })));
}

describe('portfolio calendar', () => {
  it('shows both complete and partial months in the offline demo without duplicating month-end values', () => {
    const today = '2026-12-31';
    const histories = sampleHoldings(today).map(({ events }) =>
      computeHoldingReturns(events.map(event => ({ ...event, deletedAt: null }))));
    expect(portfolioPeriod(histories, '2026-02', today)).toMatchObject({ partial: false, gainCents: -89000 });
    expect(portfolioPeriod(histories, '2026-12', today).partial).toBe(true);
    for (const date of ['2024-03-01', '2026-01-02', today]) {
      for (const { events } of sampleHoldings(date)) {
        const marks = events.filter(event => event.type === 'valuation').map(event => event.occurredOn);
        expect(new Set(marks).size).toBe(marks.length);
      }
    }
  });

  it('uses the previous calendar day, including a year boundary, without turning gaps into daily gains', () => {
    const series = history(
      ['2025-12-30', 'buy_initial', 10000],
      ['2025-12-31', 'valuation', 10100],
      ['2026-01-02', 'valuation', 10300],
    );
    const [_, yesterday, today] = aggregateHoldingReturns([series], '2026-01-01');
    expect(dailySummary([series], '2025-12-31', yesterday)).toEqual({
      gainCents: 100, returnPct: 1, partial: false, expectedCount: 1,
    });
    expect(dailySummary([series], '2026-01-01', today)).toMatchObject({ gainCents: null, returnPct: null });
    expect(portfolioPeriod([series], '2026', '2026-01-01').gainCents).toBeNull();
    expect(portfolioPeriod([series], '2026', '2026-01-02')).toMatchObject({
      gainCents: 200, returnPct: 200 / 101, partial: false,
    });
    expect(dailySummary([series], '2026-01-02', aggregateHoldingReturns([series], '2026-01-02').at(-1)))
      .toMatchObject({ gainCents: null, returnPct: null });
  });

  it('recognizes only intervals within a period, including leap years and cross-month annual gains', () => {
    const series = history(
      ['2024-02-01', 'buy_initial', 10000],
      ['2024-02-27', 'valuation', 10400],
      ['2024-03-01', 'valuation', 10500],
      ['2024-03-04', 'valuation', 10700],
    );
    const date = '2024-03-04';
    expect(portfolioPeriod([series], '2024-02', date)).toMatchObject({
      gainCents: 400, returnPct: null, partial: true,
    });
    expect(portfolioPeriod([series], '2024-03', date)).toMatchObject({
      gainCents: 200, returnPct: null, partial: true,
    });
    expect(portfolioPeriod([series], '2024', date)).toMatchObject({
      gainCents: 700, returnPct: 7, partial: false,
    });
    expect(portfolioPeriod([series], '2024-04', date).gainCents).toBeNull();
    expect(dailySummary([series], '2024-02-29')).toMatchObject({ expectedCount: 1, gainCents: null });
  });

  it.each(['trading', 'disclosure'] as const)('uses verified %s dates at both month boundaries', basis => {
    const series = history(
      ['2026-02-01', 'buy_initial', 10000],
      ['2026-02-27', 'valuation', 10500],
      ['2026-03-02', 'valuation', 10710],
    );
    const today = '2026-03-02';
    expect(portfolioPeriod([series], '2026-02', today).partial).toBe(true);
    expect(portfolioPeriod([series], '2026-03', today).gainCents).toBeNull();
    series[2] = { ...series[2]!, kind: 'daily', basis };
    expect(portfolioPeriod([series], '2026-02', today)).toMatchObject({
      gainCents: 500, returnPct: 5, partial: false,
    });
    expect(portfolioPeriod([series], '2026-03', today)).toMatchObject({
      gainCents: 210, returnPct: 2, partial: false,
    });
    // An unpublished close cannot confirm previous coverage ahead of time.
    expect(portfolioPeriod([series], '2026-02', '2026-03-01').partial).toBe(true);
    expect(dailySummary([series], '2026-03-01').gainCents).toBeNull();
  });

  it('adds opening principal, costs and top-ups once, includes settled positions and excludes cash flows', () => {
    const active = history(
      ['2026-04-30', 'buy_initial', 10000],
      ['2026-05-01', 'buy_more', 1980, 20],
      ['2026-05-02', 'valuation', 12200],
      ['2026-05-03', 'redeem_part', 2000, 20],
      ['2026-05-04', 'dividend', 100],
      ['2026-05-05', 'valuation', 10180],
    );
    const settled = history(
      ['2026-05-02', 'buy_initial', 7990, 10],
      ['2026-05-03', 'redeem_all', 8150, 10],
    );
    expect(portfolioPeriod([active, settled], '2026-05', '2026-05-05')).toEqual({
      gainCents: 400, returnPct: 2, partial: false, expectedCount: 2,
    });
    expect(portfolioPeriod([settled], '2026-06', '2026-06-05').expectedCount).toBe(0);
  });

  it('distinguishes confirmed zero, partial updates and a missing valuation', () => {
    const flat = history(['2026-02-01', 'buy_initial', 200], ['2026-02-02', 'valuation', 200]);
    const missing = history(['2026-01-01', 'buy_initial', 900]);
    const today = '2026-02-02';
    const mixed = [flat, missing];
    const point = aggregateHoldingReturns(mixed, today).at(-1);
    expect(dailySummary(mixed, today, point)).toEqual({
      gainCents: 0, returnPct: null, partial: true, expectedCount: 2,
    });
    expect(portfolioPeriod(mixed, '2026-02', today)).toEqual({
      gainCents: 0, returnPct: null, partial: true, expectedCount: 2,
    });
    expect(portfolioPeriod([flat], '2026-02', today)).toMatchObject({ gainCents: 0, returnPct: 0 });
    expect(portfolioPeriod([missing], '2026-02', today)).toMatchObject({ gainCents: null, returnPct: null });
  });

  it('localizes the four shortcuts, keeping a missing day distinct from a confirmed loss', async () => {
    const histories = [history(['2026-01-01', 'buy_initial', 10000], ['2026-01-02', 'valuation', 9900])];
    const today = '2026-01-03';
    const byDate = new Map(aggregateHoldingReturns(histories, today).map(point => [point.date, point]));
    for (const locale of ['zh-CN', 'en'] as const) {
      setLocale(locale);
      const app = createSSRApp(PortfolioReturns, { histories, byDate, today });
      const html = await renderToString(app.use(createPinia()));
      expect(html).toContain(locale === 'en' ? 'Yesterday’s gain' : '昨日收益');
      expect(html).toContain(locale === 'en' ? 'Year to date' : '今年收益');
      expect(html).toContain(locale === 'en' ? 'Month to date' : '本月收益');
      expect(html).toContain(locale === 'en' ? 'Awaiting data' : '待更新');
      expect(html).toContain('-1.00%');
      expect(html).toContain(locale === 'en' ? 'Partial data' : '部分数据');
    }
  });
});
