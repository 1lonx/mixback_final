import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadConfig } from '../src/config';
import { openDb } from '../src/db/connection';
import { seedDemo } from '../src/db/seed';
import { createLogger } from '../src/logger';
import { createFileStorage } from '../src/storage/fileStorage';
import { bearer } from './helpers';

async function seededApp() {
  const db = openDb(':memory:');
  await seedDemo(db, new Date());
  return createApp({
    db,
    config: loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      RATE_LIMIT_MAX: '100000',
      AUTH_RATE_LIMIT_MAX: '100000',
    }),
    storage: createFileStorage(mkdtempSync(join(tmpdir(), 'mx-seed-'))),
    logger: createLogger('silent'),
    now: () => new Date(),
    fetch,
  });
}

describe('демо-данные через HTTP', () => {
  it('demo@mixback.app видит проекты, заказы и каталог', async () => {
    const app = await seededApp();
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'demo@mixback.app', password: 'demo1234' });
    expect(login.status).toBe(200);
    const token = (login.body as { token: string }).token;

    const projects = (await request(app).get('/api/projects').set(bearer(token))).body as {
      title: string;
      openComments: number;
    }[];
    expect(projects).toHaveLength(3);
    expect(projects.find((p) => p.title === 'Ночной город')?.openComments).toBe(6);

    const detail = (await request(app).get('/api/projects/p_night').set(bearer(token))).body as {
      versions: { fileUrl: string }[];
      members: unknown[];
    };
    expect(detail.versions).toHaveLength(3);
    expect(detail.versions[0]?.fileUrl).toBe('demo/track.mp3');
    expect(detail.members).toHaveLength(2);

    const catalog = (await request(app).get('/api/engineers?sort=rating')).body as {
      userId: string;
      rating: number | null;
    }[];
    expect(catalog).toHaveLength(5);
    expect(catalog[0]?.rating).toBeGreaterThanOrEqual(catalog[4]?.rating ?? 0);

    const orders = (await request(app).get('/api/orders?side=engineer').set(bearer(token)))
      .body as { status: string }[];
    expect(orders.map((o) => o.status).sort()).toEqual([
      'completed',
      'completed',
      'in_progress',
      'pending',
    ]);
  });

  it('демо-версия не имеет серверного файла: аудио — 404 (клиент берёт статику)', async () => {
    const app = await seededApp();
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'artist@mixback.app', password: 'demo1234' });
    const token = (login.body as { token: string }).token;
    expect(
      (await request(app).get('/api/versions/v_p_night_1/audio').set(bearer(token))).status,
    ).toBe(404);
    expect(
      (await request(app).get('/api/versions/v_p_night_3/comments').set(bearer(token))).status,
    ).toBe(200);
  });
});
