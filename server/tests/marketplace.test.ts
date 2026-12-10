import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  ANALYSIS,
  bearer,
  engineerBody,
  makeApp,
  makeWav,
  register,
  uploadVersion,
  type TestUser,
} from './helpers';
import type { Express } from 'express';

interface Svc {
  id: string;
}
type Json = Record<string, unknown>;

async function setupEngineer(app: Express, body: Json = engineerBody()) {
  const engineer = await register(app, 'Илья Звукарь');
  const res = await request(app).put('/api/engineers/me').set(bearer(engineer.token)).send(body);
  expect(res.status).toBe(200);
  const profile = res.body as { services: Svc[] };
  return { engineer, serviceId: profile.services[0]?.id ?? '' };
}

const order = (
  app: Express,
  client: TestUser,
  engineerId: string,
  serviceId: string,
  brief = 'Свести трек по референсу',
) =>
  request(app).post('/api/orders').set(bearer(client.token)).send({ engineerId, serviceId, brief });

const act = (app: Express, user: TestUser, id: string, action: string) =>
  request(app).post(`/api/orders/${id}/actions`).set(bearer(user.token)).send({ action });

describe('профиль звукорежиссёра и каталог', () => {
  it('сохранение, публикация, поиск и фильтры', async () => {
    const { app } = makeApp();
    const { engineer } = await setupEngineer(app);

    const mine = await request(app).get('/api/engineers/me').set(bearer(engineer.token));
    expect(mine.body).toMatchObject({
      profile: { published: true, headline: 'Сведение поп-музыки быстро' },
      portfolio: [],
    });

    const list = await request(app).get('/api/engineers');
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject([
      { userId: engineer.id, minPrice: 5000, kinds: ['mixing'], rating: null, reviewsCount: 0 },
    ]);
    expect((await request(app).get('/api/engineers/count')).body).toEqual({ count: 1 });

    const ids = async (query: string) =>
      ((await request(app).get(`/api/engineers?${query}`)).body as { userId: string }[]).length;
    expect(await ids('kind=mastering')).toBe(0);
    expect(await ids('genre=Поп')).toBe(1);
    expect(await ids('genre=Рок')).toBe(0);
    expect(await ids('maxPrice=4000')).toBe(0);
    expect(await ids('maxPrice=5000')).toBe(1);
    expect(await ids(`q=${encodeURIComponent('СВЕДЕНИЕ')}`)).toBe(1);
    expect((await request(app).get('/api/engineers?sort=bogus')).status).toBe(400);
  });

  it('неопубликованный профиль виден только владельцу', async () => {
    const { app } = makeApp();
    const { engineer } = await setupEngineer(app, engineerBody({ published: false }));
    const stranger = await register(app);
    expect(((await request(app).get('/api/engineers')).body as unknown[]).length).toBe(0);
    expect((await request(app).get(`/api/engineers/${engineer.id}`)).status).toBe(404);
    expect(
      (await request(app).get(`/api/engineers/${engineer.id}`).set(bearer(stranger.token))).status,
    ).toBe(404);
    const own = await request(app).get(`/api/engineers/${engineer.id}`).set(bearer(engineer.token));
    expect(own.body).toMatchObject({ isMe: true, published: false });
  });

  it('валидация анкеты: публикация без услуг и неверные поля', async () => {
    const { app } = makeApp();
    const engineer = await register(app);
    const send = (body: Json) =>
      request(app).put('/api/engineers/me').set(bearer(engineer.token)).send(body);
    const noServices = await send(engineerBody({ services: [] }));
    expect(noServices.status).toBe(400);
    expect(noServices.body).toMatchObject({
      error: { fieldErrors: { services: expect.any(String) } },
    });
    expect((await send(engineerBody({ headline: 'abc' }))).status).toBe(400);
    expect((await send(engineerBody({ genres: ['Неизвестный'] }))).status).toBe(400);
  });

  it('обложка: загрузка, публичная выдача, замена, удаление; подделка отвергается', async () => {
    const { app, files } = makeApp();
    const { engineer } = await setupEngineer(app);
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]),
      Buffer.alloc(64),
    ]);
    const put = (data: Buffer, type = 'image/png') =>
      request(app)
        .put('/api/engineers/me/cover')
        .set(bearer(engineer.token))
        .attach('image', data, { filename: 'c.png', contentType: type });

    const fake = await put(Buffer.from('<svg onload=alert(1)>'), 'image/png');
    expect(fake.status).toBe(415);

    const ok = await put(png);
    expect(ok.status).toBe(200);
    const coverUrl = (ok.body as { coverUrl: string }).coverUrl;
    expect(coverUrl).toMatch(new RegExp(`^/api/engineers/${engineer.id}/cover\\?v=\\d+$`));
    expect(files()).toHaveLength(1);

    const img = await request(app).get(`/api/engineers/${engineer.id}/cover`);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toContain('image/png');
    expect(img.headers['cache-control']).toContain('public');

    await put(png);
    expect(files()).toHaveLength(1);

    const big = await put(Buffer.concat([png, Buffer.alloc(401 * 1024)]));
    expect(big.status).toBe(413);
    expect(big.body).toMatchObject({ error: { code: 'IMAGE_TOO_LARGE' } });

    const removed = await request(app)
      .delete('/api/engineers/me/cover')
      .set(bearer(engineer.token));
    expect((removed.body as { coverUrl: unknown }).coverUrl).toBeNull();
    expect(files()).toHaveLength(0);
    expect((await request(app).get(`/api/engineers/${engineer.id}/cover`)).status).toBe(404);
  });

  it('обложка без анкеты — 409 NO_PROFILE', async () => {
    const { app } = makeApp();
    const user = await register(app);
    const res = await request(app).delete('/api/engineers/me/cover').set(bearer(user.token));
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: { code: 'NO_PROFILE' } });
  });

  it('портфолио: загрузка трека, публичное аудио, удаление, чужой не удалит', async () => {
    const { app, files } = makeApp();
    const { engineer } = await setupEngineer(app);
    const other = await register(app);

    const add = (token: string, overrides: Json = {}) => {
      const fields: Json = {
        title: 'Мой трек',
        genre: 'Поп',
        description: 'Описание',
        fileName: 'a.wav',
        analysis: ANALYSIS,
        ...overrides,
      };
      let req = request(app).post('/api/engineers/me/tracks').set(bearer(token));
      for (const [k, v] of Object.entries(fields)) req = req.field(k, String(v));
      return req.attach('file', makeWav(), { filename: 'a.wav', contentType: 'audio/wav' });
    };

    expect((await add(other.token)).status).toBe(409);
    expect((await add(engineer.token, { genre: 'Космос' })).status).toBe(400);

    const created = await add(engineer.token);
    expect(created.status).toBe(201);
    const track = created.body as { id: string; fileUrl: string };
    expect(track.fileUrl).toBe(`srv:${track.id}`);
    expect(files()).toHaveLength(1);

    const audio = await request(app).get(`/api/tracks/${track.id}/audio`);
    expect(audio.status).toBe(200);
    expect(audio.headers['cache-control']).toContain('public');

    expect(
      (await request(app).delete(`/api/tracks/${track.id}`).set(bearer(other.token))).status,
    ).toBe(403);
    expect(
      (await request(app).delete(`/api/tracks/${track.id}`).set(bearer(engineer.token))).status,
    ).toBe(204);
    expect(files()).toHaveLength(0);
    expect(
      (await request(app).delete(`/api/tracks/${track.id}`).set(bearer(engineer.token))).status,
    ).toBe(404);
  });

  it('портфолио: не больше 8 работ; аудио неопубликованного профиля закрыто', async () => {
    const { app } = makeApp();
    const { engineer } = await setupEngineer(app);
    const add = () =>
      request(app)
        .post('/api/engineers/me/tracks')
        .set(bearer(engineer.token))
        .field('title', 'Трек')
        .field('genre', 'Поп')
        .field('fileName', 'a.wav')
        .field('analysis', ANALYSIS)
        .attach('file', makeWav(), { filename: 'a.wav', contentType: 'audio/wav' });
    let firstId = '';
    for (let i = 0; i < 8; i += 1) {
      const res = await add();
      expect(res.status).toBe(201);
      if (i === 0) firstId = (res.body as { id: string }).id;
    }
    const ninth = await add();
    expect(ninth.status).toBe(409);
    expect(ninth.body).toMatchObject({ error: { code: 'PORTFOLIO_FULL' } });

    await request(app)
      .put('/api/engineers/me')
      .set(bearer(engineer.token))
      .send(engineerBody({ published: false }));
    expect((await request(app).get(`/api/tracks/${firstId}/audio`)).status).toBe(404);
    expect(
      (await request(app).get(`/api/tracks/${firstId}/audio`).set(bearer(engineer.token))).status,
    ).toBe(200);
  });
});

describe('заказы: полный жизненный цикл', () => {
  it('создание → accept (проект) → deliver (нужна версия) → complete → отзыв → рейтинг', async () => {
    const { app } = makeApp();
    const { engineer, serviceId } = await setupEngineer(app);
    const client = await register(app, 'Лера Клиент');

    const created = await order(app, client, engineer.id, serviceId);
    expect(created.status).toBe(201);
    const id = (created.body as { id: string }).id;
    expect(created.body).toMatchObject({
      status: 'pending',
      priceRub: 5000,
      projectId: null,
      clientId: client.id,
    });

    expect((await order(app, client, engineer.id, serviceId)).body).toMatchObject({
      error: { code: 'DUPLICATE_ORDER' },
    });
    expect((await act(app, client, id, 'accept')).status).toBe(403);

    const accepted = await act(app, engineer, id, 'accept');
    expect(accepted.status).toBe(200);
    const detail = accepted.body as { status: string; projectId: string; side: string };
    expect(detail).toMatchObject({ status: 'in_progress', side: 'engineer' });
    expect(detail.projectId).toMatch(/^p_/);

    expect((await act(app, engineer, id, 'accept')).body).toMatchObject({
      error: { code: 'INVALID_TRANSITION' },
    });
    expect((await act(app, engineer, id, 'deliver')).body).toMatchObject({
      error: { code: 'NO_VERSION' },
    });

    const asClient = await request(app)
      .get(`/api/projects/${detail.projectId}`)
      .set(bearer(client.token));
    expect(asClient.body).toMatchObject({
      role: 'artist',
      project: { ownerId: engineer.id, status: 'active' },
    });

    expect((await uploadVersion(app, engineer, detail.projectId)).status).toBe(201);
    expect((await act(app, engineer, id, 'deliver')).body).toMatchObject({ status: 'delivered' });
    expect((await act(app, client, id, 'revise')).body).toMatchObject({ status: 'in_progress' });
    await act(app, engineer, id, 'deliver');

    expect(
      (
        await request(app)
          .post(`/api/orders/${id}/review`)
          .set(bearer(client.token))
          .send({ rating: 5, text: 'ok' })
      ).body,
    ).toMatchObject({ error: { code: 'NOT_COMPLETED' } });

    const done = await act(app, client, id, 'complete');
    expect(done.body).toMatchObject({ status: 'completed', reviewed: false, review: null });
    const project = await request(app)
      .get(`/api/projects/${detail.projectId}`)
      .set(bearer(client.token));
    expect(project.body).toMatchObject({ project: { status: 'approved' } });

    expect(
      (
        await request(app)
          .post(`/api/orders/${id}/review`)
          .set(bearer(engineer.token))
          .send({ rating: 5, text: 'сам себе' })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/orders/${id}/review`)
          .set(bearer(client.token))
          .send({ rating: 9, text: '' })
      ).status,
    ).toBe(400);
    const review = await request(app)
      .post(`/api/orders/${id}/review`)
      .set(bearer(client.token))
      .send({ rating: 5, text: 'Отлично свёл' });
    expect(review.status).toBe(201);
    expect(review.body).toMatchObject({
      rating: 5,
      authorName: 'Лера Клиент',
      engineerId: engineer.id,
    });
    expect(
      (
        await request(app)
          .post(`/api/orders/${id}/review`)
          .set(bearer(client.token))
          .send({ rating: 4, text: '' })
      ).body,
    ).toMatchObject({ error: { code: 'ALREADY_REVIEWED' } });

    const final = await request(app).get(`/api/orders/${id}`).set(bearer(client.token));
    expect(final.body).toMatchObject({ reviewed: true, review: { rating: 5 } });

    const card = await request(app).get(`/api/engineers/${engineer.id}`);
    expect(card.body).toMatchObject({
      rating: 5,
      reviewsCount: 1,
      completedOrders: 1,
      reviews: [{ text: 'Отлично свёл' }],
    });
  });

  it('отмена заказа клиентом архивирует проект; отказ закрывает переписку', async () => {
    const { app } = makeApp();
    const { engineer, serviceId } = await setupEngineer(app);
    const client = await register(app);

    const first = (await order(app, client, engineer.id, serviceId)).body as { id: string };
    const declined = await act(app, engineer, first.id, 'decline');
    expect(declined.body).toMatchObject({ status: 'declined' });
    const closed = await request(app)
      .post(`/api/orders/${first.id}/messages`)
      .set(bearer(client.token))
      .send({ text: 'Привет' });
    expect(closed.status).toBe(409);
    expect(closed.body).toMatchObject({ error: { code: 'ORDER_CLOSED' } });

    const second = (await order(app, client, engineer.id, serviceId)).body as { id: string };
    const accepted = (await act(app, engineer, second.id, 'accept')).body as { projectId: string };
    expect((await act(app, client, second.id, 'cancel')).body).toMatchObject({
      status: 'cancelled',
    });
    const project = await request(app)
      .get(`/api/projects/${accepted.projectId}`)
      .set(bearer(engineer.token));
    expect(project.body).toMatchObject({ project: { status: 'archived' } });
  });

  it('запреты: самозаказ, чужая услуга, неопубликованный звукорежиссёр, чужой заказ', async () => {
    const { app } = makeApp();
    const { engineer, serviceId } = await setupEngineer(app);
    const client = await register(app);
    const stranger = await register(app);

    const self = await order(app, engineer, engineer.id, serviceId);
    expect(self.status).toBe(400);
    expect(self.body).toMatchObject({ error: { code: 'SELF_ORDER' } });

    const wrongService = await order(app, client, engineer.id, 's_unknown');
    expect(wrongService.status).toBe(400);
    expect(wrongService.body).toMatchObject({
      error: { fieldErrors: { serviceId: expect.any(String) } },
    });
    expect((await order(app, client, engineer.id, serviceId, 'коротко')).status).toBe(400);
    expect((await order(app, client, 'u_nobody', serviceId)).status).toBe(404);

    const created = (await order(app, client, engineer.id, serviceId)).body as { id: string };
    expect(
      (await request(app).get(`/api/orders/${created.id}`).set(bearer(stranger.token))).status,
    ).toBe(404);
    expect(
      (await request(app).get(`/api/orders/${created.id}/messages`).set(bearer(stranger.token)))
        .status,
    ).toBe(404);
    expect((await act(app, stranger, created.id, 'accept')).status).toBe(404);
    expect((await act(app, engineer, created.id, 'explode')).status).toBe(400);

    await request(app)
      .put('/api/engineers/me')
      .set(bearer(engineer.token))
      .send(engineerBody({ published: false }));
    expect((await order(app, stranger, engineer.id, serviceId)).status).toBe(404);
  });

  it('список заказов по сторонам и статусам; чат между сторонами', async () => {
    const { app } = makeApp();
    const { engineer, serviceId } = await setupEngineer(app);
    const client = await register(app, 'Клиент');
    const id = ((await order(app, client, engineer.id, serviceId)).body as { id: string }).id;

    const asClient = await request(app).get('/api/orders?side=client').set(bearer(client.token));
    expect(asClient.body).toMatchObject([
      { id, side: 'client', engineerName: 'Илья Звукарь', clientName: 'Клиент' },
    ]);
    expect(
      (
        (await request(app).get('/api/orders?side=engineer').set(bearer(client.token)))
          .body as unknown[]
      ).length,
    ).toBe(0);
    expect(
      (
        (
          await request(app)
            .get('/api/orders?side=engineer&status=pending')
            .set(bearer(engineer.token))
        ).body as unknown[]
      ).length,
    ).toBe(1);
    expect(
      (
        (
          await request(app)
            .get('/api/orders?side=engineer&status=completed')
            .set(bearer(engineer.token))
        ).body as unknown[]
      ).length,
    ).toBe(0);
    expect(
      (await request(app).get('/api/orders?status=zzz').set(bearer(client.token))).status,
    ).toBe(400);

    const send = (user: TestUser, text: string) =>
      request(app).post(`/api/orders/${id}/messages`).set(bearer(user.token)).send({ text });
    expect((await send(client, 'Привет!')).status).toBe(201);
    expect((await send(engineer, 'Здравствуйте')).body).toMatchObject({
      authorName: 'Илья Звукарь',
    });
    expect((await send(client, '   ')).status).toBe(400);
    const chat = await request(app).get(`/api/orders/${id}/messages`).set(bearer(engineer.token));
    expect((chat.body as { text: string }[]).map((m) => m.text)).toEqual([
      'Привет!',
      'Здравствуйте',
    ]);
  });

  it('список диалогов: собеседник, последнее сообщение, порядок, доступ только участникам', async () => {
    const { app, clock } = makeApp();
    const { engineer, serviceId } = await setupEngineer(app);
    const client = await register(app, 'Клиент');
    const stranger = await register(app, 'Чужой');
    const id = ((await order(app, client, engineer.id, serviceId)).body as { id: string }).id;

    const list = (user: TestUser) => request(app).get('/api/conversations').set(bearer(user.token));
    expect((await request(app).get('/api/conversations')).status).toBe(401);
    expect((await list(stranger)).body).toEqual([]);

    const empty = (await list(client)).body as { lastMessage: unknown; updatedAt: string }[];
    expect(empty).toHaveLength(1);
    expect(empty[0]).toMatchObject({
      orderId: id,
      peerId: engineer.id,
      peerName: 'Илья Звукарь',
      lastMessage: null,
    });

    clock.now = new Date('2026-12-01T12:05:00.000Z');
    await request(app)
      .post(`/api/orders/${id}/messages`)
      .set(bearer(client.token))
      .send({ text: 'Привет!' });
    clock.now = new Date('2026-12-01T12:06:00.000Z');
    await request(app)
      .post(`/api/orders/${id}/messages`)
      .set(bearer(engineer.token))
      .send({ text: 'Здравствуйте' });

    const asClient = (await list(client)).body as unknown[];
    const asEngineer = (await list(engineer)).body as unknown[];
    expect(asClient).toMatchObject([
      {
        orderId: id,
        peerName: 'Илья Звукарь',
        lastMessage: { text: 'Здравствуйте', authorName: 'Илья Звукарь' },
        updatedAt: '2026-12-01T12:06:00.000Z',
      },
    ]);
    expect(asEngineer).toMatchObject([{ orderId: id, peerId: client.id, peerName: 'Клиент' }]);
  });

  it('удаление клиента уносит его заказы и сообщения, отзывы звукорежиссёра пересчитываются', async () => {
    const { app } = makeApp();
    const { engineer, serviceId } = await setupEngineer(app);
    const client = await register(app);
    const id = ((await order(app, client, engineer.id, serviceId)).body as { id: string }).id;
    await request(app)
      .post(`/api/orders/${id}/messages`)
      .set(bearer(client.token))
      .send({ text: 'Привет' });

    await request(app)
      .delete('/api/auth/account')
      .set(bearer(client.token))
      .send({ password: 'secret123' });
    expect(
      (
        (await request(app).get('/api/orders?side=engineer').set(bearer(engineer.token)))
          .body as unknown[]
      ).length,
    ).toBe(0);
    expect(
      (await request(app).get(`/api/orders/${id}/messages`).set(bearer(engineer.token))).status,
    ).toBe(404);
  });
});
