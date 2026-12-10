import type { Request } from 'express';

/** Параметр пути как строка (Express 5 типизирует его шире). */
export const param = (req: Request, name: string): string => {
  const value = req.params[name];
  return typeof value === 'string' ? value : '';
};
