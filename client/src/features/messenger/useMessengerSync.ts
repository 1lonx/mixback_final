import { useEffect } from 'react';
import { useAppDispatch, useAppSelector } from '../../app/hooks';
import { selectUser } from '../auth/authSlice';
import {
  fetchConversations,
  seenLoaded,
  selectConversationsStatus,
  selectSeen,
} from './conversationsSlice';
import { readSeen, writeSeen } from './seenStorage';

export const CONVERSATIONS_POLL_MS = 10_000;

/** Держит список диалогов свежим для вошедшего пользователя и сохраняет отметки «прочитано». */
export function useMessengerSync(): void {
  const dispatch = useAppDispatch();
  const userId = useAppSelector(selectUser)?.id;
  const seen = useAppSelector(selectSeen);
  const status = useAppSelector(selectConversationsStatus);

  useEffect(() => {
    if (!userId) return;
    dispatch(seenLoaded(readSeen(userId)));
    void dispatch(fetchConversations());
    const timer = setInterval(() => void dispatch(fetchConversations()), CONVERSATIONS_POLL_MS);
    return () => clearInterval(timer);
  }, [dispatch, userId]);

  useEffect(() => {
    // до первой загрузки seen пуст — не затираем сохранённое
    if (userId && status === 'succeeded') writeSeen(userId, seen);
  }, [userId, seen, status]);
}
