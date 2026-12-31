import {
  countChars, isChinaWealthRegCode, isChinaWealthShareCode, isIsoDate, MAX_HOLDING_NAME_LENGTH,
  type ChinaWealthPreview,
} from '@family-finance/shared';
import { z } from 'zod';
import { check, quote, type ProviderInput, type QuoteObservation } from '../provider';
import { queryChinaWealth } from './chinawealth-client';

const name = z.string().trim().min(1).refine(value =>
  countChars(value) <= MAX_HOLDING_NAME_LENGTH && !/[\u0000-\u001f<>]/.test(value));
const detail = z.object({
  prodBasicInfoVo: z.object({ prodRegCode: z.string(), prodName: name, collCcy: z.string() }),
  productTypeNetValueVo: z.object({
    subShareList: z.array(z.object({ subShareCode: z.string(), prodRegCode: z.string().nullish() })),
  }),
});
const history = z.object({
  list: z.array(z.object({
    prodRegCode: z.string(), subShareCode: z.string(), currency: z.string(),
    netValueDate: z.string(), shareNetVal: z.string().nullish(), prodName: name.nullish(),
  })),
});

function registration(input: ProviderInput) {
  check(input.provider === 'chinawealth', 'unavailable');
  check(input.request.currency === 'CNY' || input.request.currency === 'USD', 'currency');
  check(isChinaWealthRegCode(input.request.symbol), 'invalid_symbol');
  return input.request.symbol;
}

// The default share class in a product detail can differ from the user's.
// Only use detail for discovery, never as a quote for a selected share.
export async function previewChinaWealth(input: ProviderInput): Promise<ChinaWealthPreview> {
  const prodRegCode = registration(input);
  const result = detail.safeParse(await queryChinaWealth(input, { prodRegCode }));
  check(result.success);
  const { prodBasicInfoVo: product, productTypeNetValueVo: nav } = result.data;
  check(product.prodRegCode === prodRegCode, 'invalid_symbol');
  check(product.collCcy === input.request.currency, 'currency');
  const codes = new Set<string>();
  for (const entry of nav.subShareList) {
    check(!entry.prodRegCode || entry.prodRegCode === prodRegCode, 'invalid_symbol');
    check(isChinaWealthShareCode(entry.subShareCode), 'invalid_symbol');
    codes.add(entry.subShareCode);
  }
  check(codes.size, 'no_data');
  return { ok: true, prodRegCode, name: product.prodName, subShareCodes: [...codes] };
}

export async function chinaWealth(input: ProviderInput, limit: number): Promise<QuoteObservation[]> {
  const prodRegCode = registration(input);
  const subShareCode = input.request.exchange;
  check(isChinaWealthShareCode(subShareCode), 'invalid_symbol');
  const result = history.safeParse(await queryChinaWealth(input, { prodRegCode, subShareCode }, limit));
  check(result.success);
  return result.data.list.map(row => {
    check(row.prodRegCode === prodRegCode && row.subShareCode === subShareCode, 'invalid_symbol');
    check(row.currency === input.request.currency, 'currency');
    check(isIsoDate(row.netValueDate));
    // Accumulated NAV, purchase price, seven-day yield and AUM are not unit NAVs.
    const value = row.shareNetVal?.trim();
    if (!value) return { date: row.netValueDate, kind: 'missing' };
    const nav = quote(input, row.netValueDate, value, 'nav');
    return row.prodName ? { ...nav, fundName: row.prodName } : nav;
  });
}
