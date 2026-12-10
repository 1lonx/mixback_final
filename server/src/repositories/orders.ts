import type { Db } from '../db/connection';
import type {
  Message,
  Order,
  OrderSide,
  OrderStatus,
  OrderView,
  ServiceKind,
} from '../shared/types/domain';

interface OrderRow {
  id: string;
  engineer_id: string;
  client_id: string;
  service_id: string;
  service_title: string;
  service_kind: ServiceKind;
  price_rub: number;
  days: number;
  brief: string;
  status: OrderStatus;
  project_id: string | null;
  reviewed: number;
  created_at: string;
  updated_at: string;
  engineer_name: string;
  client_name: string;
}

interface MessageRow {
  id: string;
  order_id: string;
  author_id: string;
  author_name: string;
  text: string;
  created_at: string;
}

const toOrder = (r: OrderRow): Order => ({
  id: r.id,
  engineerId: r.engineer_id,
  clientId: r.client_id,
  serviceId: r.service_id,
  serviceTitle: r.service_title,
  serviceKind: r.service_kind,
  priceRub: r.price_rub,
  days: r.days,
  brief: r.brief,
  status: r.status,
  projectId: r.project_id,
  reviewed: r.reviewed === 1,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toMessage = (r: MessageRow): Message => ({
  id: r.id,
  orderId: r.order_id,
  authorId: r.author_id,
  authorName: r.author_name,
  text: r.text,
  createdAt: r.created_at,
});

const SELECT = `SELECT o.*, e.name AS engineer_name, c.name AS client_name
  FROM orders o JOIN users e ON e.id = o.engineer_id JOIN users c ON c.id = o.client_id`;

export function createOrdersRepo(db: Db) {
  const byId = db.prepare<[string], OrderRow>(`${SELECT} WHERE o.id = ?`);
  const forClient = db.prepare<[string], OrderRow>(
    `${SELECT} WHERE o.client_id = ? ORDER BY o.updated_at DESC`,
  );
  const forEngineer = db.prepare<[string], OrderRow>(
    `${SELECT} WHERE o.engineer_id = ? ORDER BY o.updated_at DESC`,
  );
  const insert = db.prepare(
    `INSERT INTO orders (id, engineer_id, client_id, service_id, service_title, service_kind, price_rub,
       days, brief, status, project_id, reviewed, created_at, updated_at)
     VALUES (@id, @engineerId, @clientId, @serviceId, @serviceTitle, @serviceKind, @priceRub,
       @days, @brief, @status, @projectId, @reviewed, @createdAt, @updatedAt)`,
  );
  const update = db.prepare(
    `UPDATE orders SET status = @status, project_id = @projectId, reviewed = @reviewed,
       updated_at = @updatedAt WHERE id = @id`,
  );
  const hasOpen = db.prepare<[string, string], { n: number }>(
    `SELECT COUNT(*) AS n FROM orders WHERE client_id = ? AND service_id = ?
       AND status IN ('pending','in_progress','delivered')`,
  );
  const messages = db.prepare<[string], MessageRow>(
    'SELECT * FROM messages WHERE order_id = ? ORDER BY created_at, rowid',
  );
  const lastMessage = db.prepare<[string], MessageRow>(
    'SELECT * FROM messages WHERE order_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
  );
  const insertMessage = db.prepare(
    `INSERT INTO messages (id, order_id, author_id, author_name, text, created_at)
     VALUES (@id, @orderId, @authorId, @authorName, @text, @createdAt)`,
  );

  const view = (r: OrderRow, userId: string): OrderView => ({
    ...toOrder(r),
    engineerName: r.engineer_name,
    clientName: r.client_name,
    side: r.client_id === userId ? 'client' : 'engineer',
  });

  return {
    view(id: string, userId: string): OrderView | undefined {
      const r = byId.get(id);
      return r ? view(r, userId) : undefined;
    },
    list(userId: string, side: OrderSide, status: OrderStatus | 'all'): OrderView[] {
      const rows = side === 'client' ? forClient.all(userId) : forEngineer.all(userId);
      return rows
        .filter((r) => status === 'all' || r.status === status)
        .map((r) => view(r, userId));
    },
    insert: (o: Order) => insert.run({ ...o, reviewed: o.reviewed ? 1 : 0 }),
    update: (o: Order) => update.run({ ...o, reviewed: o.reviewed ? 1 : 0 }),
    hasOpenDuplicate: (clientId: string, serviceId: string) =>
      (hasOpen.get(clientId, serviceId)?.n ?? 0) > 0,

    messages: (orderId: string) => messages.all(orderId).map(toMessage),
    lastMessage(orderId: string): Message | null {
      const r = lastMessage.get(orderId);
      return r ? toMessage(r) : null;
    },
    insertMessage: (m: Message) => insertMessage.run(m),
  };
}

export type OrdersRepo = ReturnType<typeof createOrdersRepo>;
