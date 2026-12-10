import type { ErrorRequestHandler, RequestHandler } from 'express';
import { MulterError } from 'multer';
import { ApiError, type FieldErrors } from '../shared/lib/errors';
import type { Logger } from '../logger';

/** Ошибка 429 с подсказкой, через сколько секунд повторить (уходит в заголовок Retry-After). */
export class LockedError extends ApiError {
  readonly retryAfterSec: number;

  constructor(retryAfterSec: number) {
    super(
      429,
      'TOO_MANY_ATTEMPTS',
      `Слишком много неудачных попыток. Повторите через ${retryAfterSec} с.`,
    );
    this.retryAfterSec = retryAfterSec;
  }
}

export const unsupportedMedia = (message: string) =>
  new ApiError(415, 'UNSUPPORTED_MEDIA', message);

interface ErrorBody {
  error: { code: string; message: string; fieldErrors?: FieldErrors };
}

const body = (code: string, message: string, fieldErrors?: FieldErrors): ErrorBody => ({
  error: fieldErrors ? { code, message, fieldErrors } : { code, message },
});

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new ApiError(404, 'NOT_FOUND', 'Маршрут не найден'));
};

export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  // Четыре аргумента обязательны: так Express отличает обработчик ошибок.
  return (error, req, res, _next) => {
    if (error instanceof ApiError) {
      if (error instanceof LockedError) res.setHeader('Retry-After', String(error.retryAfterSec));
      res.status(error.status).json(body(error.code, error.message, error.fieldErrors));
      return;
    }
    if (error instanceof MulterError) {
      const tooBig = error.code === 'LIMIT_FILE_SIZE' || error.code === 'LIMIT_FIELD_VALUE';
      res
        .status(tooBig ? 413 : 400)
        .json(
          tooBig
            ? body('PAYLOAD_TOO_LARGE', 'Файл слишком большой')
            : body('VALIDATION', 'Некорректная загрузка файла'),
        );
      return;
    }
    const type = (error as { type?: unknown } | null)?.type;
    if (type === 'entity.parse.failed') {
      res.status(400).json(body('VALIDATION', 'Тело запроса не является корректным JSON'));
      return;
    }
    if (type === 'entity.too.large') {
      res.status(413).json(body('PAYLOAD_TOO_LARGE', 'Тело запроса слишком большое'));
      return;
    }
    logger.error('unhandled', {
      method: req.method,
      path: req.path,
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    res.status(500).json(body('INTERNAL', 'Внутренняя ошибка сервера'));
  };
}
