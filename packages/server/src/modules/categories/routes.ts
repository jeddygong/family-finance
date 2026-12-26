import type { FastifyInstance } from 'fastify';
import {
  requireAdmin,
  requireAdminPreHandler,
  requireAuth,
  requireAuthPreHandler,
} from '../../security/auth-hook';
import * as categoriesService from './service';

export async function categoriesRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/categories', { preHandler: requireAuthPreHandler }, async (request) => {
    const auth = requireAuth(request);
    return categoriesService.listCategories(app.dbClient, auth, app.now());
  });

  app.post(
    '/api/categories',
    { preHandler: requireAdminPreHandler },
    async (request, reply) => {
      const auth = requireAdmin(request);
      const created = categoriesService.createCategory(app.dbClient, auth, request.body);
      return reply.status(201).send(created);
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/categories/:id',
    { preHandler: requireAdminPreHandler },
    async (request) => {
      const auth = requireAdmin(request);
      return categoriesService.updateCategory(
        app.dbClient,
        auth,
        request.params.id,
        request.body,
        app.now(),
      );
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/categories/:id',
    { preHandler: requireAdminPreHandler },
    async (request) => {
      const auth = requireAdmin(request);
      return categoriesService.deleteCategory(
        app.dbClient,
        auth,
        request.params.id,
        app.now(),
      );
    },
  );
}
