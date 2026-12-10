import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type SyntheticEvent,
} from 'react';
import { Button } from '../../components/ui/Button';
import { Textarea } from '../../components/ui/Field';
import { cx } from '../../lib/cx';
import { formatDate } from '../../lib/format';
import { messageSchema, parseWith } from '../../lib/schemas';
import type { Message } from '../../types/domain';
import styles from './ChatView.module.css';

interface ChatViewProps {
  messages: readonly Message[];
  currentUserId: string;
  loading?: boolean;
  loadError?: string | null;
  readOnly?: boolean;
  /** `card` — переписка внутри страницы заказа, `messenger` — во всю высоту, как в мессенджере. */
  variant?: 'card' | 'messenger';
  onSend: (text: string) => Promise<void>;
  onRetry?: () => void;
}

const formatTime = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(date);
};

const dayKey = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
};

/** «Сегодня», «Вчера» или дата — для разделителей между днями. */
function dayLabel(iso: string, now = new Date()): string {
  const key = dayKey(iso);
  if (key === dayKey(now.toISOString())) return 'Сегодня';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (key === dayKey(yesterday.toISOString())) return 'Вчера';
  return formatDate(iso);
}

export function ChatView({
  messages,
  currentUserId,
  loading = false,
  loadError = null,
  readOnly = false,
  variant = 'card',
  onSend,
  onRetry,
}: ChatViewProps) {
  const messenger = variant === 'messenger';
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages.length, loading]);

  const submit = async (event?: SyntheticEvent) => {
    event?.preventDefault();
    if (sending) return;
    const parsed = parseWith(messageSchema, { text });
    if (!parsed.success) {
      setError(parsed.errors.text);
      return;
    }
    setError(undefined);
    setSending(true);
    try {
      await onSend(parsed.data.text);
      setText('');
      if (inputRef.current) inputRef.current.style.height = '';
    } catch {
      return;
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  let body;
  if (loading) {
    body = (
      <p className={styles.note} role="status">
        Загружаем переписку…
      </p>
    );
  } else if (loadError && messages.length === 0) {
    body = (
      <p className={styles.note} role="alert">
        {loadError}{' '}
        {onRetry && (
          <Button variant="ghost" size="sm" onClick={onRetry}>
            Повторить
          </Button>
        )}
      </p>
    );
  } else if (messages.length === 0) {
    body = (
      <p className={styles.note}>
        Сообщений пока нет. Задайте вопрос — например, про формат файлов.
      </p>
    );
  } else {
    body = (
      <div ref={logRef} className={styles.log} role="log" aria-label="Переписка" aria-live="polite">
        <ol className={styles.list}>
          {messages.map((message, index) => {
            const mine = message.authorId === currentUserId;
            const previous = messages[index - 1];
            const newDay = !previous || dayKey(previous.createdAt) !== dayKey(message.createdAt);
            return (
              <Fragment key={message.id}>
                {messenger && newDay && (
                  <li className={styles.day}>
                    <span>{dayLabel(message.createdAt)}</span>
                  </li>
                )}
                <li className={cx(styles.item, mine && styles.mine)}>
                  <div className={styles.bubble}>
                    {!mine && !messenger && (
                      <strong className={styles.author}>{message.authorName}</strong>
                    )}
                    <p className={styles.text}>{message.text}</p>
                    <time className={styles.time} dateTime={message.createdAt}>
                      {messenger
                        ? formatTime(message.createdAt)
                        : `${formatDate(message.createdAt)}, ${formatTime(message.createdAt)}`}
                    </time>
                  </div>
                </li>
              </Fragment>
            );
          })}
        </ol>
      </div>
    );
  }

  let composer;
  if (readOnly) {
    composer = <p className={styles.note}>Заказ закрыт — переписка доступна только для чтения.</p>;
  } else if (messenger) {
    composer = (
      <form className={styles.bar} noValidate onSubmit={(event) => void submit(event)}>
        {error && (
          <p className={styles.barError} role="alert">
            {error}
          </p>
        )}
        <div className={styles.barRow}>
          <textarea
            ref={inputRef}
            className={styles.barInput}
            aria-label="Сообщение"
            aria-invalid={error ? true : undefined}
            name="message"
            rows={1}
            maxLength={1000}
            placeholder="Написать сообщение…"
            value={text}
            onKeyDown={handleKeyDown}
            onChange={(event) => {
              setText(event.target.value);
              setError(undefined);
              event.target.style.height = 'auto';
              event.target.style.height = `${Math.min(event.target.scrollHeight, 140)}px`;
            }}
          />
          <button
            type="submit"
            className={styles.sendBtn}
            aria-label="Отправить"
            disabled={sending || text.trim() === ''}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M3.4 20.4 21 12 3.4 3.6l.1 6.5L15 12 3.5 13.9z" fill="currentColor" />
            </svg>
          </button>
        </div>
      </form>
    );
  } else {
    composer = (
      <form className={styles.composer} noValidate onSubmit={(event) => void submit(event)}>
        <Textarea
          label="Сообщение"
          name="message"
          rows={2}
          value={text}
          error={error}
          maxLength={1000}
          hint="Enter — отправить, Shift+Enter — новая строка"
          onKeyDown={handleKeyDown}
          onChange={(event) => {
            setText(event.target.value);
            setError(undefined);
          }}
        />
        <Button type="submit" loading={sending}>
          Отправить
        </Button>
      </form>
    );
  }

  return (
    <div className={cx(styles.chat, messenger && styles.messenger)}>
      {body}
      {composer}
    </div>
  );
}
