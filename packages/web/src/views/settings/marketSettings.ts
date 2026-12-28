import type {
  GlobalProvider,
  MarketKeyProvider,
  MarketProviderId,
  MarketSettings,
  MarketSettingsInput,
  MarketTestInput,
} from '@family-finance/shared';

export function keyProvider(provider: GlobalProvider): MarketKeyProvider | null {
  return provider === 'alpha' || provider === 'twelve' || provider === 'custom' ? provider : null;
}

// Only persist the explicit change. Unsaved keys never accompany unrelated updates.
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
    ...(provider !== 'eastmoney' && keyProvider(provider) && key.trim() ? { apiKey: key.trim() } : {}),
    ...(provider === 'yahoo' && authorized ? { yahooAuthorized: true } : {}),
  };
}
