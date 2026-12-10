import { loadConfig } from '../config';
import { openDb } from './connection';
import { seedDemo } from './seed';

const config = loadConfig();
const db = openDb(config.databasePath);
const seeded = await seedDemo(db, new Date());
process.stdout.write(
  seeded
    ? 'Демо-данные загружены (demo@mixback.app / artist@mixback.app, пароль demo1234)\n'
    : 'База не пуста — ничего не изменено\n',
);
db.close();
