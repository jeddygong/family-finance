import { afterEach, expect, it } from 'vitest';
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import type { BankProductSnapshot } from '@family-finance/shared';
import { setLocale, useI18n } from '../src/i18n';
import BankProductPreview from '../src/components/business/BankProductPreview.vue';
import HoldingProductCodes from '../src/views/holdings/HoldingProductCodes.vue';

type Holding = InstanceType<typeof HoldingProductCodes>['$props']['holding'];
const bank: Holding = { type: 'bank_wealth', symbol: '26G2085H', exchange: '', chinaWealthRegCode: 'Z7000826001598' };
const product: BankProductSnapshot = {
  ok: true, bank: 'icbc', salesCode: 'TEST000', name: 'Bank product A', prodRegCode: 'REG123',
  currency: 'USD', unitPrice: '1.023400', date: '2026-11-30', risk: 'R2', issuer: 'Test issuer',
  style: 'Fixed income', subShareCode: 'CLASS-12',
  subShareCodes: Array.from({ length: 75 }, (_, i) => `CLASS-${i}`),
};
const render = (holding: Holding) => renderToString(createSSRApp(HoldingProductCodes, { holding }));

afterEach(() => setLocale('en'));

it.each(['zh-CN', 'en'] as const)('shows saved details in %s and keeps the full share list out of each row', async locale => {
  setLocale(locale);
  const { t } = useI18n();
  const row = await render({
    type: 'usd_wealth', symbol: '', exchange: '', name: 'My savings', salesCode: product.salesCode, bankProduct: product,
  });
  expect(row).toContain('aria-haspopup="dialog"');
  expect(row).toContain(t('bankForm.details'));
  expect(row).toContain(product.prodRegCode);
  expect(row).not.toContain(product.subShareCode);
  const html = await renderToString(createSSRApp(BankProductPreview, { product, saved: true }));
  for (const value of [t('bankForm.officialName'), t('bankForm.icbc'), t('bankForm.currency'),
    product.name, product.salesCode, product.prodRegCode, product.currency, product.unitPrice,
    product.date, product.issuer, product.risk, product.style, ...product.subShareCodes]) {
    expect(html).toContain(value);
  }
  expect(html).toMatch(/class="selected"[^>]*>CLASS-12</);
});

it('omits product links on legacy or manual holdings without saved metadata', async () => {
  expect(await render(bank)).not.toContain('aria-haspopup');
  expect(await render({ ...bank, salesCode: 'TEST000', bankProduct: null })).not.toContain('aria-haspopup');
});

it('keeps the saved currency visible and labels an unpublished NAV as unavailable', async () => {
  setLocale('zh-CN');
  const html = await renderToString(createSSRApp(BankProductPreview, {
    product: { ...product, date: undefined, unitPrice: undefined }, saved: true,
  }));
  expect(html.replace(/<[^>]+>/g, '')).toMatch(/最新单位净值\s*暂无数据/);
  expect(html).toMatch(/产品币种.*USD/);
  expect(html).not.toContain('<time');
});

it.each(['bank_wealth', 'usd_wealth'] as const)('shows %s sales and registration codes in both languages', async type => {
  const holding = { ...bank, type, salesCode: 'GY040220' };
  setLocale('zh-CN');
  const zh = await render(holding);
  expect(zh).toMatch(/银行销售代码.*GY040220.*理财登记编码.*Z7000826001598/);
  expect(zh).not.toContain(bank.symbol);
  setLocale('en');
  expect(await render(holding)).toMatch(/Bank sales code.*GY040220.*Registration code.*Z7000826001598/);
});

it('distinguishes legacy share classes from manual product codes when the sales code is missing', async () => {
  setLocale('zh-CN');
  const linked = await render(bank);
  expect(linked).toMatch(/子份额代码.*26G2085H.*理财登记编码.*Z7000826001598/);
  expect(linked).not.toContain('银行销售代码');
  const manual = await render({ ...bank, symbol: '133064A', chinaWealthRegCode: undefined });
  expect(manual).toMatch(/产品代码.*133064A/);
  expect(manual).not.toContain('理财登记编码');
});

it('shows the ordinary product code including leading zeroes and preserves the exchange', async () => {
  const fund = await render({ type: 'fund', symbol: '019662', exchange: '' });
  expect(fund).toMatch(/Product code.*019662/);
  expect(await render({ type: 'stock', symbol: 'AAPL', exchange: 'NASDAQ' })).toContain('AAPL · NASDAQ');
});

it('renders a placeholder for missing codes and does not duplicate matching sales and share codes', async () => {
  expect(await render({ type: 'other', symbol: '', exchange: '' })).toContain('—');
  expect((await render({ ...bank, salesCode: bank.symbol })).match(/26G2085H/g)).toHaveLength(1);
});
