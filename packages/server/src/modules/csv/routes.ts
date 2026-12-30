import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z as zod } from 'zod';
import { MAX_UPLOAD_BYTES } from '../../app';
import { ValidationError } from '../../http/errors';
import { parseOrThrow } from '../../http/parse';
import {
  requireAdmin,
  requireAdminPreHandler,
  requireAuth,
  requireAuthPreHandler,
} from '../../security/auth-hook';
import * as csvService from './service';

const jsonCsvBodySchema = zod.object({
  csv: zod.string({ required_error: '请提供 CSV 内容' }),
});

async function extractCsvContent(request: FastifyRequest): Promise<string> {
  if (request.isMultipart()) {
    const file = await request.file();
    if (!file) {
      throw new ValidationError('请上传 CSV 文件');
    }
    const buffer = await file.toBuffer();
    if (buffer.byteLength > MAX_UPLOAD_BYTES) {
      throw new ValidationError('上传文件不能超过 5MB');
    }
    return buffer.toString('utf8');
  }

  if (typeof request.body === 'string') {
    if (Buffer.byteLength(request.body, 'utf8') > MAX_UPLOAD_BYTES) {
      throw new ValidationError('上传文件不能超过 5MB');
    }
    return request.body;
  }

  const parsed = parseOrThrow(jsonCsvBodySchema, request.body);
  if (Buffer.byteLength(parsed.csv, 'utf8') > MAX_UPLOAD_BYTES) {
    throw new ValidationError('上传文件不能超过 5MB');
  }
  return parsed.csv;
}

export async function csvRoutes(app: FastifyInstance): Promise<void> {
  app.addContentTypeParser(
    'text/csv',
    { parseAs: 'string', bodyLimit: MAX_UPLOAD_BYTES },
    (_request, payload, done) => {
      done(null, payload);
    },
  );

  app.get(
    '/api/transactions/export.csv',
    { preHandler: requireAuthPreHandler },
    async (request, reply) => {
      const auth = requireAuth(request);
      const query = parseOrThrow(zod.object({
        locale: zod.string().optional(),
        memberId: zod.string().trim().min(1).optional(),
      }), request.query);
      const locale = query.locale === 'en' ? 'en' : 'zh-CN';
      const { filename, content } = csvService.exportFamilyCsv(app.dbClient, auth, app.now(), locale, query.memberId);
      const fallback = locale === 'en' ? filename : 'family-finance-export.csv';
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header(
          'Content-Disposition',
          `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        )
        .send(content);
    },
  );

  app.post(
    '/api/transactions/import/csv',
    { preHandler: requireAdminPreHandler, bodyLimit: MAX_UPLOAD_BYTES },
    async (request) => {
      const auth = requireAdmin(request);
      const rawCsv = await extractCsvContent(request);
      return csvService.importFamilyCsv(app.dbClient, auth, rawCsv, app.now());
    },
  );
}
