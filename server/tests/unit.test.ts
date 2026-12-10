import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ConfigError, loadConfig } from '../src/config';
import { hashPassword, hashToken, newToken, verifyPassword } from '../src/lib/crypto';
import { ORDER_ACTIONS, TRANSITIONS } from '../src/services/orders';
import { itemsFromLlm } from '../src/services/checklist';
import { parseAnalysis } from '../src/services/upload';
import { createFileStorage, sniffImage } from '../src/storage/fileStorage';
import { buildChecklist } from '../src/shared/lib/checklist';
import type { Comment, OrderAction, OrderStatus } from '../src/shared/types/domain';

describe('config', () => {
  it('подставляет значения по умолчанию и разбирает список CORS', () => {
    const config = loadConfig({ CORS_ORIGINS: 'http://a.test, https://b.test' });
    expect(config.port).toBe(4000);
    expect(config.databasePath).toBe('./data/mixback.db');
    expect(config.corsOrigins).toEqual(['http://a.test', 'https://b.test']);
    expect(config.sessionTtlMs).toBe(7 * 24 * 60 * 60 * 1000);
    expect(config.seedDemo).toBe(false);
    expect(config.llm).toBeNull();
  });

  it('понятно ругается на неверные значения', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(ConfigError);
    expect(() => loadConfig({ SESSION_TTL_DAYS: '0' })).toThrow(/SESSION_TTL_DAYS/);
    expect(() => loadConfig({ CORS_ORIGINS: 'https://a.test/path/' })).toThrow(/CORS_ORIGINS/);
  });

  it('в production требует CORS_ORIGINS', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/CORS_ORIGINS/);
    expect(loadConfig({ NODE_ENV: 'production', CORS_ORIGINS: 'https://a.test' }).nodeEnv).toBe(
      'production',
    );
  });

  it('LLM включается только при ключе или адресе; адрес нормализуется', () => {
    expect(loadConfig({ LLM_API_KEY: '' }).llm).toBeNull();
    expect(loadConfig({ LLM_API_KEY: 'test-key-12345' }).llm).toEqual({
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'test-key-12345',
      model: 'gpt-4o-mini',
    });
    expect(
      loadConfig({ LLM_BASE_URL: 'http://localhost:11434/v1/', LLM_MODEL: 'llama3.1' }).llm,
    ).toEqual({ baseUrl: 'http://localhost:11434/v1', apiKey: undefined, model: 'llama3.1' });
  });
});

describe('crypto', () => {
  it('scrypt: верный пароль проходит, неверный — нет', async () => {
    const hash = await hashPassword('secret123', 'salt-1');
    expect(await verifyPassword('secret123', 'salt-1', hash)).toBe(true);
    expect(await verifyPassword('secret124', 'salt-1', hash)).toBe(false);
    expect(await verifyPassword('secret123', 'salt-2', hash)).toBe(false);
  });

  it('хеш зависит от соли и не содержит пароль', async () => {
    const a = await hashPassword('secret123', 'a');
    const b = await hashPassword('secret123', 'b');
    expect(a).not.toBe(b);
    expect(a).not.toContain('secret123');
  });

  it('токены уникальны, а в БД идёт sha256', () => {
    const token = newToken();
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(newToken()).not.toBe(token);
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).not.toBe(token);
  });
});

describe('машина состояний заказа', () => {
  const step = (action: OrderAction, from: OrderStatus) =>
    TRANSITIONS[action].from.includes(from) ? TRANSITIONS[action].to : null;

  it('полный путь: accept → deliver → revise → deliver → complete', () => {
    let status: OrderStatus = 'pending';
    for (const action of ['accept', 'deliver', 'revise', 'deliver', 'complete'] as const) {
      const next = step(action, status);
      expect(next, `${action} из ${status}`).not.toBeNull();
      status = next ?? status;
    }
    expect(status).toBe('completed');
  });

  it('из финальных статусов выйти нельзя', () => {
    for (const final of ['completed', 'declined', 'cancelled'] as const) {
      for (const action of ORDER_ACTIONS) expect(step(action, final)).toBeNull();
    }
  });

  it('действия делятся между сторонами', () => {
    expect(TRANSITIONS.accept.by).toBe('engineer');
    expect(TRANSITIONS.decline.by).toBe('engineer');
    expect(TRANSITIONS.deliver.by).toBe('engineer');
    expect(TRANSITIONS.cancel.by).toBe('client');
    expect(TRANSITIONS.revise.by).toBe('client');
    expect(TRANSITIONS.complete.by).toBe('client');
  });
});

describe('анализ аудио и картинки', () => {
  it('parseAnalysis принимает объект и JSON-строку', () => {
    const value = { durationSec: 10, peaks: [0.1], lufs: -14, peakDb: -1 };
    expect(parseAnalysis(value)).toEqual(value);
    expect(parseAnalysis(JSON.stringify(value))).toEqual(value);
  });

  it('parseAnalysis отвергает мусор', () => {
    expect(() => parseAnalysis('{oops')).toThrow();
    expect(() => parseAnalysis({ durationSec: 0, peaks: [], lufs: -14, peakDb: -1 })).toThrow();
    expect(() =>
      parseAnalysis({ durationSec: 10, peaks: new Array(2001).fill(0), lufs: 1, peakDb: 1 }),
    ).toThrow();
    expect(() => parseAnalysis({ durationSec: 10, peaks: ['x'], lufs: 1, peakDb: 1 })).toThrow();
  });

  it('sniffImage узнаёт форматы по сигнатуре', () => {
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg');
    expect(sniffImage(Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))).toBe('png');
    expect(sniffImage(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe('webp');
    expect(sniffImage(Buffer.from('<html><script>'))).toBeNull();
  });

  it('хранилище не пускает произвольные имена файлов', async () => {
    const storage = createFileStorage(mkdtempSync(join(tmpdir(), 'mx-store-')));
    await expect(storage.save('../evil.mp3', Buffer.from('x'))).rejects.toThrow();
    await expect(storage.remove(['..\\..\\secret'])).rejects.toThrow();
  });
});

const comment = (id: string, timeSec: number, text: string): Comment => ({
  id,
  versionId: 'v1',
  authorId: 'u',
  authorName: 'U',
  timeSec,
  text,
  resolved: false,
  createdAt: '2026-01-01T00:00:00.000Z',
});

describe('чек-лист: разбор ответа LLM', () => {
  const comments = [
    comment('c1', 10, 'вокал тонет'),
    comment('c2', 14, 'вокал тихий'),
    comment('c3', 90, 'много баса'),
  ];

  it('собирает пункты со стабильными id и временем первого комментария', () => {
    const items = itemsFromLlm(
      {
        items: [
          { category: 'low', text: 'Подрезать бас', commentIds: ['c3'] },
          { category: 'vocal', text: 'Поднять вокал', commentIds: ['c2', 'c1'] },
        ],
      },
      comments,
    );
    expect(items.map((i) => i.id)).toEqual(['cl-low-c3', 'cl-vocal-c1']);
    expect(items[1]?.timeSec).toBe(10);
    expect(items[1]?.commentIds).toEqual(['c1', 'c2']);
    expect(items.every((i) => !i.done)).toBe(true);
  });

  it('отвергает чужие id, дубли и пропуски', () => {
    const bad = (items: unknown) => () => itemsFromLlm({ items }, comments);
    expect(bad([{ category: 'low', text: 'Ок', commentIds: ['zzz'] }])).toThrow();
    expect(
      bad([
        { category: 'low', text: 'Ок', commentIds: ['c1', 'c2', 'c3'] },
        { category: 'vocal', text: 'Ок', commentIds: ['c1'] },
      ]),
    ).toThrow();
    expect(bad([{ category: 'low', text: 'Ок', commentIds: ['c1'] }])).toThrow(/пропустила/);
    expect(bad([{ category: 'nonsense', text: 'Ок', commentIds: ['c1', 'c2', 'c3'] }])).toThrow();
  });

  it('правила (fallback) группируют близкие правки', () => {
    const items = buildChecklist(comments);
    expect(items.map((i) => i.category)).toEqual(['low', 'vocal']);
    expect(items.find((i) => i.category === 'vocal')?.commentIds).toEqual(['c1', 'c2']);
  });
});

describe('логгер не пишет в тестах', () => {
  it('silent ничего не выводит', async () => {
    const { createLogger } = await import('../src/logger');
    const write = vi.spyOn(process.stdout, 'write');
    createLogger('silent').info('x');
    expect(write).not.toHaveBeenCalled();
    write.mockRestore();
  });
});
