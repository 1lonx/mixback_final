import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  ANALYSIS,
  bearer,
  createProject,
  makeApp,
  makeWav,
  register,
  uploadVersion,
} from './helpers';

type Json = Record<string, unknown>;

describe('CRUD проектов', () => {
  it('создать → прочитать → обновить → удалить', async () => {
    const { app } = makeApp();
    const owner = await register(app, 'Звукарь');

    const created = await request(app)
      .post('/api/projects')
      .set(bearer(owner.token))
      .send({ title: 'Ночной город', artist: 'Лера К.', description: 'Нужен вокал' });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      title: 'Ночной город',
      status: 'active',
      ownerId: owner.id,
    });
    const id = (created.body as { id: string }).id;

    const list = await request(app).get('/api/projects').set(bearer(owner.token));
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject([{ id, role: 'owner', versionsCount: 0, openComments: 0 }]);

    const detail = await request(app).get(`/api/projects/${id}`).set(bearer(owner.token));
    expect(detail.body).toMatchObject({
      role: 'owner',
      versions: [],
      members: [{ userId: owner.id, role: 'owner' }],
    });

    const patched = await request(app)
      .patch(`/api/projects/${id}`)
      .set(bearer(owner.token))
      .send({ title: 'Ночной город (v2)', status: 'approved' });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({
      title: 'Ночной город (v2)',
      status: 'approved',
      artist: 'Лера К.',
    });

    expect((await request(app).delete(`/api/projects/${id}`).set(bearer(owner.token))).status).toBe(
      204,
    );
    expect((await request(app).get(`/api/projects/${id}`).set(bearer(owner.token))).status).toBe(
      404,
    );
    expect((await request(app).get('/api/projects').set(bearer(owner.token))).body).toEqual([]);
  });

  it('ошибка валидации: 400 и fieldErrors', async () => {
    const { app } = makeApp();
    const owner = await register(app);
    const res = await request(app)
      .post('/api/projects')
      .set(bearer(owner.token))
      .send({ title: 'X', artist: '', description: 'ok' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      error: {
        code: 'VALIDATION',
        fieldErrors: { title: expect.any(String), artist: expect.any(String) },
      },
    });
    const bad = await request(app)
      .patch('/api/projects/whatever')
      .set(bearer(owner.token))
      .send({ status: 'bogus' });
    expect([400, 404]).toContain(bad.status);
  });

  it('несуществующий проект — 404, без токена — 401', async () => {
    const { app } = makeApp();
    const owner = await register(app);
    const missing = await request(app).get('/api/projects/p_nope').set(bearer(owner.token));
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ error: { code: 'NOT_FOUND' } });
    expect((await request(app).post('/api/projects').send({})).status).toBe(401);
  });

  it('поиск, фильтр по статусу и сортировка', async () => {
    const { app } = makeApp();
    const owner = await register(app);
    const a = await createProject(app, owner, 'Альфа');
    await createProject(app, owner, 'Бета трек');
    await request(app)
      .patch(`/api/projects/${a.id}`)
      .set(bearer(owner.token))
      .send({ status: 'archived' });

    const titles = async (query: string) =>
      (
        (await request(app).get(`/api/projects?${query}`).set(bearer(owner.token))).body as {
          title: string;
        }[]
      ).map((p) => p.title);

    expect(await titles('q=бета')).toEqual(['Бета трек']);
    expect(await titles('status=archived')).toEqual(['Альфа']);
    expect(await titles('sort=title')).toEqual(['Альфа', 'Бета трек']);
    expect(
      (await request(app).get('/api/projects?status=zzz').set(bearer(owner.token))).status,
    ).toBe(400);
  });
});

describe('права и приглашения', () => {
  it('приглашённый артист видит проект, но не может менять и удалять; чужой получает 404', async () => {
    const { app } = makeApp();
    const owner = await register(app, 'Владелец');
    const artist = await register(app, 'Артист');
    const stranger = await register(app, 'Чужой');
    const project = await createProject(app, owner);

    const invite = await request(app)
      .post(`/api/projects/${project.id}/members`)
      .set(bearer(owner.token))
      .send({ email: artist.email });
    expect(invite.status).toBe(201);
    expect(invite.body).toHaveLength(2);

    expect(
      (await request(app).get(`/api/projects/${project.id}`).set(bearer(artist.token))).body,
    ).toMatchObject({ role: 'artist' });
    expect(
      (
        await request(app)
          .patch(`/api/projects/${project.id}`)
          .set(bearer(artist.token))
          .send({ title: 'Взлом' })
      ).status,
    ).toBe(403);
    expect(
      (await request(app).delete(`/api/projects/${project.id}`).set(bearer(artist.token))).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/projects/${project.id}/members`)
          .set(bearer(artist.token))
          .send({ email: stranger.email })
      ).status,
    ).toBe(403);
    expect((await uploadVersion(app, artist, project.id)).status).toBe(403);

    expect(
      (await request(app).get(`/api/projects/${project.id}`).set(bearer(stranger.token))).status,
    ).toBe(404);
    expect(
      (await request(app).delete(`/api/projects/${project.id}`).set(bearer(stranger.token))).status,
    ).toBe(404);
  });

  it('приглашение: неизвестный e-mail — 404, повторное — 409', async () => {
    const { app } = makeApp();
    const owner = await register(app);
    const artist = await register(app);
    const project = await createProject(app, owner);
    const invite = (email: string) =>
      request(app)
        .post(`/api/projects/${project.id}/members`)
        .set(bearer(owner.token))
        .send({ email });

    const missing = await invite('nobody@test.dev');
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({
      error: { code: 'USER_NOT_FOUND', fieldErrors: { email: expect.any(String) } },
    });
    expect((await invite(artist.email)).status).toBe(201);
    expect((await invite(artist.email)).status).toBe(409);
  });
});

describe('версии (загрузка аудио)', () => {
  it('загружает WAV, нумерует версии и отдаёт файл с поддержкой Range', async () => {
    const { app, files } = makeApp();
    const owner = await register(app);
    const project = await createProject(app, owner);
    const wav = makeWav(1000);

    const first = await uploadVersion(app, owner, project.id, wav);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      number: 1,
      note: 'Первый микс',
      durationSec: 12.5,
      lufs: -14.2,
      peaks: [0.1, 0.4, 0.8, 0.3],
    });
    const version = first.body as { id: string; fileUrl: string };
    expect(version.fileUrl).toBe(`srv:${version.id}`);
    expect(((await uploadVersion(app, owner, project.id)).body as { number: number }).number).toBe(
      2,
    );
    expect(files()).toHaveLength(2);

    const full = await request(app)
      .get(`/api/versions/${version.id}/audio`)
      .set(bearer(owner.token))
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          cb(null, Buffer.concat(chunks));
        });
      });
    expect(full.status).toBe(200);
    expect(full.headers['content-type']).toContain('audio/');
    expect(full.headers['accept-ranges']).toBe('bytes');
    expect(full.headers['x-content-type-options']).toBe('nosniff');
    expect(full.headers['cache-control']).toContain('private');
    expect((full.body as Buffer).equals(wav)).toBe(true);

    const part = await request(app)
      .get(`/api/versions/${version.id}/audio`)
      .set(bearer(owner.token))
      .set('Range', 'bytes=0-9');
    expect(part.status).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 0-9/${wav.length}`);
    expect(part.headers['content-length']).toBe('10');

    const bad = await request(app)
      .get(`/api/versions/${version.id}/audio`)
      .set(bearer(owner.token))
      .set('Range', 'bytes=99999-');
    expect(bad.status).toBe(416);

    const detail = await request(app).get(`/api/projects/${project.id}`).set(bearer(owner.token));
    expect((detail.body as { versions: unknown[] }).versions).toHaveLength(2);
  });

  it('аудио доступно участнику, но не чужому и не без токена', async () => {
    const { app } = makeApp();
    const owner = await register(app);
    const artist = await register(app);
    const stranger = await register(app);
    const project = await createProject(app, owner);
    await request(app)
      .post(`/api/projects/${project.id}/members`)
      .set(bearer(owner.token))
      .send({ email: artist.email });
    const version = (await uploadVersion(app, owner, project.id)).body as { id: string };
    const url = `/api/versions/${version.id}/audio`;

    expect((await request(app).get(url).set(bearer(artist.token))).status).toBe(200);
    expect((await request(app).get(url).set(bearer(stranger.token))).status).toBe(404);
    expect((await request(app).get(url)).status).toBe(401);
  });

  it('HTML под видом mp3 отвергается (415), файл на диск не попадает', async () => {
    const { app, files } = makeApp();
    const owner = await register(app);
    const project = await createProject(app, owner);
    const fake = Buffer.from('<html><script>alert(1)</script></html> padding padding');
    const res = await uploadVersion(app, owner, project.id, fake, 'evil.mp3');
    expect(res.status).toBe(415);
    expect(res.body).toMatchObject({ error: { code: 'UNSUPPORTED_MEDIA' } });
    expect(files()).toHaveLength(0);
  });

  it('неверное расширение, отсутствие файла и мусорный анализ', async () => {
    const { app, files } = makeApp();
    const owner = await register(app);
    const project = await createProject(app, owner);

    expect((await uploadVersion(app, owner, project.id, makeWav(), 'mix.exe')).status).toBe(415);

    const noFile = await request(app)
      .post(`/api/projects/${project.id}/versions`)
      .set(bearer(owner.token))
      .field('fileName', 'mix.wav')
      .field('analysis', ANALYSIS);
    expect(noFile.status).toBe(400);
    expect(noFile.body).toMatchObject({ error: { fieldErrors: { file: expect.any(String) } } });

    const badAnalysis = await request(app)
      .post(`/api/projects/${project.id}/versions`)
      .set(bearer(owner.token))
      .field('fileName', 'mix.wav')
      .field('analysis', '{"durationSec":-5}')
      .attach('file', makeWav(), { filename: 'mix.wav', contentType: 'audio/wav' });
    expect(badAnalysis.status).toBe(400);
    expect(files()).toHaveLength(0);
  });

  it('удаление проекта убирает файлы версий', async () => {
    const { app, files } = makeApp();
    const owner = await register(app);
    const project = await createProject(app, owner);
    await uploadVersion(app, owner, project.id);
    expect(files()).toHaveLength(1);
    await request(app).delete(`/api/projects/${project.id}`).set(bearer(owner.token));
    expect(files()).toHaveLength(0);
  });
});

describe('комментарии и чек-лист', () => {
  async function setup() {
    const env = makeApp();
    const owner = await register(env.app, 'Владелец');
    const artist = await register(env.app, 'Артист');
    const project = await createProject(env.app, owner);
    await request(env.app)
      .post(`/api/projects/${project.id}/members`)
      .set(bearer(owner.token))
      .send({ email: artist.email });
    const version = (await uploadVersion(env.app, owner, project.id)).body as { id: string };
    const comment = async (user: { token: string }, timeSec: number, text: string) =>
      (
        await request(env.app)
          .post(`/api/versions/${version.id}/comments`)
          .set(bearer(user.token))
          .send({ timeSec, text })
      ).body as Json & { id: string };
    return { ...env, owner, artist, project, version, comment };
  }

  it('создание, правка своего, разрешение и права', async () => {
    const { app, owner, artist, version, comment } = await setup();
    const mine = await comment(artist, 3.5, 'Вокал тонет в гитарах');
    expect(mine).toMatchObject({ authorId: artist.id, resolved: false, timeSec: 3.5 });

    expect(
      (
        await request(app)
          .patch(`/api/comments/${mine.id}`)
          .set(bearer(owner.token))
          .send({ text: 'подмена' })
      ).status,
    ).toBe(403);
    const resolved = await request(app)
      .patch(`/api/comments/${mine.id}`)
      .set(bearer(owner.token))
      .send({ resolved: true });
    expect(resolved.body).toMatchObject({ resolved: true });
    const edited = await request(app)
      .patch(`/api/comments/${mine.id}`)
      .set(bearer(artist.token))
      .send({ text: 'Вокал совсем тонет' });
    expect(edited.body).toMatchObject({ text: 'Вокал совсем тонет', resolved: true });

    const theirs = await comment(owner, 1, 'Сделаю, спасибо');
    expect(
      (await request(app).delete(`/api/comments/${theirs.id}`).set(bearer(artist.token))).status,
    ).toBe(403);
    expect(
      (await request(app).delete(`/api/comments/${mine.id}`).set(bearer(owner.token))).status,
    ).toBe(204);

    const list = await request(app)
      .get(`/api/versions/${version.id}/comments`)
      .set(bearer(artist.token));
    expect((list.body as unknown[]).length).toBe(1);
  });

  it('валидация времени и текста', async () => {
    const { app, artist, version } = await setup();
    const post = (body: Json) =>
      request(app)
        .post(`/api/versions/${version.id}/comments`)
        .set(bearer(artist.token))
        .send(body);
    expect((await post({ timeSec: -1, text: 'Текст правки' })).status).toBe(400);
    expect((await post({ timeSec: 1, text: 'x' })).status).toBe(400);
    const late = await post({ timeSec: 999, text: 'Слишком поздно' });
    expect(late.body).toMatchObject({
      error: { fieldErrors: { timeSec: 'Время больше длины трека' } },
    });
  });

  it('чек-лист: генерация по правилам, отметки сохраняются при перегенерации, артисту нельзя', async () => {
    const { app, owner, artist, version, comment } = await setup();
    await comment(artist, 2, 'Вокал тонет, поднять');
    await comment(artist, 4, 'Вокал всё ещё тихий');
    await comment(artist, 9, 'Слишком много баса');
    const url = `/api/versions/${version.id}/checklist`;

    expect((await request(app).get(url).set(bearer(owner.token))).body as unknown).toBeNull();
    expect((await request(app).post(`${url}/generate`).set(bearer(artist.token))).status).toBe(403);

    const generated = await request(app).post(`${url}/generate`).set(bearer(owner.token));
    expect(generated.status).toBe(200);
    const items = (
      generated.body as {
        items: { id: string; category: string; done: boolean; commentIds: string[] }[];
      }
    ).items;
    expect(items.map((i) => i.category)).toEqual(['low', 'vocal']);
    expect(items.find((i) => i.category === 'vocal')?.commentIds).toHaveLength(2);

    const first = items[0];
    expect(first).toBeDefined();
    const toggled = await request(app)
      .patch(`${url}/items/${first?.id}`)
      .set(bearer(owner.token))
      .send({ done: true });
    expect(toggled.status).toBe(200);
    expect(
      (await request(app).patch(`${url}/items/nope`).set(bearer(owner.token)).send({ done: true }))
        .status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .patch(`${url}/items/${first?.id}`)
          .set(bearer(owner.token))
          .send({ done: 'yes' })
      ).status,
    ).toBe(400);

    const again = await request(app).post(`${url}/generate`).set(bearer(owner.token));
    expect(
      (again.body as { items: { id: string; done: boolean }[] }).items.find(
        (i) => i.id === first?.id,
      )?.done,
    ).toBe(true);
    expect((await request(app).get(url).set(bearer(artist.token))).status).toBe(200);
  });

  it('просмотр чужой версии — 404', async () => {
    const { app, version } = await setup();
    const stranger = await register(app);
    expect(
      (await request(app).get(`/api/versions/${version.id}/comments`).set(bearer(stranger.token)))
        .status,
    ).toBe(404);
    expect(
      (await request(app).get(`/api/versions/${version.id}/checklist`).set(bearer(stranger.token)))
        .status,
    ).toBe(404);
  });
});
