import {
  GOLD_SPOT, MARKET_PROVIDERS, holdingEventCurrency, marketRoute, type HoldingComputedSummary, type HoldingMarketStatus,
  type MarketProviderId, type MarketSettings,
} from '@family-finance/shared';
import { providerLimits, quoteIdentity } from '@family-finance/market';
import { eq, gt, lte, ne } from 'drizzle-orm';
import { z } from 'zod';
import type { DatabaseClient, DbExecutor } from '../../db/client';
import {
  marketCache, marketRequests, marketSettings, marketStatus, type FamilyRow, type HoldingEventRow, type HoldingRow,
} from '../../db/schema';
import { ConflictError, ValidationError } from '../../http/errors';
import { parseOrThrow } from '../../http/parse';
import { MarketCredentials } from './credentials';

export type Config = typeof marketSettings.$inferSelect;
export type StatusRow = typeof marketStatus.$inferSelect;
export const apiKeySchema = z.string().trim().regex(/^[!-~]{1,256}$/, 'invalid_key').nullable().optional();
const inputSchema = z.object({
  version: z.number().int().nonnegative(),
  chinaEnabled: z.boolean(),
  chinaWealthEnabled: z.boolean().optional(),
  bankEnabled: z.boolean().optional(),
  goldEnabled: z.boolean().optional(),
  globalProvider: z.enum(['off', 'yahoo', 'alpha', 'twelve', 'custom']),
  yahooAuthorized: z.boolean().optional(),
  autoSync: z.boolean(),
  keys: z.object({ twelve: apiKeySchema, alpha: apiKeySchema, custom: apiKeySchema }).strict().optional(),
}).strict();

export function readConfig(db: DbExecutor, familyId: string): Config {
  return db.select().from(marketSettings).where(eq(marketSettings.familyId, familyId)).get() ?? {
    familyId, version: 0, chinaEnabled: false, chinaWealthEnabled: false, bankEnabled: false,
    goldEnabled: false, globalProvider: 'off', autoSync: true,
    credentials: {}, lastSyncAt: null,
  };
}

function usage(db: DbExecutor, now: Date) {
  const requests = db.select().from(marketRequests)
    .where(gt(marketRequests.requestedAt, now.getTime() - 86_400_000)).all();
  const quotas = {} as MarketSettings['quotas'];
  for (const id of MARKET_PROVIDERS) {
    quotas[id] = { ...providerLimits(id), used: 0 };
  }
  const minute = new Map<string, number>();
  for (const { provider, requestedAt } of requests) {
    quotas[provider].used++;
    if (requestedAt > now.getTime() - 60_000) minute.set(provider, (minute.get(provider) ?? 0) + 1);
  }
  return { quotas, minute };
}

export function reserveRequest(client: DatabaseClient, provider: MarketProviderId, now: Date) {
  return client.transactionImmediate((db) => {
    db.delete(marketRequests).where(lte(marketRequests.requestedAt, now.getTime() - 86_400_000)).run();
    const { quotas, minute } = usage(db, now);
    const { limit, perMinute, used } = quotas[provider];
    if (used >= limit || (minute.get(provider) ?? 0) >= perMinute) return false;
    db.insert(marketRequests).values({ provider, requestedAt: now.getTime() }).run();
    return true;
  });
}

// Local quotas apply to the provider as a whole. A remote pause only applies
// to the upstream that rejected the request. For banks, exchange is its ID.
function pauseKey(provider: MarketProviderId, exchange: string) {
  return provider === 'banks' ? `banks:${exchange}` : provider;
}

export class MarketPreferences {
  readonly vault: MarketCredentials;
  private readonly pauses = new Map<string, number>();

  constructor(
    private readonly client: DatabaseClient,
    readonly customUrl?: string,
    readonly chinaWealthAvailable = false,
    readonly cmbAvailable = false,
  ) {
    this.vault = new MarketCredentials(client.databasePath, customUrl);
    // Restore interrupted sync pauses from the existing v1.6 status records.
    const blocked = client.db.select().from(marketStatus).where(eq(marketStatus.error, 'restricted')).all();
    for (const row of blocked) {
      // Use the identity at the time of the failed request. Its holding may
      // have switched banks since then, and legacy rows may be incomplete.
      let identity: unknown;
      try { identity = JSON.parse(row.instrument); } catch { continue; }
      if (!Array.isArray(identity)) continue;
      const [source, , rawExchange]: unknown[] = identity;
      const provider = MARKET_PROVIDERS.find(id => id === source);
      const exchange = typeof rawExchange === 'string' ? rawExchange : '';
      if (!provider || (provider === 'banks' && !exchange)) continue;
      this.pause(provider, exchange, new Date(row.lastAttemptAt));
    }
  }

  pause(provider: MarketProviderId, exchange: string, now: Date) {
    const key = pauseKey(provider, exchange);
    const until = now.getTime() + 60 * 60_000;
    if (until > (this.pauses.get(key) ?? 0)) this.pauses.set(key, until);
  }

  pausedUntil(provider: MarketProviderId, exchange: string, now: Date) {
    const until = this.pauses.get(pauseKey(provider, exchange));
    return until && until > now.getTime() ? new Date(until).toISOString() : undefined;
  }

  // A restored ledger may still have the switch on after a server credential
  // is removed. Preserve the preference but keep every lookup offline.
  active(familyId: string) {
    const config = readConfig(this.client.db, familyId);
    return {
      ...config, chinaWealthEnabled: this.chinaWealthAvailable && config.chinaWealthEnabled,
      cmbAvailable: this.cmbAvailable,
    };
  }

  get(family: FamilyRow, now: Date): MarketSettings {
    const config = readConfig(this.client.db, family.id);
    const { version, chinaEnabled, autoSync, globalProvider, lastSyncAt, credentials } = config;
    return {
      version, chinaEnabled, autoSync, globalProvider, lastSyncAt,
      chinaWealthEnabled: config.chinaWealthEnabled,
      bankEnabled: config.bankEnabled,
      cmbAvailable: this.cmbAvailable,
      goldEnabled: config.goldEnabled,
      chinaWealthAvailable: this.chinaWealthAvailable,
      customAvailable: !!this.customUrl,
      keys: {
        twelve: !!credentials.twelve,
        alpha: !!credentials.alpha,
        custom: !!credentials.custom,
      },
      quotas: usage(this.client.db, now).quotas,
    };
  }

  statusReader(family: FamilyRow, now: Date) {
    const config = this.active(family.id);
    const statuses = new Map(this.client.db.select().from(marketStatus).all().map((row) => [row.holdingId, row]));
    return (holding: HoldingRow, summary: HoldingComputedSummary, events: HoldingEventRow[]): HoldingMarketStatus => {
      const { provider, mode } = eligibility(config, holding, family, summary);
      const row = statuses.get(holding.id);
      const identity = provider && mode === 'ready' ? holdingQuoteIdentity(provider, holding) : null;
      const state = row && provider && identity && row.instrument === instrument(provider, identity, family)
        ? row : null;
      const pausedUntil = provider && identity ? this.pausedUntil(provider, identity.exchange, now) : undefined;
      return {
        provider, mode, autoSync: mode === 'ready' && config.autoSync,
        lastAttemptAt: state?.lastAttemptAt ?? null, lastSuccessAt: state?.lastSuccessAt ?? null,
        quoteDate: state?.quoteDate ?? null, error: state?.error ?? null,
        ...(pausedUntil ? { pausedUntil } : {}),
        ...(state?.quoteDate ? {
          quoteApplied: events.some(event => event.type === 'valuation' && !event.deletedAt &&
            event.provider === provider && event.occurredOn === state.quoteDate &&
            holdingEventCurrency(event, family.currency, holding.currency) === holding.currency),
        } : {}),
      };
    };
  }

  save(family: FamilyRow, raw: unknown, now: Date) {
    const input = parseOrThrow(inputSchema, raw);
    const { version, chinaEnabled, autoSync, globalProvider, keys } = input;
    this.client.transactionImmediate((db) => {
      const current = readConfig(db, family.id);
      if (version !== current.version) throw new ConflictError();
      const chinaWealthEnabled = input.chinaWealthEnabled ?? current.chinaWealthEnabled;
      const bankEnabled = input.bankEnabled ?? current.bankEnabled;
      const goldEnabled = input.goldEnabled ?? current.goldEnabled;
      if (input.chinaWealthEnabled && !this.chinaWealthAvailable) throw new ValidationError('unavailable');
      if (globalProvider === 'yahoo' && current.globalProvider !== 'yahoo' && !input.yahooAuthorized) {
        throw new ValidationError('authorization_required');
      }
      if (((chinaEnabled || chinaWealthEnabled || bankEnabled) && family.currency !== 'CNY') ||
          (globalProvider === 'alpha' && family.currency !== 'USD')) {
        throw new ValidationError('currency');
      }
      if ((globalProvider === 'custom' || keys?.custom) && !this.customUrl) throw new ValidationError('unavailable');
      const credentials = { ...current.credentials };
      for (const provider of ['alpha', 'twelve', 'custom'] as const) {
        const key = keys?.[provider];
        if (key === null) delete credentials[provider];
        else if (key !== undefined) credentials[provider] = this.vault.seal(provider, key);
      }
      if ((globalProvider === 'alpha' || globalProvider === 'twelve') &&
          !this.vault.read(globalProvider, credentials[globalProvider])) {
        throw new ValidationError('invalid_key');
      }
      const record = {
        ...current, version: version + 1, chinaEnabled, chinaWealthEnabled, bankEnabled, goldEnabled,
        globalProvider, autoSync, credentials,
      };
      db.insert(marketSettings).values(record)
        .onConflictDoUpdate({ target: marketSettings.familyId, set: record }).run();
      // Account-specific quotes must expire after settings changes. When gold remains enabled,
      // retain its public timestamp to prevent stale prices after unrelated changes.
      db.delete(marketCache).where(current.goldEnabled && goldEnabled
        ? ne(marketCache.instrument, instrument('xaus', GOLD_SPOT, family)) : undefined).run();
    });
    return this.get(family, now);
  }
}

// Keep the ledger record on the server. Only these public instrument fields
// are needed to resolve a provider's identifier.
export function holdingQuoteIdentity(provider: MarketProviderId, holding: HoldingRow) {
  const { type, symbol, exchange, chinaWealthRegCode, bankProvider, salesCode, currency } = holding;
  return { ...quoteIdentity(provider, { type, symbol, exchange, chinaWealthRegCode, bankProvider, salesCode }), currency };
}

export function instrument(provider: MarketProviderId, holding: Pick<HoldingRow, 'symbol' | 'exchange'> & { currency?: HoldingRow['currency'] }, family: FamilyRow) {
  return JSON.stringify([provider, holding.symbol.trim(), holding.exchange.trim(), holding.currency ?? family.currency]);
}

export function eligibility(config: Config, holding: HoldingRow, family: FamilyRow,
  summary?: Pick<HoldingComputedSummary, 'status' | 'quantity'>): Pick<HoldingMarketStatus, 'mode' | 'provider'> {
  if (summary?.status === 'settled') return { mode: 'settled', provider: null };
  const route = marketRoute(config, holding, family.currency);
  if (route.mode === 'ready' && summary && !summary.quantity) return { mode: 'missing_units', provider: route.provider };
  return route;
}
