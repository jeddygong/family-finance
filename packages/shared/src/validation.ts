import { z as zod } from 'zod';
import {
  CURRENCY_CODES,
  DEFAULT_CURRENCY,
  DEFAULT_TIMEZONE,
  GAIN_COLORS,
  HOLDING_TYPES,
  INSTITUTION_PRESET_KEYS,
  MAX_CATEGORY_NAME_LENGTH,
  MAX_CENTS,
  MAX_FAMILY_NAME_LENGTH,
  MAX_HOLDING_NAME_LENGTH,
  MAX_INSTITUTION_NAME_LENGTH,
  MAX_NICKNAME_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_PASSWORD_LENGTH,
  MESSAGES,
  MIN_CATEGORY_NAME_LENGTH,
  MIN_FAMILY_NAME_LENGTH,
  MIN_HOLDING_NAME_LENGTH,
  MIN_INSTITUTION_NAME_LENGTH,
  MIN_NICKNAME_LENGTH,
  MIN_PASSWORD_LENGTH,
  TRANSACTION_TYPES,
  type CurrencyCode,
} from './constants';
import { isIsoDate, isValidTimeZone, minRecordDate } from './date';
import { isBankLink, isChinaWealthLink } from './instruments';
import { currencyFractionDigits, normalizeAmountText, toCents } from './money';
import { decimalUnits, unitValueCents } from './valuation';
import { resolveHoldingCurrency, validateSettlement } from './usd';
import type {
  CategoryRecord,
  FieldError,
  HoldingDraft,
  TransactionDraft,
  TransactionType,
} from './types';

export function countChars(text: string): number {
  return Array.from(text).length;
}

function hasControlChars(text: string): boolean {
  return /[\u0000-\u001F]/.test(text);
}

export function validInstrumentField(raw: string): boolean {
  const value = raw.trim();
  return !hasControlChars(value) && countChars(value) <= 32;
}

export function typeLabel(type: TransactionType): '收入' | '支出' {
  return type === 'income' ? '收入' : '支出';
}

export function validateAmount(
  raw: string | null | undefined,
  currency: CurrencyCode = DEFAULT_CURRENCY,
): string {
  const text = normalizeAmountText(raw);
  if (text === '') return MESSAGES.amountRequired;
  if (/[-−－]/.test(text)) return MESSAGES.amountPositive;
  const wholeOnly = currencyFractionDigits(currency) === 0;
  if (wholeOnly && !/^\d+(\.0{1,2})?$/.test(text)) return MESSAGES.amountWhole;
  if (text.includes(',')) return MESSAGES.amountFormat;
  const fractionMatch = text.match(/\.(\d+)/);
  if (fractionMatch && (fractionMatch[1]?.length ?? 0) > 2) {
    return MESSAGES.amountScale;
  }
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return MESSAGES.amountRequired;
  const cents = toCents(text);
  if (cents > MAX_CENTS) return wholeOnly ? MESSAGES.amountWholeMax : MESSAGES.amountMax;
  if (!Number.isInteger(cents) || cents <= 0) return MESSAGES.amountPositive;
  return '';
}

export function validateValuationAmount(
  raw: string | null | undefined,
  currency: CurrencyCode = DEFAULT_CURRENCY,
): string {
  const text = normalizeAmountText(raw);
  const wholeOnly = currencyFractionDigits(currency) === 0;
  const range = wholeOnly ? MESSAGES.holdingWholeValuationRange : MESSAGES.holdingValuationRange;
  if (text === '' || /[-−－]/.test(text)) return range;
  if (wholeOnly && !/^\d+(\.0{1,2})?$/.test(text)) return MESSAGES.amountWhole;
  if (text.includes(',')) return MESSAGES.amountFormat;
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return range;
  const cents = toCents(text);
  if (!Number.isInteger(cents) || cents < 0 || cents > MAX_CENTS) return range;
  return '';
}

export function validateInvestmentFee(
  raw: string | null | undefined,
  currency: CurrencyCode = DEFAULT_CURRENCY,
): string {
  if (!raw?.trim()) return '';
  const error = validateValuationAmount(raw, currency);
  return error === MESSAGES.holdingValuationRange || error === MESSAGES.holdingWholeValuationRange
    ? MESSAGES.invalidFee
    : error;
}

export function validateDate(isoDate: string, today: string): string {
  if (!isIsoDate(isoDate)) return MESSAGES.dateRange;
  if (isoDate > today || isoDate < minRecordDate(today)) return MESSAGES.dateRange;
  return '';
}

export function validateNote(raw: string | null | undefined): string {
  const note = String(raw ?? '').trim();
  if (countChars(note) > MAX_NOTE_LENGTH) return MESSAGES.noteMax;
  return '';
}

export function validateCategoryName(
  rawName: string,
  type: TransactionType,
  categories: ReadonlyArray<Pick<CategoryRecord, 'id' | 'type' | 'name'>>,
  excludeCategoryId?: string,
): string {
  const trimmed = String(rawName ?? '').trim();
  if (!trimmed) return MESSAGES.categoryNameRequired;
  if (hasControlChars(trimmed)) return MESSAGES.categoryNameLength;
  const length = countChars(trimmed);
  if (length < MIN_CATEGORY_NAME_LENGTH || length > MAX_CATEGORY_NAME_LENGTH) {
    return MESSAGES.categoryNameLength;
  }
  const duplicated = categories.some(
    (category) =>
      category.id !== excludeCategoryId &&
      category.type === type &&
      category.name === trimmed,
  );
  if (duplicated) return MESSAGES.categoryDuplicated;
  return '';
}

export function isTransactionDraftDirty(
  baseline: TransactionDraft,
  current: TransactionDraft,
): boolean {
  return (
    baseline.type !== current.type ||
    baseline.amount !== current.amount ||
    (baseline.accountId ?? null) !== (current.accountId ?? null) ||
    baseline.categoryId !== current.categoryId ||
    baseline.date !== current.date ||
    baseline.note.trim() !== current.note.trim()
  );
}

export function validateTransactionDraft(
  draft: TransactionDraft,
  context: {
    mode: 'create' | 'edit';
    today: string;
    currency?: CurrencyCode;
    categories: ReadonlyArray<CategoryRecord>;
    originalCategoryId?: string | null;
  },
): FieldError[] {
  const errors: FieldError[] = [];
  const amountError = validateAmount(draft.amount, context.currency);
  if (amountError) errors.push({ field: 'amount', message: amountError });

  const category = context.categories.find((item) => item.id === draft.categoryId);
  const categoryAllowed =
    Boolean(category) &&
    category?.type === draft.type &&
    (!category.disabled || context.originalCategoryId === category.id);
  if (!categoryAllowed) {
    errors.push({ field: 'category', message: MESSAGES.categoryRequired });
  }

  if (context.mode === 'create' && !draft.accountId?.trim()) {
    errors.push({ field: 'accountId', message: MESSAGES.accountRequired });
  }

  const dateError = validateDate(draft.date, context.today);
  if (dateError) errors.push({ field: 'occurred-on', message: dateError });

  const noteError = validateNote(draft.note);
  if (noteError) errors.push({ field: 'note', message: noteError });

  return errors;
}

export function validateHoldingDraft(
  draft: HoldingDraft,
  context: {
    today: string;
    currency?: CurrencyCode;
    institutionIds?: ReadonlySet<string>;
    memberIds?: ReadonlySet<string>;
  },
): FieldError[] {
  const errors: FieldError[] = [];
  const baseCurrency = context.currency ?? DEFAULT_CURRENCY;
  const holdingCurrency = resolveHoldingCurrency(draft, baseCurrency);
  const isForeign = holdingCurrency !== baseCurrency;
  const initialCurrency = draft.initialAmountCurrency ?? holdingCurrency;
  const trimmedName = String(draft.name ?? '').trim();
  const hasInitialValuation = Boolean(draft.initialValuation?.trim() || draft.initialUnitPrice?.trim());
  if (draft.type === 'usd_wealth' && baseCurrency === 'USD') {
    errors.push({ field: 'usdCnyRate', message: MESSAGES.usdCnyOnly });
  } else if (draft.type === 'usd_wealth' && holdingCurrency !== 'USD') {
    errors.push({ field: 'currency', message: MESSAGES.usdTypeLocked });
  }
  if (initialCurrency !== baseCurrency && initialCurrency !== holdingCurrency) {
    errors.push({ field: 'initial-amount', message: MESSAGES.initialCurrencyInvalid });
  }
  if (draft.valuationUsdCnyRate !== undefined && (!hasInitialValuation || !isForeign)) {
    errors.push({ field: 'usdCnyRate', message: MESSAGES.usdRateUnexpected });
  }
  for (const field of ['symbol', 'exchange'] as const) {
    if (!validInstrumentField(draft[field] ?? '')) {
      errors.push({ field, message: field === 'symbol' ? MESSAGES.invalidSymbol : MESSAGES.invalidExchange });
    }
  }
  const units = draft.initialQuantity?.trim();
  const price = draft.initialUnitPrice?.trim();
  if (draft.initialValuationOn !== undefined) {
    const date = draft.initialValuationOn;
    const hasNav = (!isForeign && draft.type === 'fund') || isChinaWealthLink(draft, baseCurrency) || isBankLink(draft, baseCurrency);
    const message = !price || !hasNav || !isIsoDate(date) ? MESSAGES.valuationConflict
      : date < draft.firstBoughtOn ? MESSAGES.holdingEventDateBeforeInitial
      : date > context.today ? MESSAGES.holdingEventDateFuture : '';
    if (message) errors.push({ field: 'initial-unit-price', message });
  }
  if (units && !decimalUnits(units)) {
    errors.push({ field: 'initial-quantity', message: MESSAGES.invalidQuantity });
  }
  if (price) {
    if (!units) errors.push({ field: 'initial-quantity', message: MESSAGES.quantityRequired });
    if (draft.initialValuation?.trim()) {
      errors.push({ field: 'initial-unit-price', message: MESSAGES.valuationConflict });
    } else if (decimalUnits(price) === null) {
      errors.push({ field: 'initial-unit-price', message: MESSAGES.invalidUnitPrice });
    } else if (units && decimalUnits(units) && unitValueCents(units, price, holdingCurrency) === null) {
      errors.push({ field: 'initial-unit-price', message: MESSAGES.valuationOverflow });
    }
  }
  if (!trimmedName) {
    errors.push({ field: 'name', message: MESSAGES.holdingNameRequired });
  } else if (hasControlChars(trimmedName) || countChars(trimmedName) > MAX_HOLDING_NAME_LENGTH) {
    errors.push({ field: 'name', message: MESSAGES.holdingNameMax });
  }

  if (context.institutionIds && !context.institutionIds.has(draft.institutionId)) {
    errors.push({ field: 'institution', message: '请选择理财机构' });
  }

  if (context.memberIds && !context.memberIds.has(draft.ownerUserId)) {
    errors.push({ field: 'owner', message: '请选择持有人' });
  }

  if (draft.funding === 'historical' && !draft.defaultAccountId?.trim()) {
    errors.push({ field: 'defaultAccountId', message: MESSAGES.defaultAccountRequired });
  }

  const amountError = validateAmount(draft.initialAmount, initialCurrency);
  if (amountError) {
    errors.push({ field: 'initial-amount', message: amountError });
  }
  const feeError = validateInvestmentFee(draft.fee, initialCurrency);
  if (feeError) errors.push({ field: 'fee', message: feeError });
  if (draft.reinvest) errors.push({ field: 'reinvest', message: MESSAGES.reinvestmentOnlyDividend });

  const buyDateOk = isIsoDate(draft.firstBoughtOn) && draft.firstBoughtOn <= context.today;
  if (!buyDateOk) {
    errors.push({ field: 'first-bought-on', message: MESSAGES.holdingBuyDateFuture });
  }

  const maturityOn = draft.maturityOn.trim();
  if (draft.type === 'fixed' && !maturityOn) {
    errors.push({ field: 'maturity-on', message: MESSAGES.holdingMaturityRequired });
  } else if (
    maturityOn &&
    (!isIsoDate(maturityOn) || (isIsoDate(draft.firstBoughtOn) && maturityOn <= draft.firstBoughtOn))
  ) {
    errors.push({ field: 'maturity-on', message: MESSAGES.holdingMaturityOrder });
  }

  if (normalizeAmountText(draft.initialValuation) !== '') {
    const valuationError = validateValuationAmount(draft.initialValuation, holdingCurrency);
    if (valuationError) {
      errors.push({ field: 'initial-valuation', message: valuationError });
    }
  }

  const noteError = validateNote(draft.note);
  if (noteError) {
    errors.push({ field: 'note', message: noteError });
  }

  if (!errors.length) {
    errors.push(...validateSettlement(draft.type, baseCurrency, draft.usdCnyRate, {
      amount: draft.initialAmount,
      fee: draft.fee,
      holdingCurrency,
      entryCurrency: initialCurrency,
    }));
    if (hasInitialValuation) {
      const valuationRate = draft.valuationUsdCnyRate ?? (initialCurrency === holdingCurrency ? draft.usdCnyRate : undefined);
      errors.push(...validateSettlement(draft.type, baseCurrency, valuationRate, {
        amount: draft.initialValuation,
        quantity: draft.initialQuantity,
        unitPrice: draft.initialUnitPrice,
        holdingCurrency,
        entryCurrency: holdingCurrency,
      }));
    }
  }
  return errors;
}

export const currencySchema = zod.enum(CURRENCY_CODES);
export const gainColorSchema = zod.enum(GAIN_COLORS);

export const familyInitInputSchema = zod.object({
  gainColor: gainColorSchema.optional(),
  currency: currencySchema.optional(),
  institutionPreset: zod.enum(INSTITUTION_PRESET_KEYS).optional(),
  familyName: zod
    .string({
      required_error: '家庭名称需为 1–20 个字',
      invalid_type_error: '家庭名称需为 1–20 个字',
    })
    .trim()
    .refine(
      (value) =>
        !hasControlChars(value) &&
        countChars(value) >= MIN_FAMILY_NAME_LENGTH &&
        countChars(value) <= MAX_FAMILY_NAME_LENGTH,
      { message: '家庭名称需为 1–20 个字' },
    ),
  timezone: zod
    .string()
    .trim()
    .default(DEFAULT_TIMEZONE)
    .refine((value) => isValidTimeZone(value), { message: '时区格式无效' }),
  nickname: zod
    .string()
    .trim()
    .refine(
      (value) =>
        !hasControlChars(value) &&
        countChars(value) >= MIN_NICKNAME_LENGTH &&
        countChars(value) <= MAX_NICKNAME_LENGTH,
      { message: '昵称需为 1–12 个字' },
    ),
  email: zod.string().trim().toLowerCase().email({ message: '请输入有效的邮箱地址' }),
  password: zod
    .string()
    .min(MIN_PASSWORD_LENGTH, { message: '密码长度需为 8–64 位' })
    .max(MAX_PASSWORD_LENGTH, { message: '密码长度需为 8–64 位' }),
}).transform(({ currency, institutionPreset, ...family }) => ({
  ...family,
  currency: currency ?? DEFAULT_CURRENCY,
  // Only legacy clients that omitted both fields expect the original three institutions.
  institutionPreset: institutionPreset ?? (currency === undefined ? 'CN' : 'none'),
} as const));

export const loginInputSchema = zod.object({
  email: zod.string().trim().toLowerCase().email({ message: MESSAGES.invalidCredentials }),
  password: zod.string().min(1, { message: MESSAGES.invalidCredentials }),
});

export const inviteAcceptInputSchema = zod.object({
  token: zod.string().trim().min(16, { message: MESSAGES.inviteInvalid }),
  nickname: zod
    .string()
    .trim()
    .refine(
      (value) =>
        !hasControlChars(value) &&
        countChars(value) >= MIN_NICKNAME_LENGTH &&
        countChars(value) <= MAX_NICKNAME_LENGTH,
      { message: '昵称需为 1–12 个字' },
    ),
  email: zod.string().trim().toLowerCase().email({ message: '请输入有效的邮箱地址' }),
  password: zod
    .string()
    .min(MIN_PASSWORD_LENGTH, { message: '密码长度需为 8–64 位' })
    .max(MAX_PASSWORD_LENGTH, { message: '密码长度需为 8–64 位' }),
});

export const institutionNameSchema = zod
  .string()
  .trim()
  .refine(
    (value) =>
      !hasControlChars(value) &&
      countChars(value) >= MIN_INSTITUTION_NAME_LENGTH &&
      countChars(value) <= MAX_INSTITUTION_NAME_LENGTH,
    { message: `机构名称需为 1–${MAX_INSTITUTION_NAME_LENGTH} 个字` },
  );

export const transactionTypeSchema = zod.enum(TRANSACTION_TYPES as [TransactionType, ...TransactionType[]]);
export const holdingTypeSchema = zod.enum(HOLDING_TYPES);

export { MIN_HOLDING_NAME_LENGTH };
