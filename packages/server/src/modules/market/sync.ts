import {
  addDays, canMemberEditHolding, computeHoldingSummary, decimalUnits, MARKET_SYNC_TIME, mergeBankProduct,
  nowStampInTimeZone, quoteToValuation, replayHoldingEvents, retryableMarketFailure, todayInTimeZone,
  type MarketProviderId, type MarketQuote, type MarketSyncItem, type MarketSyncResult, type QuoteRequest,
} from '@family-finance/shared';
import { ProviderError } from '@family-finance/market';
import { eq } from 'drizzle-orm';
import type { DatabaseClient, DbExecutor } from '../../db/client';
import {
  holdingEvents, holdings, marketSettings, marketStatus, type FamilyRow, type HoldingRow,
} from '../../db/schema';
import { ForbiddenError, NotFoundError, ValidationError } from '../../http/errors';
import type { AuthenticatedUser } from '../../security/auth-hook';
import { findPrimaryFamily, findUserById } from '../auth/repository';
import { familyHoldingHistories, findFamilyHolding, listFamilyUsers, touchHoldingHistory, updateHoldingEventWithOptimisticLock } from '../holdings/repository';
import { appendHoldingEvent } from '../holdings/service';
import { MarketPreferences, eligibility, holdingQuoteIdentity, instrument, readConfig, type Config, type StatusRow } from './settings';
import { QuoteClient } from './quotes';

type Actor = Pick<AuthenticatedUser, 'id' | 'role' | 'familyId'>;
type Target = {
  holding: HoldingRow;
  provider: MarketProviderId;
  identity: ReturnType<typeof holdingQuoteIdentity>;
  key: string;
  previous?: StatusRow;
};

function editable(actor: Actor, holding: HoldingRow) {
  return actor.familyId === holding.familyId &&
    canMemberEditHolding({ actorUserId: actor.id, actorRole: actor.role, holding });
}

function due(previous: StatusRow | undefined, now: Date, timezone: string) {
  if (!previous) return true;
  const attempted = new Date(previous.lastAttemptAt);
  const elapsed = now.getTime() - attempted.getTime();
  // First use and catch-up after downtime do not require an open browser.
  const local = nowStampInTimeZone(timezone, now);
  const last = nowStampInTimeZone(timezone, attempted);
  const date = local.slice(0, 10);
  const slotDate = local.slice(11, 16) >= MARKET_SYNC_TIME ? date : addDays(date, -1);
  const slot = `${slotDate}T${MARKET_SYNC_TIME}:00`;
  if (last < slot) return true;
  if (previous.error === 'quota') return elapsed >= 60_000;
  if (previous.error && ['unavailable', 'fx_unavailable', 'no_data', 'conflict'].includes(previous.error)) {
    return elapsed >= 60 * 60_000;
  }
  return false;
}

function writeStatus(db: DbExecutor, target: Target, result: MarketSyncItem, now: Date) {
  const lastAttemptAt = now.toISOString();
  const data = {
    holdingId: target.holding.id, instrument: target.key, lastAttemptAt,
    lastSuccessAt: result.error ? target.previous?.lastSuccessAt ?? null : lastAttemptAt,
    quoteDate: result.date ?? target.previous?.quoteDate ?? null,
    error: result.error ?? null,
  };
  db.insert(marketStatus).values(data).onConflictDoUpdate({ target: marketStatus.holdingId, set: data }).run();
}

// Keep the published NAV distinct from an owner's manual valuation. Reuse the
// same quote even when a protected mark prevents writing a ledger event.
function saveBankNav(db: DbExecutor, holding: HoldingRow, latest: MarketQuote, today: string, cached: boolean) {
  const { bankProvider: bank, salesCode, currency, bankProduct: old } = holding;
  const nav = quoteToValuation({ ...holdingQuoteIdentity('banks', holding), date: latest.date }, latest);
  if (!bank || (currency !== 'CNY' && currency !== 'USD') || latest.provider !== 'banks' ||
      latest.kind !== 'nav' || latest.date > today || !nav || Number(nav.unitPrice) <= 0) {
    throw new ProviderError('invalid_data');
  }
  if (old && (old.bank !== bank || old.salesCode !== salesCode || old.currency !== currency)) {
    throw new ProviderError('conflict');
  }
  // The form preview may already have a newer disclosure or a same-date revision.
  if (old?.date && old.date > latest.date) throw new ProviderError('stale');
  if (old?.date === latest.date && old.unitPrice) {
    if (old.unitPrice === nav.unitPrice) return;
    if (cached && decimalUnits(old.unitPrice) !== decimalUnits(nav.unitPrice)) throw new ProviderError('stale');
  }
  const name = old?.name ?? latest.fundName;
  if (!name) return;
  const bankProduct = mergeBankProduct(old, {
    ok: true, bank, salesCode, currency, name, subShareCodes: [], date: latest.date, unitPrice: nav.unitPrice,
  });
  db.update(holdings).set({ bankProduct }).where(eq(holdings.id, holding.id)).run();
}

function applyQuotes(
  db: DbExecutor, family: FamilyRow, actor: Actor, target: Target,
  request: QuoteRequest, quotes: MarketQuote[], now: Date, rateFor?: (date: string) => string | undefined,
): MarketSyncItem {
  const { holding, provider, previous } = target;
  const holdingId = holding.id;
  const latest = quotes.at(-1)!;
  if (previous?.quoteDate && latest.date < previous.quoteDate) throw new ProviderError('stale');
  const history = db.select().from(holdingEvents).where(eq(holdingEvents.holdingId, holdingId))
    .orderBy(holdingEvents.seq).all();
  const activeEvents = history.filter((row) => !row.deletedAt);
  // Deliberately deleted observations are also respected on subsequent refreshes.
  const marks = history.filter((row) => row.type === 'valuation');
  const foreign = request.currency !== family.currency;
  // A holding reclassified as USD may have existing CNY marks. Keep their original denomination.
  const protectedDates = new Set(marks.filter((row) => !row.provider || row.deletedAt ||
    (foreign && !row.usdCnyRate)).map((row) => row.occurredOn));
  const automatic = new Map(marks.filter((row) => row.provider && !row.deletedAt).map((row) => [row.occurredOn, row]));
  const points = replayHoldingEvents(activeEvents, family.currency, holding.currency).points;
  const firstUnits = points.find((point) => point.quantity !== null)?.date;
  if (!firstUnits || latest.date < firstUnits) throw new ProviderError('no_data');
  const datedNav = provider === 'chinawealth' || provider === 'banks' ||
    (provider === 'eastmoney' && (holding.type === 'fund' || holding.type === 'etf'));
  let updated = false;
  for (const [index, data] of quotes.entries()) {
    if (data.date < firstUnits || protectedDates.has(data.date)) continue;
    const valuation = quoteToValuation({ ...request, date: data.date }, data);
    if (data.provider !== provider || !valuation || data.date > request.date || Number(data.unitPrice) <= 0) {
      throw new ProviderError('invalid_data');
    }
    const existing = automatic.get(data.date);
    // Archive closes fill holes only. A recorded observation may reflect a
    // different time of day, currency conversion or custom gold feed.
    if (provider === 'xaus' && data.kind === 'close' && existing) continue;
    // A rolling history loses its oldest predecessor at each refresh. Retain
    // a link only at that boundary, never after an explicit missing NAV.
    let previousQuoteDate: string | null = null;
    if (datedNav && index === 0 && data.previousQuoteDate === undefined && previous && existing?.provider === provider) {
      previousQuoteDate = existing.previousQuoteDate;
    } else if (datedNav && data.previousQuoteDate && data.previousQuoteDate === quotes[index - 1]?.date) {
      previousQuoteDate = data.previousQuoteDate;
    }
    // A spot refresh after a trade values the new weight. Keep the pre-trade
    // observation in place and only replace the latest mark for that weight.
    const weightChanged = data.kind === 'spot' && existing && activeEvents.some(event =>
      event.occurredOn === data.date && event.seq > existing.seq && event.quantity != null);
    if (existing && !weightChanged) {
      if (existing.provider === provider && existing.unitPrice === valuation.unitPrice &&
          existing.previousQuoteDate === previousQuoteDate) continue;
      // A corrected symbol or revised close may change an automatic mark. Reprice
      // in its original sequence, with the units held at that point in time.
      existing.unitPrice = valuation.unitPrice;
      const replay = replayHoldingEvents(activeEvents, family.currency, holding.currency);
      const adjusted = replay.events.find((row) => row.id === existing.id);
      if (!adjusted || replay.errors.length) throw new ProviderError('invalid_data');
      existing.amountCents = adjusted.amountCents;
      existing.usdAmountCents = adjusted.usdAmountCents ?? null;
      const changed = updateHoldingEventWithOptimisticLock(db, {
        ...existing, expectedVersion: existing.version, provider, previousQuoteDate, updatedAt: now.toISOString(),
      });
      if (!changed) throw new ProviderError('conflict');
      touchHoldingHistory(db, holding, actor.id, now.toISOString());
      updated = true;
      continue;
    }
    const usdCnyRate = rateFor?.(data.date);
    if (foreign && !usdCnyRate) {
      if (data.date === latest.date) throw new ProviderError('fx_unavailable');
      continue;
    }
    const append = (tx: DbExecutor) => appendHoldingEvent(tx, {
      holding, activeEvents, provider, previousQuoteDate: previousQuoteDate ?? undefined, actor, nowIso: now.toISOString(),
      currency: family.currency, today: request.date, draft: { ...valuation, amount: '', usdCnyRate },
    });
    // A historical price can make a later partial sale exceed the balance.
    // Isolate optional backfills so one incompatible date cannot block today's price.
    const backfill = data.date < latest.date && (datedNav || provider === 'xaus');
    let created;
    try {
      created = backfill ? db.transaction(append) : append(db);
    } catch (error) {
      if (backfill && error instanceof ValidationError) continue;
      throw error;
    }
    activeEvents.push(created);
    updated = true;
  }
  const manual = protectedDates.has(latest.date);
  return { holdingId, status: updated ? 'updated' : manual ? 'manual' : 'unchanged', date: latest.date };
}

export class MarketSync {
  readonly quotes: QuoteClient;
  readonly settings: MarketPreferences;
  private timer?: ReturnType<typeof setInterval>;
  private scheduled?: Promise<void>;
  private stopped = false;

  constructor(private readonly client: DatabaseClient, private readonly clock: () => Date,
    customUrl?: string, fetcher: typeof fetch = fetch, chinaWealthSignKey?: string, cmbAuthSn?: string) {
    this.settings = new MarketPreferences(client, customUrl, !!chinaWealthSignKey, !!cmbAuthSn);
    this.quotes = new QuoteClient(client, this.settings, fetcher, chinaWealthSignKey, cmbAuthSn);
  }

  start(reportError: () => void) {
    const tick = () => { void this.runScheduled().catch(reportError); };
    this.timer = setInterval(tick, 60_000);
    this.timer.unref();
    tick();
  }

  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
    await this.quotes.close();
    await this.scheduled?.catch(() => undefined);
  }

  runScheduled(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.scheduled) return this.scheduled;
    this.scheduled = this.schedule().finally(() => { this.scheduled = undefined; });
    return this.scheduled;
  }

  private async schedule() {
    const { db } = this.client;
    const family = findPrimaryFamily(db);
    if (!family) return;
    const config = this.settings.active(family.id);
    if (!config.autoSync || (!config.chinaEnabled && !config.chinaWealthEnabled && !config.bankEnabled &&
        !config.goldEnabled && config.globalProvider === 'off')) return;
    const admin = listFamilyUsers(db, family.id).find((u) => u.role === 'admin' && u.status === 'active');
    if (admin) await this.sync(family, admin, { automatic: true });
  }

  async sync(family: FamilyRow, actor: Actor, {
    holdingId, memberId, failedOnly = false, automatic = false,
  }: { holdingId?: string; memberId?: string; failedOnly?: boolean; automatic?: boolean }): Promise<MarketSyncResult> {
    const { db } = this.client;
    const config = this.settings.active(family.id);
    const now = this.clock();
    const today = todayInTimeZone(family.timezone, now);
    const statuses = new Map(db.select().from(marketStatus).all().map((row) => [row.holdingId, row]));
    if (holdingId) {
      const row = findFamilyHolding(db, family.id, holdingId);
      if (!row) throw new NotFoundError('理财产品不存在');
      if (!editable(actor, row)) throw new ForbiddenError();
    }
    // A minute tick should not load years of events for instruments already synced.
    const candidates = new Map<string, Target>();
    const histories = familyHoldingHistories(db, family.id, (holding) => {
      if (memberId && holding.ownerUserId !== memberId) return false;
      if ((holdingId && holdingId !== holding.id) || !editable(actor, holding)) return false;
      const { provider } = eligibility(config, holding, family);
      if (!provider) return false;
      const identity = holdingQuoteIdentity(provider, holding);
      if (this.settings.pausedUntil(provider, identity.exchange, now)) return false;
      const key = instrument(provider, identity, family);
      const row = statuses.get(holding.id);
      const previous = row?.instrument === key ? row : undefined;
      if (failedOnly && !retryableMarketFailure(previous?.error)) return false;
      if (automatic && !due(previous, now, family.timezone)) return false;
      candidates.set(holding.id, { holding, provider, identity, key, previous });
      return true;
    });
    const targets: Target[] = [];
    for (const { holding, events } of histories) {
      const summary = computeHoldingSummary(holding, events, today, family.currency);
      if (summary.quantity && summary.status === 'active') targets.push(candidates.get(holding.id)!);
    }
    if (!targets.length) return { items: [] };
    // Give skipped instruments the first slots when a rolling budget opens up.
    if (automatic) targets.sort((a, b) =>
      (a.previous?.lastSuccessAt ?? '').localeCompare(b.previous?.lastSuccessAt ?? ''));
    const items: MarketSyncItem[] = [];
    // One fetch per instrument, including failed requests. Limit simultaneous connections.
    const groups = new Map<string, Target[]>();
    for (const target of targets) {
      const group = groups.get(target.key) ?? [];
      group.push(target);
      groups.set(target.key, group);
    }
    const queue = groups.values();
    const worker = async () => {
      for (const group of queue) {
        if (this.stopped) break;
        const { provider, identity } = group[0]!;
        if (this.settings.pausedUntil(provider, identity.exchange, this.clock())) continue;
        items.push(...await this.refreshGroup(group, family, config, actor, today, (!!holdingId || failedOnly) && !automatic));
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (!this.stopped && readConfig(db, family.id).version === config.version) {
      db.update(marketSettings).set({ lastSyncAt: this.clock().toISOString() })
        .where(eq(marketSettings.familyId, family.id)).run();
    }
    return { items };
  }

  private async refreshGroup(group: Target[], family: FamilyRow, config: Config, actor: Actor, today: string, explicitRetry: boolean) {
    const { provider, identity, previous } = group[0]!;
    const request = { ...identity, date: today };
    const conflict = (id: string): MarketSyncItem => ({ holdingId: id, status: 'failed', error: 'conflict' });
    const current = (db: DbExecutor, target: Target) => {
      const row = findFamilyHolding(db, family.id, target.holding.id);
      const user = findUserById(db, actor.id);
      return readConfig(db, family.id).version === config.version && row && row.version === target.holding.version &&
        user?.status === 'active' && editable(user, row) ? row : undefined;
    };
    let data: Awaited<ReturnType<QuoteClient['get']>> | undefined;
    let rateFor: ((date: string) => string | undefined) | undefined;
    let failure: MarketSyncItem['error'];
    try {
      if (group.some((target) => current(this.client.db, target))) {
        // An explicit retry after a lagging close or error should check the source
        // again. Keep the shared request budget and in-flight deduplication.
        const retry = explicitRetry && !!(previous?.error || (previous?.quoteDate && previous.quoteDate < today));
        data = await this.quotes.get(family, config, provider, request, this.clock(), retry);
        if (provider === 'xaus' && group.some(t => t.holding.firstBoughtOn < today)) {
          const spot = data.quotes.at(-1)!;
          const closes = await this.quotes.goldCloses({ ...request, date: spot.date }, this.clock());
          data = { ...data, quotes: [...closes, spot] };
        }
        if ((provider === 'chinawealth' || provider === 'banks') && request.currency === 'USD' && family.currency === 'CNY') {
          rateFor = await this.quotes.usdCnyHistory(this.clock());
        }
      }
    } catch (e) {
      failure = e instanceof ProviderError ? e.code : 'unavailable';
    }
    return group.map((target): MarketSyncItem => {
      const id = target.holding.id;
      if (this.stopped || !current(this.client.db, target)) return conflict(id);
      const now = this.clock();
      if (data) {
        try {
          // Never hold a database lock across a network request. Commit prices
          // and status together only if ownership, settings and version still match.
          const committed = this.client.transactionImmediate((tx) => {
            const holding = current(tx, target);
            if (!holding) return conflict(id);
            if (provider === 'banks') saveBankNav(tx, holding, data.quotes.at(-1)!, today, data.cached);
            const result = applyQuotes(tx, family, actor, target, request, data.quotes, now, rateFor);
            writeStatus(tx, target, result, now);
            return { ...result, cached: data.cached };
          });
          if (provider === 'banks' && !data.cached && committed.status !== 'failed') {
            this.quotes.bankPreviews.synced(target.holding, data.quotes.at(-1)!);
          }
          return committed;
        } catch (e) {
          failure = e instanceof ProviderError ? e.code : e instanceof ValidationError ? 'invalid_data' : 'conflict';
        }
      }
      const result: MarketSyncItem = { holdingId: id, status: 'failed', error: failure ?? 'conflict' };
      writeStatus(this.client.db, target, result, now);
      return result;
    });
  }
}
