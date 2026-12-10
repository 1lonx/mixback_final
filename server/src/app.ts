import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { createAuthMiddleware } from './middleware/auth';
import { createErrorHandler, notFoundHandler } from './middleware/errors';
import { createLimiter } from './middleware/rateLimit';
import { authRoutes } from './routes/auth';
import { engineerRoutes } from './routes/engineers';
import { orderRoutes } from './routes/orders';
import { projectRoutes } from './routes/projects';
import { createServices, type Deps } from './services';

/** Собирает приложение без `listen` — так его удобно тестировать через supertest. */
export function createApp(deps: Deps): Express {
  const { config, logger, db, storage } = deps;
  const app = express();
  const services = createServices(deps);
  const guard = createAuthMiddleware(services.auth);

  app.disable('x-powered-by');
  if (config.trustProxy > 0) app.set('trust proxy', config.trustProxy);

  app.use(
    helmet({
      // Фронтенд на другом домене подгружает отсюда картинки и аудио.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(
    cors({
      origin: (origin, callback) => {
        callback(null, !origin || config.corsOrigins.includes(origin));
      },
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type', 'Range'],
      exposedHeaders: ['Retry-After', 'Content-Range', 'Accept-Ranges', 'Content-Length'],
      maxAge: 600,
    }),
  );

  app.use((req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      logger.info('request', {
        method: req.method,
        path: req.originalUrl.split('?')[0],
        status: res.statusCode,
        ms: Date.now() - started,
      });
    });
    next();
  });

  app.get('/api/health', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok', uptimeSec: Math.round(process.uptime()), db: 'ok' });
  });

  app.use('/api', createLimiter(config.rateLimitMax));
  app.use('/api', express.json({ limit: '100kb' }));
  app.use('/api/auth', authRoutes(services, guard, config));
  app.use('/api', projectRoutes(services, guard, storage));
  app.use('/api', engineerRoutes(services, guard, storage));
  app.use('/api', orderRoutes(services, guard));

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
