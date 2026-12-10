import type { Db } from '../db/connection';
import type {
  Member,
  Project,
  ProjectStatus,
  ProjectSummary,
  ProfileStats,
  Role,
  Version,
} from '../shared/types/domain';

interface ProjectRow {
  id: string;
  title: string;
  artist: string;
  description: string;
  status: ProjectStatus;
  owner_id: string;
  created_at: string;
  updated_at: string;
}

interface SummaryRow extends ProjectRow {
  role: Role;
  versions_count: number;
  open_comments: number;
}

export interface VersionRow {
  id: string;
  project_id: string;
  number: number;
  note: string;
  file_url: string;
  stored_name: string | null;
  duration_sec: number;
  peaks: string | null;
  lufs: number;
  peak_db: number;
  created_at: string;
}

const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  title: r.title,
  artist: r.artist,
  description: r.description,
  status: r.status,
  ownerId: r.owner_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const toVersion = (r: VersionRow): Version => ({
  id: r.id,
  projectId: r.project_id,
  number: r.number,
  note: r.note,
  fileUrl: r.file_url,
  durationSec: r.duration_sec,
  peaks: r.peaks ? (JSON.parse(r.peaks) as number[]) : null,
  lufs: r.lufs,
  peakDb: r.peak_db,
  createdAt: r.created_at,
});

export function createProjectsRepo(db: Db) {
  const byId = db.prepare<[string], ProjectRow>('SELECT * FROM projects WHERE id = ?');
  const insert = db.prepare(
    `INSERT INTO projects (id, title, artist, description, status, owner_id, created_at, updated_at)
     VALUES (@id, @title, @artist, @description, @status, @ownerId, @createdAt, @updatedAt)`,
  );
  const update = db.prepare(
    `UPDATE projects SET title = @title, artist = @artist, description = @description,
       status = @status, updated_at = @updatedAt WHERE id = @id`,
  );
  const touch = db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?');
  const remove = db.prepare('DELETE FROM projects WHERE id = ?');

  const listForUser = db.prepare<[string], SummaryRow>(
    `SELECT p.*, m.role AS role,
       (SELECT COUNT(*) FROM versions v WHERE v.project_id = p.id) AS versions_count,
       (SELECT COUNT(*) FROM comments c JOIN versions v ON v.id = c.version_id
         WHERE v.project_id = p.id AND c.resolved = 0) AS open_comments
     FROM members m JOIN projects p ON p.id = m.project_id
     WHERE m.user_id = ?`,
  );

  const roleOf = db.prepare<[string, string], { role: Role }>(
    'SELECT role FROM members WHERE project_id = ? AND user_id = ?',
  );
  const membersOf = db.prepare<
    [string],
    { user_id: string; name: string; email: string; role: Role }
  >(
    `SELECT m.user_id, u.name, u.email, m.role FROM members m JOIN users u ON u.id = m.user_id
     WHERE m.project_id = ? ORDER BY (m.role = 'owner') DESC, u.name`,
  );
  const addMember = db.prepare('INSERT INTO members (project_id, user_id, role) VALUES (?, ?, ?)');

  const versionsOf = db.prepare<[string], VersionRow>(
    'SELECT * FROM versions WHERE project_id = ? ORDER BY number',
  );
  const versionById = db.prepare<[string], VersionRow>('SELECT * FROM versions WHERE id = ?');
  const nextNumber = db.prepare<[string], { n: number }>(
    'SELECT COALESCE(MAX(number), 0) + 1 AS n FROM versions WHERE project_id = ?',
  );
  const insertVersion = db.prepare(
    `INSERT INTO versions (id, project_id, number, note, file_url, stored_name, duration_sec, peaks,
       lufs, peak_db, created_at)
     VALUES (@id, @projectId, @number, @note, @fileUrl, @storedName, @durationSec, @peaks,
       @lufs, @peakDb, @createdAt)`,
  );
  const storedNames = db.prepare<[string], { stored_name: string }>(
    'SELECT stored_name FROM versions WHERE project_id = ? AND stored_name IS NOT NULL',
  );
  const ownedIds = db.prepare<[string], { project_id: string }>(
    `SELECT project_id FROM members WHERE user_id = ? AND role = 'owner'`,
  );
  const statsRow = db.prepare<[string, string, string, string, string, string], ProfileStats>(
    `SELECT
       (SELECT COUNT(*) FROM members WHERE user_id = ? AND role = 'owner') AS projectsOwned,
       (SELECT COUNT(*) FROM members WHERE user_id = ? AND role <> 'owner') AS projectsShared,
       (SELECT COUNT(*) FROM versions v JOIN members m ON m.project_id = v.project_id
         WHERE m.user_id = ? AND m.role = 'owner') AS versions,
       (SELECT COUNT(*) FROM comments WHERE author_id = ?) AS comments,
       (SELECT COUNT(*) FROM comments WHERE author_id = ? AND resolved = 1) AS resolved
     WHERE ? IS NOT NULL`,
  );

  return {
    byId: (id: string) => {
      const row = byId.get(id);
      return row ? toProject(row) : undefined;
    },
    insert: (p: Project) => insert.run(p),
    update: (p: Project) => update.run(p),
    touch: (id: string, at: string) => touch.run(at, id),
    remove: (id: string) => remove.run(id),

    listForUser: (userId: string): ProjectSummary[] =>
      listForUser.all(userId).map((r) => ({
        ...toProject(r),
        role: r.role,
        versionsCount: r.versions_count,
        openComments: r.open_comments,
      })),

    roleOf: (projectId: string, userId: string) => roleOf.get(projectId, userId)?.role,
    members: (projectId: string): Member[] =>
      membersOf.all(projectId).map((r) => ({
        userId: r.user_id,
        name: r.name,
        email: r.email,
        role: r.role,
      })),
    addMember: (projectId: string, userId: string, role: Role) =>
      addMember.run(projectId, userId, role),

    versions: (projectId: string): Version[] => versionsOf.all(projectId).map(toVersion),
    versionRow: (id: string) => versionById.get(id),
    nextVersionNumber: (projectId: string) => nextNumber.get(projectId)?.n ?? 1,
    insertVersion: (v: Version & { storedName: string | null }) =>
      insertVersion.run({ ...v, peaks: v.peaks ? JSON.stringify(v.peaks) : null }),
    storedNames: (projectId: string) => storedNames.all(projectId).map((r) => r.stored_name),
    ownedProjectIds: (userId: string) => ownedIds.all(userId).map((r) => r.project_id),
    stats(userId: string): ProfileStats {
      return (
        statsRow.get(userId, userId, userId, userId, userId, userId) ?? {
          projectsOwned: 0,
          projectsShared: 0,
          versions: 0,
          comments: 0,
          resolved: 0,
        }
      );
    },
  };
}

export type ProjectsRepo = ReturnType<typeof createProjectsRepo>;
