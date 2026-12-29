import type { FastifyInstance } from 'fastify';
import { requireAuth, requireAuthPreHandler } from '../../security/auth-hook';
import * as transactionsService from './service';

export async function transactionsRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/transactions/recent', { preHandler: requireAuthPreHandler }, async (request) =>
    transactionsService.getRecentTransactions(app.dbClient, requireAuth(request).user, request.query, app.now()));

  app.get(
    '/api/transactions/day',
    { preHandler: requireAuthPreHandler },
    async (request) => {
      const auth = requireAuth(request);
      return transactionsService.getDaySummary(app.dbClient, auth, request.query, app.now());
    },
  );

  app.get(
    '/api/transactions/month',
    { preHandler: requireAuthPreHandler },
    async (request) => {
      const auth = requireAuth(request);
      return transactionsService.getMonthSummary(app.dbClient, auth, request.query, app.now());
    },
  );

  app.post(
    '/api/transactions',
    { preHandler: requireAuthPreHandler },
    async (request, reply) => {
      const auth = requireAuth(request);
      const result = transactionsService.createTransaction(
        app.dbClient,
        auth,
        request.body,
        app.now(),
      );
      return reply.status(result.statusCode).send(result.body);
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/transactions/:id',
    { preHandler: requireAuthPreHandler },
    async (request) => {
      const auth = requireAuth(request);
      return transactionsService.updateTransaction(
        app.dbClient,
        auth,
        request.params.id,
        request.body,
        app.now(),
      );
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/transactions/:id',
    { preHandler: requireAuthPreHandler },
    async (request) => {
      const auth = requireAuth(request);
      return transactionsService.deleteTransaction(
        app.dbClient,
        auth,
        request.params.id,
        app.now(),
      );
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/transactions/:id/restore',
    { preHandler: requireAuthPreHandler },
    async (request) => {
      const auth = requireAuth(request);
      return transactionsService.restoreTransaction(
        app.dbClient,
        auth,
        request.params.id,
        app.now(),
      );
    },
  );
}
