import { z } from 'zod';
import { check } from '../../../provider';

const text = z.string().trim().nullish();
const price = z.union([z.string().trim(), z.number().finite()]).nullish();
const identifier = z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9._/-]+$/);
const envelope = z.object({
  returnCode: z.union([z.string().trim().min(1), z.number().int()]).transform(String),
  body: z.unknown(),
});

// A business failure can arrive with HTTP 200. Only a successful response
// with a valid product list can establish that no exact match exists.
export function readBody(raw: unknown): unknown {
  const { returnCode, body } = envelope.parse(raw);
  check(returnCode !== '429', 'quota');
  check(returnCode !== '403', 'restricted');
  check(returnCode !== '401', 'invalid_key');
  check(returnCode === 'SUC0000', 'unavailable');
  return body;
}

const candidates = z.array(z.object({ prdCode: identifier }).passthrough()).max(100);
const fields = z.object({
  prdCode: identifier, prdName: text, prdBrief: text, currency: z.string().trim().min(1),
  regCode: text, comNam: text, risk: text, style: text,
});
const product = z.union([
  fields.extend({
    isSA: z.union([z.literal('1'), z.literal(1)]), funCod: identifier, saaCod: identifier,
  }),
  fields.extend({
    isSA: z.union([z.literal('0'), z.literal(0)]), funCod: text, saaCod: text,
  }),
]);
export type CmbProduct = z.infer<typeof product>;

export function readProduct(body: unknown, salesCode: string): CmbProduct {
  const matches = candidates.parse(body).filter(row => row.prdCode === salesCode);
  check(matches.length > 0, 'no_data');
  check(matches.length === 1, 'invalid_symbol');
  return product.parse(matches[0]);
}

export const values = z.object({
  data: z.array(z.object({
    zripInn: text, zripNbr: text, zsaaCod: text, prdCode: text, currency: text,
    znavDat: text, navDate: text, valueDate: text,
    znavVal: price, unitValue: price, unitNetValue: price,
  })).max(100),
});
