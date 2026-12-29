import type { FastifyInstance } from 'fastify';
import { requireAuth, requireAuthPreHandler } from '../../security/auth-hook';
import * as accounts from './service';

type WithId = { Params: { id: string } };

export async function accountsRoutes(app: FastifyInstance) {
  const auth = { preHandler: requireAuthPreHandler };
  app.addHook('onRequest', async (_request, reply) => { reply.header('Cache-Control', 'no-store'); });

  app.get('/api/accounts', auth, async (request) =>
    accounts.listAccounts(app.dbClient, requireAuth(request).user, app.now()));
  app.get('/api/accounts/options', auth, async (request) =>
    accounts.listAccountOptions(app.dbClient, requireAuth(request).user));
  app.get('/api/accounts/wealth', auth, async (request) =>
    accounts.getWealth(app.dbClient, requireAuth(request).user, request.query, app.now()));
  app.get<WithId>('/api/accounts/:id', auth, async (request) =>
    accounts.getAccount(app.dbClient, requireAuth(request).user, request.params.id, app.now()));

  app.post('/api/accounts', auth, async (request, reply) => {
    const result = accounts.createAccount(app.dbClient, requireAuth(request).user, request.body, app.now());
    return reply.status(201).send(result);
  });
  app.patch<WithId>('/api/accounts/:id', auth, async (request) =>
    accounts.updateAccount(app.dbClient, requireAuth(request).user, request.params.id, request.body, app.now()));
  app.post<WithId>('/api/accounts/:id/adjustments', auth, async (request, reply) => {
    const result = accounts.adjustAccount(
      app.dbClient, requireAuth(request).user, request.params.id, request.body, app.now(),
    );
    return reply.status(201).send(result);
  });
  app.post('/api/accounts/transfers', auth, async (request, reply) => {
    const result = accounts.transferAccounts(app.dbClient, requireAuth(request).user, request.body, app.now());
    return reply.status(201).send(result);
  });
}
