import { addDays, decimalUnits, isIsoDate, todayInTimeZone } from '@family-finance/shared';

const DAILY_RATES = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const MAX_BYTES = 64 * 1024;
const CACHE_MS = 15 * 60_000;
const RETRY_MS = 60_000;

interface UsdRate {
  rate: string;
  date: string;
  source: 'ECB';
}

// Only read one dated set of ECB daily observations. Never combine different
// days or evaluate XML entities. Allow for weekends and TARGET holidays.
function parseDaily(xml: string, now: Date): UsdRate | null {
  if (xml.includes('<!') || xml.match(/<Cube\s+time=/g)?.length !== 1) return null;
  const observation = /<Cube\s+time=['"]([\d-]+)['"]\s*>([\s\S]*?)<\/Cube>/.exec(xml);
  const date = observation?.[1];
  const rows = observation?.[2];
  const today = todayInTimeZone('Europe/Berlin', now);
  if (!rows || !isIsoDate(date) || date > today || date < addDays(today, -7)) return null;

  const rates = new Map<string, bigint>();
  for (const match of rows.matchAll(/<Cube\s+currency=['"](USD|CNY)['"]\s+rate=['"]([^'"]+)['"]\s*\/>/g)) {
    const currency = match[1]!;
    const value = decimalUnits(match[2]!);
    if (!value || rates.has(currency)) return null;
    rates.set(currency, value);
  }
  const usd = rates.get('USD');
  const cny = rates.get('CNY');
  if (!usd || !cny) return null;

  // Both prices are per EUR. Divide once, rounding the CNY per USD to six places.
  const scaled = (cny * 1_000_000n + usd / 2n) / usd;
  if (!scaled) return null;
  const digits = scaled.toString().padStart(7, '0');
  return { rate: digits.slice(0, -6) + '.' + digits.slice(-6), date, source: 'ECB' };
}

async function download(now: Date): Promise<UsdRate | null> {
  const response = await fetch(DAILY_RATES, {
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
  return parseDaily(Buffer.concat(chunks, size).toString('utf8'), now);
}

// One lazy cache per server instance. A failed refresh must not quietly return
// an expired quote for a new purchase.
export function createUsdRateLookup() {
  let cached: { expires: number; quote: UsdRate | null } | undefined;
  let pending: Promise<UsdRate | null> | undefined;
  return async (now: Date) => {
    if (cached && now.getTime() < cached.expires) return cached.quote;
    pending ??= download(now).catch(() => null).then((quote) => {
      cached = { quote, expires: now.getTime() + (quote ? CACHE_MS : RETRY_MS) };
      pending = undefined;
      return quote;
    });
    return pending;
  };
}
