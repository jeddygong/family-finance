import type { FastifyInstance } from 'fastify';
import { buildServer, type BuildServerOptions } from '../../src/app';

export const TEST_ORIGIN = 'http://localhost:5173';

export async function createTestApp(
  options: BuildServerOptions = {},
): Promise<FastifyInstance> {
  return buildServer({
    disableRateLimit: true,
    ...options,
    env: {
      NODE_ENV: 'test',
      DATABASE_PATH: ':memory:',
      APP_ORIGIN: TEST_ORIGIN,
      LOG_LEVEL: 'silent',
      ...options.env,
    },
  });
}
