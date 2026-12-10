import type { Db } from '../db/connection';

export interface UserRow {
  id: string;
  email: string;
  name: string;
  salt: string;
  password_hash: string;
  created_at: string;
}

export interface SessionRow {
  token_hash: string;
  user_id: string;
  created_at: string;
  expires_at: string;
}

export interface AttemptRow {
  key: string;
  count: number;
  locked_until: string | null;
}

export function createUsersRepo(db: Db) {
  const byId = db.prepare<[string], UserRow>('SELECT * FROM users WHERE id = ?');
  const byEmail = db.prepare<[string], UserRow>('SELECT * FROM users WHERE email = ?');
  const insert = db.prepare(
    `INSERT INTO users (id, email, name, salt, password_hash, created_at)
     VALUES (@id, @email, @name, @salt, @password_hash, @created_at)`,
  );
  const setName = db.prepare('UPDATE users SET name = ? WHERE id = ?');
  const setPassword = db.prepare('UPDATE users SET salt = ?, password_hash = ? WHERE id = ?');
  const remove = db.prepare('DELETE FROM users WHERE id = ?');
  const count = db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM users');

  const sessionInsert = db.prepare(
    `INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`,
  );
  const sessionByHash = db.prepare<[string], SessionRow>(
    'SELECT * FROM sessions WHERE token_hash = ?',
  );
  const sessionDelete = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const sessionsDeleteForUser = db.prepare('DELETE FROM sessions WHERE user_id = ?');
  const sessionsDeleteExpired = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');

  const attemptGet = db.prepare<[string], AttemptRow>('SELECT * FROM login_attempts WHERE key = ?');
  const attemptSet = db.prepare(
    `INSERT INTO login_attempts (key, count, locked_until) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET count = excluded.count, locked_until = excluded.locked_until`,
  );
  const attemptClear = db.prepare('DELETE FROM login_attempts WHERE key = ?');
  const attemptsPurge = db.prepare(
    'DELETE FROM login_attempts WHERE count = 0 AND (locked_until IS NULL OR locked_until <= ?)',
  );

  const renameAuthor = db.transaction((userId: string, name: string) => {
    for (const table of ['comments', 'reviews', 'messages']) {
      db.prepare(`UPDATE ${table} SET author_name = ? WHERE author_id = ?`).run(name, userId);
    }
  });

  return {
    byId: (id: string) => byId.get(id),
    byEmail: (email: string) => byEmail.get(email),
    insert: (row: UserRow) => insert.run(row),
    count: () => count.get()?.n ?? 0,
    rename(userId: string, name: string) {
      db.transaction(() => {
        setName.run(name, userId);
        renameAuthor(userId, name);
      })();
    },
    setPassword: (userId: string, salt: string, hash: string) =>
      setPassword.run(salt, hash, userId),
    remove: (userId: string) => remove.run(userId),

    insertSession: (row: SessionRow) =>
      sessionInsert.run(row.token_hash, row.user_id, row.created_at, row.expires_at),
    sessionByHash: (hash: string) => sessionByHash.get(hash),
    deleteSession: (hash: string) => sessionDelete.run(hash),
    deleteUserSessions: (userId: string) => sessionsDeleteForUser.run(userId),
    purgeExpired(nowIso: string) {
      sessionsDeleteExpired.run(nowIso);
      attemptsPurge.run(nowIso);
    },

    attempt: (key: string) => attemptGet.get(key),
    setAttempt: (key: string, count: number, lockedUntil: string | null) =>
      attemptSet.run(key, count, lockedUntil),
    clearAttempt: (key: string) => attemptClear.run(key),
  };
}

export type UsersRepo = ReturnType<typeof createUsersRepo>;
