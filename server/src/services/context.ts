import type { Config } from '../config';
import type { Db } from '../db/connection';
import type { Logger } from '../logger';
import { createCommentsRepo } from '../repositories/comments';
import { createEngineersRepo } from '../repositories/engineers';
import { createOrdersRepo } from '../repositories/orders';
import { createProjectsRepo } from '../repositories/projects';
import { createUsersRepo } from '../repositories/users';
import { forbidden, notFound } from '../shared/lib/errors';
import type { Role } from '../shared/types/domain';
import type { FileStorage } from '../storage/fileStorage';

/** Внешние зависимости приложения. В тестах подменяются (время, fetch, хранилище). */
export interface Deps {
  db: Db;
  config: Config;
  storage: FileStorage;
  logger: Logger;
  now: () => Date;
  fetch: typeof fetch;
}

export function createContext(deps: Deps) {
  const repos = {
    users: createUsersRepo(deps.db),
    projects: createProjectsRepo(deps.db),
    comments: createCommentsRepo(deps.db),
    engineers: createEngineersRepo(deps.db),
    orders: createOrdersRepo(deps.db),
  };

  /** Роль пользователя в проекте. Чужой или несуществующий проект — 404. */
  const roleIn = (projectId: string, userId: string): Role => {
    const role = repos.projects.roleOf(projectId, userId);
    if (!role) throw notFound('Проект');
    return role;
  };

  const requireOwner = (role: Role): void => {
    if (role !== 'owner') throw forbidden('Это действие доступно только владельцу проекта');
  };

  const versionContext = (versionId: string, userId: string) => {
    const version = repos.projects.versionRow(versionId);
    if (!version) throw notFound('Версия');
    return { version, role: roleIn(version.project_id, userId) };
  };

  return { ...deps, repos, roleIn, requireOwner, versionContext };
}

export type Context = ReturnType<typeof createContext>;
