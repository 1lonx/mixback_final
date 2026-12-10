import { Router } from 'express';
import { current, type createAuthMiddleware } from '../middleware/auth';
import type { Services } from '../services';
import { parseOrdersQuery } from './queries';
import { param } from './params';

export function orderRoutes({ orders }: Services, guard: ReturnType<typeof createAuthMiddleware>) {
  const router = Router();
  router.use(['/orders', '/conversations'], guard.required);

  router.get('/orders', (req, res) => {
    res.json(orders.list(current(req).user.id, parseOrdersQuery(req.query)));
  });

  router.post('/orders', (req, res) => {
    res.status(201).json(orders.create(current(req).user.id, req.body));
  });

  router.get('/conversations', (req, res) => {
    res.json(orders.conversations(current(req).user.id));
  });

  router.get('/orders/:id', (req, res) => {
    res.json(orders.get(current(req).user.id, param(req, 'id')));
  });

  router.post('/orders/:id/actions', (req, res) => {
    res.json(orders.act(current(req).user.id, param(req, 'id'), req.body));
  });

  router.post('/orders/:id/review', (req, res) => {
    res.status(201).json(orders.review(current(req).user.id, param(req, 'id'), req.body));
  });

  router.get('/orders/:id/messages', (req, res) => {
    res.json(orders.messages(current(req).user.id, param(req, 'id')));
  });

  router.post('/orders/:id/messages', (req, res) => {
    res.status(201).json(orders.send(current(req).user.id, param(req, 'id'), req.body));
  });

  return router;
}
