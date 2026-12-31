import type { BankProvider } from './market-data';
import type { CurrencyCode, HOLDING_TYPES } from './constants';

export type TransactionType = 'expense' | 'income';
export type MemberRole = 'admin' | 'member';
export type MemberStatus = 'active' | 'removed';
export type HoldingType = (typeof HOLDING_TYPES)[number];
export type HoldingStatus = 'active' | 'settled';
export type HoldingEventType =
  | 'buy_initial'
  | 'buy_more'
  | 'redeem_part'
  | 'redeem_all'
  | 'dividend'
  | 'valuation';

export interface PresetCategoryDefinition {
  slug: string;
  type: TransactionType;
  name: string;
  sort: number;
}

export interface PresetInstitutionDefinition {
  slug: string;
  name: string;
  sort: number;
}

export interface CategoryRecord {
  id: string;
  familyId?: string;
  type: TransactionType;
  name: string;
  isPreset: boolean;
  disabled: boolean;
  sort: number;
}

export interface TransactionRecord {
  id: string;
  accountId?: string | null;
  familyId?: string;
  type: TransactionType;
  amountCents: number;
  categoryId: string;
  occurredOn: string;
  occurredAt: string;
  note: string;
  createdBy?: string;
  updatedBy?: string;
  version?: number;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TransactionDraft {
  accountId?: string | null;
  type: TransactionType;
  amount: string;
  categoryId: string;
  date: string;
  note: string;
}

export interface FieldError {
  field: string;
  message: string;
}

export interface TotalsSummary {
  income: number;
  expense: number;
  balance: number;
}

export interface ExpenseBreakdownRow {
  id: string;
  name: string;
  cents: number;
  percent: number;
}

export interface ExpenseBreakdown {
  total: number;
  rows: ExpenseBreakdownRow[];
}

export interface InstitutionRecord {
  id: string;
  familyId?: string;
  name: string;
  isPreset: boolean;
  sort: number;
}

export interface HoldingRecord {
  salesCode?: string;
  bankProvider?: BankProvider | null;
  /** Explicit ChinaWealth link, independent of legacy bank reference codes. */
  chinaWealthRegCode?: string;
  /** Suggested settlement account. Only events with accountId move cash. */
  defaultAccountId?: string | null;
  /** Holding quote currency. Defaults to household currency (or USD for usd_wealth). */
  currency?: CurrencyCode;
  symbol?: string;
  exchange?: string;
  id: string;
  familyId?: string;
  name: string;
  institutionId: string;
  type: HoldingType;
  ownerUserId: string;
  firstBoughtOn: string;
  maturityOn: string | null;
  note: string;
  createdBy: string;
  updatedBy: string;
  version: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HoldingEventRecord {
  /** Original foreign-currency values. amountCents and feeCents always use the household currency. */
  usdAmountCents?: number | null;
  usdFeeCents?: number | null;
  usdCnyRate?: string | null;
  accountId?: string | null;
  feeCents?: number;
  reinvest?: boolean;
  provider?: import('./market-data').MarketProviderId | null;
  /** Previous trading or disclosure date confirmed by the same quote provider. */
  previousQuoteDate?: string | null;
  quantity?: string | null;
  unitPrice?: string | null;
  id: string;
  holdingId: string;
  type: HoldingEventType;
  amountCents: number;
  occurredOn: string;
  seq: number;
  createdBy: string;
  version: number;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface HoldingFundingDraft {
  /** For foreign-currency entries, rate converts holding currency into household currency. */
  usdCnyRate?: string;
  accountId?: string | null;
  funding?: 'account' | 'historical';
  fee?: string;
  reinvest?: boolean;
}

export interface HoldingDraft extends HoldingFundingDraft {
  salesCode?: string;
  bankProvider?: BankProvider | null;
  chinaWealthRegCode?: string;
  currency?: CurrencyCode;
  /** Currency used to enter initialAmount and fee; defaults to holding currency. */
  initialAmountCurrency?: CurrencyCode;
  valuationUsdCnyRate?: string;
  defaultAccountId?: string | null;
  symbol?: string;
  exchange?: string;
  initialQuantity?: string;
  initialUnitPrice?: string;
  initialValuationOn?: string;
  name: string;
  institutionId: string;
  type: HoldingType;
  ownerUserId: string;
  initialAmount: string;
  firstBoughtOn: string;
  maturityOn: string;
  initialValuation: string;
  note: string;
}

export interface HoldingEventDraft extends HoldingFundingDraft {
  quantity?: string | null;
  unitPrice?: string | null;
  type: Exclude<HoldingEventType, 'buy_initial'>;
  occurredOn: string;
  amount: string;
}

export interface HoldingComputedSummary {
  usdMarketCents?: number;
  lastUsdCnyRate?: string;
  quantity: string | null;
  lastUnitPrice: string | null;
  /** Gross distributions, including reinvested dividends. */
  totalDividendCents: number;
  totalFeeCents: number;
  dailyGainCents: number | null;
  dailyReturnPct: number | null;
  /** Most recent measured change, even when today's gain is unknown. */
  latestGain?: HoldingReturnPoint | null;
  cumulativeReturnPct: number | null;
  status: HoldingStatus;
  /** At least one additional purchase remains in the event history. */
  hasBuyMore: boolean;
  currentMarketCents: number;
  /** External capital invested, including purchase fees. */
  totalBoughtCents: number;
  /** Redemption proceeds received after fees. */
  totalRedeemedCents: number;
  cumulativeGainCents: number;
  lastValuationOn: string | null;
  lastValueUpdatedOn: string;
  settledOn: string | null;
  isMaturingSoonOrOverdue: boolean;
  daysUntilMaturity: number | null;
  isValuationStale: boolean;
  daysSinceValuationUpdate: number;
}

/** One end-of-day snapshot per date with events. Returns are percentages, not ratios. */
export interface HoldingReturnPoint {
  date: string;
  fromDate: string | null;
  kind: 'initial' | 'pending' | 'daily' | 'interval';
  /** Present only for confirmed daily changes spanning multiple calendar days. */
  basis?: 'trading' | 'disclosure';
  gainCents: number | null;
  returnPct: number | null;
  baseCents: number;
  cumulativeGainCents: number;
  marketCents: number;
  quantity: string | null;
  settled: boolean;
}

export interface PortfolioReturnPoint {
  date: string;
  dailyGainCents: number | null;
  dailyReturnPct: number | null;
  cumulativeGainCents: number;
  dailyCount: number;
  expectedCount: number;
  intervalCount: number;
}
