import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { MESSAGES, validateAndParseImportCsv } from '@family-finance/shared';
import { csvExportUrl } from '../src/api/csv';
import { setLocale, t } from '../src/i18n';
import { localizeMessage, unitLabel } from '../src/i18n/domain';
import { useMoney } from '../src/i18n/money';
import { useAuthStore } from '../src/stores/auth';

describe('household currency and interface language', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    setLocale('en');
  });

  it('labels gold in grams and keeps the household currency and ordinary fund units', () => {
    useAuthStore().setFamily({ id: '1', name: 'Home', timezone: 'America/New_York', currency: 'USD' });
    expect(unitLabel('gold', 'unitPrice')).toBe('Gold price (USD/g)');
    expect(unitLabel('gold', 'unitPrice', 'EUR')).toBe('Gold price (EUR/g)');
    expect(unitLabel('fund', 'unitPrice', 'HKD')).toBe('Unit price / NAV (HKD)');
    expect(unitLabel('gold', 'firstQuantity')).toBe('Initial weight (g)');
    expect(localizeMessage(MESSAGES.invalidQuantity, 'gold')).toContain('grams');
    expect(unitLabel('etf', 'firstQuantity')).toBe('Initial units');
    setLocale('zh-CN');
    expect(unitLabel('gold', 'unitPrice')).toBe('每克金价（USD/克）');
    expect(unitLabel('fund', 'unitPrice', 'USD')).toBe('单价 / 单位净值（USD）');
    expect(unitLabel('gold', 'unitMode')).toBe('克重 × 金价');
    expect(localizeMessage(MESSAGES.quantityExceeded, 'gold')).toContain('克重');
    expect(localizeMessage(MESSAGES.quantityExceeded, 'fund')).toBe(MESSAGES.quantityExceeded);
  });

  it('retains the household currency when the user changes languages', () => {
    const money = useMoney();
    useAuthStore().setFamily({ id: '1', name: 'Home', timezone: 'Asia/Tokyo', currency: 'USD' });
    expect(money.formatMoney(12345)).toBe('$123.45');
    expect(money.formatCurrency(12345, 'EUR')).toBe('€123.45');
    expect(money.amountPlaceholderFor('JPY')).toBe('0');
    expect(money.amountInputModeFor('JPY')).toBe('numeric');
    expect(t('common.amountWithCurrency')).toBe('Amount (USD)');
    expect(money.amountInputMode.value).toBe('decimal');
    setLocale('zh-CN');
    expect(t('common.amountWithCurrency')).toBe('金额（USD）');
    expect(money.currencyCode.value).toBe('USD');
    expect(money.formatMoney(12345)).toBe(money.currencySymbol.value + '123.45');
    expect(t('csv.guideDesc')).toContain('USD');
  });

  it('uses whole amounts on a Japanese yen ledger', () => {
    const money = useMoney();
    useAuthStore().setFamily({ id: '2', name: 'Family', timezone: 'UTC', currency: 'JPY' });
    expect(money.formatSignedProfit(3200)).toBe('+¥32');
    expect(money.amountPlaceholder.value).toBe('0');
    expect(money.amountInputMode.value).toBe('numeric');
    expect(t('ledger.colAmount')).toBe('Amount (JPY)');
    expect(t('accounts.openingDebt')).toContain('JPY');
    expect(t('overview.partial', { covered: 1, count: 3 })).toContain('1/3');
    expect(localizeMessage('账户已归档，请先取消归档')).toBe('Reopen the archived account first');
    setLocale('zh-CN');
    expect(t('accounts.openingDebt')).toBe('期初欠款（JPY）');
    expect(t('overview.partial', { covered: 1, count: 3 })).toBe('今日收益（1/3）');
    expect(localizeMessage('账户已归档，请先取消归档')).toBe('账户已归档，请先取消归档');
  });

  it('uses singular English for one holding and keeps other counts localized', () => {
    expect(t('holdings.totalRecords', { count: 0 })).toBe('0 holdings');
    expect(t('holdings.totalRecords', { count: 1 })).toBe('1 holding');
    expect(t('holdings.instCount', { count: 2 })).toBe('2 institutions');
    setLocale('zh-CN');
    expect(t('holdings.instCount', { count: 1 })).toBe('覆盖 1 个机构');
  });

  it('uses importable CSV examples and translates row errors with the original line number', () => {
    expect(csvExportUrl('en')).toBe('/api/transactions/export.csv?locale=en');
    expect(csvExportUrl('zh-CN')).toBe('/api/transactions/export.csv');
    const error = `第 3 行：${MESSAGES.amountWhole}`;
    expect(localizeMessage(error)).toBe('Row 3 — Enter a whole amount for this currency');
    expect(localizeMessage('第 2 行：列数不正确，期望 7 列，实际 6 列')).toBe('Row 2 — Expected 7 columns, found 6');
    for (const locale of ['en', 'zh-CN'] as const) {
      setLocale(locale);
      const parsed = validateAndParseImportCsv(t('csv.pasteExample'), {
        today: '2026-12-28',
        currency: 'JPY',
        existingRecordIds: new Set(),
      });
      expect(parsed.ok).toBe(true);
      expect(parsed.rows[0]?.amountCents).toBe(2800);
    }
    expect(localizeMessage(error)).toBe(error);
  });
});
