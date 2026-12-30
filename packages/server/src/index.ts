import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildServer } from './app';

export { buildServer };

function isDirectEntrypoint(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) return false;
  try {
    const currentPath = fs.realpathSync(fileURLToPath(import.meta.url));
    const invokedPath = fs.realpathSync(path.resolve(entryArg));
    return currentPath === invokedPath;
  } catch {
    return path.resolve(entryArg) === fileURLToPath(import.meta.url);
  }
}

async function main(): Promise<void> {
  if ((process.env.NODE_ENV ?? 'development') === 'development' && fs.existsSync('.env')) {
    process.loadEnvFile();
  }
  const server = await buildServer();

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    server.log.info({ signal }, 'Shutting down server');
    try {
      await server.close();
      process.exit(0);
    } catch (error) {
      server.log.error(error, 'Error during shutdown');
      process.exit(1);
    }
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  try {
    await server.listen({ host: server.env.HOST, port: server.env.PORT });
  } catch (error) {
    server.log.error(error);
    await server.close().catch(() => undefined);
    process.exit(1);
  }
}

if (isDirectEntrypoint()) {
  void main();
}
