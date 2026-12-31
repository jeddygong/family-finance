// Server-only entry point. Shared UI contracts and routing live in @family-finance/shared.
export { fetchMarketQuotes, fundPreview, providerLimits, quoteIdentity, sampleQuoteRequest } from './quotes';
export { ProviderError, type ProviderInput } from './provider';
export { createFxRateLookup, createUsdCnyHistoryLookup, createUsdRateLookup, type FxRate, type UsdRate } from './fx/ecb';
export { previewChinaWealth } from './providers/chinawealth';
export { goldSpotDate, fetchGoldHistory } from './providers/xaus';
export { previewBankProduct } from './providers/banks';
