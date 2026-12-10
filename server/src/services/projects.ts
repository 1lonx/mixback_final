import { newId } from '../lib/crypto';
import { validate } from '../middleware/validate';
import { ApiError, notFound, type FieldErrors } from '../shared/lib/errors';
import { inviteSchema, projectSchema, versionSchema } from '../shared/lib/schemas';
import type {
  Member,
  Project,
  ProjectDetail,
  ProjectsQuery,
  ProjectSummary,
  Version,
} from '../shared/types/domain';
import type { Context } from './context';
import { acceptAudio, cleanFileName, parseAnalysis } from './upload';

export interface VersionUpload {
  buffer: Buffer | undefined;
  fileName: unknown;
  note: unknown;
  analysis: unknown;
}

const normalizeEmail = (email: string) => email.trim().toLowerCase();

export function createProjectsService(ctx: Context) {
  const { repos, now, storage, roleIn, requireOwner } = ctx;

  const sorters: Record<ProjectsQuery['sort'], (a: ProjectSummary, b: ProjectSummary) => number> = {
    updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
    title: (a, b) => a.title.localeCompare(b.title, 'ru'),
    comments: (a, b) => b.openComments - a.openComments,
  };

  return {
    list(userId: string, query: ProjectsQuery): ProjectSummary[] {
      const q = query.q.trim().toLowerCase();
      return repos.projects
        .listForUser(userId)
        .filter((p) => query.status === 'all' || p.status === query.status)
        .filter(
          (p) => !q || p.title.toLowerCase().includes(q) || p.artist.toLowerCase().includes(q),
        )
        .sort(sorters[query.sort]);
    },

    get(userId: string, id: string): ProjectDetail {
      const role = roleIn(id, userId);
      const project = repos.projects.byId(id);
      if (!project) throw notFound('Проект');
      return {
        project,
        role,
        members: repos.projects.members(id),
        versions: repos.projects.versions(id),
      };
    },

    create(userId: string, input: unknown): Project {
      const raw = (input ?? {}) as Record<string, unknown>;
      const data = validate(projectSchema, { ...raw, status: 'active' });
      const stamp = now().toISOString();
      const project: Project = {
        id: newId('p'),
        ...data,
        ownerId: userId,
        createdAt: stamp,
        updatedAt: stamp,
      };
      ctx.db.transaction(() => {
        repos.projects.insert(project);
        repos.projects.addMember(project.id, userId, 'owner');
      })();
      return project;
    },

    update(userId: string, id: string, patch: unknown): Project {
      requireOwner(roleIn(id, userId));
      const current = repos.projects.byId(id);
      if (!current) throw notFound('Проект');
      const data = validate(projectSchema.partial(), patch);
      const updated: Project = { ...current, ...data, updatedAt: now().toISOString() };
      repos.projects.update(updated);
      return updated;
    },

    async remove(userId: string, id: string): Promise<void> {
      requireOwner(roleIn(id, userId));
      const files = repos.projects.storedNames(id);
      repos.projects.remove(id);
      await storage.remove(files);
    },

    invite(userId: string, id: string, input: unknown): Member[] {
      requireOwner(roleIn(id, userId));
      const { email } = validate(inviteSchema, input);
      const invited = repos.users.byEmail(normalizeEmail(email));
      const fieldErrors = (message: string): FieldErrors => ({ email: message });
      if (!invited) {
        throw new ApiError(
          404,
          'USER_NOT_FOUND',
          'Пользователь не найден',
          fieldErrors('Пользователь с таким e-mail ещё не зарегистрирован в Mixback'),
        );
      }
      if (repos.projects.roleOf(id, invited.id)) {
        throw new ApiError(
          409,
          'ALREADY_MEMBER',
          'Уже участник',
          fieldErrors('Этот пользователь уже участвует в проекте'),
        );
      }
      repos.projects.addMember(id, invited.id, 'artist');
      return repos.projects.members(id);
    },

    assertOwner(userId: string, projectId: string): void {
      requireOwner(roleIn(projectId, userId));
    },

    async createVersion(
      userId: string,
      projectId: string,
      upload: VersionUpload,
    ): Promise<Version> {
      requireOwner(roleIn(projectId, userId));
      const { note } = validate(versionSchema, {
        note: typeof upload.note === 'string' ? upload.note : '',
      });
      const fileName = cleanFileName(upload.fileName);
      const analysis = parseAnalysis(upload.analysis);
      const kind = acceptAudio(upload.buffer, fileName);
      if (!upload.buffer) throw notFound('Файл');

      const id = newId('v');
      const storedName = `${id}.${kind}`;
      await storage.save(storedName, upload.buffer);

      const version: Version = {
        id,
        projectId,
        number: 0,
        note: note || fileName || 'Новая версия',
        fileUrl: `srv:${id}`,
        durationSec: analysis.durationSec,
        peaks: analysis.peaks,
        lufs: analysis.lufs,
        peakDb: analysis.peakDb,
        createdAt: now().toISOString(),
      };
      try {
        ctx.db.transaction(() => {
          version.number = repos.projects.nextVersionNumber(projectId);
          repos.projects.insertVersion({ ...version, storedName });
          repos.projects.touch(projectId, version.createdAt);
        })();
      } catch (error) {
        await storage.remove([storedName]);
        throw error;
      }
      return version;
    },

    /** Файл версии для выдачи; доступен любому участнику проекта. */
    versionFile(userId: string, versionId: string): string {
      const { version } = ctx.versionContext(versionId, userId);
      if (!version.stored_name) throw notFound('Аудиофайл');
      return version.stored_name;
    },
  };
}

export type ProjectsService = ReturnType<typeof createProjectsService>;
