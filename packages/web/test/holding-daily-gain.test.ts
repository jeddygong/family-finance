import { afterEach, expect, it } from 'vitest';
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { createPinia } from 'pinia';
import type { HoldingReturnPoint } from '@family-finance/shared';
import { setLocale } from '../src/i18n';
import HoldingDailyGain from '../src/views/holdings/HoldingDailyGain.vue';

type Props = InstanceType<typeof HoldingDailyGain>['$props'];
const today = '2026-12-31';
const interval: HoldingReturnPoint = {
  date: today, fromDate: '2026-12-29', kind: 'interval',
  gainCents: -8063, returnPct: -1.04, cumulativeGainCents: -228851,
  baseCents: 775482, marketCents: 767419, quantity: '10.0008', settled: false,
};
const pending: Props['summary'] = { dailyGainCents: null, dailyReturnPct: null, status: 'active' };
const render = (props: Partial<Props>) => renderToString(createSSRApp(HoldingDailyGain, {
  today, summary: pending, ...props,
}).use(createPinia()));

afterEach(() => setLocale('en'));

it.each([{ metric: true }, { inline: true }, {}])('keeps interval gains secondary in %j', async layout => {
  setLocale('zh-CN');
  const summary = { ...pending, latestGain: interval };
  const html = await render({ summary, ...layout });
  expect(html).toMatch(/待更新.*区间收益.*80\.63.*-1\.04%.*2026-12-29.*2026-12-31/);
  expect(html).not.toContain('当日收益率');
  const hidden = await render({ summary, ...layout, masked: true });
  expect(hidden).not.toMatch(/80\.63|1\.04%|tone-gain-down/);
  expect(hidden).toContain('待更新');
});

it('renders legacy detail history and distinguishes an unavailable return from a zero', async () => {
  const legacy = await render({ metric: true, fallback: interval });
  expect(legacy).toMatch(/Awaiting data.*Period gain.*80\.63.*2026-12-29/);
  expect(legacy).toContain('No valuation for 2026-12-30');
  expect(await render({})).not.toMatch(/\d\.00|Period gain|Last daily gain/);
  const flat = { ...pending, dailyGainCents: 0, dailyReturnPct: 0 };
  expect(await render({ summary: flat, metric: true })).toMatch(/0\.00.*Daily return.*0\.00%/);
  const masked = await render({ summary: flat, masked: true, inline: true });
  expect(masked).toContain('••••');
  expect(masked).not.toMatch(/0\.00|Awaiting data/);
});

it.each([
  ['trading', 'Previous trading day', '上一交易日'],
  ['disclosure', 'Previous disclosure', '上次披露日'],
] as const)('identifies the %s baseline and dates stale gains separately', async (basis, en, zh) => {
  const latestGain = { ...interval, kind: 'daily' as const, basis };
  const summary = { ...pending, dailyGainCents: -8063, dailyReturnPct: -1.04, latestGain };
  const html = await render({ metric: true, summary });
  expect(html).toContain(en + ' · 2026-12-29');
  expect(html).not.toMatch(/Period gain|Last daily gain|Awaiting data/);
  setLocale('zh-CN');
  const delayed = await render({
    summary: { ...pending, latestGain }, today: '2027-01-01', inline: true,
  });
  expect(delayed).toMatch(/待更新.*最近单日收益.*80\.63.*2026-12-31/);
  expect(delayed).toContain(zh + ' · 2026-12-29');
});
