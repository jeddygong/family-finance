import { addDays, decimalUnits, isIsoDate, todayInTimeZone, type CurrencyCode } from '@family-finance/shared';

const DAILY_RATES = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const MAX_BYTES = 64 * 1024;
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

// Only read one dated set of ECB daily observations. Never combine different
// days or evaluate XML entities. Allow for weekends and TARGET holidays.
function parseDailyTable(xml: string, now: Date): RateTable | null {
  if (xml.includes('<!') || xml.match(/<Cube\s+time=/g)?.length !== 1) return null;
  const observation = /<Cube\s+time=['"]([\d-]+)['"]\s*>([\s\S]*?)<\/Cube>/.exec(xml);
  const date = observation?.[1];
  const rows = observation?.[2];
  const today = todayInTimeZone('Europe/Berlin', now);
  if (!rows || !isIsoDate(date) || date > today || date < addDays(today, -7)) return null;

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

async function download(now: Date, fetcher: typeof fetch): Promise<RateTable | null> {
  const response = await fetcher(DAILY_RATES, {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_BYTES) {
    await response.body?.cancel();
    return null;
  }
  // Limit the decoded body even when content-length is absent or compressed.
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) return null;
    chunks.push(chunk);
  }
  return parseDailyTable(Buffer.concat(chunks, size).toString('utf8'), now);
}

// One lazy cache per server instance. A failed refresh must not quietly return
// an expired quote for a new purchase.
export function createFxRateLookup(fetcher: typeof fetch = fetch) {
  let cached: { expires: number; table: RateTable | null } | undefined;
  let pending: Promise<RateTable | null> | undefined;
  const loadTable = async (now: Date): Promise<RateTable | null> => {
    if (cached && now.getTime() < cached.expires) return cached.table;
    pending ??= download(now, fetcher).catch(() => null).then((table) => {
      cached = { table, expires: now.getTime() + (table ? CACHE_MS : RETRY_MS) };
      pending = undefined;
      return table;
    });
    return pending;
  };
  return async (from: CurrencyCode, to: CurrencyCode, now: Date): Promise<FxRate | null> => {
    if (from === to) return null;
    const table = await loadTable(now);
    return table ? crossRate(table, from, to) : null;
  };
}

export function createUsdRateLookup(fetcher: typeof fetch = fetch) {
  const lookup = createFxRateLookup(fetcher);
  return async (now: Date): Promise<UsdRate | null> => {
    const quote = await lookup('USD', 'CNY', now);
    return quote ? { rate: quote.rate, date: quote.date, source: quote.source } : null;
  };
}
