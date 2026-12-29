import type {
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

export function syncMarket(holdingId?: string): Promise<MarketSyncResult> {
  return apiRequest('/api/market/sync', {
    method: 'POST',
    body: holdingId === undefined ? {} : { holdingId },
  });
}
