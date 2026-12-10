import { z } from 'zod';
import { validate } from '../middleware/validate';
import { GENRES, SERVICE_KINDS } from '../shared/types/domain';
import type { EngineersQuery, OrdersQuery, ProjectsQuery } from '../shared/types/domain';

const text = z.string().max(100).default('');

const projectsQuery = z.object({
  q: text,
  status: z.enum(['all', 'active', 'approved', 'archived']).default('all'),
  sort: z.enum(['updated', 'title', 'comments']).default('updated'),
});

const engineersQuery = z.object({
  q: text,
  kind: z.enum(['all', ...SERVICE_KINDS]).default('all'),
  genre: z.enum(['all', ...GENRES]).default('all'),
  maxPrice: z.preprocess(
    (v) => (v === undefined || v === '' ? null : Number(v)),
    z.number().int().min(0).max(10_000_000).nullable(),
  ),
  sort: z.enum(['rating', 'price', 'orders']).default('rating'),
});

const ordersQuery = z.object({
  side: z.enum(['client', 'engineer']).default('client'),
  status: z
    .enum(['all', 'pending', 'in_progress', 'delivered', 'completed', 'declined', 'cancelled'])
    .default('all'),
});

export const parseProjectsQuery = (query: unknown): ProjectsQuery => validate(projectsQuery, query);
export const parseEngineersQuery = (query: unknown): EngineersQuery =>
  validate(engineersQuery, query);
export const parseOrdersQuery = (query: unknown): OrdersQuery => validate(ordersQuery, query);
