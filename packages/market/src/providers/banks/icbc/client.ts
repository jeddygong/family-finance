import { constants } from 'node:crypto';
import https from 'node:https';
import { Readable } from 'node:stream';
import { checkStatus, readLimitedText } from '../../../http';
import { check, ProviderError } from '../../../provider';
import { envelope } from './schemas';

const API = 'https://papi.icbc.com.cn/icbc/iepa/portalinfo/finance/deposit/';
const agent = new https.Agent({
  // ICBC needs the legacy initial handshake. Require verified TLS 1.2+
  // and prohibit renegotiation. This agent is local to this bank.
  secureOptions: constants.SSL_OP_LEGACY_SERVER_CONNECT | constants.SSL_OP_NO_RENEGOTIATION,
  rejectUnauthorized: true,
  minVersion: 'TLSv1.2',
  maxSockets: 6,
});

const jsonHeaders = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'zh-CN,zh;q=0.9',
  'Content-Type': 'application/json;charset=UTF-8',
  Origin: 'https://www.icbc.com.cn',
  Referer: 'https://www.icbc.com.cn/webpage/finance/disclosure/?type=0',
};
const fileHeaders = { Accept: '*/*', Referer: 'https://www.icbc.com.cn/' };
type Endpoint = 'general/productList' | 'general/getNetValue' | 'consignment/getNetValueList' |
  'general/pageReport' | 'consignment/getAllReports' | 'consignment/getRegisterOrgInfoList';

interface RequestOptions {
  method: 'POST' | 'GET';
  headers: Record<string, string>;
  signal: AbortSignal;
  body?: string;
}

function bankRequest(url: string, { method, headers, signal, body }: RequestOptions): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method, signal, agent,
      headers: { ...headers, ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) },
    }, res => {
      const status = res.statusCode;
      if (status !== 200) {
        res.destroy();
        if (!status || status < 200 || status > 599) return reject(new ProviderError('invalid_data'));
        return resolve(new Response(null, { status }));
      }
      const length = res.headers['content-length'];
      resolve(new Response(Readable.toWeb(res), { headers: length ? { 'Content-Length': length } : {} }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function readPdf(response: Response) {
  const limit = 5 * 1024 * 1024;
  check(response.body && Number(response.headers.get('content-length')) <= limit);
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    check(bytes <= limit);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, bytes);
}

export class IcbcClient {
  private readonly visited = new Set<string>();

  constructor(private readonly fetcher: typeof fetch | undefined, readonly signal: AbortSignal) {}

  private async read<T>(url: string, consume: (response: Response) => Promise<T>, body?: string) {
    this.signal.throwIfAborted();
    const options: RequestOptions = {
      method: body ? 'POST' : 'GET', body,
      headers: body ? jsonHeaders : fileHeaders,
      signal: AbortSignal.any([AbortSignal.timeout(6500), this.signal]),
    };
    let response: Response | undefined;
    try {
      response = !this.fetcher || this.fetcher === globalThis.fetch
        ? await bankRequest(url, options)
        : await this.fetcher(url, { ...options, redirect: 'error', credentials: 'omit' });
      check(!response.redirected);
      checkStatus(response.status, false);
      check(response.status === 200);
      return await consume(response);
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError('unavailable');
    } finally {
      if (response?.body && !response.body.locked) await response.body.cancel().catch(() => {});
    }
  }

  async post(path: Endpoint, payload: Record<string, string | number>) {
    const text = await this.read(API + path, r => readLimitedText(r, 512 * 1024), JSON.stringify(payload));
    const json = envelope.parse(JSON.parse(text));
    check(json.code !== 429, 'quota');
    check(!json.captcha && !json.needCaptcha &&
      !/captcha|verify (?:that )?you are human|人机验证|验证码|访问受限|访问过于频繁/i.test(json.message ?? json.msg ?? ''), 'restricted');
    check(json.code === 0, 'unavailable');
    return json.data;
  }

  async report(link: string) {
    check(link.length <= 1024);
    const url = new URL(link.startsWith('//') ? 'https:' + link : link);
    check(url.origin === 'https://media.icbc.com.cn' && !url.username && !url.password &&
      url.pathname.startsWith('/apfs-default/finance/disclosure-report/') && !url.hash);
    // Bound distinct downloads per lookup. Some lists repeat the same PDF
    // with both an absolute URL and a protocol-relative URL.
    if (this.visited.size >= 3 || this.visited.has(url.href)) return;
    this.visited.add(url.href);
    return this.read(url.href, readPdf);
  }
}
