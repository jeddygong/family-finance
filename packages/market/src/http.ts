import { check, ProviderError, type ProviderInput } from './provider';

export function checkStatus(status: number, authenticated: boolean) {
  check(status !== 429, 'quota');
  check(status !== 403, 'restricted');
  check(status !== 401, authenticated ? 'invalid_key' : 'restricted');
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
  const text = Buffer.concat(chunks, size).toString('utf8');
  // Inspect only error text in JSON. A legitimate quote may echo any user-entered symbol.
  const prefix = text.slice(0, 4096);
  const challenge = /captcha|verify (?:that )?you are human|access denied|人机验证|验证码|访问受限|访问过于频繁/i;
  if (/^\s*(?:\{|\[)/.test(prefix)) {
    const messages = prefix.matchAll(/"(?:msg|message|error|description|errorMsg|retMsg|info)"\s*:\s*"([^"]*)"/gi);
    for (const [, message] of messages) check(!challenge.test(message!), 'restricted');
    check(!/"(?:captcha|needCaptcha|captchaRequired)"\s*:\s*(?:true|1|"[^"]+")/i.test(prefix), 'restricted');
  } else {
    check(!challenge.test(prefix), 'restricted');
  }
  return text;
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
