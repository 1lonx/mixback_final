import type { RequestHandler } from 'express';
import { unauthorized } from '../shared/lib/errors';
import type { AuthContext, AuthService } from '../services/auth';

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

const BEARER = /^Bearer ([0-9a-f]{64})$/i;

export function createAuthMiddleware(auth: AuthService) {
  /** Токен необязателен: если он есть и действителен — req.auth заполнен. */
  const optional: RequestHandler = (req, _res, next) => {
    const token = BEARER.exec(req.headers.authorization ?? '')?.[1];
    req.auth = auth.authenticate(token) ?? undefined;
    next();
  };

  const required: RequestHandler = (req, res, next) => {
    optional(req, res, (error?: unknown) => {
      if (error) {
        next(error);
      } else if (!req.auth) {
        next(
          unauthorized(
            req.headers.authorization ? 'Сессия истекла. Войдите снова.' : 'Нужно войти в аккаунт',
          ),
        );
      } else {
        next();
      }
    });
  };

  return { optional, required };
}

/** Текущий пользователь после `required`. */
export function current(req: { auth?: AuthContext }): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}
