import type { FastifyInstance } from 'fastify';
import {
  requireAdmin,
  requireAdminPreHandler,
  requireAuth,
  requireAuthPreHandler,
} from '../../security/auth-hook';
import * as familyService from './service';

export async function familyRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/family', { preHandler: requireAuthPreHandler }, async (request) => {
    const auth = requireAuth(request);
    return familyService.getFamilyOverview(app.dbClient, auth);
  });

  app.patch('/api/family', { preHandler: requireAdminPreHandler }, async (request) => {
    const auth = requireAdmin(request);
    return familyService.updateFamily(app.dbClient, auth, request.body, app.now());
  });

  app.get('/api/family/invites', { preHandler: requireAdminPreHandler }, async (request) => {
    const auth = requireAdmin(request);
    return familyService.listInvites(app.dbClient, auth, app.now());
  });

  app.post(
    '/api/family/invites',
    { preHandler: requireAdminPreHandler },
    async (request, reply) => {
      const auth = requireAdmin(request);
      const created = familyService.createInvite(app.dbClient, auth, app.now());
      return reply.status(201).send(created);
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/family/invites/:id',
    { preHandler: requireAdminPreHandler },
    async (request) => {
      const auth = requireAdmin(request);
      return familyService.revokeInvite(app.dbClient, auth, request.params.id, app.now());
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/family/members/:id/reset-password-link',
    { preHandler: requireAdminPreHandler },
    async (request, reply) => {
      const auth = requireAdmin(request);
      const created = familyService.createMemberResetPasswordLink(
        app.dbClient,
        auth,
        request.params.id,
        app.now(),
      );
      return reply.status(201).send(created);
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/family/members/:id/role',
    { preHandler: requireAdminPreHandler },
    async (request) => {
      const auth = requireAdmin(request);
      return familyService.updateMemberRole(
        app.dbClient,
        auth,
        request.params.id,
        request.body,
      );
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/family/members/:id',
    { preHandler: requireAdminPreHandler },
    async (request) => {
      const auth = requireAdmin(request);
      return familyService.removeMember(app.dbClient, auth, request.params.id, app.now());
    },
  );
}
