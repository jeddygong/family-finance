import { addDays, decimalUnits, isIsoDate, todayInTimeZone, type CurrencyCode } from '@family-finance/shared';

const DAILY_RATES = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const HISTORICAL_RATES = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml';
const MAX_BYTES = 64 * 1024;
const MAX_HISTORY_BYTES = 256 * 1024;
const CACHE_MS = 15 * 60_000;
const RETRY_MS = 60_000;
const EUR_UNIT = 100_000_000n;

export interface UsdRate {
  rate: string;
  date: string;
  source: 'ECB';
}

export interface FxRate extends UsdRate {
  from: CurrencyCode;
  to: CurrencyCode;
}

interface RateTable {
  date: string;
  rates: Map<string, bigint>;
}

// Both legs of a cross rate must belong to the same ECB observation.
function parseTable(date: string, rows: string): RateTable | null {
  const rates = new Map<string, bigint>();
  for (const match of rows.matchAll(/<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"]([^'"]+)['"]\s*\/>/g)) {
    const currency = match[1]!;
    const value = decimalUnits(match[2]!);
    if (!value || currency === 'EUR' || rates.has(currency)) return null;
    rates.set(currency, value);
  }
  if (rates.size === 0) return null;
  rates.set('EUR', EUR_UNIT);
  return { date, rates };
}

function parseTables(xml: string, now: Date): RateTable[] | null {
  if (xml.includes('<!')) return null;
  const count = xml.match(/<Cube\s+time=/g)?.length ?? 0;
  if (!count || count > 100) return null;
  const today = todayInTimeZone('Europe/Berlin', now);
  const tables: RateTable[] = [];
  const dates = new Set<string>();
  for (const [, date, rows] of xml.matchAll(/<Cube\s+time=['"]([\d-]+)['"]\s*>([\s\S]*?)<\/Cube>/g)) {
    if (!rows || !isIsoDate(date) || date > today || dates.has(date)) return null;
    const table = parseTable(date, rows);
    if (!table) return null;
    dates.add(date);
    tables.push(table);
  }
  // A malformed or nested observation must not be mistaken for a holiday.
  if (tables.length !== count) return null;
  return tables;
}

function crossRate(table: RateTable, from: CurrencyCode, to: CurrencyCode): FxRate | null {
  if (from === to) return null;
  const fromPerEur = table.rates.get(from);
  const toPerEur = table.rates.get(to);
  if (!fromPerEur || !toPerEur) return null;
  // Both prices are per EUR. Divide once, rounding target per source to six places.
  const scaled = (toPerEur * 1_000_000n + fromPerEur / 2n) / fromPerEur;
  if (!scaled) return null;
  const digits = scaled.toString().padStart(7, '0');
  return { from, to, rate: digits.slice(0, -6) + '.' + digits.slice(-6), date: table.date, source: 'ECB' };
}

async function download(url: string, maxBytes: number, fetcher: typeof fetch): Promise<string | null> {
  const response = await fetcher(url, {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    return null;
  }
  // Limit the decoded body even when content-length is absent or compressed.
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size).toString('utf8');
}

// Coalesce concurrent downloads. A failed refresh must not quietly return
// an expired quote for a new purchase or a historical NAV.
function cachedLookup<T>(load: (now: Date) => Promise<T | null>) {
  let cached: { expires: number; table: T | null } | undefined;
  let pending: Promise<T | null> | undefined;
  return async (now: Date): Promise<T | null> => {
    if (cached && now.getTime() < cached.expires) return cached.table;
    pending ??= load(now).catch(() => null).then((table) => {
      cached = { table, expires: now.getTime() + (table ? CACHE_MS : RETRY_MS) };
      pending = undefined;
      return table;
    });
    return pending;
  };
}

export function createFxRateLookup(fetcher: typeof fetch = fetch) {
  const loadTable = cachedLookup(async now => {
    const xml = await download(DAILY_RATES, MAX_BYTES, fetcher);
    const tables = xml ? parseTables(xml, now) : null;
    const table = tables?.length === 1 ? tables[0] : undefined;
    return table && table.date >= addDays(todayInTimeZone('Europe/Berlin', now), -7) ? table : null;
  });
  return async (from: CurrencyCode, to: CurrencyCode, now: Date): Promise<FxRate | null> => {
    if (from === to) return null;
    const table = await loadTable(now);
    return table ? crossRate(table, from, to) : null;
  };
}

/** Share one historical table for USD bank NAVs and per-gram gold conversions. */
export function createUsdCnyHistoryLookup(fetcher: typeof fetch = fetch) {
  const loadHistory = cachedLookup(async now => {
    const xml = await download(HISTORICAL_RATES, MAX_HISTORY_BYTES, fetcher);
    const tables = xml ? parseTables(xml, now) : null;
    if (!tables) return null;
    return new Map(tables.map(table => [table.date, table]));
  });
  return async (now: Date, to: CurrencyCode = 'CNY') => {
    const history = await loadHistory(now);
    // A missing currency in a published table is not an ECB holiday.
    const complete = history && [...history.values()].every(t => t.rates.has('USD') && t.rates.has(to));
    const today = todayInTimeZone('Europe/Berlin', now);
    const earliest = addDays(today, -90);
    return (date: string): string | undefined => {
      if (!history || !complete || !isIsoDate(date) || date > today || date < earliest) return;
      // TARGET holidays and weekends may leave the NAV date without an ECB observation.
      for (let offset = 0; offset <= 7; offset++) {
        const day = addDays(date, -offset);
        if (day < earliest) return;
        const table = history.get(day);
        if (table) return crossRate(table, 'USD', to)?.rate;
      }
    };
  };
}

export function createUsdRateLookup(fetcher: typeof fetch = fetch) {
  const lookup = createFxRateLookup(fetcher);
  return async (now: Date): Promise<UsdRate | null> => {
    const quote = await lookup('USD', 'CNY', now);
    return quote ? { rate: quote.rate, date: quote.date, source: quote.source } : null;
  };
}
