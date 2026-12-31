import type {
  ChinaWealthPreview,
  FundPreview,
  MarketCapabilities,
  MarketSettings,
  MarketSettingsInput,
  MarketSyncResult,
  MarketTestInput,
  MarketTestResult,
} from '@family-finance/shared';
import { apiRequest } from './client';

export function fetchMarketCapabilities(): Promise<MarketCapabilities> {
  return apiRequest('/api/market/capabilities');
}

export function fetchMarketSettings(): Promise<MarketSettings> {
  return apiRequest('/api/market/settings');
}

export function saveMarketSettings(input: MarketSettingsInput): Promise<MarketSettings> {
  return apiRequest('/api/market/settings', { method: 'PUT', body: input });
}

export function testMarketProvider(input: MarketTestInput): Promise<MarketTestResult> {
  return apiRequest('/api/market/test', { method: 'POST', body: input });
}

export function previewFund(symbol: string, exchange: string): Promise<FundPreview> {
  return apiRequest('/api/market/fund-preview', { method: 'POST', body: { symbol, exchange } });
}

export function previewChinaWealth(prodRegCode: string): Promise<ChinaWealthPreview> {
  return apiRequest('/api/market/chinawealth-preview', { method: 'POST', body: { prodRegCode } });
}

export function previewChinaWealthNav(prodRegCode: string, subShareCode: string): Promise<FundPreview> {
  return apiRequest('/api/market/chinawealth-preview', { method: 'POST', body: { prodRegCode, subShareCode } });
}

export function syncMarket(scope: { holdingId?: string; memberId?: string; failedOnly?: boolean }): Promise<MarketSyncResult> {
  return apiRequest('/api/market/sync', {
    method: 'POST',
    body: scope,
  });
}
