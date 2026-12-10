import { rateLimit } from 'express-rate-limit';

export function createLimiter(max: number, windowMs = 60_000) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: { code: 'RATE_LIMITED', message: 'Слишком много запросов. Подождите немного.' },
      });
    },
  });
}
