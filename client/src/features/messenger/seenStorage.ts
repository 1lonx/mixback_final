const key = (userId: string) => `mixback:seen:${userId}`;

/** Отметки «прочитано» живут в браузере: на сервере состояния прочтения нет. */
export function readSeen(userId: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(key(userId));
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    );
  } catch {
    return {};
  }
}

export function writeSeen(userId: string, seen: Record<string, string>): void {
  try {
    localStorage.setItem(key(userId), JSON.stringify(seen));
  } catch {
    // приватный режим или переполнение — отметки просто не переживут перезагрузку
  }
}
