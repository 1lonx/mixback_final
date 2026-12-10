import type { z } from 'zod';
import { ApiError } from '../shared/lib/errors';
import { parseWith } from '../shared/lib/schemas';

/** Проверяет вход zod-схемой; при ошибке кидает 400 VALIDATION с текстами по полям. */
export function validate<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = parseWith(schema, input);
  if (!result.success) {
    throw new ApiError(400, 'VALIDATION', 'Проверьте заполнение полей', result.errors);
  }
  return result.data;
}
