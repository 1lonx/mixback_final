import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

const envSchema = z
  .object({
    PORT: z.coerce.number().int().min(0).max(65535).default(4000),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_PATH: z.string().min(1).default('./data/mixback.db'),
    UPLOADS_DIR: z.string().min(1).default('./data/uploads'),
    CORS_ORIGINS: z.string().default(''),
    SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    SEED_DEMO: bool,
    // LLM для AI-чек-листа: любой OpenAI-совместимый API (OpenAI, Groq, OpenRouter, DeepSeek, Ollama…)
    LLM_API_KEY: z.preprocess(emptyToUndefined, z.string().min(8).optional()),
    LLM_BASE_URL: z.preprocess(emptyToUndefined, z.url().optional()),
    LLM_MODEL: z.string().min(1).default('gpt-4o-mini'),
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
    LOG_LEVEL: z.enum(['silent', 'error', 'info', 'debug']).default('info'),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(30),
  })
  .transform((env) => ({
    port: env.PORT,
    nodeEnv: env.NODE_ENV,
    databasePath: env.DATABASE_PATH,
    uploadsDir: env.UPLOADS_DIR,
    corsOrigins: env.CORS_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    sessionTtlMs: env.SESSION_TTL_DAYS * 24 * 60 * 60 * 1000,
    seedDemo: env.SEED_DEMO,
    llm:
      env.LLM_API_KEY || env.LLM_BASE_URL
        ? {
            baseUrl: (env.LLM_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/+$/, ''),
            apiKey: env.LLM_API_KEY,
            model: env.LLM_MODEL,
          }
        : null,
    trustProxy: env.TRUST_PROXY,
    logLevel: env.LOG_LEVEL,
    rateLimitMax: env.RATE_LIMIT_MAX,
    authRateLimitMax: env.AUTH_RATE_LIMIT_MAX,
  }));

export type Config = z.output<typeof envSchema>;

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

const isOrigin = (value: string) => {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value;
  } catch {
    return false;
  }
};

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new ConfigError(`Неверная конфигурация окружения:\n${lines.join('\n')}`);
  }
  const config = parsed.data;
  const bad = config.corsOrigins.filter((o) => !isOrigin(o));
  if (bad.length > 0) {
    throw new ConfigError(
      `CORS_ORIGINS: «${bad.join(', ')}» — нужен origin вида https://example.com без пути и слэша`,
    );
  }
  if (config.nodeEnv === 'production' && config.corsOrigins.length === 0) {
    throw new ConfigError('CORS_ORIGINS обязателен в production (адрес фронтенда)');
  }
  return config;
}
