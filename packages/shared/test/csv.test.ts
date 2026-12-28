import { describe, expect, it } from 'vitest';
import {
  PRESET_CATEGORIES,
  buildFamilyCsvFilename,
  formatFamilyTransactionsCsv,
  validateAndParseImportCsv,
  type CategoryRecord,
  type TransactionRecord,
} from '../src/index';

const categories: CategoryRecord[] = PRESET_CATEGORIES.map((preset) => ({
  id: preset.slug,
  type: preset.type,
  name: preset.name,
  isPreset: true,
  disabled: false,
  sort: preset.sort,
}));

describe('CSV export and import (T16 & TF8)', () => {
  it('exports UTF-8 BOM CSV with 8 columns and proper escaping', () => {
    const transactions: TransactionRecord[] = [
      {
        id: 'rec-1',
        type: 'expense',
        amountCents: 2850,
        categoryId: 'expense-food',
        occurredOn: '2026-10-28',
        occurredAt: '2026-10-28T12:15:30',
        note: '面条,加"蛋"',
        createdBy: 'u-dad',
        createdAt: '2026-10-28T12:15:30',
        updatedAt: '2026-10-28T12:15:30',
      },
    ];
    const csv = formatFamilyTransactionsCsv(transactions, categories, { 'u-dad': '爸爸' });
    expect(csv.startsWith('\uFEFF日期,时间,类型,分类,金额,备注,记录编号,记账人\r\n')).toBe(
      true,
    );
    expect(csv).toContain('2026-10-28,12:15:30,支出,餐饮,28.50,"面条,加""蛋""",rec-1,爸爸');
    expect(buildFamilyCsvFilename('2026-10-28')).toBe('日账-家庭记录-20261028.csv');

    const english = formatFamilyTransactionsCsv(transactions, categories, { 'u-dad': '爸爸' }, 'USD', 'en');
    expect(english).toBe(
      '\uFEFFDate,Time,Type,Category,Amount,Note,Record ID,Recorded By\r\n' +
      '2026-10-28,12:15:30,Expense,餐饮,28.50,"面条,加""蛋""",rec-1,爸爸',
    );
    expect(buildFamilyCsvFilename('2026-10-28', 'en')).toBe('family-finance-transactions-20261028.csv');
    const options = { today: '2026-10-28', existingRecordIds: new Set<string>() };
    expect(validateAndParseImportCsv(english, options)).toEqual(validateAndParseImportCsv(csv, options));
  });

  it('skips leading blanks and accepts both languages for types under either header', () => {
    const header = 'Date,Time,Type,Category,Amount,Note,Record ID';
    const csv = [
      '\uFEFF', '   ', header,
      '2026-10-27,09:00,Income,工资,1000.00,,a',
      '2026-10-27,10:00,支出,Food,12.00,,b',
    ].join('\r\n');
    const options = { today: '2026-10-28', existingRecordIds: new Set<string>() };
    const result = validateAndParseImportCsv(csv, options);
    expect(result.ok).toBe(true);
    expect(result.rows).toMatchObject([
      { type: 'income', amountCents: 100000, recordedByNickname: null },
      { type: 'expense', amountCents: 1200, recordedByNickname: null },
    ]);
    const chinese = csv.replace(header, '日期,时间,类型,分类,金额,备注,记录编号');
    expect(validateAndParseImportCsv(chinese, options)).toEqual(result);
    expect(validateAndParseImportCsv(csv.replace('Income', 'Transfer'), options).errors[0]?.line).toBe(4);
    expect(validateAndParseImportCsv(csv.replace('Date,Time', 'Date,时间'), options).errors[0]?.line).toBe(3);
  });

  it('imports v1 7-column CSV and skips duplicate record IDs on re-import (TF8)', () => {
    const v1Csv = [
      '\uFEFF日期,时间,类型,分类,金额,备注,记录编号',
      '2026-10-27,08:30:00,支出,交通,6.00,地铁,id-001',
      '2026-10-28,12:00:00,支出,宠物,45.00,猫砂,id-002',
      '2026-10-28,18:00:00,收入,退款,12.50,"外卖,退差价",id-003',
    ].join('\r\n');

    const firstRun = validateAndParseImportCsv(v1Csv, {
      today: '2026-10-28',
      existingRecordIds: new Set(),
    });
    expect(firstRun.ok).toBe(true);
    expect(firstRun.rows.length).toBe(3);
    expect(firstRun.skippedDuplicateCount).toBe(0);
    expect(firstRun.rows[2]?.note).toBe('外卖,退差价');

    const secondRun = validateAndParseImportCsv(v1Csv, {
      today: '2026-10-28',
      existingRecordIds: new Set(['id-001', 'id-002', 'id-003']),
    });
    expect(secondRun.ok).toBe(true);
    expect(secondRun.rows.length).toBe(0);
    expect(secondRun.skippedDuplicateCount).toBe(3);
  });

  it('aborts whole batch atomically when any row has invalid amount or future date', () => {
    const brokenCsv = [
      '日期,时间,类型,分类,金额,备注,记录编号',
      '2026-10-27,08:30:00,支出,餐饮,28.00,正常行,id-101',
      '2026-10-27,09:00:00,支出,餐饮,-5.00,负数金额,id-102',
      '2026-10-29,09:00:00,支出,餐饮,15.00,未来日期,id-103',
    ].join('\n');

    const result = validateAndParseImportCsv(brokenCsv, {
      today: '2026-10-28',
      existingRecordIds: new Set(),
    });
    expect(result.ok).toBe(false);
    expect(result.rows).toEqual([]);
    expect(result.errors).toEqual([
      { line: 3, message: '金额需大于 0' },
      { line: 4, message: '不能导入未来日期的记录' },
    ]);
  });
});
