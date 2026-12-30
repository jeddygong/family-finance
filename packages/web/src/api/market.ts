import type {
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

export function syncMarket(scope: { holdingId?: string; memberId?: string }): Promise<MarketSyncResult> {
  return apiRequest('/api/market/sync', {
    method: 'POST',
    body: scope,
  });
}
