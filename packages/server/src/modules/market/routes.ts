import type { MarketCapabilities } from '@family-finance/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parseOrThrow } from '../../http/parse';
import { requireAdmin, requireAdminPreHandler, requireAuth, requireAuthPreHandler } from '../../security/auth-hook';
import { getFamilyOrThrow } from '../common';

const syncInput = z.object({
  holdingId: z.string().trim().min(1).optional(),
  memberId: z.string().trim().min(1).optional(),
  failedOnly: z.boolean().optional(),
}).strict();

export async function marketRoutes(app: FastifyInstance) {
  const admin = { preHandler: requireAdminPreHandler };
  app.addHook('onRequest', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); });
  app.get('/api/market/capabilities', { preHandler: requireAuthPreHandler }, async (request): Promise<MarketCapabilities> => {
    const { chinaEnabled, chinaWealthEnabled, bankEnabled, cmbAvailable, goldEnabled, globalProvider, autoSync } =
      app.market.settings.active(requireAuth(request).user.familyId);
    return { chinaEnabled, chinaWealthEnabled, bankEnabled, cmbAvailable, goldEnabled, globalProvider, autoSync };
  });
  app.get('/api/market/settings', admin, async (request) => {
    const family = getFamilyOrThrow(app.dbClient.db, requireAdmin(request).user.familyId);
    return app.market.settings.get(family, app.now());
  });
  app.put('/api/market/settings', admin, async (request) => {
    const family = getFamilyOrThrow(app.dbClient.db, requireAdmin(request).user.familyId);
    return app.market.settings.save(family, request.body, app.now());
  });
  app.post('/api/market/test', admin, async (request) => {
    const family = getFamilyOrThrow(app.dbClient.db, requireAdmin(request).user.familyId);
    return app.market.quotes.test(family, request.body, app.now());
  });
  app.post('/api/market/china-lookup', admin, async (request) => {
    const family = getFamilyOrThrow(app.dbClient.db, requireAdmin(request).user.familyId);
    return app.market.quotes.lookupChina(family, request.body, app.now());
  });
  app.post('/api/market/fund-preview', { preHandler: requireAuthPreHandler }, async (request) => {
    const family = getFamilyOrThrow(app.dbClient.db, requireAuth(request).user.familyId);
    return app.market.quotes.previewFund(family, request.body, app.now());
  });
  app.post('/api/market/bank-preview', { preHandler: requireAuthPreHandler }, async (request) => {
    const family = getFamilyOrThrow(app.dbClient.db, requireAuth(request).user.familyId);
    return app.market.quotes.previewDistributor(family, request.body, app.now());
  });
  app.post('/api/market/chinawealth-preview', { preHandler: requireAuthPreHandler }, async (request) => {
    const family = getFamilyOrThrow(app.dbClient.db, requireAuth(request).user.familyId);
    return app.market.quotes.previewBank(family, request.body, app.now());
  });
  app.post('/api/market/sync', { preHandler: requireAuthPreHandler }, async (request) => {
    const { user } = requireAuth(request);
    const family = getFamilyOrThrow(app.dbClient.db, user.familyId);
    return app.market.sync(family, user, parseOrThrow(syncInput, request.body ?? {}));
  });
}
