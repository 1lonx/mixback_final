import { createSelector, createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { apiThunk } from '../../app/createThunk';
import { errorFrom, type LoadStatus } from '../../app/status';
import type { RootState } from '../../app/store';
import type { SerializedError } from '../../lib/errors';
import type { Conversation, Message } from '../../types/domain';
import { fetchMessages, sendMessage } from '../chat/messagesSlice';

/* eslint-disable @typescript-eslint/no-invalid-void-type */
export const fetchConversations = apiThunk('conversations/fetch', (_: void, { api }) =>
  api.messages.conversations(),
);
/* eslint-enable @typescript-eslint/no-invalid-void-type */

export interface ConversationsState {
  items: Conversation[];
  status: LoadStatus;
  error: SerializedError | null;
  currentRequestId: string | null;
  /** orderId → время последнего прочитанного сообщения (хранится в браузере, см. seenStorage). */
  seen: Record<string, string>;
}

const initialState: ConversationsState = {
  items: [],
  status: 'idle',
  error: null,
  currentRequestId: null,
  seen: {},
};

const byRecency = (a: Conversation, b: Conversation) => b.updatedAt.localeCompare(a.updatedAt);

/** Подтягивает в диалог более свежее сообщение (после отправки или опроса переписки). */
function applyMessage(items: Conversation[], message: Message) {
  const conversation = items.find((c) => c.orderId === message.orderId);
  if (!conversation) return;
  if (conversation.lastMessage && conversation.lastMessage.createdAt > message.createdAt) return;
  conversation.lastMessage = message;
  conversation.updatedAt = message.createdAt;
  items.sort(byRecency);
}

const conversationsSlice = createSlice({
  name: 'conversations',
  initialState,
  reducers: {
    seenLoaded(state, action: PayloadAction<Record<string, string>>) {
      state.seen = action.payload;
    },
    seenMarked(state, action: PayloadAction<{ orderId: string; at: string }>) {
      const { orderId, at } = action.payload;
      if ((state.seen[orderId] ?? '') < at) state.seen[orderId] = at;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchConversations.pending, (state, action) => {
        state.currentRequestId = action.meta.requestId;
        state.error = null;
        if (state.status === 'idle') state.status = 'loading';
      })
      .addCase(fetchConversations.fulfilled, (state, action) => {
        if (state.currentRequestId !== action.meta.requestId) return;
        state.status = 'succeeded';
        state.items = action.payload;
      })
      .addCase(fetchConversations.rejected, (state, action) => {
        if (state.currentRequestId !== action.meta.requestId) return;
        state.status = state.items.length > 0 ? 'succeeded' : 'failed';
        state.error = errorFrom(action);
      })
      .addCase(sendMessage.fulfilled, (state, { payload }) => applyMessage(state.items, payload))
      .addCase(fetchMessages.fulfilled, (state, { payload }) => {
        const last = payload.at(-1);
        if (last) applyMessage(state.items, last);
      });
  },
});

export const { seenLoaded, seenMarked } = conversationsSlice.actions;
export default conversationsSlice.reducer;

export const selectConversations = (state: RootState) => state.conversations.items;
export const selectConversationsStatus = (state: RootState) => state.conversations.status;
export const selectConversationsError = (state: RootState) => state.conversations.error;
export const selectSeen = (state: RootState) => state.conversations.seen;

/** Непрочитано: последнее сообщение от собеседника новее отметки «прочитано». */
export const isUnread = (
  conversation: Conversation,
  userId: string | undefined,
  seen: Record<string, string>,
): boolean => {
  const last = conversation.lastMessage;
  return (
    !!userId &&
    !!last &&
    last.authorId !== userId &&
    last.createdAt > (seen[conversation.orderId] ?? '')
  );
};

export const selectUnreadIds = createSelector(
  [selectConversations, selectSeen, (state: RootState) => state.auth.user?.id],
  (items, seen, userId) =>
    new Set(items.filter((c) => isUnread(c, userId, seen)).map((c) => c.orderId)),
);

export const selectUnreadCount = (state: RootState) => selectUnreadIds(state).size;
