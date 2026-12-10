/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/** Origin внешнего API из VITE_API_URL (для относительного `/api` — пусто: тот же origin). */
export function apiOrigin(apiUrl: string | undefined): string | null {
  return apiUrl && /^https?:\/\//.test(apiUrl) ? new URL(apiUrl).origin : null;
}

export function buildCsp(apiUrl?: string): string {
  const api = apiOrigin(apiUrl);
  const extra = api ? ` ${api}` : '';
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${extra}`,
    "media-src 'self' blob:",
    `connect-src 'self' blob:${extra}`,
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

export const CONTENT_SECURITY_POLICY = buildCsp(process.env.VITE_API_URL);

function cspPlugin(): Plugin {
  return {
    name: 'mixback-csp',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: CONTENT_SECURITY_POLICY },
        injectTo: 'head-prepend',
      },
    ],
  };
}

export default defineConfig({
  base: process.env.VITE_BASE ?? '/',
  plugins: [react(), cspPlugin()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  css: { modules: { localsConvention: 'camelCase' } },
  server: {
    // Для разработки: VITE_API_URL=/api — запросы идут через этот proxy, CORS не нужен.
    proxy: { '/api': { target: 'http://127.0.0.1:4000', changeOrigin: true } },
  },
  build: {
    sourcemap: true,
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: { modules: { classNameStrategy: 'non-scoped' } },
    include: ['src/**/*.test.{ts,tsx}'],
    testTimeout: 15_000,
    clearMocks: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.*',
        'src/**/*.stories.tsx',
        'src/test/**',
        'src/main.tsx',
        'src/**/*.d.ts',
        'src/types/**',
      ],
      thresholds: { lines: 80, functions: 75, branches: 70, statements: 80 },
    },
  },
});
