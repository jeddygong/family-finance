import {
  daysBetween, isBankSalesCode, isIsoDate, MAX_QUOTE_GAP_DAYS,
  type BankPreview, type BankProvider,
} from '@family-finance/shared';
import { ZodError } from 'zod';
import { check, ProviderError, quote, type ProviderInput, type QuoteObservation } from '../../provider';
import { cmbProvider } from './cmb/index';
import { icbcProvider } from './icbc/index';
import { normalizeBankProduct } from './normalize';
import type { BankAdapter, BankLookupOptions } from './types';

const adapters = {
  cmb: cmbProvider,
  icbc: icbcProvider,
} satisfies Record<BankProvider, BankAdapter>;

function isBank(value: string): value is BankProvider {
  return Object.hasOwn(adapters, value);
}

async function lookup(input: ProviderInput, options: BankLookupOptions) {
  const { exchange, symbol, date } = input.request;
  check(input.provider === 'banks' && isBank(exchange) && isBankSalesCode(symbol) && isIsoDate(date), 'invalid_symbol');
  check(!input.signal?.aborted, 'unavailable');
  try {
    const raw = await adapters[exchange].lookup(input, options);
    return { bank: exchange, product: normalizeBankProduct(raw, date) };
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError(error instanceof SyntaxError || error instanceof ZodError ? 'invalid_data' : 'unavailable');
  }
}

export async function banks(input: ProviderInput): Promise<QuoteObservation[]> {
  const { product } = await lookup(input, { details: false });
  check(product.currency === input.request.currency, 'currency');
  return product.navs.map(({ date, unitPrice }) => unitPrice
    ? { ...quote(input, date, unitPrice, 'nav'), fundName: product.name }
    : { date, kind: 'missing' });
}

// The CLI and the holding form use the same dated, validated observations.
// A preview discovers the product currency before a holding has been linked.
export async function bankDetails(input: ProviderInput, history = false) {
  const { bank, product } = await lookup(input, { details: true, history });
  const { navs, history: records, ...metadata } = product;
  const latest = navs.findLast(row => row.unitPrice);
  const preview: Extract<BankPreview, { ok: true }> = {
    ok: true, bank, salesCode: input.request.symbol, ...metadata,
    ...(latest && daysBetween(latest.date, input.request.date) <= MAX_QUOTE_GAP_DAYS && latest),
  };
  return { preview, history: records };
}

export async function previewBankProduct(input: ProviderInput) {
  return (await bankDetails(input)).preview;
}
