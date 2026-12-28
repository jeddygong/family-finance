import {
  MAX_CATEGORY_NAME_LENGTH,
  MAX_CSV_IMPORT_ROWS,
  MIN_CATEGORY_NAME_LENGTH,
  type CurrencyCode,
} from './constants';
import { isIsoDate } from './date';
import { categoryName } from './ledger';
import { centsToDecimalString, normalizeAmountText, toCents } from './money';
import type { CategoryRecord, TransactionRecord, TransactionType } from './types';
import { countChars, typeLabel, validateAmount, validateNote } from './validation';

const CSV_HEADERS = {
  'zh-CN': ['日期', '时间', '类型', '分类', '金额', '备注', '记录编号', '记账人'],
  en: ['Date', 'Time', 'Type', 'Category', 'Amount', 'Note', 'Record ID', 'Recorded By'],
} as const;
export type CsvLocale = keyof typeof CSV_HEADERS;
const EN_TYPE_LABELS = { income: 'Income', expense: 'Expense' } as const;

export interface ParsedImportCsvRow {
  id: string;
  occurredOn: string;
  occurredAt: string;
  type: TransactionType;
  categoryName: string;
  amountCents: number;
  note: string;
  recordedByNickname: string | null;
}

export interface CsvImportRowError {
  line: number;
  message: string;
}

export interface CsvImportValidationResult {
  ok: boolean;
  rows: ParsedImportCsvRow[];
  skippedDuplicateCount: number;
  totalErrorCount: number;
  errors: CsvImportRowError[];
}

export function csvEscape(value: unknown): string {
  const text = String(value ?? '');
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildFamilyCsvFilename(today: string, locale: CsvLocale = 'zh-CN'): string {
  const prefix = locale === 'en' ? 'family-finance-transactions' : '日账-家庭记录';
  return `${prefix}-${today.replace(/-/g, '')}.csv`;
}

export function formatFamilyTransactionsCsv(
  transactions: ReadonlyArray<TransactionRecord>,
  categories: ReadonlyArray<Pick<CategoryRecord, 'id' | 'name'>>,
  memberNicknamesById: ReadonlyMap<string, string> | Record<string, string>,
  currency?: CurrencyCode,
  locale: CsvLocale = 'zh-CN',
): string {
  const lookupNickname = (userId?: string): string => {
    if (!userId) return '';
    if (memberNicknamesById instanceof Map) {
      return memberNicknamesById.get(userId) ?? '';
    }
    return (memberNicknamesById as Record<string, string>)[userId] ?? '';
  };

  const sorted = transactions
    .filter((transaction) => !transaction.deletedAt)
    .slice()
    .sort((left, right) => {
      if (left.occurredOn !== right.occurredOn) {
        return left.occurredOn < right.occurredOn ? -1 : 1;
      }
      if (left.occurredAt !== right.occurredAt) {
        return left.occurredAt < right.occurredAt ? -1 : 1;
      }
      return left.id < right.id ? -1 : 1;
    });

  const lines: string[] = [CSV_HEADERS[locale].join(',')];
  for (const transaction of sorted) {
    const fields = [
      transaction.occurredOn,
      transaction.occurredAt.slice(11, 19),
      locale === 'en' ? EN_TYPE_LABELS[transaction.type] : typeLabel(transaction.type),
      categoryName(categories, transaction.categoryId),
      centsToDecimalString(transaction.amountCents, currency),
      transaction.note,
      transaction.id,
      lookupNickname(transaction.createdBy),
    ];
    lines.push(fields.map(csvEscape).join(','));
  }

  return `\uFEFF${lines.join('\r\n')}`;
}

export function parseCsvRows(rawCsv: string): string[][] {
  const normalizedInput = rawCsv.startsWith('\uFEFF') ? rawCsv.slice(1) : rawCsv;
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let insideQuotes = false;
  let cursor = 0;

  while (cursor < normalizedInput.length) {
    const char = normalizedInput[cursor] ?? '';
    if (insideQuotes) {
      if (char === '"') {
        if (normalizedInput[cursor + 1] === '"') {
          currentField += '"';
          cursor += 2;
          continue;
        }
        insideQuotes = false;
        cursor += 1;
        continue;
      }
      currentField += char;
      cursor += 1;
      continue;
    }

    if (char === '"' && currentField === '') {
      insideQuotes = true;
      cursor += 1;
      continue;
    }

    if (char === ',') {
      currentRow.push(currentField);
      currentField = '';
      cursor += 1;
      continue;
    }

    if (char === '\r' || char === '\n') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
      if (char === '\r' && normalizedInput[cursor + 1] === '\n') {
        cursor += 2;
      } else {
        cursor += 1;
      }
      continue;
    }

    currentField += char;
    cursor += 1;
  }

  if (insideQuotes) {
    throw new Error('CSV 引号未闭合');
  }

  if (currentField !== '' || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows;
}

function normalizeCsvTime(rawTime: string): string | null {
  const trimmed = rawTime.trim();
  if (/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(trimmed)) return trimmed;
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(trimmed)) return `${trimmed}:00`;
  return null;
}

function isCsvHeader(row: readonly string[]): boolean {
  // Legacy files omit the final recorder column.
  return (row.length === 7 || row.length === 8) && Object.values(CSV_HEADERS).some(
    (headers) => row.every((field, index) => field.trim() === headers[index]),
  );
}

function parseCsvType(value: string): TransactionType | null {
  if (value === typeLabel('income') || value === EN_TYPE_LABELS.income) return 'income';
  if (value === typeLabel('expense') || value === EN_TYPE_LABELS.expense) return 'expense';
  return null;
}

function isBlankRow(row: readonly string[]): boolean {
  return row.length === 1 && (row[0] ?? '').trim() === '';
}

export function validateAndParseImportCsv(
  rawCsv: string,
  options: {
    today: string;
    existingRecordIds: ReadonlySet<string>;
    currency?: CurrencyCode;
  },
): CsvImportValidationResult {
  let allRows: string[][];
  try {
    allRows = parseCsvRows(rawCsv);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'CSV 格式无法解析';
    return {
      ok: false,
      rows: [],
      skippedDuplicateCount: 0,
      totalErrorCount: 1,
      errors: [{ line: 1, message: reason }],
    };
  }

  const headerIndex = allRows.findIndex((row) => !isBlankRow(row));
  if (headerIndex === -1) {
    return {
      ok: false,
      rows: [],
      skippedDuplicateCount: 0,
      totalErrorCount: 1,
      errors: [{ line: 1, message: 'CSV 文件为空' }],
    };
  }

  const headerRow = allRows[headerIndex]!;
  if (!isCsvHeader(headerRow)) {
    return {
      ok: false,
      rows: [],
      skippedDuplicateCount: 0,
      totalErrorCount: 1,
      errors: [
        {
          line: headerIndex + 1,
          message: 'CSV 表头不匹配，请使用 7 列或 8 列的中文或英文表头',
        },
      ],
    };
  }

  const expectedColumnCount = headerRow.length;
  const dataRowCount = allRows.filter((row) => !isBlankRow(row)).length - 1;
  if (dataRowCount > MAX_CSV_IMPORT_ROWS) {
    return {
      ok: false,
      rows: [],
      skippedDuplicateCount: 0,
      totalErrorCount: 1,
      errors: [{ line: 1, message: `单次最多导入 ${MAX_CSV_IMPORT_ROWS} 行记录` }],
    };
  }

  const seenIds = new Set<string>(options.existingRecordIds);
  const parsedRows: ParsedImportCsvRow[] = [];
  const allErrors: CsvImportRowError[] = [];
  let skippedDuplicateCount = 0;

  for (let rowIndex = headerIndex + 1; rowIndex < allRows.length; rowIndex += 1) {
    const row = allRows[rowIndex] ?? [];
    if (isBlankRow(row)) continue;
    const lineNumber = rowIndex + 1;

    if (row.length !== expectedColumnCount) {
      allErrors.push({
        line: lineNumber,
        message: `列数不正确，期望 ${expectedColumnCount} 列，实际 ${row.length} 列`,
      });
      continue;
    }

    const rawDate = (row[0] ?? '').trim();
    const rawTime = (row[1] ?? '').trim();
    const rawType = (row[2] ?? '').trim();
    const rawCategory = (row[3] ?? '').trim();
    const rawAmount = (row[4] ?? '').trim();
    const rawNote = (row[5] ?? '').trim();
    const rawId = (row[6] ?? '').trim();
    const rawRecorder = (row[7] ?? '').trim();

    if (!rawId) {
      allErrors.push({ line: lineNumber, message: '缺少记录编号' });
      continue;
    }

    if (seenIds.has(rawId)) {
      skippedDuplicateCount += 1;
      continue;
    }

    if (!isIsoDate(rawDate)) {
      allErrors.push({ line: lineNumber, message: '日期格式不合法' });
      continue;
    }
    if (rawDate > options.today) {
      allErrors.push({ line: lineNumber, message: '不能导入未来日期的记录' });
      continue;
    }

    const normalizedTime = normalizeCsvTime(rawTime);
    if (!normalizedTime) {
      allErrors.push({ line: lineNumber, message: '时间格式不合法' });
      continue;
    }

    const parsedType = parseCsvType(rawType);
    if (!parsedType) {
      allErrors.push({ line: lineNumber, message: '类型必须为「收入」「支出」「Income」或「Expense」' });
      continue;
    }

    const categoryLength = countChars(rawCategory);
    if (
      /[\u0000-\u001F]/.test(rawCategory) ||
      categoryLength < MIN_CATEGORY_NAME_LENGTH ||
      categoryLength > MAX_CATEGORY_NAME_LENGTH
    ) {
      allErrors.push({ line: lineNumber, message: '分类名称需为 1–8 个字' });
      continue;
    }

    const amountError = validateAmount(rawAmount, options.currency);
    if (amountError) {
      allErrors.push({ line: lineNumber, message: amountError });
      continue;
    }

    const noteError = validateNote(rawNote);
    if (noteError) {
      allErrors.push({ line: lineNumber, message: noteError });
      continue;
    }

    seenIds.add(rawId);
    parsedRows.push({
      id: rawId,
      occurredOn: rawDate,
      occurredAt: `${rawDate}T${normalizedTime}`,
      type: parsedType,
      categoryName: rawCategory,
      amountCents: toCents(normalizeAmountText(rawAmount)),
      note: rawNote,
      recordedByNickname: rawRecorder || null,
    });
  }

  if (allErrors.length > 0) {
    return {
      ok: false,
      rows: [],
      skippedDuplicateCount: 0,
      totalErrorCount: allErrors.length,
      errors: allErrors.slice(0, 20),
    };
  }

  return {
    ok: true,
    rows: parsedRows,
    skippedDuplicateCount,
    totalErrorCount: 0,
    errors: [],
  };
}
