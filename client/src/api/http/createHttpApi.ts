import { ApiError, networkError, type FieldErrors } from '../../lib/errors';
import type {
  EngineerDetail,
  EngineerProfile,
  EngineerSummary,
  MyEngineer,
  PortfolioTrack,
  ProjectDetail,
  Session,
  Version,
} from '../../types/domain';
import type { KeyValueStore } from '../local/storage';
import type { MixbackApi } from '../types';

export const TOKEN_KEY = 'mixback.token';
export const REQUEST_TIMEOUT_MS = 30_000;
export const UPLOAD_TIMEOUT_MS = 120_000;
const AUDIO_CACHE_SIZE = 6;

/** Только эти адреса можно превращать в URL: статика клиента или файл на нашем сервере. */
const SAFE_FILE_URL = /^(srv:[A-Za-z0-9_-]+|demo\/[A-Za-z0-9_.-]+)$/;

export interface HttpApiOptions {
  /** Например `http://localhost:4000/api` или `/api` (через proxy). */
  baseUrl: string;
  storage: KeyValueStore;
  assetBase?: string;
  fetch?: typeof fetch;
}

type Query = Record<string, string | number | null | undefined>;

interface RequestOptions {
  method?: string;
  query?: Query;
  json?: unknown;
  form?: FormData;
  timeoutMs?: number;
}

interface ErrorBody {
  error?: { code?: unknown; message?: unknown; fieldErrors?: unknown };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

function toFieldErrors(value: unknown): FieldErrors | undefined {
  if (!isRecord(value)) return undefined;
  const entries = Object.entries(value).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  );
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function toApiError(status: number, body: unknown): ApiError {
  const err = isRecord(body) ? (body as ErrorBody).error : undefined;
  if (isRecord(err) && typeof err.message === 'string') {
    return new ApiError(
      status,
      typeof err.code === 'string' ? err.code : 'ERROR',
      err.message,
      toFieldErrors(err.fieldErrors),
    );
  }
  return new ApiError(status, 'BAD_RESPONSE', `Сервер ответил ошибкой (${status})`);
}

export function createHttpApi(options: HttpApiOptions): MixbackApi {
  const { storage, assetBase = '/' } = options;
  const doFetch = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const base = options.baseUrl.replace(/\/+$/, '');
  const origin = /^https?:\/\//.test(base) ? new URL(base).origin : '';

  const getToken = () => storage.getItem(TOKEN_KEY);
  const setToken = (token: string) => storage.setItem(TOKEN_KEY, token);
  const clearToken = () => storage.removeItem(TOKEN_KEY);

  function buildUrl(path: string, query?: Query): string {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== null && value !== undefined && value !== '') params.set(key, String(value));
    }
    const qs = params.toString();
    return `${base}${path}${qs ? `?${qs}` : ''}`;
  }

  async function send(path: string, opts: RequestOptions = {}): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      opts.timeoutMs ?? (opts.form ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS),
    );
    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    let body: BodyInit | undefined;
    if (opts.form) body = opts.form;
    else if (opts.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.json);
    }
    try {
      return await doFetch(buildUrl(path, opts.query), {
        method: opts.method ?? 'GET',
        headers,
        body,
        signal: controller.signal,
      });
    } catch {
      throw networkError();
    } finally {
      clearTimeout(timer);
    }
  }

  async function fail(response: Response): Promise<never> {
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    const error = toApiError(response.status, body);
    if (response.status === 401 && error.code === 'UNAUTHORIZED') clearToken();
    throw error;
  }

  async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    const response = await send(path, opts);
    if (!response.ok) return fail(response);
    if (response.status === 204) return undefined as T;
    const text = await response.text().catch(() => {
      throw networkError();
    });
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ApiError(
        502,
        'BAD_RESPONSE',
        'Сервер вернул неожиданный ответ. Проверьте адрес API и повторите попытку.',
      );
    }
  }

  // ----- обложки: относительный `/api/...` → абсолютный адрес API -----
  function absolutize(url: string | null | undefined): string | null {
    if (!url) return null;
    if (/^(https?:|data:|blob:)/.test(url)) return url;
    if (url.startsWith('/api/')) return `${base}${url.slice(4)}`;
    return `${origin}${url}`;
  }
  const withCover = <T extends { coverUrl?: string | null }>(item: T): T =>
    'coverUrl' in item ? { ...item, coverUrl: absolutize(item.coverUrl) } : item;

  // ----- аудио: версия или трек портфолио, оба имеют fileUrl `srv:<id>` -----
  const audioKinds = new Map<string, 'versions' | 'tracks'>();
  const rememberVersions = (versions: Version[]) =>
    versions.forEach((v) => audioKinds.set(v.id, 'versions'));
  const rememberTracks = (tracks: PortfolioTrack[]) =>
    tracks.forEach((t) => audioKinds.set(t.id, 'tracks'));

  const blobCache = new Map<string, Blob>();
  function cachePut(id: string, blob: Blob): void {
    blobCache.delete(id);
    blobCache.set(id, blob);
    while (blobCache.size > AUDIO_CACHE_SIZE) {
      const oldest = blobCache.keys().next().value;
      if (oldest === undefined) break;
      blobCache.delete(oldest);
    }
  }

  async function fetchAudio(kind: 'versions' | 'tracks', id: string): Promise<Blob> {
    const response = await send(`/${kind}/${encodeURIComponent(id)}/audio`, {
      timeoutMs: UPLOAD_TIMEOUT_MS,
    });
    if (!response.ok) return fail(response);
    try {
      return await response.blob();
    } catch {
      throw networkError();
    }
  }

  async function loadAudio(id: string): Promise<Blob> {
    const cached = blobCache.get(id);
    if (cached) {
      cachePut(id, cached);
      return cached;
    }
    const known = audioKinds.get(id);
    const order: ('versions' | 'tracks')[] = known ? [known] : ['versions', 'tracks'];
    let lastError: unknown;
    for (const kind of order) {
      try {
        const blob = await fetchAudio(kind, id);
        audioKinds.set(id, kind);
        cachePut(id, blob);
        return blob;
      } catch (error) {
        lastError = error;
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
      }
    }
    throw lastError;
  }

  const saveSession = (session: Session): Session => {
    setToken(session.token);
    return session;
  };

  const multipart = (fields: Record<string, string>, files: Record<string, [Blob, string]>) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    for (const [key, [blob, name]] of Object.entries(files)) form.append(key, blob, name);
    return form;
  };

  const withTracks = <T extends { portfolio: PortfolioTrack[] }>(value: T): T => {
    rememberTracks(value.portfolio);
    return value;
  };

  return {
    auth: {
      register: async (input) =>
        saveSession(await request<Session>('/auth/register', { method: 'POST', json: input })),
      login: async (input) =>
        saveSession(await request<Session>('/auth/login', { method: 'POST', json: input })),
      logout: async () => {
        try {
          if (getToken()) await request<undefined>('/auth/logout', { method: 'POST' });
        } finally {
          clearToken();
        }
      },
      me: async () => {
        if (!getToken()) return null;
        const { user } = await request<{ user: Session['user'] | null }>('/auth/me');
        if (!user) clearToken();
        return user;
      },
      profile: () => request('/auth/profile'),
      updateProfile: (input) => request('/auth/profile', { method: 'PATCH', json: input }),
      changePassword: async (input) =>
        saveSession(await request<Session>('/auth/password', { method: 'POST', json: input })),
      deleteAccount: async (input) => {
        await request<undefined>('/auth/account', { method: 'DELETE', json: input });
        clearToken();
      },
    },

    projects: {
      list: (query) =>
        request('/projects', { query: { q: query.q, status: query.status, sort: query.sort } }),
      get: async (id) => {
        const detail = await request<ProjectDetail>(`/projects/${encodeURIComponent(id)}`);
        rememberVersions(detail.versions);
        return detail;
      },
      create: (input) => request('/projects', { method: 'POST', json: input }),
      update: (id, patch) =>
        request(`/projects/${encodeURIComponent(id)}`, { method: 'PATCH', json: patch }),
      remove: (id) => request(`/projects/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      invite: (id, email) =>
        request(`/projects/${encodeURIComponent(id)}/members`, {
          method: 'POST',
          json: { email },
        }),
    },

    versions: {
      create: async (projectId, input) => {
        const version = await request<Version>(
          `/projects/${encodeURIComponent(projectId)}/versions`,
          {
            method: 'POST',
            form: multipart(
              {
                note: input.note,
                fileName: input.fileName,
                analysis: JSON.stringify(input.analysis),
              },
              { file: [input.file, input.fileName] },
            ),
          },
        );
        rememberVersions([version]);
        return version;
      },
      audioUrl: async (file) => {
        if (!SAFE_FILE_URL.test(file.fileUrl)) {
          throw new ApiError(400, 'UNSAFE_URL', 'Недопустимый адрес аудиофайла');
        }
        if (file.fileUrl.startsWith('demo/')) {
          return `${assetBase}${file.fileUrl}`.replace(/(?<!:)\/{2,}/g, '/');
        }
        return URL.createObjectURL(await loadAudio(file.id));
      },
    },

    comments: {
      list: (versionId) => request(`/versions/${encodeURIComponent(versionId)}/comments`),
      create: (versionId, input) =>
        request(`/versions/${encodeURIComponent(versionId)}/comments`, {
          method: 'POST',
          json: input,
        }),
      update: (id, patch) =>
        request(`/comments/${encodeURIComponent(id)}`, { method: 'PATCH', json: patch }),
      remove: (id) => request(`/comments/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    },

    checklist: {
      get: (versionId) => request(`/versions/${encodeURIComponent(versionId)}/checklist`),
      generate: (versionId) =>
        request(`/versions/${encodeURIComponent(versionId)}/checklist/generate`, {
          method: 'POST',
          timeoutMs: UPLOAD_TIMEOUT_MS,
        }),
      toggle: (versionId, itemId, done) =>
        request(
          `/versions/${encodeURIComponent(versionId)}/checklist/items/${encodeURIComponent(itemId)}`,
          { method: 'PATCH', json: { done } },
        ),
    },

    engineers: {
      list: async (query) => {
        const list = await request<EngineerSummary[]>('/engineers', {
          query: {
            q: query.q,
            kind: query.kind,
            genre: query.genre,
            maxPrice: query.maxPrice,
            sort: query.sort,
          },
        });
        return list.map(withCover);
      },
      get: async (userId) => {
        const detail = await request<EngineerDetail>(`/engineers/${encodeURIComponent(userId)}`);
        return withTracks(withCover(detail));
      },
      mine: async () => {
        const mine = await request<MyEngineer | null>('/engineers/me');
        if (!mine) return null;
        return withTracks({ ...mine, profile: withCover(mine.profile) });
      },
      save: async (input) =>
        withCover(await request<EngineerProfile>('/engineers/me', { method: 'PUT', json: input })),
      count: async () => (await request<{ count: number }>('/engineers/count')).count,
      setCover: async (image) =>
        withCover(
          await (image
            ? request<EngineerProfile>('/engineers/me/cover', {
                method: 'PUT',
                form: multipart({}, { image: [image, 'cover'] }),
              })
            : request<EngineerProfile>('/engineers/me/cover', { method: 'DELETE' })),
        ),
      addTrack: async (input) => {
        const track = await request<PortfolioTrack>('/engineers/me/tracks', {
          method: 'POST',
          form: multipart(
            {
              fileName: input.fileName,
              title: input.title,
              genre: input.genre,
              description: input.description,
              analysis: JSON.stringify(input.analysis),
            },
            { file: [input.file, input.fileName] },
          ),
        });
        rememberTracks([track]);
        return track;
      },
      removeTrack: (id) => request(`/tracks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    },

    orders: {
      list: (query) => request('/orders', { query: { side: query.side, status: query.status } }),
      get: (id) => request(`/orders/${encodeURIComponent(id)}`),
      create: (input) => request('/orders', { method: 'POST', json: input }),
      act: (id, action) =>
        request(`/orders/${encodeURIComponent(id)}/actions`, {
          method: 'POST',
          json: { action },
        }),
      review: (id, input) =>
        request(`/orders/${encodeURIComponent(id)}/review`, { method: 'POST', json: input }),
    },

    messages: {
      conversations: () => request('/conversations'),
      list: (orderId) => request(`/orders/${encodeURIComponent(orderId)}/messages`),
      send: (orderId, input) =>
        request(`/orders/${encodeURIComponent(orderId)}/messages`, {
          method: 'POST',
          json: input,
        }),
    },
  };
}
