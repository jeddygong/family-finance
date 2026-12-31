import {
  constants, createCipheriv, createHash, createPrivateKey, generateKeyPair, privateDecrypt, randomBytes, sign,
} from 'node:crypto';
import { promisify } from 'node:util';
import { checkStatus, readLimitedText } from '../http';
import { check, ProviderError, type ProviderInput } from '../provider';

const origin = 'https://xinxipilu.chinawealth.com.cn';
const root = origin + '/lcxp-platService';
const createPair = promisify(generateKeyPair);

type Query = { prodRegCode: string; subShareCode?: string };

function readData(text: string): unknown {
  let reply;
  try {
    reply = JSON.parse(text);
  } catch {
    throw new ProviderError('invalid_data');
  }
  check(reply?.code !== 429, 'quota');
  check(reply?.code !== 403 && reply?.code !== 401, 'restricted');
  check(reply?.code === 200, 'unavailable');
  check(reply.data != null, 'no_data');
  return reply.data;
}

// Each public lookup uses a fresh session. Never persist or forward cookies,
// session material or raw responses. Fail closed if the service rejects a request.
export async function queryChinaWealth(input: ProviderInput, query: Query, pageSize = 10): Promise<unknown> {
  const signKey = input.chinaWealthSignKey;
  check(signKey, 'unavailable');
  const controller = new AbortController();
  const signal = AbortSignal.any([AbortSignal.timeout(12_000), controller.signal, ...(input.signal ? [input.signal] : [])]);
  const cookies = new Map<string, string>();
  const post = async (path: string, body: string, headers: Record<string, string>, limit: number) => {
    signal.throwIfAborted();
    const response = await (input.fetcher ?? fetch)(root + path, {
      method: 'POST', body, signal, redirect: 'error', credentials: 'omit',
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json;charset=UTF-8',
        Origin: origin,
        Referer: origin + '/queryMenu/prodType/prodTypeDetail?prodRegCode=' + query.prodRegCode,
        ...(cookies.size ? { Cookie: [...cookies.values()].join('; ') } : {}),
        ...headers,
      },
    });
    checkStatus(response.status, false);
    for (const header of response.headers.getSetCookie()) {
      const pair = header.split(';', 1)[0]!;
      const index = pair.indexOf('=');
      if (index > 0) cookies.set(pair.slice(0, index), pair);
    }
    return readLimitedText(response, limit);
  };

  try {
    signal.throwIfAborted();
    const { publicKey, privateKey } = await createPair('rsa', { modulusLength: 2048 });
    const clientKey = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    const wrapped = await post('/m/n', clientKey, {}, 4096);
    const session = privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(wrapped, 'base64'));
    const aesKey = Buffer.from(session.toString('utf8'), 'base64');
    check([16, 24, 32].includes(aesKey.length), 'unavailable');

    // The disclosure platform defines the wire format for these two messages.
    function encode(payload: object) {
      const plain = JSON.stringify(payload);
      const cipher = createCipheriv('aes-' + aesKey.length * 8 + '-ecb', aesKey, null);
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]).toString('base64');
      const nonce = randomBytes(10).toString('hex');
      const timestamp = Date.now().toString();
      const digest = createHash('sha256')
        .update('data=' + body + '&nonce=' + nonce + '&timestamp=' + timestamp + '&signKey=' + signKey).digest('hex');
      return { plain, body, headers: { 'X-Nonce': nonce, 'X-Timestamp': timestamp, 'X-Sign': digest } };
    }

    const init = encode({});
    const license = readData(await post('/product/getInitData', init.body, init.headers, 32_768));
    check(typeof license === 'string' && license.length > 0, 'unavailable');
    const der = Buffer.from(license.replace(/-----[^-]+-----/g, ''), 'base64');
    const signingKey = (() => {
      try { return createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }); }
      catch { return createPrivateKey({ key: der, format: 'der', type: 'pkcs1' }); }
    })();
    check(signingKey.asymmetricKeyType === 'rsa', 'unavailable');
    const path = query.subShareCode ? '/product/getNetValueList' : '/product/getProductDetail';
    const message = encode({ ...query, ...(query.subShareCode ? { timeType: '1' } : {}), pageNum: 1, pageSize });
    const signature = sign('RSA-SHA256', Buffer.from(message.plain), signingKey).toString('base64');
    return readData(await post(path, message.body, { ...message.headers, signature }, 3 * 1024 * 1024));
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError('unavailable');
  } finally {
    controller.abort();
  }
}
