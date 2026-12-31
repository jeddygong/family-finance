import { z as zod } from 'zod';

const NODE_ENV_VALUES = ['development', 'test', 'production'] as const;
const LOG_LEVEL_VALUES = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

export type NodeEnv = (typeof NODE_ENV_VALUES)[number];
export type LogLevel = (typeof LOG_LEVEL_VALUES)[number];

function parseBooleanEnv(raw: unknown, fieldName: string): boolean | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') return true;
    if (normalized === 'false' || normalized === '0') return false;
  }
  throw new Error(`Invalid boolean environment variable ${fieldName}: ${String(raw)}`);
}

function normalizeOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

const rawEnvSchema = zod.object({
  NODE_ENV: zod.enum(NODE_ENV_VALUES).default('development'),
  HOST: zod.string().trim().min(1).default('127.0.0.1'),
  PORT: zod.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_PATH: zod.string().trim().min(1).default('./data/family-finance.db'),
  APP_ORIGIN: zod
    .string()
    .trim()
    .default('http://localhost:5173')
    .transform((value, ctx) => {
      const normalized = normalizeOrigin(value);
      if (!normalized) {
        ctx.addIssue({
          code: zod.ZodIssueCode.custom,
          message: 'APP_ORIGIN must be a valid http(s) origin URL',
        });
        return zod.NEVER;
      }
      return normalized;
    }),
  COOKIE_NAME: zod.string().trim().min(1).default('family_finance_session'),
  COOKIE_SECURE: zod.union([zod.boolean(), zod.string()]).optional(),
  TRUST_PROXY: zod.union([zod.boolean(), zod.string()]).optional(),
  STATIC_DIR: zod.string().trim().optional(),
  MARKET_CHINAWEALTH_SIGN_KEY: zod.string().trim().optional(),
  MARKET_CMB_AUTH_SN: zod.string().trim().optional(),
  MARKET_CUSTOM_URL: zod.string().trim().optional().refine((value) => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password && !url.hash && !url.search;
    } catch {
      return false;
    }
  }, 'MARKET_CUSTOM_URL must be a fixed HTTPS URL without credentials, query or fragment'),
  LOG_LEVEL: zod.enum(LOG_LEVEL_VALUES).optional(),
});

export interface AppEnv {
  NODE_ENV: NodeEnv;
  HOST: string;
  PORT: number;
  DATABASE_PATH: string;
  APP_ORIGIN: string;
  COOKIE_NAME: string;
  COOKIE_SECURE: boolean;
  TRUST_PROXY: boolean;
  STATIC_DIR: string | undefined;
  MARKET_CUSTOM_URL?: string;
  MARKET_CHINAWEALTH_SIGN_KEY?: string;
  MARKET_CMB_AUTH_SN?: string;
  LOG_LEVEL: LogLevel;
}

export function parseEnv(input: Record<string, unknown> = process.env): AppEnv {
  const parsed = rawEnvSchema.parse(input);
  const cookieSecure =
    parseBooleanEnv(parsed.COOKIE_SECURE, 'COOKIE_SECURE') ?? parsed.NODE_ENV === 'production';
  const trustProxy = parseBooleanEnv(parsed.TRUST_PROXY, 'TRUST_PROXY') ?? false;
  const logLevel: LogLevel =
    parsed.LOG_LEVEL ?? (parsed.NODE_ENV === 'test' ? 'silent' : 'info');

  return {
    NODE_ENV: parsed.NODE_ENV,
    HOST: parsed.HOST,
    PORT: parsed.PORT,
    DATABASE_PATH: parsed.DATABASE_PATH,
    APP_ORIGIN: parsed.APP_ORIGIN,
    COOKIE_NAME: parsed.COOKIE_NAME,
    COOKIE_SECURE: cookieSecure,
    TRUST_PROXY: trustProxy,
    STATIC_DIR: parsed.STATIC_DIR && parsed.STATIC_DIR.length > 0 ? parsed.STATIC_DIR : undefined,
    LOG_LEVEL: logLevel,
    MARKET_CUSTOM_URL: parsed.MARKET_CUSTOM_URL || undefined,
    MARKET_CHINAWEALTH_SIGN_KEY: parsed.MARKET_CHINAWEALTH_SIGN_KEY || undefined,
    MARKET_CMB_AUTH_SN: parsed.MARKET_CMB_AUTH_SN || undefined,
  };
}
