import { createApp } from './app';
import { ConfigError, loadConfig } from './config';
import { openDb } from './db/connection';
import { seedDemo } from './db/seed';
import { createLogger } from './logger';
import { createFileStorage } from './storage/fileStorage';

/** Локально настройки лежат в server/.env; на хостинге их задают переменными окружения (они важнее файла). */
function loadDotEnv() {
  try {
    process.loadEnvFile('.env');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function main() {
  loadDotEnv();
  const config = loadConfig();
  const logger = createLogger(config.logLevel);
  const db = openDb(config.databasePath);
  const storage = createFileStorage(config.uploadsDir);
  const deps = { db, config, storage, logger, now: () => new Date(), fetch };

  if (config.seedDemo) {
    const seeded = await seedDemo(db, deps.now());
    if (seeded) logger.info('Демо-данные загружены');
  }

  const app = createApp(deps);
  const server = app.listen(config.port, () => {
    logger.info('Mixback API запущен', { port: config.port, env: config.nodeEnv });
  });

  const shutdown = (signal: string) => {
    logger.info('Остановка', { signal });
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
  });
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    process.stderr.write(`${error.message}\n`);
  } else {
    process.stderr.write(`Не удалось запустить сервер: ${String(error)}\n`);
  }
  process.exit(1);
});
