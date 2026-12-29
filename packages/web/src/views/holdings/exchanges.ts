import { exchangeCode, type CurrencyCode, type HoldingType } from '@family-finance/shared';
import type { Locale } from '../../i18n';

interface Exchange {
  value: string;
  currency: CurrencyCode;
  en: string;
  'zh-CN': string;
  keywords?: string[];
}

// Suggestions only. Keep provider-specific codes and existing aliases intact.
const exchanges: Exchange[] = [
  { value: 'NASDAQ', currency: 'USD', en: 'Nasdaq', 'zh-CN': '纳斯达克' },
  { value: 'NYSE', currency: 'USD', en: 'New York', 'zh-CN': '纽约证券交易所', keywords: ['纽交所'] },
  { value: 'ARCA', currency: 'USD', en: 'NYSE Arca', 'zh-CN': '纽交所 Arca' },
  { value: 'AMEX', currency: 'USD', en: 'NYSE American', 'zh-CN': '美国证券交易所' },
  { value: 'BATS', currency: 'USD', en: 'Cboe BZX', 'zh-CN': '芝加哥期权交易所 BZX' },
  { value: 'US', currency: 'USD', en: 'United States', 'zh-CN': '美国市场', keywords: ['美股'] },
  { value: 'CN', currency: 'CNY', en: 'China OTC funds', 'zh-CN': '中国场外基金', keywords: ['EASTMONEY'] },
  { value: 'SH', currency: 'CNY', en: 'Shanghai', 'zh-CN': '上海证券交易所', keywords: ['上交所', '沪市'] },
  { value: 'SZ', currency: 'CNY', en: 'Shenzhen', 'zh-CN': '深圳证券交易所', keywords: ['深交所', '深市'] },
  { value: 'HK', currency: 'HKD', en: 'Hong Kong', 'zh-CN': '香港交易所', keywords: ['港交所', '港股'] },
  { value: 'TWSE', currency: 'TWD', en: 'Taiwan', 'zh-CN': '台湾证券交易所', keywords: ['台股'] },
  { value: 'JPX', currency: 'JPY', en: 'Tokyo', 'zh-CN': '东京证券交易所' },
  { value: 'LSE', currency: 'GBP', en: 'London', 'zh-CN': '伦敦证券交易所' },
  { value: 'XETRA', currency: 'EUR', en: 'Germany Xetra', 'zh-CN': '德国 Xetra' },
  { value: 'PAR', currency: 'EUR', en: 'Euronext Paris', 'zh-CN': '巴黎泛欧交易所' },
  { value: 'TSX', currency: 'CAD', en: 'Toronto', 'zh-CN': '多伦多证券交易所' },
  { value: 'ASX', currency: 'AUD', en: 'Australia', 'zh-CN': '澳大利亚证券交易所' },
];

export function exchangeOptions(type: HoldingType, currency: CurrencyCode, search: string) {
  const query = search.trim().toUpperCase();
  const mic = exchangeCode(query);
  const rank = (item: Exchange) => {
    if (exchangeCode(item.value) === mic) return 0;
    return item.currency === currency ? 1 : 2;
  };
  return exchanges
    .filter(item => {
      if (item.currency !== 'CNY') return true;
      return type === 'fund' ? item.value === 'CN' : item.value !== 'CN';
    })
    .filter(item => !query || exchangeCode(item.value) === mic ||
      [item.value, item.en, item['zh-CN'], exchangeCode(item.value), ...(item.keywords ?? [])]
        .some(text => text.toUpperCase().includes(query)))
    .sort((a, b) => rank(a) - rank(b));
}

export function exchangeName(code: string, locale: Locale, type: HoldingType) {
  const key = exchangeCode(code.trim());
  if (key === 'CN' && type !== 'fund') return locale === 'en' ? 'Mainland China' : '中国大陆';
  return exchanges.find(item => exchangeCode(item.value) === key)?.[locale];
}
