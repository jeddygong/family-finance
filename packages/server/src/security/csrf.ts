import fp from 'fastify-plugin';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { NodeEnv } from '../config/env';
import { ForbiddenError } from '../http/errors';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const DEV_DEFAULT_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173'];

export interface CsrfGuardOptions {
  appOrigin: string;
  nodeEnv: NodeEnv;
  extraAllowedOrigins?: string[];
}

function parseOrigin(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

function readHeader(request: FastifyRequest, headerName: string): string | undefined {
  const value = request.headers[headerName];
  if (Array.isArray(value)) {
    return value[0];
  }
  return typeof value === 'string' ? value : undefined;
}

export function buildAllowedOrigins(options: CsrfGuardOptions): Set<string> {
  const origins = new Set<string>();
  const normalizedAppOrigin = parseOrigin(options.appOrigin);
  if (normalizedAppOrigin) {
    origins.add(normalizedAppOrigin);
  }
  if (options.nodeEnv === 'development') {
    for (const devOrigin of DEV_DEFAULT_ORIGINS) {
      origins.add(devOrigin);
    }
  }
  if (options.extraAllowedOrigins) {
    for (const extraOrigin of options.extraAllowedOrigins) {
      const normalized = parseOrigin(extraOrigin);
      if (normalized) {
        origins.add(normalized);
      }
    }
  }
  return origins;
}

export const csrfGuardPlugin = fp<CsrfGuardOptions>(
  async (app: FastifyInstance, options: CsrfGuardOptions) => {
    const allowedOrigins = buildAllowedOrigins(options);

    app.addHook('onRequest', async (request) => {
      if (!MUTATING_METHODS.has(request.method.toUpperCase())) {
        return;
      }

      const originHeader = readHeader(request, 'origin');
      if (originHeader !== undefined) {
        if (!allowedOrigins.has(originHeader)) {
          throw new ForbiddenError('跨站请求被拒绝');
        }
        return;
      }

      const refererHeader = readHeader(request, 'referer');
      if (refererHeader !== undefined) {
        const refererOrigin = parseOrigin(refererHeader);
        if (!refererOrigin || !allowedOrigins.has(refererOrigin)) {
          throw new ForbiddenError('跨站请求被拒绝');
        }
        return;
      }

      const secFetchSite = readHeader(request, 'sec-fetch-site')?.trim().toLowerCase();
      if (secFetchSite === 'same-origin') {
        return;
      }

      throw new ForbiddenError('缺少合法的同源请求头');
    });
  },
  { name: 'family-finance-csrf-guard' },
);
