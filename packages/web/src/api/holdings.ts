import type {
  BankMapping,
  BankMappingFile,
  BankProductSnapshot,
  BankProvider,
  CurrencyCode,
  DailyGainInput,
  HoldingComputedSummary,
  HoldingFundingDraft,
  HoldingReturnPoint,
  HoldingEventType,
  HoldingMarketStatus,
  HoldingType,
  InstitutionRecord,
  MarketProviderId,
  MemberStatus,
} from '@family-finance/shared';
import { apiRequest } from './client';

export type { BankMapping } from '@family-finance/shared';
const mappingPath = '/api/holdings/bank-mappings';

export function fetchBankMappings(institutionId: string, salesCode: string): Promise<{ items: BankMapping[] }> {
  return apiRequest(mappingPath + '/lookup', { method: 'POST', body: { institutionId, salesCode } });
}

export function listBankMappings(): Promise<{ items: BankMapping[] }> {
  return apiRequest(mappingPath);
}

export function importBankMappings(file: BankMappingFile): Promise<{ added: number; skipped: number }> {
  return apiRequest(mappingPath + '/import', { method: 'POST', body: file });
}

export function deleteBankMapping(id: string): Promise<{ ok: boolean }> {
  return apiRequest(mappingPath + '/' + encodeURIComponent(id), { method: 'DELETE' });
}

export interface InstitutionItem extends InstitutionRecord {
  inUse: boolean;
}

export interface EnrichedHolding {
  salesCode?: string;
  bankProvider?: BankProvider | null;
  bankProduct?: BankProductSnapshot | null;
  defaultAccountId?: string | null;
  defaultAccountName?: string | null;
  defaultAccountArchived?: boolean;
  market?: HoldingMarketStatus;
  symbol: string;
  exchange: string;
  chinaWealthRegCode?: string;
  id: string;
  name: string;
  institutionId: string;
  institutionName: string;
  type: HoldingType;
  currency: CurrencyCode;
  ownerUserId: string;
  ownerNickname: string;
  ownerStatus: MemberStatus;
  firstBoughtOn: string;
  maturityOn: string | null;
  note: string;
  createdBy: string;
  updatedBy: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
  summary: HoldingComputedSummary;
}

export interface EnrichedHoldingEvent {
  usdAmountCents?: number | null;
  usdFeeCents?: number | null;
  usdCnyRate?: string | null;
  accountId?: string | null;
  accountName?: string | null;
  accountArchived?: boolean;
  feeCents?: number;
  reinvest?: boolean;
  provider?: MarketProviderId | null;
  previousQuoteDate?: string | null;
  quantity: string | null;
  unitPrice: string | null;
  deletedAt?: string | null;
  id: string;
  holdingId: string;
  type: HoldingEventType;
  amountCents: number;
  occurredOn: string;
  seq: number;
  createdBy: string;
  createdByNickname: string;
  createdByStatus: MemberStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
}

export interface HoldingInstitutionGroup {
  institutionId: string;
  institutionName: string;
  subtotalMarketCents: number;
  subtotalGainCents: number;
  items: EnrichedHolding[];
}

export interface HoldingsOverviewResponse {
  today: string;
  totals: {
    totalMarketCents: number;
    totalGainCents: number;
  };
  attention: {
    maturingOrOverdue: EnrichedHolding[];
    staleValuation: EnrichedHolding[];
  };
  groups: HoldingInstitutionGroup[];
  settled: EnrichedHolding[];
}

export interface HoldingDetailResponse {
  today: string;
  holding: EnrichedHolding;
  summary: HoldingComputedSummary;
  events: EnrichedHoldingEvent[];
}

export function fetchInstitutions(): Promise<{ items: InstitutionItem[] }> {
  return apiRequest('/api/institutions');
}

export function createInstitution(payload: {
  name: string;
}): Promise<{ institution: InstitutionItem }> {
  return apiRequest('/api/institutions', {
    method: 'POST',
    body: payload,
    suppressUnauthorizedHandler: true,
  });
}

export function updateInstitution(
  id: string,
  payload: { name: string },
): Promise<{ institution: InstitutionItem }> {
  return apiRequest(`/api/institutions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
    suppressUnauthorizedHandler: true,
  });
}

export function deleteInstitution(id: string): Promise<{ ok: boolean }> {
  return apiRequest(`/api/institutions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

function memberQuery(memberId?: string) {
  return memberId ? '?memberId=' + encodeURIComponent(memberId) : '';
}

export function fetchHoldingsOverview(memberId?: string): Promise<HoldingsOverviewResponse> {
  return apiRequest('/api/holdings' + memberQuery(memberId));
}

export function fetchUsdCnyRate(): Promise<{ rate: string; date: string; source: 'ECB' }> {
  return apiRequest('/api/holdings/usd-cny-rate');
}

export function fetchFxRate(
  from: CurrencyCode,
): Promise<{ from: CurrencyCode; to: CurrencyCode; rate: string; date: string; source: 'ECB' }> {
  return apiRequest('/api/holdings/fx-rate?from=' + encodeURIComponent(from));
}

export function fetchHoldingPerformance(memberId?: string): Promise<{
  today: string;
  items: Array<{ holdingId: string; points: HoldingReturnPoint[] }>;
}> {
  return apiRequest('/api/holdings/performance' + memberQuery(memberId));
}

export function batchValuateHoldings(payload: {
  occurredOn: string;
  items: Array<{ holdingId: string; version: number; amount?: string; unitPrice?: string; usdCnyRate?: string }>;
}): Promise<{ updatedCount: number }> {
  return apiRequest('/api/holdings/valuations', {
    method: 'POST',
    body: payload,
    suppressUnauthorizedHandler: true,
  });
}

export function setDailyGain(id: string, input: DailyGainInput & { today: string; version: number }) {
  return apiRequest<{ summary: HoldingComputedSummary }>(`/api/holdings/${encodeURIComponent(id)}/daily-gain`, {
    method: 'PUT', body: input, suppressUnauthorizedHandler: true,
  });
}

export function fetchHoldingDetail(id: string): Promise<HoldingDetailResponse> {
  return apiRequest(`/api/holdings/${encodeURIComponent(id)}`);
}

export function createHolding(payload: HoldingFundingDraft & {
  salesCode?: string;
  bankProvider?: BankProvider | null;
  bankPreviewId?: string;
  rememberBankMapping?: boolean;
  currency?: CurrencyCode;
  initialAmountCurrency?: CurrencyCode;
  valuationUsdCnyRate?: string;
  defaultAccountId?: string | null;
  id?: string;
  symbol?: string;
  exchange?: string;
  chinaWealthRegCode?: string;
  initialQuantity?: string;
  initialUnitPrice?: string;
  initialValuationOn?: string;
  name: string;
  institutionId: string;
  type: HoldingType;
  ownerUserId: string;
  initialAmount: string;
  firstBoughtOn: string;
  maturityOn?: string;
  initialValuation?: string;
  note?: string;
}): Promise<{
  holding: EnrichedHolding;
  summary: HoldingComputedSummary;
  events: EnrichedHoldingEvent[];
}> {
  return apiRequest('/api/holdings', {
    method: 'POST',
    body: payload,
    suppressUnauthorizedHandler: true,
  });
}

export function updateHolding(
  id: string,
  payload: {
    salesCode?: string;
    bankProvider?: BankProvider | null;
    bankPreviewId?: string;
    rememberBankMapping?: boolean;
    version: number;
    defaultAccountId?: string | null;
    name?: string;
    symbol?: string;
    exchange?: string;
    chinaWealthRegCode?: string;
    institutionId?: string;
    type?: HoldingType;
    currency?: CurrencyCode;
    ownerUserId?: string;
    firstBoughtOn?: string;
    initialQuantity?: string | null;
    maturityOn?: string | null;
    note?: string;
    eventEdits?: Array<{
      id: string;
      occurredOn?: string;
      quantity?: string | null;
    }>;
  },
): Promise<{ holding: EnrichedHolding; summary: HoldingComputedSummary }> {
  return apiRequest(`/api/holdings/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: payload,
    suppressUnauthorizedHandler: true,
  });
}

export function deleteHolding(
  id: string,
): Promise<{ ok: boolean; id: string; deletedAt: string }> {
  return apiRequest(`/api/holdings/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function restoreHolding(id: string): Promise<{
  holding: EnrichedHolding;
  summary: HoldingComputedSummary;
  events: EnrichedHoldingEvent[];
}> {
  return apiRequest(`/api/holdings/${encodeURIComponent(id)}/restore`, {
    method: 'POST',
  });
}

export function createHoldingEvent(
  holdingId: string,
  payload: HoldingFundingDraft & {
    id?: string;
    type: Exclude<HoldingEventType, 'buy_initial'>;
    occurredOn: string;
    amount?: string;
    quantity?: string;
    unitPrice?: string;
  },
): Promise<{
  event: EnrichedHoldingEvent;
  summary: HoldingComputedSummary;
  hint: string;
}> {
  return apiRequest(`/api/holdings/${encodeURIComponent(holdingId)}/events`, {
    method: 'POST',
    body: payload,
    suppressUnauthorizedHandler: true,
  });
}

export function updateHoldingEvent(
  holdingId: string,
  eventId: string,
  payload: HoldingFundingDraft & {
    version: number;
    occurredOn?: string;
    amount?: string;
    quantity?: string | null;
    unitPrice?: string | null;
  },
): Promise<{
  event: EnrichedHoldingEvent;
  summary: HoldingComputedSummary;
  hint: string;
}> {
  return apiRequest(
    `/api/holdings/${encodeURIComponent(holdingId)}/events/${encodeURIComponent(eventId)}`,
    {
      method: 'PATCH',
      body: payload,
      suppressUnauthorizedHandler: true,
    },
  );
}

export function deleteHoldingEvent(
  holdingId: string,
  eventId: string,
): Promise<{
  ok: boolean;
  id: string;
  deletedAt: string;
  summary: HoldingComputedSummary;
}> {
  return apiRequest(
    `/api/holdings/${encodeURIComponent(holdingId)}/events/${encodeURIComponent(eventId)}`,
    {
      method: 'DELETE',
    },
  );
}

export function restoreHoldingEvent(
  holdingId: string,
  eventId: string,
): Promise<{
  event: EnrichedHoldingEvent;
  summary: HoldingComputedSummary;
}> {
  return apiRequest(
    `/api/holdings/${encodeURIComponent(holdingId)}/events/${encodeURIComponent(eventId)}/restore`,
    {
      method: 'POST',
    },
  );
}
