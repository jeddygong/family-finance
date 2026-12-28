import type { HOLDING_TYPES } from './constants';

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

export interface HoldingDraft {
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

export interface HoldingEventDraft {
  type: Exclude<HoldingEventType, 'buy_initial'>;
  occurredOn: string;
  amount: string;
}

export interface HoldingComputedSummary {
  status: HoldingStatus;
  currentMarketCents: number;
  totalBoughtCents: number;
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
