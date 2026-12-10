import { Router, type Request } from 'express';
import multer from 'multer';
import { current, type createAuthMiddleware } from '../middleware/auth';
import { createLimiter } from '../middleware/rateLimit';
import { MAX_AUDIO_BYTES } from '../shared/lib/schemas';
import type { Services } from '../services';
import type { FileStorage } from '../storage/fileStorage';
import { parseProjectsQuery } from './queries';
import { param } from './params';

export const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_AUDIO_BYTES, files: 1, fields: 10, fieldSize: 256 * 1024, parts: 12 },
}).single('file');

export const fields = (req: Request) => (req.body ?? {}) as Record<string, unknown>;

export function projectRoutes(
  services: Services,
  guard: ReturnType<typeof createAuthMiddleware>,
  storage: FileStorage,
) {
  const { projects, comments, checklist } = services;
  const router = Router();
  const uploadLimiter = createLimiter(20);

  // ─── Проекты ───
  router.get('/projects', guard.required, (req, res) => {
    res.json(projects.list(current(req).user.id, parseProjectsQuery(req.query)));
  });

  router.post('/projects', guard.required, (req, res) => {
    res.status(201).json(projects.create(current(req).user.id, req.body));
  });

  router.get('/projects/:id', guard.required, (req, res) => {
    res.json(projects.get(current(req).user.id, param(req, 'id')));
  });

  router.patch('/projects/:id', guard.required, (req, res) => {
    res.json(projects.update(current(req).user.id, param(req, 'id'), req.body));
  });

  router.delete('/projects/:id', guard.required, async (req, res) => {
    await projects.remove(current(req).user.id, param(req, 'id'));
    res.status(204).end();
  });

  router.post('/projects/:id/members', guard.required, (req, res) => {
    res.status(201).json(projects.invite(current(req).user.id, param(req, 'id'), req.body));
  });

  // ─── Версии ───
  router.post(
    '/projects/:id/versions',
    guard.required,
    uploadLimiter,
    // Права проверяем до того, как принимать до 60 МБ тела.
    (req, _res, next) => {
      projects.assertOwner(current(req).user.id, param(req, 'id'));
      next();
    },
    audioUpload,
    async (req, res) => {
      const body = fields(req);
      const version = await projects.createVersion(current(req).user.id, param(req, 'id'), {
        buffer: req.file?.buffer,
        fileName: body.fileName ?? req.file?.originalname,
        note: body.note,
        analysis: body.analysis,
      });
      res.status(201).json(version);
    },
  );

  router.get('/versions/:id/audio', guard.required, async (req, res) => {
    const name = projects.versionFile(current(req).user.id, param(req, 'id'));
    await storage.send(res, name, 'private, max-age=0, must-revalidate');
  });

  // ─── Комментарии ───
  router.get('/versions/:id/comments', guard.required, (req, res) => {
    res.json(comments.list(current(req).user.id, param(req, 'id')));
  });

  router.post('/versions/:id/comments', guard.required, (req, res) => {
    res.status(201).json(comments.create(current(req).user.id, param(req, 'id'), req.body));
  });

  router.patch('/comments/:id', guard.required, (req, res) => {
    res.json(comments.update(current(req).user.id, param(req, 'id'), req.body));
  });

  router.delete('/comments/:id', guard.required, (req, res) => {
    comments.remove(current(req).user.id, param(req, 'id'));
    res.status(204).end();
  });

  // ─── Чек-лист ───
  router.get('/versions/:id/checklist', guard.required, (req, res) => {
    res.json(checklist.get(current(req).user.id, param(req, 'id')));
  });

  router.post('/versions/:id/checklist/generate', guard.required, async (req, res) => {
    res.json(await checklist.generate(current(req).user.id, param(req, 'id')));
  });

  router.patch('/versions/:id/checklist/items/:itemId', guard.required, (req, res) => {
    res.json(
      checklist.toggle(current(req).user.id, param(req, 'id'), param(req, 'itemId'), req.body),
    );
  });

  return router;
}
