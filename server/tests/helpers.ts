import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import request from 'supertest';
import { afterAll } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig, type Config } from '../src/config';
import { openDb } from '../src/db/connection';
import { createLogger } from '../src/logger';
import { createFileStorage } from '../src/storage/fileStorage';

export const ORIGIN = 'http://localhost:5173';
export const PASSWORD = 'secret123';

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

export interface TestEnv {
  app: Express;
  config: Config;
  uploadsDir: string;
  /** Текущее «время» сервера; можно двигать, чтобы проверять сроки сессий и блокировок. */
  clock: { now: Date };
  files: () => string[];
}

export function makeApp(
  env: Record<string, string> = {},
  options: { fetch?: typeof fetch } = {},
): TestEnv {
  const uploadsDir = mkdtempSync(join(tmpdir(), 'mixback-test-'));
  dirs.push(uploadsDir);
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_PATH: ':memory:',
    UPLOADS_DIR: uploadsDir,
    CORS_ORIGINS: ORIGIN,
    LOG_LEVEL: 'silent',
    RATE_LIMIT_MAX: '100000',
    AUTH_RATE_LIMIT_MAX: '100000',
    ...env,
  });
  const clock = { now: new Date('2026-12-01T12:00:00.000Z') };
  const app = createApp({
    db: openDb(':memory:'),
    config,
    storage: createFileStorage(uploadsDir),
    logger: createLogger('silent'),
    now: () => clock.now,
    fetch: options.fetch ?? fetch,
  });
  return { app, config, uploadsDir, clock, files: () => readdirSync(uploadsDir) };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export interface TestUser {
  id: string;
  token: string;
  email: string;
  name: string;
}

let counter = 0;

export async function register(
  app: Express,
  name = 'Тест Юзер',
  email?: string,
): Promise<TestUser> {
  counter += 1;
  const address = email ?? `user${counter}@test.dev`;
  const res = await request(app)
    .post('/api/auth/register')
    .send({ name, email: address, password: PASSWORD });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${res.text}`);
  const body = res.body as { token: string; user: { id: string } };
  return { id: body.user.id, token: body.token, email: address, name };
}

/** Минимальный корректный WAV (RIFF/WAVE, PCM 8 бит, mono) заданной длины. */
export function makeWav(samples = 800): Buffer {
  const data = Buffer.alloc(samples, 128);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(8000, 24);
  header.writeUInt32LE(8000, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

export const ANALYSIS = JSON.stringify({
  durationSec: 12.5,
  peaks: [0.1, 0.4, 0.8, 0.3],
  lufs: -14.2,
  peakDb: -1.1,
});

export async function createProject(app: Express, owner: TestUser, title = 'Ночной город') {
  const res = await request(app)
    .post('/api/projects')
    .set(bearer(owner.token))
    .send({ title, artist: 'Лера К.', description: 'Нужен вокал' });
  return res.body as { id: string };
}

export async function uploadVersion(
  app: Express,
  owner: TestUser,
  projectId: string,
  file: Buffer = makeWav(),
  fileName = 'mix.wav',
) {
  return request(app)
    .post(`/api/projects/${projectId}/versions`)
    .set(bearer(owner.token))
    .field('note', 'Первый микс')
    .field('fileName', fileName)
    .field('analysis', ANALYSIS)
    .attach('file', file, { filename: fileName, contentType: 'audio/wav' });
}

export const engineerBody = (overrides: Record<string, unknown> = {}) => ({
  headline: 'Сведение поп-музыки быстро',
  bio: 'Работаю девять лет',
  genres: ['Поп'],
  published: true,
  services: [
    {
      kind: 'mixing',
      title: 'Сведение трека',
      description: 'До 32 дорожек',
      priceRub: 5000,
      days: 3,
    },
  ],
  ...overrides,
});
