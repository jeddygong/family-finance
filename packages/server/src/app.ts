import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { DEFAULT_TIMEZONE, todayInTimeZone } from '@family-finance/shared';
import { parseEnv, type AppEnv } from './config/env';
import { createDatabase, type DatabaseClient } from './db/client';
import { families } from './db/schema';
import { registerErrorHandler } from './http/error-handler';
import { accountsRoutes } from './modules/accounts/routes';
import { authRoutes } from './modules/auth/routes';
import { categoriesRoutes } from './modules/categories/routes';
import { csvRoutes } from './modules/csv/routes';
import { familyRoutes } from './modules/family/routes';
import { holdingsRoutes } from './modules/holdings/routes';
import { marketRoutes } from './modules/market/routes';
import { MarketSync } from './modules/market/sync';
import { transactionsRoutes } from './modules/transactions/routes';
import { authHookPlugin } from './security/auth-hook';
import { csrfGuardPlugin } from './security/csrf';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export const PINO_REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.password_hash',
  '*.currentPassword',
  '*.newPassword',
  '*.token',
  '*.rawToken',
  '*.tokenHash',
  '*.token_hash',
  '*.cookie',
  '*.note',
  '*.amount',
  '*.amountCents',
  '*.amount_cents',
  '*.openingAmount',
  '*.openingCents',
  '*.balanceCents',
  '*.apiKey',
  'MARKET_CMB_AUTH_SN', '*.MARKET_CMB_AUTH_SN', 'cmbAuthSn', '*.cmbAuthSn',
  'MARKET_CHINAWEALTH_SIGN_KEY', '*.MARKET_CHINAWEALTH_SIGN_KEY', 'chinaWealthSignKey', '*.chinaWealthSignKey',
  'signature', '*.signature',
  '*.keys',
  '*.credentials',
  'req.body.keys',
  'req.body.apiKey',
];

declare module 'fastify' {
  interface FastifyInstance {
    env: AppEnv;
    dbClient: DatabaseClient;
    market: MarketSync;
    now: () => Date;
  }
}

export interface BuildServerOptions {
  marketFetch?: typeof fetch;
  env?: Partial<Record<keyof AppEnv, unknown>>;
  dbClient?: DatabaseClient;
  migrationsFolder?: string;
  staticDir?: string | false;
  extraAllowedOrigins?: string[];
  disableRateLimit?: boolean;
  rateLimitMax?: number;
  now?: () => Date;
}

function resolveStaticDir(
  env: AppEnv,
  override: string | false | undefined,
): string | undefined {
  if (override === false) return undefined;
  if (typeof override === 'string') {
    const resolved = path.resolve(override);
    return fs.existsSync(path.join(resolved, 'index.html')) ? resolved : undefined;
  }
  if (env.STATIC_DIR) {
    const resolved = path.resolve(env.STATIC_DIR);
    return fs.existsSync(path.join(resolved, 'index.html')) ? resolved : undefined;
  }
  if (env.NODE_ENV !== 'production') {
    return undefined;
  }
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, '../../web/dist'),
    path.resolve(currentDir, '../../../web/dist'),
    path.resolve(process.cwd(), 'packages/web/dist'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'index.html'))) {
      return candidate;
    }
  }
  return undefined;
}

export async function buildServer(options: BuildServerOptions = {}): Promise<FastifyInstance> {
  const env = parseEnv({
    ...process.env,
    ...options.env,
  });
  const getNow = options.now ?? (() => new Date());

  const ownsDbClient = !options.dbClient;
  const dbClient =
    options.dbClient ??
    createDatabase({
      databasePath: env.DATABASE_PATH,
      migrationsFolder: options.migrationsFolder,
    });

  const loggerConfig =
    env.LOG_LEVEL === 'silent'
      ? false
      : {
          level: env.LOG_LEVEL,
          redact: {
            paths: PINO_REDACT_PATHS,
            censor: '[REDACTED]',
          },
        };

  const app = Fastify({
    logger: loggerConfig,
    trustProxy: env.TRUST_PROXY,
  });

  app.decorate('env', env);
  app.decorate('dbClient', dbClient);
  app.decorate('now', getNow);

  if (ownsDbClient) {
    app.addHook('onClose', async () => {
      dbClient.close();
    });
  }

  const market = new MarketSync(dbClient, getNow, env.MARKET_CUSTOM_URL, options.marketFetch, env.MARKET_CHINAWEALTH_SIGN_KEY, env.MARKET_CMB_AUTH_SN);
  app.decorate('market', market);
  app.addHook('onListen', async () => {
    market.start(() => app.log.warn('Scheduled market refresh failed'));
  });
  app.addHook('onClose', async () => market.stop());

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
  });

  await app.register(cookie);

  if (!options.disableRateLimit) {
    await app.register(rateLimit, {
      global: true,
      max: options.rateLimitMax ?? 300,
      timeWindow: '1 minute',
      errorResponseBuilder: () => ({
        code: 'RATE_LIMITED',
        message: '请求过于频繁，请稍后再试',
      }),
    });
  }

  await app.register(multipart, {
    limits: {
      fileSize: MAX_UPLOAD_BYTES,
      files: 1,
    },
  });

  await app.register(csrfGuardPlugin, {
    appOrigin: env.APP_ORIGIN,
    nodeEnv: env.NODE_ENV,
    extraAllowedOrigins: options.extraAllowedOrigins,
  });

  await app.register(authHookPlugin, {
    dbClient,
    cookieName: env.COOKIE_NAME,
    now: getNow,
  });

  const staticDir = resolveStaticDir(env, options.staticDir);
  const staticEnabled = Boolean(staticDir);
  if (staticDir) {
    await app.register(fastifyStatic, {
      root: staticDir,
      prefix: '/',
      wildcard: false,
    });
  }

  registerErrorHandler(app);

  app.setNotFoundHandler((request, reply) => {
    const urlPath = request.url.split('?')[0] ?? request.url;
    const isApiRoute = urlPath === '/api' || urlPath.startsWith('/api/');
    if (!isApiRoute && staticEnabled && (request.method === 'GET' || request.method === 'HEAD')) {
      return reply.type('text/html; charset=utf-8').sendFile('index.html');
    }
    return reply.status(404).send({
      code: 'NOT_FOUND',
      message: isApiRoute ? '接口不存在' : '页面不存在',
    });
  });

  app.get('/api/health', async () => {
    const family = dbClient.db
      .select({ timezone: families.timezone })
      .from(families)
      .limit(1)
      .get();
    const timezone = family?.timezone ?? DEFAULT_TIMEZONE;
    return {
      ok: true,
      timezone,
      today: todayInTimeZone(timezone, getNow()),
    };
  });

  await app.register(authRoutes);
  await app.register(familyRoutes);
  await app.register(categoriesRoutes);
  await app.register(accountsRoutes);
  await app.register(transactionsRoutes);
  await app.register(csvRoutes);
  await app.register(holdingsRoutes);
  await app.register(marketRoutes);

  return app;
}
