import { check, ProviderError, type ProviderInput } from './provider';

export function checkStatus(status: number, authenticated: boolean) {
  check(status !== 429, 'quota');
  check(status !== 401 && status !== 403, authenticated ? 'invalid_key' : 'unavailable');
  check(status !== 400, 'invalid_symbol');
  check(status !== 404, 'no_data');
  check(status >= 200 && status < 300, 'unavailable');
}

// Enforce the bound on decoded bytes too, including chunked and compressed replies.
export async function readLimitedText(response: Response, limit: number) {
  check(response.body && Number(response.headers.get('content-length')) <= limit);
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    check(size <= limit);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size).toString('utf8');
}

export async function download(input: ProviderInput, url: URL, authorization?: string): Promise<string> {
  const signal = AbortSignal.timeout(8_000);
  const limit = input.provider === 'eastmoney' ? 3 * 1024 * 1024 : 512 * 1024;
  const controller = new AbortController();
  try {
    const response = await (input.fetcher ?? fetch)(url, {
      headers: authorization ? { Authorization: authorization } : {},
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.any([signal, controller.signal, ...(input.signal ? [input.signal] : [])]),
    });
    checkStatus(response.status, Boolean(authorization) || input.provider === 'alpha');
    return await readLimitedText(response, limit);
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError('unavailable');
  } finally {
    controller.abort();
  }
}
