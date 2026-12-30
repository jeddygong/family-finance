import {
  MARKET_PROVIDERS, daysBetween, marketRoute, quoteToValuation, todayInTimeZone, type FundPreview, type MarketProviderId,
  type MarketQuote, type MarketTestResult, type QuoteRequest,
} from '@family-finance/shared';
import { eq, lt } from 'drizzle-orm';
import { z } from 'zod';
import type { DatabaseClient } from '../../db/client';
import { marketCache, type FamilyRow } from '../../db/schema';
import { ValidationError } from '../../http/errors';
import { parseOrThrow } from '../../http/parse';
import { apiKeySchema, instrument, MarketPreferences, readConfig, reserveRequest, type Config } from './settings';
import { fetchMarketQuotes, ProviderError } from './providers';

const testSchema = z.object({
  provider: z.enum(MARKET_PROVIDERS),
  apiKey: apiKeySchema,
  yahooAuthorized: z.boolean().optional(),
}).strict();
const CACHE_MS = 15 * 60_000;
const fundInput = z.object({
  symbol: z.string().trim().regex(/^\d{6}$/),
  exchange: z.string().trim().regex(/^(CN|EASTMONEY)?$/i).default(''),
}).strict();

export class QuoteClient {
  private readonly pending = new Map<string, Promise<MarketQuote[]>>();
  private readonly shutdown = new AbortController();
  constructor(
    private readonly client: DatabaseClient,
    private readonly settings: MarketPreferences,
    private readonly fetcher: typeof fetch,
  ) {}

  async close() {
    this.shutdown.abort();
    await Promise.allSettled(this.pending.values());
  }

  private credential(config: Config, provider: MarketProviderId, testKey?: string | null) {
    if (this.shutdown.signal.aborted) throw new ProviderError('unavailable');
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

  private async request(provider: MarketProviderId, request: QuoteRequest, now: Date, apiKey?: string) {
    if (!reserveRequest(this.client, provider, now)) throw new ProviderError('quota');
    const quotes = await fetchMarketQuotes({
      provider, request, now, apiKey, customUrl: this.settings.customUrl,
      fetcher: this.fetcher, signal: this.shutdown.signal,
    });
    const latest = quotes.at(-1);
    if (!latest) throw new ProviderError('no_data');
    if (daysBetween(latest.date, request.date) > 10) throw new ProviderError('stale');
    return quotes;
  }

  // Tests deliberately bypass the quote cache, but do not bypass request limits.
  async test(family: FamilyRow, raw: unknown, now: Date): Promise<MarketTestResult> {
    const { provider, apiKey, yahooAuthorized } = parseOrThrow(testSchema, raw);
    const config = readConfig(this.client.db, family.id);
    if (provider === 'yahoo' && config.globalProvider !== 'yahoo' && !yahooAuthorized) {
      throw new ValidationError('authorization_required');
    }
    const sample: QuoteRequest = {
      symbol: provider === 'eastmoney' ? '000001' : provider === 'twelve' ? 'AAPL' : 'IBM',
      exchange: '', date: todayInTimeZone(family.timezone, now),
      currency: provider === 'eastmoney' ? 'CNY' : provider === 'custom' ? family.currency : 'USD',
    };
    try {
      const quotes = await this.request(provider, sample, now, this.credential(config, provider, apiKey));
      const { date, unitPrice, currency, symbol } = quotes.at(-1)!;
      return { ok: true, date, unitPrice, currency, symbol };
    } catch (error) {
      return { ok: false, error: error instanceof ProviderError ? error.code : 'unavailable' };
    }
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
      const latest = quotes.at(-1);
      if (!latest?.fundName || latest.kind !== 'nav') return { ok: false, error: 'no_data' };
      const { symbol, fundName: name, date, unitPrice } = latest;
      return { ok: true, symbol, name, date, unitPrice };
    } catch (error) {
      return { ok: false, error: error instanceof ProviderError ? error.code : 'unavailable' };
    }
  }

  async get(family: FamilyRow, config: Config, provider: MarketProviderId, request: QuoteRequest, now: Date, retry = false) {
    const apiKey = this.credential(config, provider);
    const key = instrument(provider, request, family) + (provider === 'custom' ? this.settings.customUrl : '');
    const id = JSON.stringify([key, config.version, request.date]);
    const { db } = this.client;
    const row = db.select().from(marketCache).where(eq(marketCache.instrument, key)).get();
    if (!retry && row && now.getTime() >= row.fetchedAt && now.getTime() - row.fetchedAt < CACHE_MS &&
        todayInTimeZone(family.timezone, new Date(row.fetchedAt)) === request.date &&
        row.quotes.length && row.quotes.every((q) => q.provider === provider &&
          (provider !== 'eastmoney' || q.kind !== 'nav' || q.fundName) &&
          q.date <= request.date && quoteToValuation({ ...request, date: q.date }, q))) {
      return { quotes: row.quotes, cached: true };
    }
    const ongoing = this.pending.get(id);
    if (ongoing) return { quotes: await ongoing, cached: true };
    const result = this.request(provider, request, now, apiKey);
    this.pending.set(id, result);
    try {
      const quotes = await result;
      if (this.shutdown.signal.aborted || readConfig(db, family.id).version !== config.version) {
        throw new ProviderError('conflict');
      }
      const data = { instrument: key, fetchedAt: now.getTime(), quotes };
      db.delete(marketCache).where(lt(marketCache.fetchedAt, now.getTime() - CACHE_MS)).run();
      db.insert(marketCache).values(data).onConflictDoUpdate({ target: marketCache.instrument, set: data }).run();
      return { quotes, cached: false };
    } finally {
      this.pending.delete(id);
    }
  }
}
