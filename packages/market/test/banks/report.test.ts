import { expect, it } from 'vitest';
import type { PdfItem } from '../../src/providers/banks/icbc/pdf';
import { parseReportMetadata } from '../../src/providers/banks/icbc/report';

function table(name: string, code: string, reg: string, shares: string[], top = 650): PdfItem[] {
  const rows = [
    ['产品登记编码', reg], ['产品名称', name], ['产品代码', code],
    ['募集币种', name === 'Alpha' ? '美元' : '人民币'], ['产品管理人', name + '理财公司'],
  ] as const;
  return [
    ...rows.flatMap(([label, value], i) => [
      { x: 130, y: top - i * 30, text: label }, { x: 350, y: top - i * 30, text: value },
    ]),
    { x: 350, y: top - 160, text: '份额代码' },
    ...shares.map((text, i) => ({ x: 350, y: top - 180 - i * 20, text })),
  ];
}

const alpha = table('Alpha', 'ALPHA1', 'Z7000000000001', ['ALPHA1', 'ALPHA2']);
const beta = table('Beta', 'BETA01', 'Z7000000000002', ['BETA01', 'BETA02'], 370);

it('selects the single matching block across a multi-product report, including a share-only match', () => {
  for (const pages of [[alpha, beta], [beta, alpha], [[...alpha, ...beta]]]) {
    expect(parseReportMetadata(pages, 'BETA02')).toEqual({
      registeredName: 'Beta', regCode: 'Z7000000000002', currency: '人民币',
      issuer: 'Beta理财公司', subShareCodes: ['BETA01', 'BETA02'],
    });
    expect(parseReportMetadata(pages, 'ALPHA1')?.subShareCodes).toEqual(['ALPHA1', 'ALPHA2']);
  }
});

it('does not combine separate registration and share table fragments or attach an ambiguous registration', () => {
  const fragment = beta.filter(it => it.y <= 210);
  const duplicate = table('Beta', 'BETA01', 'Z7000000000002', ['ALPHA2']);
  expect(parseReportMetadata([alpha, fragment], 'BETA02')).toBeUndefined();
  expect(parseReportMetadata([[...alpha, ...fragment]], 'BETA02')).toBeUndefined();
  expect(parseReportMetadata([alpha, duplicate], 'ALPHA2')).toBeUndefined();
  expect(parseReportMetadata([alpha], 'UNKNOWN')).toBeUndefined();
});

it('keeps a raised registration value with the second table on the same page', () => {
  const next = beta.map(item => item.text === 'Z7000000000002' ? { ...item, y: item.y + 14 } : item);
  expect(parseReportMetadata([[...alpha, ...next]], 'BETA01')).toMatchObject({
    regCode: 'Z7000000000002', subShareCodes: ['BETA01', 'BETA02'],
  });
});

it('requires a valid registration in the same table as the requested product', () => {
  const bad = table('Beta', 'BETA01', 'BADCODE', ['BETA02']);
  expect(parseReportMetadata([alpha, bad], 'BETA01')).toBeUndefined();
});

it('accepts the ICBC lookup note in the registration cell but rejects extra IDs', () => {
  const page = [
    { x: 396, y: 666, text: 'Z7000823001352' },
    { x: 138, y: 652, text: '产品登记编码' },
    { x: 315, y: 652, text: '(可在中国理财网www.chinawealth.com.cn查询' },
    { x: 411, y: 639, text: '产品信息)' },
    { x: 318, y: 613, text: '工银理财·天天鑫全球添益固收类(QDII)净值' },
    { x: 150, y: 607, text: '产品名称' },
    { x: 366, y: 600, text: '型美元理财产品(23GS8689)' },
    { x: 150, y: 570, text: '产品代码' },
    { x: 350, y: 570, text: '23GS8689' },
    { x: 150, y: 540, text: '募集币种' },
    { x: 350, y: 540, text: '美元' },
  ];
  expect(parseReportMetadata([page], '23GS8689')).toMatchObject({
    regCode: 'Z7000823001352', currency: '美元',
    registeredName: '工银理财·天天鑫全球添益固收类(QDII)净值型美元理财产品(23GS8689)',
  });
  page.push({ x: 451, y: 666, text: 'Z7000000000002' });
  expect(parseReportMetadata([page], '23GS8689')).toBeUndefined();
});
