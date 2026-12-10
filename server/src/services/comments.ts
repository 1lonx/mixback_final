import { newId } from '../lib/crypto';
import { validate } from '../middleware/validate';
import { ApiError, forbidden, notFound } from '../shared/lib/errors';
import { commentSchema } from '../shared/lib/schemas';
import type { Comment } from '../shared/types/domain';
import type { Context } from './context';

export function createCommentsService(ctx: Context) {
  const { repos, now, versionContext } = ctx;

  const find = (id: string) => {
    const comment = repos.comments.byId(id);
    if (!comment) throw notFound('Комментарий');
    return comment;
  };

  return {
    list(userId: string, versionId: string): Comment[] {
      versionContext(versionId, userId);
      return repos.comments.list(versionId);
    },

    create(userId: string, versionId: string, input: unknown): Comment {
      const { version } = versionContext(versionId, userId);
      const data = validate(commentSchema, input);
      if (data.timeSec > version.duration_sec + 1) {
        throw new ApiError(400, 'VALIDATION', 'Проверьте заполнение полей', {
          timeSec: 'Время больше длины трека',
        });
      }
      const author = repos.users.byId(userId);
      if (!author) throw notFound('Пользователь');
      const comment: Comment = {
        id: newId('c'),
        versionId,
        authorId: userId,
        authorName: author.name,
        timeSec: data.timeSec,
        text: data.text,
        resolved: false,
        createdAt: now().toISOString(),
      };
      repos.comments.insert(comment);
      return comment;
    },

    update(userId: string, id: string, patch: unknown): Comment {
      const current = find(id);
      const { role } = versionContext(current.versionId, userId);
      const isAuthor = current.authorId === userId;
      const raw = (patch ?? {}) as { text?: unknown; resolved?: unknown };

      if (raw.text !== undefined && !isAuthor) {
        throw forbidden('Редактировать можно только свой комментарий');
      }
      if (raw.resolved !== undefined && !isAuthor && role !== 'owner') {
        throw forbidden('Отметить правку выполненной может автор комментария или владелец проекта');
      }
      if (raw.resolved !== undefined && typeof raw.resolved !== 'boolean') {
        throw new ApiError(400, 'VALIDATION', 'Проверьте заполнение полей', {
          resolved: 'Нужно true или false',
        });
      }
      const text =
        raw.text === undefined
          ? current.text
          : validate(commentSchema.pick({ text: true }), { text: raw.text }).text;

      const updated: Comment = { ...current, text, resolved: raw.resolved ?? current.resolved };
      repos.comments.update(updated);
      return updated;
    },

    remove(userId: string, id: string): void {
      const current = find(id);
      const { role } = versionContext(current.versionId, userId);
      if (current.authorId !== userId && role !== 'owner') {
        throw forbidden('Удалить можно только свой комментарий');
      }
      repos.comments.remove(id);
    },
  };
}

export type CommentsService = ReturnType<typeof createCommentsService>;
