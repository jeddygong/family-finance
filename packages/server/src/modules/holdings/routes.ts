import { createFxRateLookup } from '@family-finance/market';
import { currencySchema, MESSAGES } from '@family-finance/shared';
import type { FastifyInstance } from 'fastify';
import { z as zod } from 'zod';
import { AppError, ValidationError } from '../../http/errors';
import { parseOrThrow } from '../../http/parse';
import {
  requireAdmin,
  requireAdminPreHandler,
  requireAuth,
  requireAuthPreHandler,
} from '../../security/auth-hook';
import { getFamilyOrThrow } from '../common';
import { deleteMapping, importMappings, listMappings, lookupMappings } from './bankMappings';
import * as holdingsService from './service';

export async function holdingsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/institutions', { preHandler: requireAuthPreHandler }, async (request) => {
    const auth = requireAuth(request);
    return holdingsService.listInstitutions(app.dbClient, auth, app.now());
  });

  app.post(
    '/api/institutions',
    { preHandler: requireAdminPreHandler },
    async (request, reply) => {
      const auth = requireAdmin(request);
      const created = holdingsService.createInstitution(app.dbClient, auth, request.body);
      return reply.status(201).send(created);
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/institutions/:id',
    { preHandler: requireAdminPreHandler },
    async (request) => {
      const auth = requireAdmin(request);
      return holdingsService.updateInstitution(
        app.dbClient,
        auth,
        request.params.id,
        request.body,
        app.now(),
      );
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/institutions/:id',
    { preHandler: requireAdminPreHandler },
    async (request) => {
      const auth = requireAdmin(request);
      return holdingsService.deleteInstitution(
        app.dbClient,
        auth,
        request.params.id,
        app.now(),
      );
    },
  );

  const mappingPath = '/api/holdings/bank-mappings';
  app.post(mappingPath + '/lookup', { preHandler: requireAuthPreHandler }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return lookupMappings(app.dbClient.db, requireAuth(request).user.familyId, request.body);
  });
  app.get(mappingPath, { preHandler: requireAdminPreHandler }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return listMappings(app.dbClient.db, requireAdmin(request).user.familyId);
  });
  app.post(mappingPath + '/import', { preHandler: requireAdminPreHandler }, async request =>
    importMappings(app.dbClient, requireAdmin(request).user.familyId, request.body));
  app.delete<{ Params: { id: string } }>(mappingPath + '/:id', { preHandler: requireAdminPreHandler }, async request =>
    deleteMapping(app.dbClient.db, requireAdmin(request).user.familyId, request.params.id));

  app.get('/api/holdings', { preHandler: requireAuthPreHandler }, async (request) => {
    const auth = requireAuth(request);
    return holdingsService.listHoldingsOverview(app.dbClient, auth, app.now(), request.query, app.market.settings);
  });

  app.get('/api/holdings/performance', { preHandler: requireAuthPreHandler }, async (request) => {
    const auth = requireAuth(request);
    return holdingsService.getHoldingsPerformance(app.dbClient, auth, app.now(), request.query);
  });

  const fxRateQuerySchema = zod.object({ from: currencySchema });
  const latestFxRate = createFxRateLookup();
  app.get('/api/holdings/usd-cny-rate', { preHandler: requireAuthPreHandler }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const family = getFamilyOrThrow(app.dbClient.db, requireAuth(request).user.familyId);
    if (family.currency !== 'CNY') throw new ValidationError(MESSAGES.usdCnyOnly);
    const quote = await latestFxRate('USD', 'CNY', app.now());
    if (!quote) {
      throw new AppError({ statusCode: 503, code: 'INTERNAL_ERROR', message: '暂时无法获取参考汇率，请手动填写汇率' });
    }
    return { rate: quote.rate, date: quote.date, source: quote.source };
  });

  app.get('/api/holdings/fx-rate', { preHandler: requireAuthPreHandler }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const { from } = parseOrThrow(fxRateQuerySchema, request.query);
    const family = getFamilyOrThrow(app.dbClient.db, requireAuth(request).user.familyId);
    if (from === family.currency) throw new ValidationError(MESSAGES.usdRateUnexpected);
    const quote = await latestFxRate(from, family.currency, app.now());
    if (!quote) {
      throw new AppError({ statusCode: 503, code: 'INTERNAL_ERROR', message: '暂时无法获取参考汇率，请手动填写汇率' });
    }
    return quote;
  });

  app.post('/api/holdings/valuations', { preHandler: requireAuthPreHandler }, async (request) => {
    const auth = requireAuth(request);
    return holdingsService.createBatchValuations(app.dbClient, auth, request.body, app.now());
  });

  app.put<{ Params: { id: string } }>(
    '/api/holdings/:id/daily-gain',
    { preHandler: requireAuthPreHandler },
    async request => holdingsService.setDailyGain(
      app.dbClient, requireAuth(request), request.params.id, request.body, app.now(),
    ),
  );

  app.get<{ Params: { id: string } }>(
    '/api/holdings/:id',
    { preHandler: requireAuthPreHandler },
    async (request) => {
      const auth = requireAuth(request);
      return holdingsService.getHoldingDetail(app.dbClient, auth, request.params.id, app.now(), app.market.settings);
    },
  );

  app.post('/api/holdings', { preHandler: requireAuthPreHandler }, async (request, reply) => {
    const auth = requireAuth(request);
    const created = holdingsService.createHolding(
      app.dbClient, auth, request.body, app.now(), app.market.settings, app.market.quotes.bankPreviews,
    );
    return reply.status(created.statusCode).send(created.body);
  });

  app.patch<{ Params: { id: string } }>(
    '/api/holdings/:id',
    { preHandler: requireAuthPreHandler },
    async (request) => {
      const auth = requireAuth(request);
      return holdingsService.updateHolding(
        app.dbClient,
        auth,
        request.params.id,
        request.body,
        app.now(),
        app.market.quotes.bankPreviews,
      );
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/holdings/:id',
    { preHandler: requireAuthPreHandler },
    async (request) => {
      const auth = requireAuth(request);
      return holdingsService.deleteHolding(app.dbClient, auth, request.params.id, app.now());
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/holdings/:id/restore',
    { preHandler: requireAuthPreHandler },
    async (request) => {
      const auth = requireAuth(request);
      return holdingsService.restoreHolding(app.dbClient, auth, request.params.id, app.now());
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/holdings/:id/events',
    { preHandler: requireAuthPreHandler },
    async (request, reply) => {
      const auth = requireAuth(request);
      const result = holdingsService.createHoldingEvent(
        app.dbClient,
        auth,
        request.params.id,
        request.body,
        app.now(),
      );
      return reply.status(result.statusCode).send(result.body);
    },
  );

  app.patch<{ Params: { id: string; eventId: string } }>(
    '/api/holdings/:id/events/:eventId',
    { preHandler: requireAuthPreHandler },
    async (request) => {
      const auth = requireAuth(request);
      return holdingsService.updateHoldingEvent(
        app.dbClient,
        auth,
        request.params.id,
        request.params.eventId,
        request.body,
        app.now(),
      );
    },
  );

  app.delete<{ Params: { id: string; eventId: string } }>(
    '/api/holdings/:id/events/:eventId',
    { preHandler: requireAuthPreHandler },
    async (request) => {
      const auth = requireAuth(request);
      return holdingsService.deleteHoldingEvent(
        app.dbClient,
        auth,
        request.params.id,
        request.params.eventId,
        app.now(),
      );
    },
  );

  app.post<{ Params: { id: string; eventId: string } }>(
    '/api/holdings/:id/events/:eventId/restore',
    { preHandler: requireAuthPreHandler },
    async (request) => {
      const auth = requireAuth(request);
      return holdingsService.restoreHoldingEvent(
        app.dbClient,
        auth,
        request.params.id,
        request.params.eventId,
        app.now(),
      );
    },
  );
}
