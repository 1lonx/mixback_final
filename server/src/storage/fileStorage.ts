import { mkdirSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Response } from 'express';
import { ApiError, notFound } from '../shared/lib/errors';

/** Имена файлов генерирует только сервер: префикс_hex.расширение. Всё остальное отвергается. */
const STORED_NAME = /^[a-z]{1,4}_[0-9a-f]{12}\.[a-z0-9]{2,5}$/;

export interface FileStorage {
  save(name: string, data: Buffer): Promise<void>;
  remove(names: readonly string[]): Promise<void>;
  send(res: Response, name: string, cacheControl: string): Promise<void>;
}

export function createFileStorage(root: string): FileStorage {
  const base = resolve(root);
  mkdirSync(base, { recursive: true });

  const pathOf = (name: string) => {
    if (!STORED_NAME.test(name)) throw notFound('Файл');
    return join(base, name);
  };

  return {
    async save(name, data) {
      await writeFile(pathOf(name), data, { flag: 'wx' });
    },

    async remove(names) {
      await Promise.all(names.map((name) => rm(pathOf(name), { force: true })));
    },

    // sendFile сам разбирает Range (206/416), ETag и Last-Modified.
    send(res, name, cacheControl) {
      const path = pathOf(name);
      return new Promise<void>((done, fail) => {
        res.sendFile(
          path,
          {
            dotfiles: 'deny',
            cacheControl: false,
            acceptRanges: true,
            headers: {
              'Cache-Control': cacheControl,
              'Content-Disposition': 'inline',
              'X-Content-Type-Options': 'nosniff',
            },
          },
          (error) => {
            if (!error || res.headersSent) {
              done();
              return;
            }
            const sendError = error as { status?: number; headers?: Record<string, string> };
            if (sendError.status === 416) {
              res.set(sendError.headers ?? {});
              fail(new ApiError(416, 'RANGE_NOT_SATISFIABLE', 'Запрошенный диапазон недоступен'));
            } else {
              fail(notFound('Файл'));
            }
          },
        );
      });
    },
  };
}

export type ImageKind = 'jpg' | 'png' | 'webp';

export function sniffImage(bytes: Uint8Array): ImageKind | null {
  const at = (i: number) => bytes[i] ?? -1;
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'jpg';
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return 'png';
  const ascii = (start: number, len: number) =>
    String.fromCharCode(...bytes.slice(start, start + len));
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'webp';
  return null;
}
