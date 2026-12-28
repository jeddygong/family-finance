import type { FastifyInstance } from 'fastify';
import { requireAuth, requireAuthPreHandler } from '../../security/auth-hook';
import { clearSessionCookie, setSessionCookie } from '../common';
import * as authService from './service';

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/bootstrap', async (request) => {
    return authService.getBootstrap(app.dbClient, request.authContext, app.now());
  });

  app.post('/api/setup', async (request, reply) => {
    const result = await authService.setupFamily(app.dbClient, request.body, app.now());
    setSessionCookie(app, reply, result.rawSessionToken);
    return reply.status(201).send(result.body);
  });

  app.post('/api/auth/login', async (request, reply) => {
    const result = await authService.login(app.dbClient, request.body, request.ip, app.now());
    setSessionCookie(app, reply, result.rawSessionToken);
    return reply.status(200).send(result.body);
  });

  app.post('/api/auth/logout', async (request, reply) => {
    authService.logout(app.dbClient, request.authContext);
    clearSessionCookie(app, reply);
    return reply.status(200).send({ ok: true });
  });

  app.get<{ Params: { token: string } }>('/api/auth/invites/:token', async (request) => {
    return authService.validateInviteToken(app.dbClient, request.params.token, app.now());
  });

  app.post<{ Params: { token: string } }>(
    '/api/auth/invites/:token/accept',
    async (request, reply) => {
      const result = await authService.acceptInvite(
        app.dbClient,
        request.params.token,
        request.body,
        app.now(),
      );
      setSessionCookie(app, reply, result.rawSessionToken);
      return reply.status(201).send(result.body);
    },
  );

  app.get<{ Params: { token: string } }>(
    '/api/auth/password-resets/:token',
    async (request) => {
      return authService.validatePasswordResetToken(
        app.dbClient,
        request.params.token,
        app.now(),
      );
    },
  );

  app.post<{ Params: { token: string } }>(
    '/api/auth/password-resets/:token/confirm',
    async (request, reply) => {
      const result = await authService.confirmPasswordReset(
        app.dbClient,
        request.params.token,
        request.body,
        app.now(),
      );
      clearSessionCookie(app, reply);
      return reply.status(200).send(result);
    },
  );

  app.patch(
    '/api/me/profile',
    { preHandler: requireAuthPreHandler },
    async (request) => {
      const auth = requireAuth(request);
      return authService.updateMyProfile(app.dbClient, auth, request.body);
    },
  );

  app.patch(
    '/api/me/preferences',
    { preHandler: requireAuthPreHandler },
    async (request) => {
      const auth = requireAuth(request);
      return authService.updateMyPreferences(app.dbClient, auth, request.body);
    },
  );

  app.post(
    '/api/me/password',
    { preHandler: requireAuthPreHandler },
    async (request) => {
      const auth = requireAuth(request);
      return authService.changeMyPassword(app.dbClient, auth, request.body);
    },
  );
}
