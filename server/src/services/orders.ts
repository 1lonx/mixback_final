import { newId } from '../lib/crypto';
import { validate } from '../middleware/validate';
import { ApiError, forbidden, notFound } from '../shared/lib/errors';
import { messageSchema, orderSchema, reviewSchema } from '../shared/lib/schemas';
import type {
  Conversation,
  Message,
  Order,
  OrderAction,
  OrderDetail,
  OrderSide,
  OrdersQuery,
  OrderStatus,
  OrderView,
  Project,
  Review,
} from '../shared/types/domain';
import type { Context } from './context';

export const TRANSITIONS: Record<
  OrderAction,
  { by: OrderSide; from: readonly OrderStatus[]; to: OrderStatus }
> = {
  accept: { by: 'engineer', from: ['pending'], to: 'in_progress' },
  decline: { by: 'engineer', from: ['pending'], to: 'declined' },
  cancel: { by: 'client', from: ['pending', 'in_progress'], to: 'cancelled' },
  deliver: { by: 'engineer', from: ['in_progress'], to: 'delivered' },
  revise: { by: 'client', from: ['delivered'], to: 'in_progress' },
  complete: { by: 'client', from: ['delivered'], to: 'completed' },
};

export const ORDER_ACTIONS = Object.keys(TRANSITIONS) as OrderAction[];

export function createOrdersService(ctx: Context) {
  const { repos, now, db } = ctx;

  /** Заказ виден только двум сторонам; остальным — 404. */
  const viewOf = (id: string, userId: string): OrderView => {
    const view = repos.orders.view(id, userId);
    if (!view || (view.clientId !== userId && view.engineerId !== userId)) {
      throw notFound('Заказ');
    }
    return view;
  };

  const detail = (view: OrderView): OrderDetail => ({
    ...view,
    review: repos.engineers.reviewByOrder(view.id),
  });

  const toOrder = ({ engineerName: _e, clientName: _c, side: _s, ...order }: OrderView): Order =>
    order;

  return {
    list: (userId: string, query: OrdersQuery): OrderView[] =>
      repos.orders.list(userId, query.side, query.status),

    get: (userId: string, id: string): OrderDetail => detail(viewOf(id, userId)),

    create(userId: string, input: unknown): Order {
      const data = validate(orderSchema, input);
      const profile = repos.engineers.profile(data.engineerId);
      if (!profile?.published) throw notFound('Звукорежиссёр');
      if (profile.userId === userId) {
        throw new ApiError(400, 'SELF_ORDER', 'Нельзя заказать услугу у самого себя');
      }
      const service = profile.services.find((s) => s.id === data.serviceId);
      if (!service) {
        throw new ApiError(400, 'VALIDATION', 'Проверьте заполнение полей', {
          serviceId: 'Такой услуги у звукорежиссёра нет',
        });
      }
      if (repos.orders.hasOpenDuplicate(userId, service.id)) {
        throw new ApiError(
          409,
          'DUPLICATE_ORDER',
          'Этот заказ уже оформлен и ещё не завершён. Откройте его в разделе «Заказы».',
        );
      }
      const stamp = now().toISOString();
      const order: Order = {
        id: newId('o'),
        engineerId: profile.userId,
        clientId: userId,
        serviceId: service.id,
        serviceTitle: service.title,
        serviceKind: service.kind,
        priceRub: service.priceRub,
        days: service.days,
        brief: data.brief,
        status: 'pending',
        projectId: null,
        reviewed: false,
        createdAt: stamp,
        updatedAt: stamp,
      };
      repos.orders.insert(order);
      return order;
    },

    act(userId: string, id: string, input: unknown): OrderDetail {
      const action = (input as { action?: unknown } | null)?.action;
      if (typeof action !== 'string' || !ORDER_ACTIONS.includes(action as OrderAction)) {
        throw new ApiError(400, 'VALIDATION', 'Проверьте заполнение полей', {
          action: 'Неизвестное действие',
        });
      }
      const rule = TRANSITIONS[action as OrderAction];
      const view = viewOf(id, userId);
      if (view.side !== rule.by) {
        throw forbidden(
          rule.by === 'engineer'
            ? 'Это действие доступно только звукорежиссёру'
            : 'Это действие доступно только заказчику',
        );
      }
      if (!rule.from.includes(view.status)) {
        throw new ApiError(
          409,
          'INVALID_TRANSITION',
          'Статус заказа уже изменился. Обновите страницу.',
        );
      }

      const stamp = now().toISOString();
      const order = toOrder(view);
      const setProjectStatus = (status: Project['status']) => {
        const project = order.projectId ? repos.projects.byId(order.projectId) : undefined;
        if (project) repos.projects.update({ ...project, status, updatedAt: stamp });
      };

      if (action === 'deliver') {
        const hasVersion =
          order.projectId !== null && repos.projects.versions(order.projectId).length > 0;
        if (!hasVersion) {
          throw new ApiError(
            409,
            'NO_VERSION',
            'Сначала загрузите в проект хотя бы одну версию микса',
          );
        }
      }

      db.transaction(() => {
        if (action === 'accept') {
          const client = view.clientName;
          const created: Project = {
            id: newId('p'),
            title: `${order.serviceTitle} — ${client}`.slice(0, 80),
            artist: client.slice(0, 60),
            description: order.brief.slice(0, 500),
            status: 'active',
            ownerId: order.engineerId,
            createdAt: stamp,
            updatedAt: stamp,
          };
          repos.projects.insert(created);
          repos.projects.addMember(created.id, order.engineerId, 'owner');
          repos.projects.addMember(created.id, order.clientId, 'artist');
          order.projectId = created.id;
        }
        if (action === 'cancel') setProjectStatus('archived');
        if (action === 'complete') setProjectStatus('approved');
        if (action === 'revise') setProjectStatus('active');

        order.status = rule.to;
        order.updatedAt = stamp;
        repos.orders.update(order);
      })();

      return detail(viewOf(id, userId));
    },

    review(userId: string, id: string, input: unknown): Review {
      const view = viewOf(id, userId);
      if (view.clientId !== userId) throw forbidden('Отзыв оставляет заказчик');
      if (view.status !== 'completed') {
        throw new ApiError(409, 'NOT_COMPLETED', 'Отзыв можно оставить после завершения заказа');
      }
      if (view.reviewed) {
        throw new ApiError(409, 'ALREADY_REVIEWED', 'Вы уже оставили отзыв на этот заказ');
      }
      const data = validate(reviewSchema, input);
      const author = repos.users.byId(userId);
      if (!author) throw notFound('Пользователь');
      const review: Review = {
        id: newId('r'),
        engineerId: view.engineerId,
        orderId: view.id,
        authorId: userId,
        authorName: author.name,
        rating: data.rating,
        text: data.text,
        createdAt: now().toISOString(),
      };
      db.transaction(() => {
        repos.engineers.insertReview(review);
        repos.orders.update({ ...toOrder(view), reviewed: true });
      })();
      return review;
    },

    conversations(userId: string): Conversation[] {
      const views = [
        ...repos.orders.list(userId, 'client', 'all'),
        ...repos.orders.list(userId, 'engineer', 'all'),
      ];
      return views
        .map((view): Conversation => {
          const mine = view.clientId === userId;
          const lastMessage = repos.orders.lastMessage(view.id);
          return {
            orderId: view.id,
            serviceTitle: view.serviceTitle,
            status: view.status,
            peerId: mine ? view.engineerId : view.clientId,
            peerName: mine ? view.engineerName : view.clientName,
            lastMessage,
            updatedAt: lastMessage?.createdAt ?? view.createdAt,
          };
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },

    messages: (userId: string, orderId: string): Message[] => {
      viewOf(orderId, userId);
      return repos.orders.messages(orderId);
    },

    send(userId: string, orderId: string, input: unknown): Message {
      const view = viewOf(orderId, userId);
      if (view.status === 'declined' || view.status === 'cancelled') {
        throw new ApiError(409, 'ORDER_CLOSED', 'Заказ закрыт — писать в нём больше нельзя');
      }
      const data = validate(messageSchema, input);
      const author = repos.users.byId(userId);
      if (!author) throw notFound('Пользователь');
      const message: Message = {
        id: newId('m'),
        orderId,
        authorId: userId,
        authorName: author.name,
        text: data.text,
        createdAt: now().toISOString(),
      };
      repos.orders.insertMessage(message);
      return message;
    },
  };
}

export type OrdersService = ReturnType<typeof createOrdersService>;
