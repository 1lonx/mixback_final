import type { Db } from '../db/connection';
import type { Checklist, ChecklistItem, Comment } from '../shared/types/domain';

interface CommentRow {
  id: string;
  version_id: string;
  author_id: string;
  author_name: string;
  time_sec: number;
  text: string;
  resolved: number;
  created_at: string;
}

const toComment = (r: CommentRow): Comment => ({
  id: r.id,
  versionId: r.version_id,
  authorId: r.author_id,
  authorName: r.author_name,
  timeSec: r.time_sec,
  text: r.text,
  resolved: r.resolved === 1,
  createdAt: r.created_at,
});

export function createCommentsRepo(db: Db) {
  const list = db.prepare<[string], CommentRow>(
    'SELECT * FROM comments WHERE version_id = ? ORDER BY time_sec, created_at',
  );
  const byId = db.prepare<[string], CommentRow>('SELECT * FROM comments WHERE id = ?');
  const insert = db.prepare(
    `INSERT INTO comments (id, version_id, author_id, author_name, time_sec, text, resolved, created_at)
     VALUES (@id, @versionId, @authorId, @authorName, @timeSec, @text, @resolved, @createdAt)`,
  );
  const update = db.prepare(
    'UPDATE comments SET text = @text, resolved = @resolved WHERE id = @id',
  );
  const remove = db.prepare('DELETE FROM comments WHERE id = ?');

  const checklistGet = db.prepare<[string], { generated_at: string; items: string }>(
    'SELECT generated_at, items FROM checklists WHERE version_id = ?',
  );
  const checklistPut = db.prepare(
    `INSERT INTO checklists (version_id, generated_at, items) VALUES (?, ?, ?)
     ON CONFLICT(version_id) DO UPDATE SET generated_at = excluded.generated_at, items = excluded.items`,
  );

  return {
    list: (versionId: string) => list.all(versionId).map(toComment),
    byId: (id: string) => {
      const row = byId.get(id);
      return row ? toComment(row) : undefined;
    },
    insert: (c: Comment) => insert.run({ ...c, resolved: c.resolved ? 1 : 0 }),
    update: (c: Comment) => update.run({ id: c.id, text: c.text, resolved: c.resolved ? 1 : 0 }),
    remove: (id: string) => remove.run(id),

    checklist(versionId: string): Checklist | null {
      const row = checklistGet.get(versionId);
      if (!row) return null;
      return {
        versionId,
        generatedAt: row.generated_at,
        items: JSON.parse(row.items) as ChecklistItem[],
      };
    },
    saveChecklist: (c: Checklist) =>
      checklistPut.run(c.versionId, c.generatedAt, JSON.stringify(c.items)),
  };
}

export type CommentsRepo = ReturnType<typeof createCommentsRepo>;
