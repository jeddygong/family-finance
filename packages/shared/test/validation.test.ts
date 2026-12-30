import { describe, expect, it } from 'vitest';
import {
  INSTITUTION_PRESETS,
  MAX_INSTITUTION_NAME_LENGTH,
  MESSAGES,
  PRESET_CATEGORIES,
  familyInitInputSchema,
  isTransactionDraftDirty,
  validateAmount,
  validateCategoryName,
  validateDate,
  validateHoldingDraft,
  validateNote,
  validateTransactionDraft,
  validateValuationAmount,
  type CategoryRecord,
} from '../src/index';

const sampleCategories: CategoryRecord[] = PRESET_CATEGORIES.map((preset) => ({
  id: preset.slug,
  type: preset.type,
  name: preset.name,
  isPreset: true,
  disabled: false,
  sort: preset.sort,
}));

describe('validation rules', () => {
  it('does not treat decimal commas as thousands separators', () => {
    expect(validateAmount('12,50', 'EUR')).toBe(MESSAGES.amountFormat);
    expect(validateValuationAmount('12，50', 'EUR')).toBe(MESSAGES.amountFormat);
    expect(validateAmount('1,234,567.80', 'USD')).toBe('');
  });

  it.each(['JPY', 'KRW', 'VND'] as const)('requires whole amounts for %s', (currency) => {
    expect(validateAmount('12,345', currency)).toBe('');
    expect(validateAmount('12.00', currency)).toBe('');
    expect(validateAmount('0', currency)).toBe(MESSAGES.amountPositive);
    expect(validateValuationAmount('0', currency)).toBe('');
    for (const input of ['12,50', '0.01', '1.234']) {
      expect(validateAmount(input, currency)).toBe(MESSAGES.amountWhole);
      expect(validateValuationAmount(input, currency)).toBe(MESSAGES.amountWhole);
    }
    expect(validateAmount('100000000', currency)).toBe(MESSAGES.amountWholeMax);
    expect(validateValuationAmount('100000000', currency)).toBe(MESSAGES.holdingWholeValuationRange);
  });

  it('keeps institution presets optional and valid for each region', () => {
    expect(INSTITUTION_PRESETS.none).toEqual([]);
    for (const preset of Object.values(INSTITUTION_PRESETS)) {
      expect(new Set(preset.map((item) => item.slug)).size).toBe(preset.length);
      expect(new Set(preset.map((item) => item.name)).size).toBe(preset.length);
      for (const item of preset) {
        expect(item.name.trim().length).toBeGreaterThan(0);
        expect(item.name.length).toBeLessThanOrEqual(MAX_INSTITUTION_NAME_LENGTH);
      }
    }
  });

  it('rejects all invalid amounts from PRD T6 with exact error copy', () => {
    expect(validateAmount('')).toBe(MESSAGES.amountRequired);
    expect(validateAmount('   ')).toBe(MESSAGES.amountRequired);
    expect(validateAmount('abc')).toBe(MESSAGES.amountRequired);
    expect(validateAmount('0')).toBe(MESSAGES.amountPositive);
    expect(validateAmount('0.00')).toBe(MESSAGES.amountPositive);
    expect(validateAmount('-1')).toBe(MESSAGES.amountPositive);
    expect(validateAmount('－12')).toBe(MESSAGES.amountPositive);
    expect(validateAmount('1.001')).toBe(MESSAGES.amountScale);
    expect(validateAmount('100,000,000')).toBe(MESSAGES.amountMax);
    expect(validateAmount('100000000.00')).toBe(MESSAGES.amountMax);
    expect(validateAmount('12.5')).toBe('');
    expect(validateAmount('99,999,999.99')).toBe('');
  });

  it('enforces date bounds between today and 5 years ago inclusive', () => {
    const today = '2026-10-28';
    expect(validateDate('2026-10-28', today)).toBe('');
    expect(validateDate('2021-10-28', today)).toBe('');
    expect(validateDate('2021-10-27', today)).toBe(MESSAGES.dateRange);
    expect(validateDate('2026-10-29', today)).toBe(MESSAGES.dateRange);
    expect(validateDate('2026-02-31', today)).toBe(MESSAGES.dateRange);
  });

  it('trims notes and counts Unicode codepoints up to 50 chars', () => {
    expect(validateNote('   ')).toBe('');
    expect(validateNote('午饭'.repeat(25))).toBe('');
    expect(validateNote(`${'午饭'.repeat(25)}多`)).toBe(MESSAGES.noteMax);
  });

  it('validates custom category names and duplicate detection per type', () => {
    expect(validateCategoryName('  ', 'expense', sampleCategories)).toBe(
      MESSAGES.categoryNameRequired,
    );
    expect(validateCategoryName('一二三四五六七八九', 'expense', sampleCategories)).toBe(
      MESSAGES.categoryNameLength,
    );
    expect(validateCategoryName(' 餐饮 ', 'expense', sampleCategories)).toBe(
      MESSAGES.categoryDuplicated,
    );
    expect(validateCategoryName('餐饮', 'income', sampleCategories)).toBe('');
    expect(validateCategoryName('宠物', 'expense', sampleCategories)).toBe('');
  });

  it('validates transaction drafts including disabled category rule on edit', () => {
    const disabledPet: CategoryRecord = {
      id: 'custom-pet',
      type: 'expense',
      name: '宠物',
      isPreset: false,
      disabled: true,
      sort: 99,
    };
    const categories = [...sampleCategories, disabledPet];
    const draft = {
      type: 'expense' as const,
      amount: '58',
      categoryId: 'custom-pet',
      date: '2026-10-28',
      note: '  猫粮  ',
    };

    const createErrors = validateTransactionDraft({ ...draft, accountId: 'cash' }, {
      mode: 'create',
      today: '2026-10-28',
      categories,
    });
    expect(createErrors).toEqual([{ field: 'category', message: MESSAGES.categoryRequired }]);

    const editErrors = validateTransactionDraft(draft, {
      mode: 'edit',
      today: '2026-10-28',
      categories,
      originalCategoryId: 'custom-pet',
    });
    expect(editErrors).toEqual([]);

    expect(isTransactionDraftDirty(draft, { ...draft, note: '猫粮' })).toBe(false);
    expect(isTransactionDraftDirty(draft, { ...draft, amount: '60' })).toBe(true);
  });

  it.each(['income', 'expense'] as const)('requires an account only on new %s entries', (type) => {
    const context = { today: '2026-10-28', categories: sampleCategories };
    const draft = {
      type, amount: '80', note: '', date: context.today,
      categoryId: sampleCategories.find(category => category.type === type)!.id,
    };
    for (const accountId of [undefined, null, '', '  ']) {
      expect(validateTransactionDraft({ ...draft, accountId }, { ...context, mode: 'create' }))
        .toEqual([{ field: 'accountId', message: MESSAGES.accountRequired }]);
    }
    expect(validateTransactionDraft({ ...draft, accountId: 'cash' }, { ...context, mode: 'create' })).toEqual([]);
    expect(validateTransactionDraft(draft, { ...context, mode: 'edit' })).toEqual([]);
  });

  it('requires the default account only when adding an existing holding', () => {
    const draft = {
      type: 'fund', name: 'Test', ownerUserId: 'user', institutionId: 'inst',
      initialAmount: '20', firstBoughtOn: '2026-04-10', maturityOn: '', initialValuation: '', note: '',
    } as const;
    const context = { today: '2026-04-12' };
    for (const defaultAccountId of [undefined, null, '', '  ']) {
      expect(validateHoldingDraft({ ...draft, funding: 'historical', defaultAccountId }, context))
        .toEqual([{ field: 'defaultAccountId', message: MESSAGES.defaultAccountRequired }]);
    }
    expect(validateHoldingDraft({ ...draft, funding: 'historical', defaultAccountId: 'bank' }, context)).toEqual([]);
    expect(validateHoldingDraft({ ...draft, funding: 'account', accountId: 'bank' }, context)).toEqual([]);
  });

  it('only allows a dated initial bank NAV for an explicitly linked CNY class', () => {
    const draft = {
      type: 'bank_wealth', name: 'Test', ownerUserId: 'user', institutionId: 'inst',
      initialAmount: '100', firstBoughtOn: '2026-12-24', maturityOn: '', initialValuation: '', note: '',
      initialValuationOn: '2026-12-29', initialUnitPrice: '1.0162', initialQuantity: '100',
      chinaWealthRegCode: 'Z7001626000529', symbol: '133064A',
    } as const;
    const context = { today: '2026-12-30', currency: 'CNY' } as const;
    expect(validateHoldingDraft(draft, context)).toEqual([]);
    for (const patch of [{ chinaWealthRegCode: '' }, { symbol: '' }, { initialValuationOn: '2026-12-31' },
      { initialValuationOn: '2026-12-20' }, { initialUnitPrice: '' }]) {
      expect(validateHoldingDraft({ ...draft, ...patch }, context)[0]?.field).toBe('initial-unit-price');
    }
  });

  it('validates holding creation drafts and family initialization schema', () => {
    const errors = validateHoldingDraft(
      {
        name: '',
        institutionId: 'inst-cmb',
        type: 'fixed',
        ownerUserId: 'user-1',
        initialAmount: '10000',
        firstBoughtOn: '2026-05-10',
        maturityOn: '2026-05-10',
        initialValuation: '-1',
        note: '',
      },
      { today: '2026-10-28' },
    );

    expect(errors).toEqual([
      { field: 'name', message: MESSAGES.holdingNameRequired },
      { field: 'maturity-on', message: MESSAGES.holdingMaturityOrder },
      { field: 'initial-valuation', message: MESSAGES.holdingValuationRange },
    ]);

    const nonFixedDraft = {
      name: 'Short-term Wealth Plan',
      institutionId: 'inst-cmb',
      type: 'bank_wealth' as const,
      ownerUserId: 'user-1',
      funding: 'historical' as const,
      defaultAccountId: 'bank-1',
      initialAmount: '10000',
      firstBoughtOn: '2026-05-10',
      initialValuation: '',
      note: '',
    };
    expect(validateHoldingDraft({ ...nonFixedDraft, maturityOn: '' }, { today: '2026-10-28' })).toEqual([]);
    expect(validateHoldingDraft({ ...nonFixedDraft, maturityOn: '2026-08-10' }, { today: '2026-10-28' })).toEqual([]);
    expect(validateHoldingDraft({ ...nonFixedDraft, maturityOn: '2026-05-10' }, { today: '2026-10-28' })).toEqual([
      { field: 'maturity-on', message: MESSAGES.holdingMaturityOrder },
    ]);
    expect(
      validateHoldingDraft({ ...nonFixedDraft, type: 'fixed', maturityOn: '' }, { today: '2026-10-28' }),
    ).toEqual([{ field: 'maturity-on', message: MESSAGES.holdingMaturityRequired }]);

    const parsedInit = familyInitInputSchema.safeParse({
      familyName: '我们的家',
      timezone: 'Asia/Shanghai',
      nickname: '爸爸',
      email: 'Admin@Example.com',
      password: 'password123',
    });
    expect(parsedInit.success).toBe(true);
    if (parsedInit.success) {
      expect(parsedInit.data.email).toBe('admin@example.com');
      expect(parsedInit.data.currency).toBe('CNY');
      expect(parsedInit.data.institutionPreset).toBe('CN');
      const setup = { ...parsedInit.data, institutionPreset: undefined };
      expect(familyInitInputSchema.parse(setup).institutionPreset).toBe('none');
      expect(familyInitInputSchema.parse({ ...setup, currency: 'USD' }).institutionPreset).toBe('none');
    }

    const missingFamilyName = familyInitInputSchema.safeParse({
      timezone: 'Asia/Shanghai',
      nickname: '爸爸',
      email: 'Admin@Example.com',
      password: 'password123',
    });
    expect(missingFamilyName.success).toBe(false);
    if (!missingFamilyName.success) {
      expect(missingFamilyName.error.issues[0]).toMatchObject({
        path: ['familyName'],
        message: '家庭名称需为 1–20 个字',
      });
    }
  });
});
