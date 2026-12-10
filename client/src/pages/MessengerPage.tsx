import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useAppDispatch, useAppSelector } from '../app/hooks';
import { Avatar } from '../components/ui/Avatar';
import { OrderStatusBadge } from '../components/ui/Badge';
import { buttonClassName } from '../components/ui/buttonClassName';
import { EmptyState, ErrorState, Skeleton } from '../components/ui/States';
import { selectUser } from '../features/auth/authSlice';
import { ChatPanel } from '../features/chat/ChatPanel';
import {
  fetchConversations,
  selectConversations,
  selectConversationsError,
  selectConversationsStatus,
  selectUnreadIds,
  seenMarked,
} from '../features/messenger/conversationsSlice';
import { cx } from '../lib/cx';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import type { Conversation } from '../types/domain';
import styles from './MessengerPage.module.css';

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** В списке: сегодня — время, раньше — дата. */
function listTime(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return sameDay(date, now)
    ? new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(date)
    : new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' }).format(date);
}

const isClosed = (c: Conversation) => c.status === 'declined' || c.status === 'cancelled';

export function MessengerPage() {
  useDocumentTitle('Сообщения');
  const dispatch = useAppDispatch();
  const { orderId } = useParams();
  const user = useAppSelector(selectUser);
  const conversations = useAppSelector(selectConversations);
  const status = useAppSelector(selectConversationsStatus);
  const error = useAppSelector(selectConversationsError);
  const unread = useAppSelector(selectUnreadIds);
  const [query, setQuery] = useState('');

  const load = () => void dispatch(fetchConversations());
  useEffect(load, [dispatch]);

  const active = conversations.find((c) => c.orderId === orderId);
  const lastId = active?.lastMessage?.id;
  const lastAt = active?.lastMessage?.createdAt;
  useEffect(() => {
    if (orderId && lastAt) dispatch(seenMarked({ orderId, at: lastAt }));
  }, [dispatch, orderId, lastId, lastAt]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return conversations;
    return conversations.filter(
      (c) =>
        c.peerName.toLowerCase().includes(needle) ||
        c.serviceTitle.toLowerCase().includes(needle) ||
        (c.lastMessage?.text.toLowerCase().includes(needle) ?? false),
    );
  }, [conversations, query]);

  if (!user) return null;

  let list;
  if (status === 'failed' && error) {
    list = <ErrorState message={error.message} onRetry={load} />;
  } else if (status === 'idle' || (status === 'loading' && conversations.length === 0)) {
    list = (
      <div aria-hidden="true" className={styles.skeletons}>
        <Skeleton height={64} />
        <Skeleton height={64} />
        <Skeleton height={64} />
      </div>
    );
  } else if (conversations.length === 0) {
    list = (
      <EmptyState
        title="Диалогов пока нет"
        description="Переписка появляется, когда вы оформляете заказ у звукорежиссёра или получаете заказ."
        action={
          <Link to="/engineers" className={buttonClassName()}>
            Открыть каталог
          </Link>
        }
      />
    );
  } else if (visible.length === 0) {
    list = <p className={styles.none}>Ничего не найдено</p>;
  } else {
    list = (
      <ul className={styles.items}>
        {visible.map((c) => {
          const last = c.lastMessage;
          const isUnread = unread.has(c.orderId);
          const current = c.orderId === orderId;
          return (
            <li key={c.orderId}>
              <Link
                to={`/messages/${c.orderId}`}
                className={cx(styles.item, current && styles.current)}
                aria-current={current ? 'page' : undefined}
              >
                <Avatar name={c.peerName} size={46} />
                <span className={styles.itemBody}>
                  <span className={styles.itemTop}>
                    <strong className={styles.peer}>{c.peerName}</strong>
                    <time className={styles.when} dateTime={c.updatedAt}>
                      {listTime(c.updatedAt)}
                    </time>
                  </span>
                  <span className={styles.service}>{c.serviceTitle}</span>
                  <span className={styles.itemBottom}>
                    <span className={cx(styles.preview, isUnread && styles.previewUnread)}>
                      {last
                        ? `${last.authorId === user.id ? 'Вы: ' : ''}${last.text}`
                        : 'Сообщений пока нет'}
                    </span>
                    {isUnread && (
                      <span className={styles.dot} role="img" aria-label="Есть непрочитанные" />
                    )}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    );
  }

  let thread;
  if (!orderId) {
    thread = (
      <div className={styles.placeholder}>
        <p>Выберите диалог слева</p>
        <p className={styles.hint}>Здесь собрана переписка по всем вашим заказам.</p>
      </div>
    );
  } else if (active) {
    thread = (
      <>
        <header className={styles.threadHead}>
          <Link to="/messages" className={styles.back} aria-label="Ко всем диалогам">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path
                d="M15 5l-7 7 7 7"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </Link>
          <Avatar name={active.peerName} size={40} />
          <div className={styles.who}>
            <h2 className={styles.name}>{active.peerName}</h2>
            <Link to={`/orders/${active.orderId}`} className={styles.orderLink}>
              {active.serviceTitle} · открыть заказ
            </Link>
          </div>
          <OrderStatusBadge status={active.status} />
        </header>
        <ChatPanel
          key={active.orderId}
          orderId={active.orderId}
          currentUserId={user.id}
          readOnly={isClosed(active)}
          variant="messenger"
        />
      </>
    );
  } else if (status === 'succeeded') {
    thread = (
      <div className={styles.placeholder}>
        <p>Такого диалога нет</p>
        <p className={styles.hint}>
          Возможно, заказ удалён или вы не участник переписки.{' '}
          <Link to="/messages">Ко всем диалогам</Link>
        </p>
      </div>
    );
  } else {
    thread = (
      <div className={styles.placeholder} role="status">
        Загружаем…
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <h1 className="visually-hidden">Сообщения</h1>
      <div className={cx(styles.shell, orderId ? styles.hasThread : styles.noThread)}>
        <section className={styles.sidebar} aria-label="Диалоги">
          <div className={styles.sidebarHead}>
            <h2 className={styles.title}>Сообщения</h2>
            <input
              className={styles.search}
              type="search"
              aria-label="Поиск по диалогам"
              placeholder="Поиск"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <div className={styles.listBox}>{list}</div>
        </section>
        <section className={styles.thread} aria-label="Переписка">
          {thread}
        </section>
      </div>
      <p className="visually-hidden" role="status">
        {conversations.length > 0 ? `Диалогов: ${conversations.length}` : ''}
      </p>
    </div>
  );
}
