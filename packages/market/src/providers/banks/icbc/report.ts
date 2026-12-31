import { isChinaWealthRegCode, isChinaWealthShareCode } from '@family-finance/shared';
import { ProviderError } from '../../../provider';
import type { IcbcClient } from './client';
import { extractPdfPagesItems, type PdfItem } from './pdf';
import { reports } from './schemas';

const registration = /^(?:产品)?登记编码$/;
const identity = /^(?:(?:产品)?登记编码|产品名称|产品代码)$/;

function isLabel(item: PdfItem) {
  return item.x < 280 && item.y > 60 && item.y < 700;
}

function inShareColumn(item: PdfItem) {
  return item.x >= 280 && item.x <= 440;
}

// Never carry a registration, currency or a share list to the next page.
// On a page with consecutive tables, a repeated identity label starts a
// new block. Incomplete blocks cannot contribute fields to their neighbours.
function productBlocks(items: PdfItem[]) {
  const blocks: PdfItem[][] = [];
  let block: PdfItem[] = [];
  const seen = new Set<string>();
  const ordered = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  for (const item of ordered) {
    const label = item.text.trim();
    if ((isLabel(item) && identity.test(label)) || (inShareColumn(item) && label === '份额代码')) {
      const key = registration.test(label) ? '登记编码' : label;
      if (seen.has(key) || seen.has('份额代码')) {
        // A multi-line cell can start slightly above its label. Keep its
        // registration number with this table, even on a shared page.
        const last = block.at(-1);
        const leadingId = key === '登记编码' && last && last.x >= 280 &&
          last.y - item.y <= 28 && isChinaWealthRegCode(last.text.trim());
        const next = leadingId ? block.splice(-1) : [];
        blocks.push(block);
        block = next;
        seen.clear();
      }
      seen.add(key);
    }
    block.push(item);
  }
  blocks.push(block);
  return blocks;
}

function fields(items: PdfItem[]) {
  const labels = items.filter(isLabel);
  return (pattern: RegExp) => {
    const i = labels.findIndex(it => pattern.test(it.text.trim()));
    const target = labels[i];
    if (!target) return;
    const above = labels[i - 1];
    const below = labels[i + 1];
    const upperY = above ? (above.y + target.y) / 2 : target.y + 28;
    const lowerY = below ? (below.y + target.y) / 2 : target.y - 28;
    return items.filter(it => it.x >= 280 && it.y <= upperY && it.y >= lowerY)
      .sort((a, b) => Math.abs(b.y - a.y) > 3 ? b.y - a.y : a.x - b.x)
      .map(it => it.text.trim()).join('') || undefined;
  };
}

function shares(items: PdfItem[]) {
  const header = items.find(it => it.text.trim() === '份额代码' && inShareColumn(it));
  const codes = new Set<string>();
  if (!header) return [];
  for (const item of items) {
    if (item.y >= header.y - 5) continue;
    const text = item.text.trim();
    if (item.y <= 50 || /^(?:报告期末穿透|第二章|计算结果保留)/.test(text)) break;
    if (inShareColumn(item) && text.length >= 5 && isChinaWealthShareCode(text) &&
      !isChinaWealthRegCode(text) && !/^\d+\.\d+$/.test(text)) codes.add(text);
  }
  return [...codes];
}

function matchingProduct(items: PdfItem[], code: string) {
  const field = fields(items);
  // Some registration cells include a separate two-line lookup instruction.
  // Strip only that known annotation, never arbitrary text or an extra ID.
  const reg = field(registration)?.replace(
    /\s*[(（]可在中国理财网\s*www\.chinawealth\.com\.cn\s*查询产品信息[)）]$/i, '',
  );
  if (!reg || !isChinaWealthRegCode(reg)) return;
  const subShareCodes = shares(items);
  if (field(/^产品代码$/) !== code && !subShareCodes.includes(code)) return;
  return {
    regCode: reg,
    registeredName: field(/^产品名称$/),
    currency: field(/^(?:募集币种|产品币种|投资及收益币种)$/),
    risk: field(/^产品风险等级$/)?.match(/(?:PR|R)\d/i)?.[0]?.toUpperCase(),
    style: field(/^(?:产品投资性质|投资性质|产品类型)$/),
    issuer: field(/^产品管理人$/),
    subShareCodes,
  };
}

export function parseReportMetadata(pages: PdfItem[][], code: string) {
  let match;
  for (const page of pages) {
    for (const block of productBlocks(page)) {
      const product = matchingProduct(block, code);
      if (!product) continue;
      // A sales code mentioned in two product tables is ambiguous.
      if (match) return;
      match = product;
    }
  }
  return match;
}

export function optionalMetadata(error: unknown) {
  if (error instanceof ProviderError && (error.code === 'quota' || error.code === 'restricted')) throw error;
  return undefined;
}

export async function fetchReport(api: IcbcClient, prodId: string, consignment: boolean) {
  const path = consignment ? 'consignment/getAllReports' : 'general/pageReport';
  const data = reports.parse(await api.post(path, { prodId, modelType: '0', pageIndex: 1, pageSize: 10 }));
  const candidates = [data.durationReport, data.othersReport, data.list].flatMap(items => items?.slice(0, 10) ?? []);
  for (const report of candidates) {
    if (report.prodId !== prodId || !report.disclosePdfUrl) continue;
    api.signal.throwIfAborted();
    try {
      const bytes = await api.report(report.disclosePdfUrl);
      if (!bytes) continue;
      const meta = parseReportMetadata(await extractPdfPagesItems(bytes, api.signal), prodId);
      if (meta) return meta;
    } catch (error) {
      // Skip unreadable documents without hiding a rate limit or denial.
      optionalMetadata(error);
    }
  }
}
