import { isIsoDate } from '@family-finance/shared';
import { check } from '../../../provider';
import { bankCurrency, isBankProductName } from '../normalize';
import type { BankAdapter } from '../types';
import { createCmbClient } from './client';
import { readProduct, values } from './schemas';

export const cmbProvider: BankAdapter = {
  async lookup(input, options) {
    const { symbol } = input.request;
    const client = createCmbClient(input);
    try {
      const product = readProduct(await client.product(), symbol);
      const currency = bankCurrency(product.currency);
      if (!options.details) check(currency === input.request.currency, 'currency');
      const name = product.prdName || product.prdBrief;
      check(name && isBankProductName(name));

      const { data } = values.parse(await client.values(product));
      const navs = data.map(row => {
        if (row.currency) check(bankCurrency(row.currency) === currency, 'currency');
        // A distributor can return the issuer's internal fund identifier.
        // Reject conflicting IDs even if a different field matches the sale.
        const codes = [row.zripInn, row.prdCode, row.zripNbr].filter(Boolean);
        check(codes.length && codes.every(code => code === symbol || code === product.funCod), 'invalid_symbol');
        check(!row.zsaaCod || row.zsaaCod === product.saaCod, 'invalid_symbol');
        // An internal fund identifier alone may be shared by several classes.
        if (!codes.includes(symbol)) check(row.zsaaCod && row.zsaaCod === product.saaCod, 'invalid_symbol');
        const raw = row.znavDat || row.navDate || row.valueDate;
        check(raw);
        const day = raw.split(/[ T]/, 1)[0]!;
        const date = day.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
        check(isIsoDate(date));
        // Only unit NAV fields qualify. Preserve missing disclosure dates so
        // that returns are never calculated across an explicit gap.
        const value = [row.znavVal, row.unitNetValue, row.unitValue].find(v => v != null && v !== '');
        return { date, unitPrice: String(value ?? '') };
      });
      return {
        name, currency, prodRegCode: product.regCode || undefined, issuer: product.comNam || undefined,
        risk: product.risk || undefined, style: product.style || undefined, subShareCodes: [], navs,
      };
    } finally {
      client.close();
    }
  },
};
