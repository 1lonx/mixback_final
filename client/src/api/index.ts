import { createHttpApi } from './http/createHttpApi';
import { createIndexedDbBlobStore } from './local/blobStore';
import { createLocalApi } from './local/createLocalApi';
import { createMockControls, type MockControls } from './local/mockControls';
import { createBrowserStorage, type KeyValueStore } from './local/storage';
import { DB_KEY } from './local/db';
import type { MixbackApi } from './types';

export type { MixbackApi } from './types';

export interface AppApi {
  api: MixbackApi;
  /** `http` — настоящий сервер (VITE_API_URL), `local` — мок в браузере. */
  mode?: 'http' | 'local';
  controls: MockControls;
  storage: KeyValueStore;
}

export function createAppApi(): AppApi {
  const storage = createBrowserStorage();
  const apiUrl = import.meta.env.VITE_API_URL?.trim();
  if (apiUrl) {
    const api = createHttpApi({ baseUrl: apiUrl, storage, assetBase: import.meta.env.BASE_URL });
    return { api, mode: 'http', controls: createMockControls(storage), storage };
  }
  const defaultLatency = Number(import.meta.env.VITE_MOCK_LATENCY_MS ?? 350);
  const controls = createMockControls(storage, {
    latencyMs: Number.isFinite(defaultLatency) ? defaultLatency : 350,
    failNetwork: false,
  });
  const api = createLocalApi({
    storage,
    blobs: createIndexedDbBlobStore(),
    controls,
    assetBase: import.meta.env.BASE_URL,
  });
  return { api, mode: 'local', controls, storage };
}

export function resetDemoData(storage: KeyValueStore): void {
  storage.removeItem(DB_KEY);
}
