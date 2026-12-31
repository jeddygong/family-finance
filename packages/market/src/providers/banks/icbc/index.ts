import { check } from '../../../provider';
import { bankCurrency, isBankProductName } from '../normalize';
import type { BankAdapter, BankHistoryRecord } from '../types';
import { IcbcClient } from './client';
import { fetchReport, optionalMetadata } from './report';
import { navPage, organizations, products, type IcbcProduct, type IcbcRow } from './schemas';

async function findProduct(api: IcbcClient, symbol: string) {
  const data = await api.post('general/productList', {
    saleTarget: '0', prodIdOrName: symbol, zoneNo: '0000', pageIndex: 1, pageSize: 20, enroFrid: '',
  });
  const hits = products.parse(data).list.filter(item => item.prodId === symbol);
  check(hits.length === 1, hits.length ? 'invalid_symbol' : 'no_data');
  return hits[0]!;
}

async function issuerName(api: IcbcClient, id: string) {
  const data = await api.post('consignment/getRegisterOrgInfoList', {});
  return organizations.parse(data).find(item => item.enroFrid === id)?.enroFrsn;
}

function verifyRow(row: IcbcRow, product: IcbcProduct, fallback: boolean) {
  // A secondary feed may contain a different instrument. Require an
  // explicit match before trusting rows returned by that endpoint.
  if (fallback) check(row.prodId || row.prodName, 'invalid_symbol');
  if (row.prodId != null) check(row.prodId === product.prodId, 'invalid_symbol');
  if (row.prodName != null) {
    check(row.prodName.replace(/\s/g, '') === product.prodName.replace(/\s/g, ''), 'invalid_symbol');
  }
}

async function fetchRows(api: IcbcClient, product: IcbcProduct, consignment: boolean, history: boolean) {
  const pageSize = history ? 500 : 30;
  const endpoints = ['consignment/getNetValueList', 'general/getNetValue'] as const;
  const paths = consignment ? endpoints : [...endpoints].reverse();
  for (const [index, path] of paths.entries()) {
    const rows: IcbcRow[] = [];
    let pages = 1;
    for (let pageIndex = 1; pageIndex <= pages; pageIndex++) {
      const data = await api.post(path, { prodId: product.prodId, pageIndex, pageSize });
      const page = navPage.parse(data);
      check(page.list.length <= pageSize && (pageIndex === 1 || page.list.length > 0));
      // A malformed response must not trigger a fallback to a different feed.
      if (!page.list.length) break;
      for (const row of page.list) verifyRow(row, product, index > 0);
      rows.push(...page.list);
      if (pageIndex === 1 && history) {
        pages = page.pages ?? 1;
        check(Number.isSafeInteger(pages) && pages >= 1 && pages <= 32);
      }
    }
    if (rows.length) return rows;
  }
  return [];
}

function historyRecord(row: IcbcRow, currency: 'USD' | 'CNY'): BankHistoryRecord {
  const date = row.workDate;
  return row.tableType === '0'
    ? { kind: 'cash_management', date, currency, perMyriadIncome: row.value, sevenDayAnnualizedYield: row.totValue }
    : { kind: 'nav', date, currency, unitNav: row.value, accumulatedNav: row.totValue,
      purchasePrice: row.salePrice, redeemPrice: row.buyPrice };
}

export const icbcProvider: BankAdapter = {
  async lookup(input, { details, history = false }) {
    const stop = new AbortController();
    const signal = AbortSignal.any([
      stop.signal, AbortSignal.timeout(history ? 60_000 : 16_000), ...(input.signal ? [input.signal] : []),
    ]);
    const api = new IcbcClient(input.fetcher, signal);
    const { symbol } = input.request;
    try {
      const product = await findProduct(api, symbol);
      const consignment = product.saleTarget === '7' || (product.enroFrid === 'GY' &&
        ['1000000229', '1000000230', '1000000231'].includes(product.prodTemplateCode ?? ''));
      const [rows, meta, issuer] = await Promise.all([
        fetchRows(api, product, consignment, history),
        details ? fetchReport(api, symbol, consignment).catch(optionalMetadata) : undefined,
        details && product.enroFrid ? issuerName(api, product.enroFrid).catch(optionalMetadata) : undefined,
      ]);
      signal.throwIfAborted();

      // Product names can refer to underlying assets in another currency.
      // Only previously linked holdings may supply an otherwise missing denomination.
      const currencies = [product.currency, meta?.currency, ...rows.map(row => row.currency)]
        .filter((code): code is string => !!code).map(bankCurrency);
      if (!details) currencies.push(bankCurrency(input.request.currency));
      const currency = currencies[0];
      check(currency && currencies.every(c => c === currency), 'currency');

      const subShareCodes = meta?.subShareCodes ?? [];
      return {
        name: meta?.registeredName && isBankProductName(meta.registeredName) ? meta.registeredName : product.prodName,
        currency,
        prodRegCode: meta?.regCode,
        issuer: meta?.issuer || issuer || (product.enroFrid === 'GY' ? '工银理财有限责任公司' : undefined),
        risk: meta?.risk, style: meta?.style,
        subShareCodes, subShareCode: subShareCodes.includes(symbol) ? symbol : undefined,
        // Per-10,000 income and annualized yields cannot serve as unit NAVs.
        navs: rows.map(row => ({
          date: row.workDate, unitPrice: row.tableType === '0' ? '' : String(row.value ?? '').trim(),
        })),
        ...(history && { history: rows.map(row => historyRecord(row, currency)) }),
      };
    } finally {
      stop.abort();
    }
  },
};
