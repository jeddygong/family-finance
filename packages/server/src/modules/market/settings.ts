import {
  MARKET_PROVIDERS, mainlandListing, marketRoute, type HoldingComputedSummary, type HoldingMarketStatus,
  type MarketProviderId, type MarketSettings,
} from '@family-finance/shared';
import { eq, gt, lte } from 'drizzle-orm';
import { z } from 'zod';
import type { DatabaseClient, DbExecutor } from '../../db/client';
import {
  marketCache, marketRequests, marketSettings, marketStatus, type FamilyRow, type HoldingRow,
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
  globalProvider: z.enum(['off', 'yahoo', 'alpha', 'twelve', 'custom']),
  yahooAuthorized: z.boolean().optional(),
  autoSync: z.boolean(),
  keys: z.object({ twelve: apiKeySchema, alpha: apiKeySchema, custom: apiKeySchema }).strict().optional(),
}).strict();

export function readConfig(db: DbExecutor, familyId: string): Config {
  return db.select().from(marketSettings).where(eq(marketSettings.familyId, familyId)).get() ?? {
    familyId, version: 0, chinaEnabled: false, globalProvider: 'off', autoSync: true,
    credentials: {}, lastSyncAt: null,
  };
}

// Local ceilings include connection tests and failed calls. A provider can also
// enforce a stricter account limit, including usage by other apps.
const limits = {
  eastmoney: { limit: 200, perMinute: 10 },
  yahoo: { limit: 200, perMinute: 10 },
  twelve: { limit: 800, perMinute: 8 },
  alpha: { limit: 25, perMinute: 5 },
  custom: { limit: 800, perMinute: 20 },
};

function usage(db: DbExecutor, now: Date) {
  const requests = db.select().from(marketRequests)
    .where(gt(marketRequests.requestedAt, now.getTime() - 86_400_000)).all();
  const quotas = {} as MarketSettings['quotas'];
  for (const id of MARKET_PROVIDERS) {
    quotas[id] = { ...limits[id], used: 0 };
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

export class MarketPreferences {
  readonly vault: MarketCredentials;
  constructor(private readonly client: DatabaseClient, readonly customUrl?: string) {
    this.vault = new MarketCredentials(client.databasePath, customUrl);
  }

  get(family: FamilyRow, now: Date): MarketSettings {
    const config = readConfig(this.client.db, family.id);
    const { version, chinaEnabled, autoSync, globalProvider, lastSyncAt, credentials } = config;
    return {
      version, chinaEnabled, autoSync, globalProvider, lastSyncAt,
      customAvailable: !!this.customUrl,
      keys: {
        twelve: !!credentials.twelve,
        alpha: !!credentials.alpha,
        custom: !!credentials.custom,
      },
      quotas: usage(this.client.db, now).quotas,
    };
  }

  save(family: FamilyRow, raw: unknown, now: Date) {
    const input = parseOrThrow(inputSchema, raw);
    const { version, chinaEnabled, autoSync, globalProvider, keys } = input;
    this.client.transactionImmediate((db) => {
      const current = readConfig(db, family.id);
      if (version !== current.version) throw new ConflictError();
      if (globalProvider === 'yahoo' && current.globalProvider !== 'yahoo' && !input.yahooAuthorized) {
        throw new ValidationError('authorization_required');
      }
      if ((chinaEnabled && family.currency !== 'CNY') || (globalProvider === 'alpha' && family.currency !== 'USD')) {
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
      const record = { ...current, version: version + 1, chinaEnabled, globalProvider, autoSync, credentials };
      db.insert(marketSettings).values(record)
        .onConflictDoUpdate({ target: marketSettings.familyId, set: record }).run();
      // Never reuse the previous account's cached response. Quota counters survive changes.
      db.delete(marketCache).run();
    });
    return this.get(family, now);
  }
}

export function quoteIdentity(provider: MarketProviderId, holding: HoldingRow) {
  return {
    symbol: holding.symbol,
    exchange: provider === 'eastmoney' ? mainlandListing(holding) ?? holding.exchange : holding.exchange,
  };
}

export function instrument(provider: MarketProviderId, holding: Pick<HoldingRow, 'symbol' | 'exchange'>, family: FamilyRow) {
  return JSON.stringify([provider, holding.symbol.trim(), holding.exchange.trim(), family.currency]);
}

export function eligibility(config: Config, holding: HoldingRow, family: FamilyRow,
  summary?: Pick<HoldingComputedSummary, 'status' | 'quantity'>): Pick<HoldingMarketStatus, 'mode' | 'provider'> {
  if (summary?.status === 'settled') return { mode: 'settled', provider: null };
  const route = marketRoute(config, holding, family.currency);
  if (route.mode === 'ready' && summary && !summary.quantity) return { mode: 'missing_units', provider: route.provider };
  return route;
}

export function statusReader(db: DbExecutor, family: FamilyRow) {
  const config = readConfig(db, family.id);
  const statuses = new Map(db.select().from(marketStatus).all().map((row) => [row.holdingId, row]));
  return (holding: HoldingRow, summary: HoldingComputedSummary): HoldingMarketStatus => {
    const { provider, mode } = eligibility(config, holding, family, summary);
    const row = statuses.get(holding.id);
    const state = row && mode === 'ready' && provider && row.instrument === instrument(provider, quoteIdentity(provider, holding), family)
      ? row : null;
    return {
      provider, mode, autoSync: mode === 'ready' && config.autoSync,
      lastAttemptAt: state?.lastAttemptAt ?? null, lastSuccessAt: state?.lastSuccessAt ?? null,
      quoteDate: state?.quoteDate ?? null, error: state?.error ?? null,
    };
  };
}
