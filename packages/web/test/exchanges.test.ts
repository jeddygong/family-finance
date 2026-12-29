import { expect, it } from 'vitest';
import { exchangeName, exchangeOptions } from '../src/views/holdings/exchanges';

it('distinguishes mainland fund codes from Shanghai and Shenzhen listings', () => {
  const mainland = (type: 'fund' | 'etf' | 'stock') =>
    exchangeOptions(type, 'CNY', '').filter(item => item.currency === 'CNY').map(item => item.value);
  expect(mainland('fund')).toEqual(['CN']);
  expect(mainland('stock')).toEqual(['SH', 'SZ']);
  expect(mainland('etf')).toEqual(['SH', 'SZ']);
});

it('prioritizes the household currency and searches either language or MIC', () => {
  expect(exchangeOptions('stock', 'HKD', '')[0]?.value).toBe('HK');
  expect(exchangeOptions('etf', 'USD', '')[0]?.value).toBe('NASDAQ');
  expect(exchangeOptions('stock', 'USD', ' 上海 ')[0]?.value).toBe('SH');
  expect(exchangeOptions('stock', 'CNY', 'new york')[0]?.value).toBe('NYSE');
  expect(exchangeOptions('stock', 'JPY', 'xnas')[0]?.value).toBe('NASDAQ');
  expect(exchangeOptions('stock', 'AUD', 'us')[0]?.value).toBe('US');
  expect(exchangeOptions('stock', 'JPY', 'HKEX')[0]?.value).toBe('HK');
  expect(exchangeOptions('stock', 'EUR', '港交所')[0]?.value).toBe('HK');
});

it('labels known aliases without guessing the identity of custom codes', () => {
  expect(exchangeName('XSHG', 'zh-CN', 'stock')).toBe('上海证券交易所');
  expect(exchangeName('sh', 'en', 'etf')).toBe('Shanghai');
  expect(exchangeName('Nyse Arca', 'en', 'stock')).toBe('NYSE Arca');
  expect(exchangeName('CN', 'zh-CN', 'stock')).toBe('中国大陆');
  expect(exchangeName('CN', 'zh-CN', 'fund')).toBe('中国场外基金');
  expect(exchangeName('My-Market', 'en', 'etf')).toBeUndefined();
  expect(exchangeName('', 'zh-CN', 'fund')).toBeUndefined();
  expect(exchangeOptions('fund', 'CNY', 'My-Market')).toEqual([]);
});
