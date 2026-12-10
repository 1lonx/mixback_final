import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { bearer, createProject, makeApp, PASSWORD, register, uploadVersion } from './helpers';

describe('регистрация и вход', () => {
  it('регистрирует, возвращает сессию и пускает в /me и /profile', async () => {
    const { app } = makeApp();
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Алиса', email: 'Alice@Test.dev', password: PASSWORD });
    expect(res.status).toBe(201);
    const body = res.body as { token: string; user: { email: string; name: string } };
    expect(body.token).toMatch(/^[0-9a-f]{64}$/);
    expect(body.user).toMatchObject({ email: 'alice@test.dev', name: 'Алиса' });
    expect(JSON.stringify(res.body)).not.toContain('password');

    const me = await request(app).get('/api/auth/me').set(bearer(body.token));
    expect((me.body as { user: { email: string } }).user.email).toBe('alice@test.dev');

    const profile = await request(app).get('/api/auth/profile').set(bearer(body.token));
    expect(profile.status).toBe(200);
    expect(profile.body).toMatchObject({
      stats: { projectsOwned: 0, projectsShared: 0, versions: 0, comments: 0, resolved: 0 },
    });
  });

  it('валидация: 400 VALIDATION с текстами по полям', async () => {
    const { app } = makeApp();
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'А', email: 'не-почта', password: 'short' });
    expect(res.status).toBe(400);
    const error = (res.body as { error: { code: string; fieldErrors: Record<string, string> } })
      .error;
    expect(error.code).toBe('VALIDATION');
    expect(Object.keys(error.fieldErrors).sort()).toEqual(['email', 'name', 'password']);
  });

  it('занятый e-mail — 409 EMAIL_TAKEN (без учёта регистра)', async () => {
    const { app } = makeApp();
    await register(app, 'Первый', 'dup@test.dev');
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Второй', email: 'DUP@test.dev', password: PASSWORD });
    expect(res.status).toBe(409);
    expect((res.body as { error: { code: string } }).error.code).toBe('EMAIL_TAKEN');
  });

  it('вход: верные данные — токен, неверные — одинаковое сообщение для любого провала', async () => {
    const { app } = makeApp();
    const user = await register(app, 'Боб', 'bob@test.dev');
    const ok = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: PASSWORD });
    expect(ok.status).toBe(200);

    const wrongPassword = await request(app)
      .post('/api/auth/login')
      .send({ email: user.email, password: 'wrong-pass-1' });
    const unknownUser = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@test.dev', password: 'wrong-pass-1' });
    expect(wrongPassword.status).toBe(401);
    expect(unknownUser.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownUser.body);
  });

  it('5 неудачных попыток блокируют вход на 60 с (429 + Retry-After), потом снимают', async () => {
    const { app, clock } = makeApp();
    const user = await register(app, 'Карл', 'karl@test.dev');
    const attempt = (password: string) =>
      request(app).post('/api/auth/login').send({ email: user.email, password });

    for (let i = 0; i < 5; i += 1) expect((await attempt('wrong-pass-1')).status).toBe(401);

    const locked = await attempt(PASSWORD);
    expect(locked.status).toBe(429);
    expect((locked.body as { error: { code: string } }).error.code).toBe('TOO_MANY_ATTEMPTS');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);

    clock.now = new Date(clock.now.getTime() + 61_000);
    expect((await attempt(PASSWORD)).status).toBe(200);
  });

  it('блокировка работает и для несуществующих адресов', async () => {
    const { app } = makeApp();
    const attempt = () =>
      request(app).post('/api/auth/login').send({ email: 'ghost@test.dev', password: 'whatever1' });
    for (let i = 0; i < 5; i += 1) await attempt();
    expect((await attempt()).status).toBe(429);
  });
});

describe('сессии', () => {
  it('без токена: /me → user null, закрытые маршруты → 401', async () => {
    const { app } = makeApp();
    const me = await request(app).get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body).toEqual({ user: null });
    for (const path of ['/api/projects', '/api/auth/profile', '/api/orders', '/api/engineers/me']) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(401);
      expect((res.body as { error: { code: string } }).error.code).toBe('UNAUTHORIZED');
    }
  });

  it('просроченный и поддельный токены не работают', async () => {
    const { app, clock } = makeApp();
    const user = await register(app);
    clock.now = new Date(clock.now.getTime() + 8 * 24 * 60 * 60 * 1000);
    expect((await request(app).get('/api/projects').set(bearer(user.token))).status).toBe(401);
    expect(
      ((await request(app).get('/api/auth/me').set(bearer(user.token))).body as { user: unknown })
        .user,
    ).toBeNull();
    expect(
      (
        await request(app)
          .get('/api/projects')
          .set(bearer('a'.repeat(64)))
      ).status,
    ).toBe(401);
    expect(
      (await request(app).get('/api/projects').set({ Authorization: 'Bearer nope' })).status,
    ).toBe(401);
  });

  it('logout гасит только текущий токен', async () => {
    const { app } = makeApp();
    const first = await register(app, 'Дима', 'dima@test.dev');
    const second = (
      await request(app).post('/api/auth/login').send({ email: first.email, password: PASSWORD })
    ).body as { token: string };

    expect((await request(app).post('/api/auth/logout').set(bearer(first.token))).status).toBe(204);
    expect((await request(app).get('/api/projects').set(bearer(first.token))).status).toBe(401);
    expect((await request(app).get('/api/projects').set(bearer(second.token))).status).toBe(200);
  });

  it('смена пароля гасит все старые токены и выдаёт новый', async () => {
    const { app } = makeApp();
    const user = await register(app, 'Ева', 'eva@test.dev');

    const wrong = await request(app)
      .post('/api/auth/password')
      .set(bearer(user.token))
      .send({ currentPassword: 'not-my-pass1', newPassword: 'brand-new-1' });
    expect(wrong.status).toBe(401);

    const res = await request(app)
      .post('/api/auth/password')
      .set(bearer(user.token))
      .send({ currentPassword: PASSWORD, newPassword: 'brand-new-1' });
    expect(res.status).toBe(200);
    const fresh = (res.body as { token: string }).token;

    expect((await request(app).get('/api/projects').set(bearer(user.token))).status).toBe(401);
    expect((await request(app).get('/api/projects').set(bearer(fresh))).status).toBe(200);
    expect(
      (await request(app).post('/api/auth/login').send({ email: user.email, password: PASSWORD }))
        .status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post('/api/auth/login')
          .send({ email: user.email, password: 'brand-new-1' })
      ).status,
    ).toBe(200);

    const same = await request(app)
      .post('/api/auth/password')
      .set(bearer(fresh))
      .send({ currentPassword: 'brand-new-1', newPassword: 'brand-new-1' });
    expect(same.status).toBe(400);
  });

  it('смена имени обновляет автора в комментариях', async () => {
    const { app } = makeApp();
    const owner = await register(app, 'Старое Имя');
    const project = await createProject(app, owner);
    const version = (await uploadVersion(app, owner, project.id)).body as { id: string };
    await request(app)
      .post(`/api/versions/${version.id}/comments`)
      .set(bearer(owner.token))
      .send({ timeSec: 3, text: 'Тестовая правка' });

    const renamed = await request(app)
      .patch('/api/auth/profile')
      .set(bearer(owner.token))
      .send({ name: 'Новое Имя' });
    expect((renamed.body as { name: string }).name).toBe('Новое Имя');
    const list = await request(app)
      .get(`/api/versions/${version.id}/comments`)
      .set(bearer(owner.token));
    expect((list.body as { authorName: string }[])[0]?.authorName).toBe('Новое Имя');
  });

  it('удаление аккаунта: нужен пароль, каскадом уходят данные и файлы', async () => {
    const { app, files } = makeApp();
    const owner = await register(app, 'Хозяин', 'owner@test.dev');
    const guest = await register(app, 'Гость', 'guest@test.dev');
    const project = await createProject(app, owner);
    await request(app)
      .post(`/api/projects/${project.id}/members`)
      .set(bearer(owner.token))
      .send({ email: guest.email });
    expect((await uploadVersion(app, owner, project.id)).status).toBe(201);
    expect(files()).toHaveLength(1);

    const wrong = await request(app)
      .delete('/api/auth/account')
      .set(bearer(owner.token))
      .send({ password: 'nope-nope-1' });
    expect(wrong.status).toBe(401);
    expect(
      (await request(app).get(`/api/projects/${project.id}`).set(bearer(owner.token))).status,
    ).toBe(200);

    const del = await request(app)
      .delete('/api/auth/account')
      .set(bearer(owner.token))
      .send({ password: PASSWORD });
    expect(del.status).toBe(204);

    expect((await request(app).get('/api/projects').set(bearer(owner.token))).status).toBe(401);
    expect(
      (await request(app).get(`/api/projects/${project.id}`).set(bearer(guest.token))).status,
    ).toBe(404);
    expect(files()).toHaveLength(0);
    expect(
      (await request(app).post('/api/auth/login').send({ email: owner.email, password: PASSWORD }))
        .status,
    ).toBe(401);
  });
});
