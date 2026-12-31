import type { BankPreview } from '@family-finance/shared';
import type { ProviderInput } from '../../provider';

export interface BankLookupOptions {
  /** Reports and issuer lookups are only needed when choosing a product. */
  details: boolean;
  /** Only the development CLI requests paginated history. */
  history?: boolean;
}

export interface BankAdapter {
  lookup(input: ProviderInput, options: BankLookupOptions): Promise<BankProviderData>;
}

type ReportedValue = string | number | null;
export type BankHistoryRecord = { date: string; currency: 'CNY' | 'USD' } & (
  | { kind: 'nav'; unitNav?: ReportedValue; accumulatedNav?: ReportedValue;
      purchasePrice?: ReportedValue; redeemPrice?: ReportedValue }
  | { kind: 'cash_management'; perMyriadIncome?: ReportedValue; sevenDayAnnualizedYield?: ReportedValue }
);

export type BankProviderData = Pick<Extract<BankPreview, { ok: true }>,
  'name' | 'currency' | 'prodRegCode' | 'issuer' | 'risk' | 'style' | 'subShareCodes' | 'subShareCode'> & {
  navs: Array<{ date: string; unitPrice: string }>;
  history?: BankHistoryRecord[];
};
