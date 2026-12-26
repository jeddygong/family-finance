import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { and, eq, gt } from 'drizzle-orm';
import type { MemberRole, MemberStatus } from '@family-finance/shared';
import type { DatabaseClient } from '../db/client';
import { sessions, users } from '../db/schema';
import { ForbiddenError, UnauthorizedError } from '../http/errors';
import { hashToken } from './token';

export interface AuthenticatedUser {
  id: string;
  familyId: string;
  email: string;
  nickname: string;
  role: MemberRole;
  status: MemberStatus;
}

export interface AuthContext {
  sessionId: string;
  expiresAt: string;
  user: AuthenticatedUser;
}

declare module 'fastify' {
  interface FastifyRequest {
    authContext: AuthContext | null;
  }
}

export interface AuthHookOptions {
  dbClient: DatabaseClient;
  cookieName: string;
  now?: () => Date;
}

export const authHookPlugin = fp<AuthHookOptions>(
  async (app: FastifyInstance, options: AuthHookOptions) => {
    const getNow = options.now ?? (() => new Date());

    app.decorateRequest('authContext', null);

    app.addHook('onRequest', async (request) => {
      request.authContext = null;

      const rawToken = request.cookies?.[options.cookieName];
      if (!rawToken || typeof rawToken !== 'string') {
        return;
      }

      const tokenHash = hashToken(rawToken);
      const nowIso = getNow().toISOString();

      const matched = options.dbClient.db
        .select({
          sessionId: sessions.id,
          expiresAt: sessions.expiresAt,
          userId: users.id,
          familyId: users.familyId,
          email: users.email,
          nickname: users.nickname,
          role: users.role,
          status: users.status,
        })
        .from(sessions)
        .innerJoin(users, eq(sessions.userId, users.id))
        .where(
          and(
            eq(sessions.tokenHash, tokenHash),
            gt(sessions.expiresAt, nowIso),
            eq(users.status, 'active'),
          ),
        )
        .limit(1)
        .get();

      if (!matched) {
        return;
      }

      request.authContext = {
        sessionId: matched.sessionId,
        expiresAt: matched.expiresAt,
        user: {
          id: matched.userId,
          familyId: matched.familyId,
          email: matched.email,
          nickname: matched.nickname,
          role: matched.role,
          status: matched.status,
        },
      };
    });
  },
  {
    name: 'family-finance-auth-hook',
    dependencies: ['@fastify/cookie'],
  },
);

export function requireAuth(request: FastifyRequest): AuthContext {
  if (!request.authContext) {
    throw new UnauthorizedError('请先登录');
  }
  return request.authContext;
}

export function requireAdmin(request: FastifyRequest): AuthContext {
  const auth = requireAuth(request);
  if (auth.user.role !== 'admin') {
    throw new ForbiddenError('仅管理员可执行此操作');
  }
  return auth;
}

export async function requireAuthPreHandler(request: FastifyRequest): Promise<void> {
  requireAuth(request);
}

export async function requireAdminPreHandler(request: FastifyRequest): Promise<void> {
  requireAdmin(request);
}
