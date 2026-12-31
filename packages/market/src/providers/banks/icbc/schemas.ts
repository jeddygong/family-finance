import { z } from 'zod';
import { isIsoDate } from '@family-finance/shared';

const text = z.string().trim();
const flag = z.union([text, z.number().int()]).transform(String);
const amount = z.union([text, z.number().finite()]).nullish();

export const envelope = z.object({
  code: z.number().int(),
  data: z.unknown(),
  message: text.nullish(),
  msg: text.nullish(),
  captcha: z.unknown(),
  needCaptcha: z.unknown(),
});

export const products = z.object({
  list: z.array(z.object({
    prodId: text.min(1),
    prodName: text.min(1).max(256),
    enroFrid: text.nullish(),
    prodTemplateCode: flag.nullish(),
    saleTarget: flag.nullish(),
    currency: text.nullish(),
  })).max(20),
});

export type IcbcProduct = z.infer<typeof products>['list'][number];

const navRow = z.object({
  prodId: text.nullish(),
  prodName: text.nullish(),
  currency: text.nullish(),
  workDate: text.refine(isIsoDate),
  tableType: flag.pipe(z.enum(['0', '1', '2', '3', '4'])),
  value: amount,
  totValue: amount,
  salePrice: amount,
  buyPrice: amount,
});

export const navPage = z.object({
  list: z.array(navRow).max(500),
  pages: z.union([z.number().int(), text.regex(/^\d+$/).transform(Number)]).nullish(),
});
export type IcbcRow = z.infer<typeof navRow>;

export const organizations = z.array(z.object({
  enroFrid: text.nullish(),
  enroFrsn: text.nullish(),
}));

const reportList = z.array(z.object({
  prodId: text.nullish(),
  disclosePdfUrl: text.nullish(),
})).nullish();

export const reports = z.object({
  durationReport: reportList,
  othersReport: reportList,
  list: reportList,
});
