import { Router } from 'express';
import { current, type createAuthMiddleware } from '../middleware/auth';
import { createLimiter } from '../middleware/rateLimit';
import type { Config } from '../config';
import type { Services } from '../services';

export function authRoutes(
  { auth }: Services,
  guard: ReturnType<typeof createAuthMiddleware>,
  config: Config,
) {
  const router = Router();
  router.use(createLimiter(config.authRateLimitMax));

  router.post('/register', async (req, res) => {
    res.status(201).json(await auth.register(req.body));
  });

  router.post('/login', async (req, res) => {
    res.json(await auth.login(req.body));
  });

  router.post('/logout', guard.required, (req, res) => {
    auth.logout(current(req));
    res.status(204).end();
  });

  router.get('/me', guard.optional, (req, res) => {
    res.json({
      user: req.auth
        ? { id: req.auth.user.id, email: req.auth.user.email, name: req.auth.user.name }
        : null,
    });
  });

  router.get('/profile', guard.required, (req, res) => {
    res.json(auth.profile(current(req)));
  });

  router.patch('/profile', guard.required, (req, res) => {
    res.json(auth.updateProfile(current(req), req.body));
  });

  router.post('/password', guard.required, async (req, res) => {
    res.json(await auth.changePassword(current(req), req.body));
  });

  router.delete('/account', guard.required, async (req, res) => {
    await auth.deleteAccount(current(req), req.body);
    res.status(204).end();
  });

  return router;
}
