// Копирует общий код (схемы, типы, чек-лист…) из client/src в server/src/shared.
// `node scripts/sync-shared.mjs`          — скопировать
// `node scripts/sync-shared.mjs --check`  — упасть, если копии разошлись (для CI)
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const from = resolve(root, '..', 'client', 'src');
const to = join(root, 'src', 'shared');

const FILES = [
  'lib/schemas.ts',
  'lib/sanitize.ts',
  'lib/errors.ts',
  'lib/checklist.ts',
  'lib/audio/sniff.ts',
  'types/domain.ts',
];

const check = process.argv.includes('--check');
const stale = [];

for (const file of FILES) {
  const source = join(from, file);
  const target = join(to, file);
  if (!existsSync(source)) {
    console.error(`Нет исходного файла: ${source}`);
    process.exit(1);
  }
  const same = existsSync(target) && readFileSync(source).equals(readFileSync(target));
  if (same) continue;
  if (check) {
    stale.push(file);
  } else {
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
    console.log(`скопировано: ${file}`);
  }
}

if (check) {
  if (stale.length > 0) {
    console.error(
      `Общий код разошёлся с клиентом: ${stale.join(', ')}\nЗапустите: npm run sync:shared`,
    );
    process.exit(1);
  }
  console.log('Общий код синхронизирован с клиентом.');
}
