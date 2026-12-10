import { createAuthService } from './auth';
import { createChecklistService } from './checklist';
import { createCommentsService } from './comments';
import { createContext, type Deps } from './context';
import { createEngineersService } from './engineers';
import { createOrdersService } from './orders';
import { createProjectsService } from './projects';

export type { Deps } from './context';

export function createServices(deps: Deps) {
  const ctx = createContext(deps);
  return {
    auth: createAuthService(ctx),
    projects: createProjectsService(ctx),
    comments: createCommentsService(ctx),
    checklist: createChecklistService(ctx),
    engineers: createEngineersService(ctx),
    orders: createOrdersService(ctx),
  };
}

export type Services = ReturnType<typeof createServices>;
