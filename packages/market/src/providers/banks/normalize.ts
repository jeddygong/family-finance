import {
  countChars, decimalUnits, isChinaWealthRegCode, isChinaWealthShareCode, isIsoDate,
  MAX_HOLDING_NAME_LENGTH,
} from '@family-finance/shared';
import { check, ProviderError } from '../../provider';
import type { BankProviderData } from './types';

export function bankCurrency(raw: string): BankProviderData['currency'] {
  switch (raw.trim().toUpperCase()) {
    case '人民币':
    case '人民币元':
    case '元':
    case 'CNY': return 'CNY';
    case '美元':
    case 'USD': return 'USD';
    default: throw new ProviderError('currency');
  }
}

function safeLabel(value: string, max: number) {
  return !!value.trim() && countChars(value) <= max && !/[\u0000-\u001f<>]/.test(value);
}

export function isBankProductName(value: string) {
  return safeLabel(value, MAX_HOLDING_NAME_LENGTH);
}

function optionalLabel(value?: string) {
  return value && safeLabel(value, 160) ? value.trim() : undefined;
}

// Keep the bank's decimal precision. A dated omission is distinct from any
// price, even when another page contains a price for the same day.
function normalizeNavs(rows: BankProviderData['navs'], asOf: string) {
  const prices = new Map<string, string>();
  for (const { date, unitPrice } of rows) {
    check(isIsoDate(date));
    if (date > asOf) continue;
    const price = unitPrice.trim();
    const units = price ? decimalUnits(price) : null;
    check(!price || (units !== null && units > 0n));
    const prior = prices.get(date);
    if (prior !== undefined) {
      check(decimalUnits(prior) === units);
      if (prior.length >= price.length) continue;
    }
    prices.set(date, price);
  }
  return Array.from(prices, ([date, unitPrice]) => ({ date, unitPrice }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function normalizeBankProduct(product: BankProviderData, asOf: string): BankProviderData {
  check(isBankProductName(product.name));
  const currency = bankCurrency(product.currency);
  const registration = product.prodRegCode?.trim().toUpperCase();
  const shares = [...new Set(product.subShareCodes)];
  check(shares.length <= 500 && shares.every(isChinaWealthShareCode));
  if (product.subShareCode) check(shares.includes(product.subShareCode));

  // A malformed optional label must not discard an independently verified NAV.
  // Only the shared registry format is suitable for a ChinaWealth lookup.
  return {
    name: product.name.trim(), currency,
    prodRegCode: registration && isChinaWealthRegCode(registration) ? registration : undefined,
    issuer: optionalLabel(product.issuer), risk: optionalLabel(product.risk), style: optionalLabel(product.style),
    subShareCodes: shares, subShareCode: product.subShareCode,
    navs: normalizeNavs(product.navs, asOf),
    history: product.history?.filter(row => {
      check(isIsoDate(row.date));
      check(row.currency === currency, 'currency');
      return row.date <= asOf;
    }).sort((a, b) => b.date.localeCompare(a.date)),
  };
}
