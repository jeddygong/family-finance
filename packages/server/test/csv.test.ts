import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestApp, TEST_ORIGIN } from './helpers/create-test-app';
import { setupAdminAndMember } from './helpers/api-client';

function buildMultipartCsv(filename: string, csvContent: string) {
  const boundary = '----RizhangTestBoundary7MA4YWxkTrZu0gW';
  const payload = [
    `--${boundary}`,
    `Content-Disposition: form-data; name="file"; filename="${filename}"`,
    'Content-Type: text/csv; charset=utf-8',
    '',
    csvContent,
    `--${boundary}--`,
    '',
  ].join('\r\n');
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    payload,
  };
}

describe('csv export & import module', () => {
  const apps: FastifyInstance[] = [];

  async function makeApp() {
    const app = await createTestApp({
      now: () => new Date('2026-05-10T08:00:00.000Z'),
    });
    apps.push(app);
    return app;
  }

  afterEach(async () => {
    while (apps.length > 0) {
      const app = apps.pop();
      if (app) await app.close();
    }
  });

  it('T16: exports 8-column UTF-8 BOM CSV with recorder nickname for any active member', async () => {
    const app = await makeApp();
    const { admin, member, categories } = await setupAdminAndMember(app);

    const food = categories.find((c) => c.type === 'expense' && c.name === '餐饮')!;
    const salary = categories.find((c) => c.type === 'income' && c.name === '工资')!;

    await admin.post('/api/transactions', {
      type: 'expense',
      amount: '28.50',
      categoryId: food.id,
      date: '2026-05-09',
      note: '早茶,含逗号',
    });
    await member.post('/api/transactions', {
      type: 'income',
      amount: '1000.00',
      categoryId: salary.id,
      date: '2026-05-10',
      note: '补贴',
    });
    const toDelete = await admin.post('/api/transactions', {
      type: 'expense',
      amount: '9.99',
      categoryId: food.id,
      date: '2026-05-10',
    });
    await admin.delete(`/api/transactions/${toDelete.json().transaction.id}`);

    const exportRes = await member.get('/api/transactions/export.csv');
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.headers['content-type']).toContain('text/csv; charset=utf-8');
    expect(exportRes.headers['content-disposition']).toContain(
      encodeURIComponent('日账-家庭记录-20260510.csv'),
    );

    const csvText = exportRes.body;
    expect(csvText.startsWith('\uFEFF')).toBe(true);
    const lines = csvText.slice(1).split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('日期,时间,类型,分类,金额,备注,记录编号,记账人');
    expect(lines[1]).toContain('2026-05-09');
    expect(lines[1]).toContain('支出,餐饮,28.50,"早茶,含逗号"');
    expect(lines[1]).toContain(',爸爸');
    expect(lines[2]).toContain('2026-05-10');
    expect(lines[2]).toContain('收入,工资,1000.00,补贴');
    expect(lines[2]).toContain(',妈妈');
  });

  it('TF8: imports v1 7-column & 8-column CSV with deduplication, auto-created custom categories, multipart upload, and atomic rollback on error', async () => {
    const app = await makeApp();
    const { admin, member, adminUser, memberUser } = await setupAdminAndMember(app);

    // Non-admin cannot import CSV
    const memberAttempt = await member.post('/api/transactions/import/csv', {
      csv: '日期,时间,类型,分类,金额,备注,记录编号\n',
    });
    expect(memberAttempt.statusCode).toBe(403);

    // v1 7-column CSV with a brand-new custom category "咖啡"
    const v1Csv = [
      '\uFEFF日期,时间,类型,分类,金额,备注,记录编号',
      '2026-05-01,09:15:00,支出,餐饮,32.00,早餐,v1-rec-001',
      '2026-05-02,14:20:00,支出,咖啡,18.50,拿铁,v1-rec-002',
      '2026-05-03,18:00:00,收入,工资,5000.00,五月工资,v1-rec-003',
    ].join('\r\n');

    // First import via multipart file upload
    const multipart = buildMultipartCsv('v1-export.csv', v1Csv);
    const import1 = await app.inject({
      method: 'POST',
      url: '/api/transactions/import/csv',
      headers: {
        origin: TEST_ORIGIN,
        cookie: admin.cookieHeader!,
        'content-type': multipart.contentType,
      },
      payload: multipart.payload,
    });
    expect(import1.statusCode).toBe(200);
    expect(import1.json()).toEqual({ importedCount: 3, skippedDuplicateCount: 0 });

    // Custom category "咖啡" was auto-created
    const catsRes = await admin.get('/api/categories');
    expect(
      catsRes.json().items.some((c: { name: string; type: string }) => c.name === '咖啡' && c.type === 'expense'),
    ).toBe(true);

    // Second import of identical CSV skips all 3 duplicates
    const import2 = await admin.post('/api/transactions/import/csv', { csv: v1Csv });
    expect(import2.statusCode).toBe(200);
    expect(import2.json()).toEqual({ importedCount: 0, skippedDuplicateCount: 3 });

    // Even if one imported record is soft-deleted, re-importing skips its ID
    await admin.delete('/api/transactions/v1-rec-001');
    const importAfterSoftDelete = await admin.post('/api/transactions/import/csv', { csv: v1Csv });
    expect(importAfterSoftDelete.statusCode).toBe(200);
    expect(importAfterSoftDelete.json()).toEqual({ importedCount: 0, skippedDuplicateCount: 3 });

    // 8-column CSV assigns matched member nickname and falls back to importing admin
    const familyCsv = [
      '日期,时间,类型,分类,金额,备注,记录编号,记账人',
      '2026-05-04,10:00:00,支出,餐饮,22.00,成员记的,fam-rec-001,妈妈',
      '2026-05-04,11:00:00,支出,餐饮,15.00,未知人记的,fam-rec-002,陌生人',
    ].join('\n');
    const importFamily = await admin.post('/api/transactions/import/csv', { csv: familyCsv });
    expect(importFamily.statusCode).toBe(200);
    expect(importFamily.json()).toEqual({ importedCount: 2, skippedDuplicateCount: 0 });

    const day4 = await admin.get('/api/transactions/day?date=2026-05-04');
    const items = day4.json().items as Array<{ id: string; createdBy: string }>;
    expect(items.find((item) => item.id === 'fam-rec-001')?.createdBy).toBe(memberUser.id);
    expect(items.find((item) => item.id === 'fam-rec-002')?.createdBy).toBe(adminUser.id);

    // Invalid CSV with mixed valid + invalid row rolls back atomically (0 rows written)
    const badCsv = [
      '日期,时间,类型,分类,金额,备注,记录编号',
      '2026-05-06,09:00:00,支出,新分类不该创建,10.00,合法行,bad-batch-001',
      '2026-05-06,09:30:00,支出,餐饮,-5.00,非法金额,bad-batch-002',
    ].join('\n');
    const importBad = await admin.post('/api/transactions/import/csv', { csv: badCsv });
    expect(importBad.statusCode).toBe(400);
    expect(importBad.json().fieldErrors).toHaveLength(1);
    expect(importBad.json().fieldErrors[0].field).toBe('line:3');

    // Confirm atomic rollback: day 2026-05-06 has 0 rows and category "新分类不该创建" does not exist
    expect((await admin.get('/api/transactions/day?date=2026-05-06')).json().items).toHaveLength(0);
    const catsAfterBad = await admin.get('/api/categories');
    expect(
      catsAfterBad.json().items.some((c: { name: string }) => c.name === '新分类不该创建'),
    ).toBe(false);
  });
});
