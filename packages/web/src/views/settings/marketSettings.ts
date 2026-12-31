import type {
  GlobalProvider,
  MarketKeyProvider,
  MarketProviderId,
  MarketSettings,
  MarketSettingsInput,
  MarketTestInput,
} from '@family-finance/shared';

export const chinaSources = { chinaEnabled: 'eastmoney', chinaWealthEnabled: 'chinawealth', bankEnabled: 'banks' } as const;
export type ChinaToggle = keyof typeof chinaSources;
export type ChinaProvider = (typeof chinaSources)[ChinaToggle];

export function isChinaToggle(field: string): field is ChinaToggle {
  return Object.hasOwn(chinaSources, field);
}

export function isChinaProvider(provider: MarketProviderId): provider is ChinaProvider {
  return Object.values(chinaSources).some(value => value === provider);
}

export function canToggleChinaSource(saved: MarketSettings, field: ChinaToggle, supported: boolean) {
  // A saved source can still be switched off after its server configuration is removed.
  return !!saved[field] || (supported && (field !== 'chinaWealthEnabled' || !!saved.chinaWealthAvailable));
}

export function hasChinaSource(saved: MarketSettings, provider: ChinaProvider) {
  if (provider === 'banks') return !!saved.bankEnabled;
  if (provider === 'chinawealth') return !!(saved.chinaWealthAvailable && saved.chinaWealthEnabled);
  return saved.chinaEnabled;
}

export function hasMarketSource(saved: MarketSettings) {
  return !!saved.goldEnabled || saved.globalProvider !== 'off' ||
    Object.values(chinaSources).some(provider => hasChinaSource(saved, provider));
}

export function keyProvider(provider: MarketProviderId | 'off'): MarketKeyProvider | null {
  return provider === 'alpha' || provider === 'twelve' || provider === 'custom' ? provider : null;
}

// The server preserves omitted optional toggles. Keep unrelated preferences
// and draft API keys out of one-click updates.
export function settingsChange(saved: MarketSettings, change: Partial<MarketSettingsInput>): MarketSettingsInput {
  const { version, globalProvider, chinaEnabled, autoSync } = saved;
  return { version, globalProvider, chinaEnabled, autoSync, ...change };
}

export function globalChange(saved: MarketSettings, provider: GlobalProvider, key: string, authorized: boolean) {
  const target = keyProvider(provider);
  return settingsChange(saved, {
    globalProvider: provider,
    ...(target && key.trim() ? { keys: { [target]: key.trim() } } : {}),
    ...(provider === 'yahoo' && authorized ? { yahooAuthorized: true } : {}),
  });
}

export function removeKey(saved: MarketSettings, provider: MarketKeyProvider) {
  return settingsChange(saved, {
    globalProvider: saved.globalProvider === provider ? 'off' : saved.globalProvider,
    keys: { [provider]: null },
  });
}

export function testInput(provider: MarketProviderId, key: string, authorized: boolean): MarketTestInput {
  return {
    provider,
    ...(keyProvider(provider) && key.trim() ? { apiKey: key.trim() } : {}),
    ...(provider === 'yahoo' && authorized ? { yahooAuthorized: true } : {}),
  };
}
