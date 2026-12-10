import type { Config } from './config';

const LEVELS = { silent: 0, error: 1, info: 2, debug: 3 } as const;

export interface Logger {
  error(message: string, meta?: Record<string, unknown>): void;
  info(message: string, meta?: Record<string, unknown>): void;
  debug(message: string, meta?: Record<string, unknown>): void;
}

export function createLogger(level: Config['logLevel']): Logger {
  const write = (
    name: 'error' | 'info' | 'debug',
    message: string,
    meta?: Record<string, unknown>,
  ) => {
    if (LEVELS[name] > LEVELS[level]) return;
    const line = JSON.stringify({ time: new Date().toISOString(), level: name, message, ...meta });
    (name === 'error' ? process.stderr : process.stdout).write(`${line}\n`);
  };
  return {
    error: (m, meta) => {
      write('error', m, meta);
    },
    info: (m, meta) => {
      write('info', m, meta);
    },
    debug: (m, meta) => {
      write('debug', m, meta);
    },
  };
}
