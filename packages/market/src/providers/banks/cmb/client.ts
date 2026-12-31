import { createCipheriv } from 'node:crypto';
import { checkStatus, readLimitedText } from '../../../http';
import { check, type ProviderInput } from '../../../provider';
import { readBody, type CmbProduct } from './schemas';

const origin = 'https://cfweb.paas.cmbchina.com';
const appId = 'LB50.22_CFWebUI';
const page = { pageIndex: 1, pageSize: 30 };

function requestKey(authSn: string) {
  const chars = Buffer.from(authSn, 'base64').toString('utf8').split('');
  chars[0] = '9';
  chars[chars.length - 1] = '8';
  const key = Buffer.from(chars.join(''), 'utf8');
  check(key.length === 16, 'invalid_key');
  return key;
}

function headers(key: Buffer, code: string) {
  const timespan = Date.now().toString();
  const cipher = createCipheriv('sm4-ecb', key, null);
  cipher.setAutoPadding(true);
  const signature = Buffer.concat([
    cipher.update(`${appId}|${timespan}`, 'utf8'),
    cipher.final(),
  ]).toString('base64');
  return {
    Accept: 'application/json, text/plain, */*',
    'Content-Type': 'application/json;charset=UTF-8',
    Origin: origin,
    Referer: origin + '/personal/productdetail.aspx?code=' + code,
    'X-B3-BusinessId': 'LB502215022970',
    appId, timespan, signature,
  };
}

export function createCmbClient(input: ProviderInput) {
  check(input.cmbAuthSn, 'invalid_key');
  const key = requestKey(input.cmbAuthSn);
  const code = encodeURIComponent(input.request.symbol);
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000), ...(input.signal ? [input.signal] : [])]);

  async function post(path: string, payload?: object) {
    signal.throwIfAborted();
    const response = await (input.fetcher ?? fetch)(origin + '/api/' + path, {
      method: 'POST', headers: headers(key, code), signal, redirect: 'error', credentials: 'omit',
      body: payload && JSON.stringify(payload),
    });
    checkStatus(response.status, true);
    return readBody(JSON.parse(await readLimitedText(response, 512 * 1024)));
  }

  return {
    product: () => post('ProductInfo/getproductbyprdcode?prdCode=' + code),
    values(product: CmbProduct) {
      if (product.isSA === '1' || product.isSA === 1) {
        return post('ProductValue/getSAValueByPage', {
          saaCod: product.saaCod, funCod: product.funCod, ...page,
        });
      }
      return post('ProductValue/getProductValueByPage', { prdCode: product.prdCode, ...page });
    },
    close: () => controller.abort(),
  };
}
