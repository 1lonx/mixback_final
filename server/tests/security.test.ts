import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { seedDemo } from '../src/db/seed';
import { openDb } from '../src/db/connection';
import { LATEST_SCHEMA_VERSION } from '../src/db/migrations';
import { bearer, createProject, makeApp, ORIGIN, register, uploadVersion } from './helpers';

describe('CORS и заголовки', () => {
  it('разрешённому origin отдаёт allow-origin, чужому — нет', async () => {
    const { app } = makeApp();
    const allowed = await request(app).get('/api/health').set('Origin', ORIGIN);
    expect(allowed.headers['access-control-allow-origin']).toBe(ORIGIN);
    const foreign = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    expect(foreign.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('preflight: методы и заголовки только из белого списка', async () => {
    const { app } = makeApp();
    const res = await request(app)
      .options('/api/projects')
      .set('Origin', ORIGIN)
      .set('Access-Control-Request-Method', 'DELETE')
      .set('Access-Control-Request-Headers', 'authorization,content-type');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-methods']).toContain('DELETE');
    expect(res.headers['access-control-allow-headers']).toContain('Authorization');
    const evil = await request(app)
      .options('/api/projects')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'GET');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('helmet: защитные заголовки есть, X-Powered-By нет', async () => {
    const { app } = makeApp();
    const res = await request(app).get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
  });

  it('health отвечает ok', async () => {
    const { app } = makeApp();
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'ok' });
  });
});

describe('устойчивость к плохому вводу', () => {
  it('битый JSON → 400 VALIDATION, слишком большое тело → 413', async () => {
    const { app } = makeApp();
    const broken = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": ');
    expect(broken.status).toBe(400);
    expect(broken.body).toMatchObject({ error: { code: 'VALIDATION' } });

    const huge = await request(app)
      .post('/api/auth/login')
      .send({ email: 'a@b.cc', password: 'x'.repeat(200_000) });
    expect(huge.status).toBe(413);
    expect(huge.body).toMatchObject({ error: { code: 'PAYLOAD_TOO_LARGE' } });
  });

  it('несуществующий маршрут → 404 в едином формате', async () => {
    const { app } = makeApp();
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ error: { code: 'NOT_FOUND' } });
  });

  it('SQL-инъекции и путь в идентификаторах не ломают сервер', async () => {
    const { app } = makeApp();
    const user = await register(app);
    for (const id of ["' OR 1=1 --", '..%2F..%2Fetc%2Fpasswd', '%00', 'p_1; DROP TABLE users']) {
      const res = await request(app).get(`/api/projects/${id}`).set(bearer(user.token));
      expect([400, 404], id).toContain(res.status);
    }
    const q = await request(app)
      .get(`/api/projects?q=${encodeURIComponent("'; DROP TABLE projects;--")}`)
      .set(bearer(user.token));
    expect(q.status).toBe(200);
    expect((await request(app).get('/api/auth/profile').set(bearer(user.token))).status).toBe(200);
  });

  it('невидимые и bidi-символы вычищаются из текста', async () => {
    const { app } = makeApp();
    const user = await register(app);
    const res = await request(app)
      .post('/api/projects')
      .set(bearer(user.token))
      .send({ title: 'Над‮пись​', artist: 'Артист', description: '' });
    expect((res.body as { title: string }).title).toBe('Надпись');
  });

  it('SQL-значения не раскрываются в ошибках: 500 не отдаёт стек', async () => {
    const env = makeApp();
    const user = await register(env.app);
    const project = await createProject(env.app, user);
    const res = await uploadVersion(env.app, user, project.id);
    expect(res.status).toBe(201);
    expect(JSON.stringify(res.body)).not.toMatch(/stored_name|SELECT|node_modules/);
  });
});

describe('ограничение частоты запросов', () => {
  it('общий лимит по IP: после порога 429 RATE_LIMITED', async () => {
    const { app } = makeApp({ RATE_LIMIT_MAX: '3' });
    const user = await register(app);
    const hit = () => request(app).get('/api/projects').set(bearer(user.token));
    expect((await hit()).status).toBe(200);
    expect((await hit()).status).toBe(200);
    const limited = await hit();
    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ error: { code: 'RATE_LIMITED' } });
  });

  it('строже на /api/auth/*', async () => {
    const { app } = makeApp({ AUTH_RATE_LIMIT_MAX: '2' });
    const login = () =>
      request(app).post('/api/auth/login').send({ email: 'x@test.dev', password: 'whatever1' });
    expect((await login()).status).toBe(401);
    expect((await login()).status).toBe(401);
    expect((await login()).status).toBe(429);
  });
});

describe('LLM-чек-лист (fetch замокан)', () => {
  const comments = ['Вокал тонет в гитарах', 'Слишком много баса'];

  async function withComments(fetchMock: typeof fetch) {
    const env = makeApp({ LLM_API_KEY: 'test-key-12345' }, { fetch: fetchMock });
    const owner = await register(env.app);
    const project = await createProject(env.app, owner);
    const version = (await uploadVersion(env.app, owner, project.id)).body as { id: string };
    const ids: string[] = [];
    for (const [i, text] of comments.entries()) {
      const res = await request(env.app)
        .post(`/api/versions/${version.id}/comments`)
        .set(bearer(owner.token))
        .send({ timeSec: i * 2, text });
      ids.push((res.body as { id: string }).id);
    }
    const generate = () =>
      request(env.app)
        .post(`/api/versions/${version.id}/checklist/generate`)
        .set(bearer(owner.token));
    return { ...env, ids, generate };
  }

  it('использует ответ модели, если он валиден', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    let ids: string[] = [];
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      calls.push({ url, init: init ?? {} });
      const reply = {
        choices: [
          {
            message: {
              content: `Вот JSON: ${JSON.stringify({
                items: [
                  { category: 'vocal', text: 'Поднять вокал над гитарами', commentIds: [ids[0]] },
                  { category: 'low', text: 'Убрать лишний бас', commentIds: [ids[1]] },
                ],
              })}`,
            },
          },
        ],
      };
      return Promise.resolve(new Response(JSON.stringify(reply), { status: 200 }));
    }) as unknown as typeof fetch;

    const ctx = await withComments(fetchMock);
    ids = ctx.ids;
    const res = await ctx.generate();
    expect(res.status).toBe(200);
    const items = (res.body as { items: { text: string; category: string }[] }).items;
    expect(items.map((i) => i.text)).toEqual(['Убрать лишний бас', 'Поднять вокал над гитарами']);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/chat/completions');
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer test-key-12345');
    expect(JSON.parse(calls[0]?.init.body as string)).toMatchObject({ model: 'gpt-4o-mini' });
  });

  it.each([
    ['HTTP 500', () => Promise.resolve(new Response('boom', { status: 500 }))],
    ['сетевая ошибка', () => Promise.reject(new Error('offline'))],
    [
      'не JSON',
      () =>
        Promise.resolve(
          new Response(JSON.stringify({ choices: [{ message: { content: 'не знаю' } }] })),
        ),
    ],
    [
      'чужие commentIds',
      () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: '{"items":[{"category":"low","text":"Ок","commentIds":["zzz"]}]}',
                  },
                },
              ],
            }),
          ),
        ),
    ],
  ])('при сбое (%s) откатывается на правила', async (_name, impl) => {
    const ctx = await withComments(vi.fn(impl));
    const res = await ctx.generate();
    expect(res.status).toBe(200);
    const items = (res.body as { items: { category: string }[] }).items;
    expect(items.map((i) => i.category)).toEqual(['low', 'vocal']);
  });

  it('без ключа LLM не вызывается', async () => {
    const fetchMock = vi.fn();
    const env = makeApp({}, { fetch: fetchMock as unknown as typeof fetch });
    const owner = await register(env.app);
    const project = await createProject(env.app, owner);
    const version = (await uploadVersion(env.app, owner, project.id)).body as { id: string };
    await request(env.app)
      .post(`/api/versions/${version.id}/comments`)
      .set(bearer(owner.token))
      .send({ timeSec: 1, text: 'Вокал тонет' });
    expect(
      (
        await request(env.app)
          .post(`/api/versions/${version.id}/checklist/generate`)
          .set(bearer(owner.token))
      ).status,
    ).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('миграции и демо-данные', () => {
  it('схема создаётся один раз и помечается версией', () => {
    const db = openDb(':memory:');
    expect(db.pragma('user_version', { simple: true })).toBe(LATEST_SCHEMA_VERSION);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    db.close();
  });

  it('seedDemo заливает данные один раз; демо-аккаунты входят в систему', async () => {
    const db = openDb(':memory:');
    expect(await seedDemo(db, new Date('2026-12-01T00:00:00Z'))).toBe(true);
    expect(await seedDemo(db, new Date())).toBe(false);
    expect((db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n).toBe(6);
    expect((db.prepare('SELECT COUNT(*) AS n FROM engineers').get() as { n: number }).n).toBe(5);
    expect((db.prepare('SELECT COUNT(*) AS n FROM comments').get() as { n: number }).n).toBe(9);
    db.close();
  });
});
