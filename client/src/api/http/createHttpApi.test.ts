import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/errors';
import { createMemoryStorage } from '../local/storage';
import { createHttpApi, TOKEN_KEY } from './createHttpApi';

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const session = { user: { id: 'u1', email: 'a@b.ru', name: 'Аня' }, token: 'tok123' };

function setup(handler?: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const storage = createMemoryStorage();
  const fetchMock: FetchMock = vi.fn((input, init) =>
    Promise.resolve(handler ? handler(input as string, init ?? {}) : json({})),
  );
  const api = createHttpApi({
    baseUrl: 'http://api.test/api/',
    storage,
    assetBase: '/app/',
    fetch: fetchMock,
  });
  const call = (n = 0) => {
    const [url, init] = fetchMock.mock.calls[n] ?? ['', {}];
    return { url: url as string, init: init ?? {} };
  };
  return { api, storage, fetchMock, call };
}

const header = (init: RequestInit, name: string) =>
  (init.headers as Record<string, string> | undefined)?.[name];

describe('createHttpApi', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('токен и авторизация', () => {
    it('login сохраняет токен, следующие запросы идут с Authorization', async () => {
      const { api, storage, call } = setup((url) =>
        url.endsWith('/auth/login') ? json(session) : json([]),
      );
      await api.auth.login({ email: 'a@b.ru', password: 'x' });
      expect(call().url).toBe('http://api.test/api/auth/login');
      expect(call().init.method).toBe('POST');
      expect(call().init.body as string).toBe(JSON.stringify({ email: 'a@b.ru', password: 'x' }));
      expect(header(call().init, 'Content-Type')).toBe('application/json');
      expect(storage.getItem(TOKEN_KEY)).toBe('tok123');

      await api.projects.list({ q: 'мик', status: 'all', sort: 'updated' });
      expect(call(1).url).toBe(
        'http://api.test/api/projects?q=%D0%BC%D0%B8%D0%BA&status=all&sort=updated',
      );
      expect(header(call(1).init, 'Authorization')).toBe('Bearer tok123');
    });

    it('register и changePassword тоже сохраняют новый токен', async () => {
      const { api, storage } = setup(() => json({ ...session, token: 'new' }, 201));
      await api.auth.register({ name: 'Аня', email: 'a@b.ru', password: 'secret123' });
      expect(storage.getItem(TOKEN_KEY)).toBe('new');
      storage.setItem(TOKEN_KEY, 'old');
      await api.auth.changePassword({ currentPassword: 'a', newPassword: 'b' });
      expect(storage.getItem(TOKEN_KEY)).toBe('new');
    });

    it('me без токена не ходит в сеть', async () => {
      const { api, fetchMock } = setup();
      expect(await api.auth.me()).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('me: сервер ответил {user:null} — токен сбрасывается', async () => {
      const { api, storage } = setup(() => json({ user: null }));
      storage.setItem(TOKEN_KEY, 'stale');
      expect(await api.auth.me()).toBeNull();
      expect(storage.getItem(TOKEN_KEY)).toBeNull();
    });

    it('me возвращает пользователя', async () => {
      const { api, storage } = setup(() => json({ user: session.user }));
      storage.setItem(TOKEN_KEY, 't');
      expect(await api.auth.me()).toEqual(session.user);
    });

    it('logout очищает токен, даже если сервер недоступен', async () => {
      const { api, storage } = setup(() => {
        throw new TypeError('fail');
      });
      storage.setItem(TOKEN_KEY, 't');
      await expect(api.auth.logout()).rejects.toMatchObject({ code: 'NETWORK' });
      expect(storage.getItem(TOKEN_KEY)).toBeNull();
    });

    it('401 UNAUTHORIZED сбрасывает токен, а BAD_CREDENTIALS — нет', async () => {
      const unauthorized = setup(() =>
        json({ error: { code: 'UNAUTHORIZED', message: 'Нужно войти' } }, 401),
      );
      unauthorized.storage.setItem(TOKEN_KEY, 't');
      await expect(unauthorized.api.auth.profile()).rejects.toMatchObject({ status: 401 });
      expect(unauthorized.storage.getItem(TOKEN_KEY)).toBeNull();

      const bad = setup(() =>
        json({ error: { code: 'BAD_CREDENTIALS', message: 'Неверно' } }, 401),
      );
      bad.storage.setItem(TOKEN_KEY, 't');
      await expect(bad.api.auth.login({ email: 'a@b.ru', password: 'x' })).rejects.toMatchObject({
        code: 'BAD_CREDENTIALS',
      });
      expect(bad.storage.getItem(TOKEN_KEY)).toBe('t');
    });

    it('deleteAccount (204) очищает токен', async () => {
      const { api, storage, call } = setup(() => new Response(null, { status: 204 }));
      storage.setItem(TOKEN_KEY, 't');
      await expect(api.auth.deleteAccount({ password: 'p' })).resolves.toBeUndefined();
      expect(call().init.method).toBe('DELETE');
      expect(storage.getItem(TOKEN_KEY)).toBeNull();
    });
  });

  describe('ошибки', () => {
    it('разбирает {error:{code,message,fieldErrors}} в ApiError', async () => {
      const { api } = setup(() =>
        json(
          {
            error: {
              code: 'VALIDATION',
              message: 'Проверьте заполнение полей',
              fieldErrors: { email: 'Плохой e-mail', n: 5 },
            },
          },
          400,
        ),
      );
      const error = await api.auth.login({ email: 'x', password: 'y' }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({
        status: 400,
        code: 'VALIDATION',
        message: 'Проверьте заполнение полей',
        fieldErrors: { email: 'Плохой e-mail' },
      });
    });

    it('не-JSON (HTML от прокси) в ошибке и в успешном ответе — понятная ApiError', async () => {
      const { api } = setup(() => new Response('<html>Bad gateway</html>', { status: 502 }));
      await expect(api.projects.get('p1')).rejects.toMatchObject({
        status: 502,
        code: 'BAD_RESPONSE',
      });

      const ok = setup(() => new Response('<html>ok?</html>', { status: 200 }));
      await expect(ok.api.engineers.count()).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
    });

    it('сетевой сбой → NETWORK', async () => {
      const { api } = setup(() => {
        throw new TypeError('Failed to fetch');
      });
      await expect(api.engineers.count()).rejects.toMatchObject({ status: 0, code: 'NETWORK' });
    });

    it('таймаут обрывает запрос и даёт NETWORK', async () => {
      vi.useFakeTimers();
      const { api, fetchMock } = setup();
      fetchMock.mockImplementation(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('Aborted', 'AbortError')),
            );
          }),
      );
      const result = api.engineers.count().catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(30_001);
      expect(await result).toMatchObject({ code: 'NETWORK' });
    });

    it('загрузки имеют таймаут 120 с', async () => {
      vi.useFakeTimers();
      const { api, fetchMock } = setup();
      fetchMock.mockImplementation(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('Aborted', 'AbortError')),
            );
          }),
      );
      const result = api.versions
        .create('p1', {
          file: new Blob(['a']),
          fileName: 'a.mp3',
          note: '',
          analysis: { durationSec: 1, peaks: [], lufs: -14, peakDb: -1 },
        })
        .catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(31_000);
      expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(90_000);
      expect(await result).toMatchObject({ code: 'NETWORK' });
    });
  });

  describe('маршруты', () => {
    it('заказы: act → POST /orders/:id/actions, review, сообщения', async () => {
      const { api, call } = setup(() => json({}));
      await api.orders.act('o1', 'accept');
      expect(call().url).toBe('http://api.test/api/orders/o1/actions');
      expect(JSON.parse(call().init.body as string)).toEqual({ action: 'accept' });
      await api.orders.review('o1', { rating: 5, text: 'ок' });
      expect(call(1).url).toBe('http://api.test/api/orders/o1/review');
      await api.messages.send('o1', { text: 'привет' });
      expect(call(2).url).toBe('http://api.test/api/orders/o1/messages');
      await api.orders.list({ side: 'client', status: 'all' });
      expect(call(3).url).toBe('http://api.test/api/orders?side=client&status=all');
    });

    it('проекты: приглашение, чек-лист и пр. идут на нужные адреса', async () => {
      const { api, call } = setup(() => json({}));
      await api.projects.invite('p1', 'a@b.ru');
      expect(call().url).toBe('http://api.test/api/projects/p1/members');
      await api.checklist.toggle('v1', 'i 1', true);
      expect(call(1).url).toBe('http://api.test/api/versions/v1/checklist/items/i%201');
      expect(call(1).init.method).toBe('PATCH');
      await api.comments.remove('c1');
      expect(call(2).init.method).toBe('DELETE');
    });

    it('engineers.count → число из {count}; фильтры уходят в query без пустых значений', async () => {
      const { api, call } = setup((url) =>
        url.endsWith('/count') ? json({ count: 7 }) : json([]),
      );
      expect(await api.engineers.count()).toBe(7);
      await api.engineers.list({
        q: '',
        kind: 'mixing',
        genre: 'all',
        maxPrice: null,
        sort: 'rating',
      });
      expect(call(1).url).toBe('http://api.test/api/engineers?kind=mixing&genre=all&sort=rating');
    });

    it('обложки: относительный /api/... превращается в абсолютный адрес API', async () => {
      const summary = { userId: 'u1', coverUrl: '/api/engineers/u1/cover?v=1' };
      const { api } = setup((url) =>
        url.includes('/engineers/me')
          ? json({ profile: summary, portfolio: [] })
          : json([summary, { userId: 'u2', coverUrl: null }]),
      );
      const list = await api.engineers.list({
        q: '',
        kind: 'all',
        genre: 'all',
        maxPrice: null,
        sort: 'rating',
      });
      expect(list[0]?.coverUrl).toBe('http://api.test/api/engineers/u1/cover?v=1');
      expect(list[1]?.coverUrl).toBeNull();
      const mine = await api.engineers.mine();
      expect(mine?.profile.coverUrl).toBe('http://api.test/api/engineers/u1/cover?v=1');
    });
  });

  describe('загрузка файлов', () => {
    it('versions.create отправляет multipart: file, note, fileName, analysis (JSON-строка)', async () => {
      const analysis = { durationSec: 12, peaks: [0.1, 0.2], lufs: -14, peakDb: -1 };
      const { api, call, storage } = setup(() => json({ id: 'v1', fileUrl: 'srv:v1' }, 201));
      storage.setItem(TOKEN_KEY, 't');
      await api.versions.create('p1', {
        file: new Blob(['abc'], { type: 'audio/mpeg' }),
        fileName: 'mix.mp3',
        note: 'v1',
        analysis,
      });
      const { url, init } = call();
      expect(url).toBe('http://api.test/api/projects/p1/versions');
      expect(init.body).toBeInstanceOf(FormData);
      const form = init.body as FormData;
      expect(form.get('note')).toBe('v1');
      expect(form.get('fileName')).toBe('mix.mp3');
      expect(JSON.parse(form.get('analysis') as string)).toEqual(analysis);
      expect((form.get('file') as File).name).toBe('mix.mp3');
      // Content-Type не задаём вручную — иначе пропадёт boundary
      expect(header(init, 'Content-Type')).toBeUndefined();
      expect(header(init, 'Authorization')).toBe('Bearer t');
    });

    it('setCover: PUT с image, а null — DELETE', async () => {
      const { api, call } = setup(() => json({ userId: 'u1', coverUrl: null }));
      await api.engineers.setCover(new Blob(['x'], { type: 'image/png' }));
      expect(call().init.method).toBe('PUT');
      expect((call().init.body as FormData).get('image')).toBeInstanceOf(Blob);
      await api.engineers.setCover(null);
      expect(call(1).init.method).toBe('DELETE');
    });

    it('addTrack отправляет поля трека', async () => {
      const { api, call } = setup(() => json({ id: 't1', fileUrl: 'srv:t1' }, 201));
      await api.engineers.addTrack({
        title: 'Трек',
        genre: 'Поп',
        description: 'д',
        file: new Blob(['a']),
        fileName: 't.wav',
        analysis: { durationSec: 1, peaks: [], lufs: -14, peakDb: -1 },
      });
      const form = call().init.body as FormData;
      expect(form.get('title')).toBe('Трек');
      expect(form.get('genre')).toBe('Поп');
      expect(call().url).toBe('http://api.test/api/engineers/me/tracks');
    });
  });

  describe('audioUrl', () => {
    it('demo/… → статический путь клиента', async () => {
      const { api, fetchMock } = setup();
      expect(await api.versions.audioUrl({ id: 'v1', fileUrl: 'demo/track.wav' })).toBe(
        '/app/demo/track.wav',
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('небезопасные адреса отклоняются', async () => {
      const { api, fetchMock } = setup();
      for (const fileUrl of [
        'http://evil/x.mp3',
        'data:audio/wav;base64,AA',
        'javascript:1',
        '../x',
        'idb:v1',
        'demo/../x',
        'srv:a/b',
      ]) {
        await expect(api.versions.audioUrl({ id: 'v1', fileUrl })).rejects.toMatchObject({
          code: 'UNSAFE_URL',
        });
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('srv:<id> → fetch с токеном → blob-URL; повторный вызов берёт из кеша', async () => {
      const { api, call, fetchMock, storage } = setup(
        () => new Response(new Blob(['audio']), { status: 200 }),
      );
      storage.setItem(TOKEN_KEY, 't');
      const file = { id: 'v1', fileUrl: 'srv:v1' };
      expect(await api.versions.audioUrl(file)).toBe('blob:x');
      expect(call().url).toBe('http://api.test/api/versions/v1/audio');
      expect(header(call().init, 'Authorization')).toBe('Bearer t');
      await api.versions.audioUrl(file);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(URL.createObjectURL).toHaveBeenCalledTimes(2);
    });

    it('если это трек портфолио (версия — 404), пробует /tracks/:id/audio', async () => {
      const { api, call } = setup((url) =>
        url.includes('/versions/')
          ? json({ error: { code: 'NOT_FOUND', message: 'Версия не найдена' } }, 404)
          : new Response(new Blob(['a'])),
      );
      await api.versions.audioUrl({ id: 't1', fileUrl: 'srv:t1' });
      expect(call(1).url).toBe('http://api.test/api/tracks/t1/audio');
    });

    it('запоминает тип файла из ответов и не делает лишний запрос', async () => {
      const { api, call } = setup((url) => {
        if (url.endsWith('/engineers/u1'))
          return json({
            userId: 'u1',
            coverUrl: null,
            portfolio: [{ id: 't9', fileUrl: 'srv:t9' }],
          });
        return new Response(new Blob(['a']));
      });
      await api.engineers.get('u1');
      await api.versions.audioUrl({ id: 't9', fileUrl: 'srv:t9' });
      expect(call(1).url).toBe('http://api.test/api/tracks/t9/audio');
    });

    it('кеш ограничен: старые файлы вытесняются', async () => {
      const { api, fetchMock } = setup(() => new Response(new Blob(['a'])));
      for (let i = 0; i < 8; i += 1) {
        await api.versions.audioUrl({ id: `v${i}`, fileUrl: `srv:v${i}` });
      }
      await api.versions.audioUrl({ id: 'v0', fileUrl: 'srv:v0' });
      expect(fetchMock).toHaveBeenCalledTimes(9);
    });

    it('ошибка не-404 пробрасывается без повторов', async () => {
      const { api, fetchMock } = setup(() =>
        json({ error: { code: 'FORBIDDEN', message: 'Нельзя' } }, 403),
      );
      await expect(api.versions.audioUrl({ id: 'v1', fileUrl: 'srv:v1' })).rejects.toMatchObject({
        status: 403,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});
