import { z } from 'zod';
import { MAX_HOLDING_NAME_LENGTH, MESSAGES } from './constants';
import { isBankSalesCode, isChinaWealthRegCode, isChinaWealthShareCode } from './instruments';
import { countChars, institutionNameSchema } from './validation';

export const bankSalesCodeSchema = z.string().trim().toUpperCase().refine(isBankSalesCode, MESSAGES.invalidSymbol);
export const BANK_MAPPING_FILE_LIMIT = 1000;

// Portable files identify the distributing institution by name, never by a ledger's private IDs.
export const bankMappingFileSchema = z.object({
  format: z.literal('family-finance.bank-mappings.v1'),
  items: z.array(z.object({
    institutionName: institutionNameSchema,
    salesCode: bankSalesCodeSchema,
    chinaWealthRegCode: z.string().trim().refine(isChinaWealthRegCode),
    symbol: z.string().trim().refine(isChinaWealthShareCode),
    name: z.string().trim().min(1).refine(s => !/[\u0000-\u001f]/.test(s) && countChars(s) <= MAX_HOLDING_NAME_LENGTH),
  }).strict()).min(1).max(BANK_MAPPING_FILE_LIMIT),
}).strict();

export type BankMappingFile = z.infer<typeof bankMappingFileSchema>;
export type BankMapping = BankMappingFile['items'][number] & { id: string; institutionId: string };
