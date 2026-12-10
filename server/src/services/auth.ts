import { LockedError } from '../middleware/errors';
import { validate } from '../middleware/validate';
import { hashPassword, hashToken, newId, newSalt, newToken, verifyPassword } from '../lib/crypto';
import type { UserRow } from '../repositories/users';
import { ApiError } from '../shared/lib/errors';
import {
  changePasswordSchema,
  deleteAccountSchema,
  loginSchema,
  registerSchema,
  updateProfileSchema,
} from '../shared/lib/schemas';
import type { Profile, Session, User } from '../shared/types/domain';
import type { Context } from './context';

export const MAX_LOGIN_ATTEMPTS = 5;
export const LOCKOUT_MS = 60_000;

export const toPublicUser = (u: Pick<UserRow, 'id' | 'email' | 'name'>): User => ({
  id: u.id,
  email: u.email,
  name: u.name,
});

const normalizeEmail = (email: string) => email.trim().toLowerCase();

// Хеш-пустышка: для несуществующего e-mail тратим столько же времени, сколько на настоящий.
const DUMMY_SALT = '00'.repeat(16);
const DUMMY_HASH = '00'.repeat(64);

export interface AuthContext {
  user: UserRow;
  tokenHash: string;
  sessionCreatedAt: string;
  sessionExpiresAt: string;
}

export function createAuthService(ctx: Context) {
  const { repos, now, config, storage } = ctx;

  function assertNotLocked(key: string): void {
    const lockedUntil = repos.users.attempt(key)?.locked_until;
    if (!lockedUntil) return;
    const left = new Date(lockedUntil).getTime() - now().getTime();
    if (left > 0) throw new LockedError(Math.ceil(left / 1000));
  }

  function registerFailure(key: string): void {
    const previous = repos.users.attempt(key);
    const expired = previous?.locked_until && new Date(previous.locked_until) <= now();
    const count = (expired ? 0 : (previous?.count ?? 0)) + 1;
    if (count >= MAX_LOGIN_ATTEMPTS) {
      const until = new Date(now().getTime() + LOCKOUT_MS).toISOString();
      repos.users.setAttempt(key, 0, until);
    } else {
      repos.users.setAttempt(key, count, null);
    }
  }

  async function checkPassword(user: UserRow, password: string, message: string): Promise<void> {
    assertNotLocked(user.email);
    if (!(await verifyPassword(password, user.salt, user.password_hash))) {
      registerFailure(user.email);
      throw new ApiError(401, 'BAD_CREDENTIALS', message);
    }
    repos.users.clearAttempt(user.email);
  }

  function openSession(user: UserRow): Session {
    const token = newToken();
    const createdAt = now();
    repos.users.purgeExpired(createdAt.toISOString());
    repos.users.insertSession({
      token_hash: hashToken(token),
      user_id: user.id,
      created_at: createdAt.toISOString(),
      expires_at: new Date(createdAt.getTime() + config.sessionTtlMs).toISOString(),
    });
    return { user: toPublicUser(user), token };
  }

  return {
    async register(input: unknown): Promise<Session> {
      const data = validate(registerSchema, input);
      const email = normalizeEmail(data.email);
      const taken = () =>
        new ApiError(409, 'EMAIL_TAKEN', 'Этот e-mail уже зарегистрирован', {
          email: 'Этот e-mail уже зарегистрирован — войдите в аккаунт',
        });
      if (repos.users.byEmail(email)) throw taken();

      const salt = newSalt();
      const row: UserRow = {
        id: newId('u'),
        email,
        name: data.name,
        salt,
        password_hash: await hashPassword(data.password, salt),
        created_at: now().toISOString(),
      };
      try {
        repos.users.insert(row);
      } catch (error) {
        if ((error as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE') throw taken();
        throw error;
      }
      return openSession(row);
    },

    async login(input: unknown): Promise<Session> {
      const data = validate(loginSchema, input);
      const key = normalizeEmail(data.email);
      assertNotLocked(key);
      const user = repos.users.byEmail(key);
      const ok = user
        ? await verifyPassword(data.password, user.salt, user.password_hash)
        : await verifyPassword(data.password, DUMMY_SALT, DUMMY_HASH).then(() => false);
      if (!user || !ok) {
        registerFailure(key);
        throw new ApiError(401, 'BAD_CREDENTIALS', 'Неверный e-mail или пароль');
      }
      repos.users.clearAttempt(key);
      return openSession(user);
    },

    logout(auth: AuthContext): void {
      repos.users.deleteSession(auth.tokenHash);
    },

    /** Возвращает контекст по токену или null (нет токена, неизвестный, просроченный). */
    authenticate(token: string | undefined): AuthContext | null {
      if (!token) return null;
      const tokenHash = hashToken(token);
      const session = repos.users.sessionByHash(tokenHash);
      if (!session) return null;
      if (new Date(session.expires_at).getTime() <= now().getTime()) {
        repos.users.deleteSession(tokenHash);
        return null;
      }
      const user = repos.users.byId(session.user_id);
      if (!user) return null;
      return {
        user,
        tokenHash,
        sessionCreatedAt: session.created_at,
        sessionExpiresAt: session.expires_at,
      };
    },

    profile(auth: AuthContext): Profile {
      return {
        user: toPublicUser(auth.user),
        createdAt: auth.user.created_at,
        stats: repos.projects.stats(auth.user.id),
        session: { createdAt: auth.sessionCreatedAt, expiresAt: auth.sessionExpiresAt },
      };
    },

    updateProfile(auth: AuthContext, input: unknown): User {
      const data = validate(updateProfileSchema, input);
      repos.users.rename(auth.user.id, data.name);
      return toPublicUser({ ...auth.user, name: data.name });
    },

    async changePassword(auth: AuthContext, input: unknown): Promise<Session> {
      const raw = (input ?? {}) as { newPassword?: unknown };
      const data = validate(changePasswordSchema, { ...raw, confirmPassword: raw.newPassword });
      await checkPassword(auth.user, data.currentPassword, 'Текущий пароль указан неверно');
      const salt = newSalt();
      repos.users.setPassword(auth.user.id, salt, await hashPassword(data.newPassword, salt));
      repos.users.deleteUserSessions(auth.user.id);
      return openSession(auth.user);
    },

    async deleteAccount(auth: AuthContext, input: unknown): Promise<void> {
      const data = validate(deleteAccountSchema, input);
      await checkPassword(auth.user, data.password, 'Пароль указан неверно');

      const userId = auth.user.id;
      const files = [
        ...repos.projects.ownedProjectIds(userId).flatMap((id) => repos.projects.storedNames(id)),
        ...repos.engineers.trackStoredNames(userId),
      ];
      const cover = repos.engineers.row(userId)?.cover_name;
      if (cover) files.push(cover);

      // Внешние ключи ON DELETE CASCADE убирают проекты, версии, комментарии, профиль, заказы…
      repos.users.remove(userId);
      await storage.remove(files);
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
