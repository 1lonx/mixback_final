import type Database from 'better-sqlite3';

/** Миграции применяются по порядку; номер версии хранится в PRAGMA user_version. */
const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE INDEX idx_sessions_user ON sessions(user_id);
  CREATE INDEX idx_sessions_expires ON sessions(expires_at);

  CREATE TABLE login_attempts (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT
  );

  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK (status IN ('active','approved','archived')),
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX idx_projects_owner ON projects(owner_id);

  CREATE TABLE members (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner','artist')),
    PRIMARY KEY (project_id, user_id)
  );
  CREATE INDEX idx_members_user ON members(user_id);

  CREATE TABLE versions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    file_url TEXT NOT NULL,
    stored_name TEXT,
    duration_sec REAL NOT NULL,
    peaks TEXT,
    lufs REAL NOT NULL,
    peak_db REAL NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (project_id, number)
  );

  CREATE TABLE comments (
    id TEXT PRIMARY KEY,
    version_id TEXT NOT NULL REFERENCES versions(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    author_name TEXT NOT NULL,
    time_sec REAL NOT NULL,
    text TEXT NOT NULL,
    resolved INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_comments_version ON comments(version_id, time_sec);
  CREATE INDEX idx_comments_author ON comments(author_id);

  CREATE TABLE checklists (
    version_id TEXT PRIMARY KEY REFERENCES versions(id) ON DELETE CASCADE,
    generated_at TEXT NOT NULL,
    items TEXT NOT NULL
  );

  CREATE TABLE engineers (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    headline TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    genres TEXT NOT NULL DEFAULT '[]',
    published INTEGER NOT NULL DEFAULT 0,
    cover_name TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE services (
    id TEXT PRIMARY KEY,
    engineer_id TEXT NOT NULL REFERENCES engineers(user_id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    price_rub INTEGER NOT NULL,
    days INTEGER NOT NULL,
    position INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_services_engineer ON services(engineer_id, position);

  CREATE TABLE portfolio (
    id TEXT PRIMARY KEY,
    engineer_id TEXT NOT NULL REFERENCES engineers(user_id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    genre TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    file_url TEXT NOT NULL,
    stored_name TEXT,
    duration_sec REAL NOT NULL,
    peaks TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_portfolio_engineer ON portfolio(engineer_id);

  CREATE TABLE orders (
    id TEXT PRIMARY KEY,
    engineer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    service_id TEXT NOT NULL,
    service_title TEXT NOT NULL,
    service_kind TEXT NOT NULL,
    price_rub INTEGER NOT NULL,
    days INTEGER NOT NULL,
    brief TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN
      ('pending','in_progress','delivered','completed','declined','cancelled')),
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    reviewed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX idx_orders_engineer ON orders(engineer_id, updated_at);
  CREATE INDEX idx_orders_client ON orders(client_id, updated_at);

  CREATE TABLE reviews (
    id TEXT PRIMARY KEY,
    engineer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    order_id TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    author_name TEXT NOT NULL,
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    text TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_reviews_engineer ON reviews(engineer_id);

  CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    author_name TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX idx_messages_order ON messages(order_id, created_at);
  `,
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS.length;

export function migrate(db: Database.Database): void {
  const current = Number(db.pragma('user_version', { simple: true }));
  for (let version = current; version < MIGRATIONS.length; version += 1) {
    const sql = MIGRATIONS[version];
    if (!sql) continue;
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${version + 1}`);
    })();
  }
}
