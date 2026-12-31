import {
  BANK_PROVIDERS, bankForInstitution, bankSalesCodeSchema, GOLD_SPOT, isChinaWealthRegCode, isChinaWealthShareCode,
  mainlandListing, MARKET_PROVIDERS, marketRoute, mergeBankProduct, quoteToValuation, todayInTimeZone,
  type BankPreview, type BankProvider, type ChinaLookupInput, type ChinaLookupResult, type ChinaWealthPreview,
  type FundPreview, type MarketProviderId, type MarketQuote, type MarketTestResult, type QuoteRequest,
} from '@family-finance/shared';
import {
  createUsdCnyHistoryLookup, fetchGoldHistory, fetchMarketQuotes, fundPreview, goldSpotDate, previewBankProduct, previewChinaWealth, ProviderError, sampleQuoteRequest,
} from '@family-finance/market';
import { and, eq, lt, ne } from 'drizzle-orm';
import { z } from 'zod';
import type { DatabaseClient } from '../../db/client';
import { institutions, marketCache, type FamilyRow } from '../../db/schema';
import { ValidationError } from '../../http/errors';
import { parseOrThrow } from '../../http/parse';
import { BankPreviews } from './bankPreviews';
import { apiKeySchema, instrument, MarketPreferences, readConfig, reserveRequest, type Config } from './settings';

const testSchema = z.object({
  provider: z.enum(MARKET_PROVIDERS),
  apiKey: apiKeySchema,
  yahooAuthorized: z.boolean().optional(),
}).strict();
const CACHE_MS = 15 * 60_000;
const GOLD_CACHE_MS = 60_000;
const fundInput = z.object({
  symbol: z.string().trim().regex(/^\d{6}$/),
  exchange: z.string().trim().regex(/^(CN|EASTMONEY)?$/i).default(''),
}).strict();
const distributorInput = z.object({
  institutionId: z.string().trim().min(1).max(128),
  salesCode: bankSalesCodeSchema,
}).strict();
const bankInput = z.object({
  prodRegCode: z.string().trim().refine(isChinaWealthRegCode),
  subShareCode: z.string().trim().refine(isChinaWealthShareCode).optional(),
  currency: z.enum(['CNY', 'USD']).default('CNY'),
}).strict();
const chinaLookupInput = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('eastmoney'), type: z.enum(['fund', 'stock', 'etf']), symbol: fundInput.shape.symbol,
  }).strict(),
  z.object({
    provider: z.literal('banks'), bank: z.enum(BANK_PROVIDERS), salesCode: bankSalesCodeSchema,
  }).strict(),
  bankInput.extend({
    provider: z.literal('chinawealth'), currency: z.enum(['CNY', 'USD']),
    prodRegCode: z.string().trim().toUpperCase().refine(isChinaWealthRegCode),
  }),
]);

export class QuoteClient {
  readonly bankPreviews = new BankPreviews();
  readonly usdCnyHistory: ReturnType<typeof createUsdCnyHistoryLookup>;
  private readonly pending = new Map<string, Promise<MarketQuote[]>>();
  private goldHistory?: { key: string; expires: number; result: Promise<MarketQuote[]> };
  private readonly products = new Map<string, { expires: number; result: Promise<ChinaWealthPreview> }>();
  private readonly distributorProducts = new Map<string, {
    expires: number; revision: number; result: ReturnType<typeof previewBankProduct>;
  }>();
  private readonly shutdown = new AbortController();
  constructor(
    private readonly client: DatabaseClient,
    private readonly settings: MarketPreferences,
    private readonly fetcher: typeof fetch,
    private readonly chinaWealthSignKey?: string,
    private readonly cmbAuthSn?: string,
  ) {
    this.usdCnyHistory = createUsdCnyHistoryLookup(fetcher);
  }

  async close() {
    this.shutdown.abort();
    this.bankPreviews.clear();
    await Promise.allSettled(Array.from(this.distributorProducts.values(), item => item.result));
    this.distributorProducts.clear();
    await Promise.allSettled([...this.pending.values(), ...Array.from(this.products.values(), item => item.result)]);
    await this.goldHistory?.result;
    this.products.clear();
  }

  private credential(config: Config, provider: MarketProviderId, testKey?: string | null) {
    if (this.shutdown.signal.aborted) throw new ProviderError('unavailable');
    if (provider === 'banks') {
      if (!config.bankEnabled) throw new ProviderError('unavailable');
      return undefined;
    }
    if (provider === 'xaus') {
      if (!config.goldEnabled) throw new ProviderError('unavailable');
      return undefined;
    }
    if (provider === 'chinawealth') {
      if (!config.chinaWealthEnabled || !this.chinaWealthSignKey) throw new ProviderError('unavailable');
      return undefined;
    }
    const { customUrl, vault } = this.settings;
    if (provider === 'custom' && !customUrl) throw new ProviderError('unavailable');
    let apiKey: string | undefined;
    if (provider !== 'yahoo' && provider !== 'eastmoney') {
      const saved = config.credentials[provider];
      apiKey = testKey === undefined ? vault.read(provider, saved) : testKey ?? undefined;
      if (!apiKey && (provider !== 'custom' || (saved && testKey === undefined))) {
        throw new ProviderError('invalid_key');
      }
    }
    return apiKey;
  }

  // Share the pause across previews, connection tests and background updates.
  // Local quota exhaustion keeps its own rolling window and never extends a pause.
  private async withBudget<T>(provider: MarketProviderId, exchange: string, now: Date, fetchData: () => Promise<T>) {
    if (this.settings.pausedUntil(provider, exchange, now)) throw new ProviderError('restricted');
    if (!reserveRequest(this.client, provider, now)) throw new ProviderError('quota');
    try {
      return await fetchData();
    } catch (error) {
      if (error instanceof ProviderError && (error.code === 'restricted' || error.code === 'quota')) {
        this.settings.pause(provider, exchange, now);
        throw new ProviderError('restricted');
      }
      throw error;
    }
  }

  private request(provider: MarketProviderId, request: QuoteRequest, now: Date, timezone: string, apiKey?: string) {
    return this.withBudget(provider, request.exchange, now, () => fetchMarketQuotes({
      provider, request, now, timezone, apiKey, customUrl: this.settings.customUrl,
      cmbAuthSn: provider === 'banks' && request.exchange === 'cmb' ? this.cmbAuthSn : undefined,
      chinaWealthSignKey: provider === 'chinawealth' ? this.chinaWealthSignKey : undefined,
      fetcher: this.fetcher, signal: this.shutdown.signal,
    }));
  }

  private requestBankProduct(bank: BankProvider, salesCode: string, date: string, now: Date) {
    return this.withBudget('banks', bank, now, () => previewBankProduct({
      provider: 'banks', now, fetcher: this.fetcher, signal: this.shutdown.signal,
      request: { symbol: salesCode, exchange: bank, currency: 'CNY', date },
      cmbAuthSn: bank === 'cmb' ? this.cmbAuthSn : undefined,
    }));
  }

  private requestShareClasses(request: QuoteRequest, now: Date) {
    return this.withBudget('chinawealth', request.exchange, now, () => previewChinaWealth({
      provider: 'chinawealth', request, now, chinaWealthSignKey: this.chinaWealthSignKey,
      fetcher: this.fetcher, signal: this.shutdown.signal,
    }));
  }

  // Do not fold the archive into the intraday cache. An unavailable archive
  // or missing historical FX rate must never invalidate a fresh spot quote.
  goldCloses(request: QuoteRequest, now: Date): Promise<MarketQuote[]> {
    const key = JSON.stringify([request.currency, request.date]);
    if (this.goldHistory?.key === key && this.goldHistory.expires > now.getTime()) {
      return this.goldHistory.result;
    }
    const result = this.withBudget('xaus', request.exchange, now, () => fetchGoldHistory({
      provider: 'xaus', request, now, fetcher: this.fetcher, signal: this.shutdown.signal,
    }, () => this.usdCnyHistory(now, request.currency))).catch(() => []);
    const entry = { key, expires: now.getTime() + CACHE_MS, result };
    this.goldHistory = entry;
    void result.then(rows => {
      if (!rows.length) entry.expires = now.getTime() + GOLD_CACHE_MS;
    });
    return result;
  }

  // Tests deliberately bypass the quote cache, but do not bypass request limits.
  async test(family: FamilyRow, raw: unknown, now: Date): Promise<MarketTestResult> {
    const { provider, apiKey, yahooAuthorized } = parseOrThrow(testSchema, raw);
    const config = this.settings.active(family.id);
    if (provider === 'xaus') {
      if (apiKey !== undefined) throw new ValidationError('invalid_key');
      if (!config.goldEnabled) throw new ValidationError('unavailable');
    }
    if (provider === 'banks') {
      if (apiKey !== undefined) throw new ValidationError('invalid_key');
      if (!config.bankEnabled || family.currency !== 'CNY') throw new ValidationError('unavailable');
    }
    if (provider === 'chinawealth') {
      if (apiKey !== undefined) throw new ValidationError('invalid_key');
      if (!config.chinaWealthEnabled || family.currency !== 'CNY') throw new ValidationError('unavailable');
    }
    if (provider === 'yahoo' && config.globalProvider !== 'yahoo' && !yahooAuthorized) {
      throw new ValidationError('authorization_required');
    }
    const sample = sampleQuoteRequest(provider, family.currency, todayInTimeZone(family.timezone, now));
    try {
      const quotes = await this.request(provider, sample, now, family.timezone, this.credential(config, provider, apiKey));
      const { date, unitPrice, currency, symbol } = quotes.at(-1)!;
      return {
        ok: true, date, unitPrice, currency, symbol,
        ...(provider === 'chinawealth' ? { subShareCode: sample.exchange } : {}),
      };
    } catch (error) {
      return { ok: false, error: error instanceof ProviderError ? error.code : 'unavailable' };
    }
  }

  // Admin lookups contact the selected source only. Never seed holding previews,
  // price caches or valuation records with the results of a settings test.
  async lookupChina(family: FamilyRow, raw: unknown, now: Date): Promise<ChinaLookupResult> {
    const input: ChinaLookupInput = parseOrThrow(chinaLookupInput, raw);
    const config = this.settings.active(family.id);
    const enabled = { eastmoney: config.chinaEnabled, banks: config.bankEnabled, chinawealth: config.chinaWealthEnabled };
    if (family.currency !== 'CNY' || !enabled[input.provider] || this.shutdown.signal.aborted) {
      return { ok: false, error: 'disabled' };
    }
    try {
      const result = await this.requestChinaLookup(input, family.timezone, now);
      if (this.shutdown.signal.aborted || readConfig(this.client.db, family.id).version !== config.version) {
        return { ok: false, error: 'conflict' };
      }
      return result;
    } catch (error) {
      return { ok: false, error: error instanceof ProviderError ? error.code : 'unavailable' };
    }
  }

  private async requestChinaLookup(input: ChinaLookupInput, timezone: string, now: Date): Promise<ChinaLookupResult> {
    const date = todayInTimeZone(timezone, now);
    if (input.provider === 'banks') {
      if (input.bank === 'cmb' && !this.cmbAuthSn) return { ok: false, error: 'invalid_key' };
      const product = await this.requestBankProduct(input.bank, input.salesCode, date, now);
      return { ok: true, kind: 'bank', product: mergeBankProduct(null, product) };
    }

    let request: QuoteRequest;
    const currency = input.provider === 'chinawealth' ? input.currency : 'CNY';
    if (input.provider === 'chinawealth') {
      request = { symbol: input.prodRegCode, exchange: input.subShareCode ?? '', currency, date };
      if (!input.subShareCode) {
        const product = await this.requestShareClasses(request, now);
        return product.ok ? { ...product, kind: 'shares' } : product;
      }
    } else {
      const { type, symbol } = input;
      const exchange = type === 'fund' ? '' : mainlandListing({ type, symbol, exchange: '' });
      if (exchange === undefined) return { ok: false, error: 'invalid_symbol' };
      request = { symbol, exchange, currency, date };
    }
    const quotes = await this.request(input.provider, request, now, timezone);
    const latest = quotes.at(-1);
    if (!latest) return { ok: false, error: 'no_data' };
    return {
      ok: true, kind: 'quote', symbol: input.provider === 'chinawealth' ? request.exchange : request.symbol,
      name: latest.fundName, currency, date: latest.date, unitPrice: latest.unitPrice,
    };
  }

  async previewFund(family: FamilyRow, raw: unknown, now: Date): Promise<FundPreview> {
    const input = parseOrThrow(fundInput, raw);
    const config = readConfig(this.client.db, family.id);
    const route = marketRoute(config, { ...input, type: 'fund' }, family.currency);
    if (route.provider !== 'eastmoney') return { ok: false, error: 'disabled' };
    try {
      const { quotes } = await this.get(family, config, route.provider, {
        ...input, currency: family.currency, date: todayInTimeZone(family.timezone, now),
      }, now);
      return fundPreview(quotes);
    } catch (error) {
      return { ok: false, error: error instanceof ProviderError ? error.code : 'unavailable' };
    }
  }

  // For holding previews, only the server selects a bank from a household institution.
  // Neither the institution name nor a household identifier goes to a provider.
  async previewDistributor(family: FamilyRow, raw: unknown, now: Date): Promise<BankPreview> {
    const { institutionId, salesCode } = parseOrThrow(distributorInput, raw);
    const config = this.settings.active(family.id);
    if (!config.bankEnabled || family.currency !== 'CNY' || this.shutdown.signal.aborted) {
      return { ok: false, error: 'disabled' };
    }
    const row = this.client.db.select({ name: institutions.name }).from(institutions)
      .where(and(eq(institutions.id, institutionId), eq(institutions.familyId, family.id))).get();
    const bank = row && bankForInstitution(row.name);
    if (!bank) return { ok: false, error: 'invalid_symbol' };
    if (bank === 'cmb' && !this.cmbAuthSn) return { ok: false, error: 'invalid_key' };
    const date = todayInTimeZone(family.timezone, now);
    const key = JSON.stringify([family.id, config.version, date, bank, salesCode]);
    for (const [id, item] of this.distributorProducts) {
      if (item.expires <= now.getTime()) this.distributorProducts.delete(id);
    }
    const current = () => !this.shutdown.signal.aborted && readConfig(this.client.db, family.id).version === config.version;
    // Cache the bank and registry independently. Retrying a missing share list
    // should not download the same disclosure PDFs or consume bank quota again.
    let item = this.distributorProducts.get(key);
    if (!item) {
      const result = this.requestBankProduct(bank, salesCode, date, now);
      item = { result, expires: now.getTime() + CACHE_MS, revision: this.bankPreviews.nextRevision() };
      this.distributorProducts.set(key, item);
    }
    try {
      // Enrichment must never mutate the cached product or a concurrent response.
      const product = { ...await item.result };
      if (!current()) throw new ProviderError('conflict');
      // A distributor code can stand for just one of several classes. Use the
      // registry to list them, never to substitute its default quote.
      const registration = product.prodRegCode;
      if (config.chinaWealthEnabled && registration && isChinaWealthRegCode(registration)) {
        const req = { symbol: registration, exchange: '', currency: product.currency, date };
        try {
          const registered = await this.bankProduct(config, req, now).catch(error => {
            if (!(error instanceof ProviderError) || error.code !== 'unavailable' || !current()) throw error;
            // Retry a transient connection failure once. Both calls count against the registry quota.
            return this.bankProduct(config, req, now);
          });
          if (registered.ok) {
            product.subShareCodes = registered.subShareCodes;
            product.subShareCode = registered.subShareCodes.find(code => code === salesCode || code === product.subShareCode);
          } else product.shareLookupFailed = true;
        } catch {
          // Metadata is optional. Keep the distributor's valid NAV and any shares in its report.
          product.shareLookupFailed = true;
        }
      }
      if (!current()) throw new ProviderError('conflict');
      const rateFor = product.currency === 'USD' && product.date ? await this.usdCnyHistory(now) : undefined;
      if (!current()) throw new ProviderError('conflict');
      const verified = this.bankPreviews.remember(family.id, institutionId, product, now, item.revision);
      return rateFor && verified.date ? { ...verified, usdCnyRate: rateFor(verified.date) } : verified;
    } catch (error) {
      if (this.distributorProducts.get(key) === item) this.distributorProducts.delete(key);
      return { ok: false, error: error instanceof ProviderError ? error.code : 'unavailable' };
    }
  }

  async previewBank(family: FamilyRow, raw: unknown, now: Date): Promise<ChinaWealthPreview | FundPreview> {
    const { prodRegCode, subShareCode, currency } = parseOrThrow(bankInput, raw);
    const config = this.settings.active(family.id);
    if (family.currency !== 'CNY' || !config.chinaWealthEnabled || this.shutdown.signal.aborted) {
      return { ok: false, error: 'disabled' };
    }
    const request = {
      symbol: prodRegCode, exchange: subShareCode ?? '', currency,
      date: todayInTimeZone(family.timezone, now),
    };
    try {
      if (!subShareCode) return await this.bankProduct(config, request, now);
      const { quotes } = await this.get(family, config, 'chinawealth', request, now);
      const latest = quotes.at(-1);
      if (!latest || latest.kind !== 'nav') return { ok: false, error: 'no_data' };
      const usdCnyRate = currency === 'USD' ? (await this.usdCnyHistory(now))(latest.date) : undefined;
      return {
        ok: true, symbol: subShareCode, name: latest.fundName || subShareCode,
        date: latest.date, unitPrice: latest.unitPrice, usdCnyRate,
      };
    } catch (error) {
      return { ok: false, error: error instanceof ProviderError ? error.code : 'unavailable' };
    }
  }

  // Cache the list of share classes separately. A product's default NAV is
  // never eligible to populate the price cache for a user-selected class.
  private async bankProduct(config: Config, request: QuoteRequest, now: Date): Promise<ChinaWealthPreview> {
    const key = JSON.stringify([config.familyId, config.version, request.date, request.symbol, request.currency]);
    for (const [id, item] of this.products) {
      if (item.expires <= now.getTime()) this.products.delete(id);
    }
    let item = this.products.get(key);
    if (!item) {
      const result = this.requestShareClasses(request, now);
      item = { result, expires: now.getTime() + CACHE_MS };
      this.products.set(key, item);
    }
    let valid = false;
    try {
      const product = await item.result;
      if (this.shutdown.signal.aborted || readConfig(this.client.db, config.familyId).version !== config.version) {
        throw new ProviderError('conflict');
      }
      valid = product.ok;
      return product;
    } finally {
      if (!valid && this.products.get(key) === item) this.products.delete(key);
    }
  }

  async get(family: FamilyRow, config: Config, provider: MarketProviderId, request: QuoteRequest, now: Date, retry = false) {
    if ((provider === 'chinawealth' || provider === 'banks') && family.currency !== 'CNY') throw new ProviderError('currency');
    const apiKey = this.credential(config, provider);
    const key = instrument(provider, request, family) + (provider === 'custom' ? this.settings.customUrl : '');
    const id = JSON.stringify([key, config.version, request.date]);
    const { db } = this.client;
    const row = db.select().from(marketCache).where(eq(marketCache.instrument, key)).get();
    const cacheMs = provider === 'xaus' ? GOLD_CACHE_MS : CACHE_MS;
    if (!retry && row && now.getTime() >= row.fetchedAt && now.getTime() - row.fetchedAt < cacheMs &&
        todayInTimeZone(family.timezone, new Date(row.fetchedAt)) === request.date &&
        row.quotes.length && row.quotes.every((q) => q.provider === provider &&
          (provider !== 'xaus' || q.date === goldSpotDate(q.asOf, now, family.timezone)) &&
          ((provider !== 'chinawealth' && provider !== 'banks') || q.kind === 'nav') &&
          (provider !== 'eastmoney' || q.kind !== 'nav' || q.fundName) &&
          q.date <= request.date && quoteToValuation({ ...request, date: q.date }, q))) {
      return { quotes: row.quotes, cached: true };
    }
    const ongoing = this.pending.get(id);
    if (ongoing) return { quotes: await ongoing, cached: true };
    const result = this.request(provider, request, now, family.timezone, apiKey).then((quotes) => {
      // Reject a delayed spot price before concurrent refreshes can consume the shared result.
      const latest = quotes.at(-1);
      const previous = row?.quotes.at(-1);
      if (provider === 'xaus' && previous?.kind === 'spot' && previous.asOf && latest?.asOf &&
          Date.parse(latest.asOf) < Date.parse(previous.asOf)) {
        throw new ProviderError('stale');
      }
      return quotes;
    });
    this.pending.set(id, result);
    try {
      const quotes = await result;
      if (this.shutdown.signal.aborted || readConfig(db, family.id).version !== config.version) {
        throw new ProviderError('conflict');
      }
      const data = { instrument: key, fetchedAt: now.getTime(), quotes };
      // Keep the last public gold observation for timestamp comparisons beyond its one-minute reuse window.
      db.delete(marketCache).where(and(
        lt(marketCache.fetchedAt, now.getTime() - CACHE_MS), ne(marketCache.instrument, instrument('xaus', GOLD_SPOT, family)),
      )).run();
      db.insert(marketCache).values(data).onConflictDoUpdate({ target: marketCache.instrument, set: data }).run();
      return { quotes, cached: false };
    } finally {
      this.pending.delete(id);
    }
  }
}
