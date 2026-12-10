import { defineConfig, devices } from '@playwright/test';

// E2E через ПОЛНЫЙ стек: собранный клиент → HTTP → настоящий сервер → SQLite (в памяти, не прод-база).
const WEB = 4174;
const API = 4100;

export default defineConfig({
  testDir: './e2e-api',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report/e2e-api' }]],
  use: {
    baseURL: `http://127.0.0.1:${WEB}`,
    trace: 'retain-on-failure',
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
  },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'npm run build && node dist/index.js',
      cwd: '../server',
      url: `http://127.0.0.1:${API}/api/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        PORT: String(API),
        NODE_ENV: 'test',
        DATABASE_PATH: ':memory:',
        UPLOADS_DIR: './data/e2e-uploads',
        CORS_ORIGINS: `http://127.0.0.1:${WEB}`,
        SEED_DEMO: 'true',
        LOG_LEVEL: 'error',
      },
    },
    {
      command: `npm run build && npx vite preview --host 127.0.0.1 --port ${WEB} --strictPort`,
      url: `http://127.0.0.1:${WEB}`,
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
      env: { VITE_API_URL: `http://127.0.0.1:${API}/api` },
    },
  ],
});
