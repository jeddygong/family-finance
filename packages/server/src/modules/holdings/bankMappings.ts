import { randomUUID } from 'node:crypto';
import { bankMappingFileSchema, bankSalesCodeSchema, isWealthType, type BankMapping } from '@family-finance/shared';
import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { DatabaseClient, DbExecutor } from '../../db/client';
import { bankMappings, institutions, type HoldingRow } from '../../db/schema';
import { NotFoundError, ValidationError } from '../../http/errors';
import { parseOrThrow } from '../../http/parse';
import { listFamilyInstitutions } from './repository';

export const salesCodeSchema = z.union([z.string().trim().length(0), bankSalesCodeSchema]);
const lookupSchema = z.object({ institutionId: z.string().min(1), salesCode: bankSalesCodeSchema }).strict();

function insert(db: DbExecutor, row: Omit<typeof bankMappings.$inferInsert, 'id'>) {
  return db.insert(bankMappings).values({ id: randomUUID(), ...row }).onConflictDoNothing().run().changes;
}

// Save only explicit links. The same sales code can have more than one confirmed share class.
export function rememberBankMapping(db: DbExecutor, holding: HoldingRow) {
  const { familyId, institutionId, salesCode, chinaWealthRegCode, symbol, name } = holding;
  if (!isWealthType(holding.type) || !salesCode || !chinaWealthRegCode || !symbol) return;
  insert(db, { familyId, institutionId, salesCode, chinaWealthRegCode, symbol, name });
}

function read(db: DbExecutor, familyId: string, lookup?: z.infer<typeof lookupSchema>): { items: BankMapping[] } {
  const items = db.select({
    id: bankMappings.id, institutionId: bankMappings.institutionId, institutionName: institutions.name,
    salesCode: bankMappings.salesCode, chinaWealthRegCode: bankMappings.chinaWealthRegCode,
    symbol: bankMappings.symbol, name: bankMappings.name,
  }).from(bankMappings)
    .innerJoin(institutions, eq(institutions.id, bankMappings.institutionId))
    .where(and(
      eq(bankMappings.familyId, familyId), eq(institutions.familyId, familyId),
      lookup && eq(bankMappings.institutionId, lookup.institutionId),
      lookup && eq(bankMappings.salesCode, lookup.salesCode),
    ))
    .orderBy(asc(institutions.name), asc(bankMappings.salesCode), asc(bankMappings.chinaWealthRegCode), asc(bankMappings.symbol))
    .all();
  return { items };
}

export function lookupMappings(db: DbExecutor, familyId: string, input: unknown) {
  return read(db, familyId, parseOrThrow(lookupSchema, input));
}

export function listMappings(db: DbExecutor, familyId: string) {
  return read(db, familyId);
}

export function importMappings(client: DatabaseClient, familyId: string, input: unknown) {
  const { items } = parseOrThrow(bankMappingFileSchema, input);
  return client.transactionImmediate(db => {
    const byName = new Map(listFamilyInstitutions(db, familyId).map(row => [row.name, row.id]));
    let added = 0;
    for (const { institutionName, ...row } of items) {
      const institutionId = byName.get(institutionName);
      if (!institutionId) throw new ValidationError('请先添加文件中的所有销售机构');
      added += insert(db, { familyId, institutionId, ...row });
    }
    return { added, skipped: items.length - added };
  });
}

export function deleteMapping(db: DbExecutor, familyId: string, id: string) {
  const result = db.delete(bankMappings).where(and(eq(bankMappings.familyId, familyId), eq(bankMappings.id, id))).run();
  if (!result.changes) throw new NotFoundError();
  return { ok: true };
}
