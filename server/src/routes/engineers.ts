import { Router } from 'express';
import multer from 'multer';
import { current, type createAuthMiddleware } from '../middleware/auth';
import { createLimiter } from '../middleware/rateLimit';
import type { Services } from '../services';
import type { FileStorage } from '../storage/fileStorage';
import { audioUpload, fields } from './projects';
import { parseEngineersQuery } from './queries';
import { param } from './params';

const coverUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 4, parts: 6 },
}).single('image');

export function engineerRoutes(
  { engineers }: Services,
  guard: ReturnType<typeof createAuthMiddleware>,
  storage: FileStorage,
) {
  const router = Router();
  const uploadLimiter = createLimiter(20);

  router.get('/engineers', guard.optional, (req, res) => {
    res.json(engineers.list(parseEngineersQuery(req.query)));
  });

  router.get('/engineers/count', guard.optional, (_req, res) => {
    res.json({ count: engineers.count() });
  });

  router.get('/engineers/me', guard.required, (req, res) => {
    res.json(engineers.mine(current(req).user.id));
  });

  router.put('/engineers/me', guard.required, (req, res) => {
    res.json(engineers.save(current(req).user.id, req.body));
  });

  router.put(
    '/engineers/me/cover',
    guard.required,
    uploadLimiter,
    coverUpload,
    async (req, res) => {
      res.json(await engineers.setCover(current(req).user.id, req.file?.buffer));
    },
  );

  router.delete('/engineers/me/cover', guard.required, async (req, res) => {
    res.json(await engineers.setCover(current(req).user.id, undefined));
  });

  router.post(
    '/engineers/me/tracks',
    guard.required,
    uploadLimiter,
    audioUpload,
    async (req, res) => {
      const body = fields(req);
      const track = await engineers.addTrack(current(req).user.id, {
        buffer: req.file?.buffer,
        fileName: body.fileName ?? req.file?.originalname,
        analysis: body.analysis,
        title: body.title,
        genre: body.genre,
        description: body.description,
      });
      res.status(201).json(track);
    },
  );

  router.delete('/tracks/:id', guard.required, async (req, res) => {
    await engineers.removeTrack(current(req).user.id, param(req, 'id'));
    res.status(204).end();
  });

  router.get('/tracks/:id/audio', guard.optional, async (req, res) => {
    const name = engineers.trackFile(req.auth?.user.id ?? null, param(req, 'id'));
    await storage.send(res, name, 'public, max-age=300');
  });

  router.get('/engineers/:userId', guard.optional, (req, res) => {
    res.json(engineers.get(req.auth?.user.id ?? null, param(req, 'userId')));
  });

  router.get('/engineers/:userId/cover', async (req, res) => {
    await storage.send(res, engineers.coverFile(param(req, 'userId')), 'public, max-age=300');
  });

  return router;
}
