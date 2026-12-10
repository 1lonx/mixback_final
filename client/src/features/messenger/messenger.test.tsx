import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEMO_ARTIST, DEMO_OWNER, DEMO_PASSWORD } from '../../lib/demoAccounts';
import { createTestApi, renderApp } from '../../test/utils';
import { isUnread } from './conversationsSlice';
import { readSeen, writeSeen } from './seenStorage';

beforeEach(() => localStorage.clear());

describe('API списка диалогов', () => {
  it('участник видит свои диалоги: собеседник, последнее сообщение, свежие сверху', async () => {
    const { api } = createTestApi();
    await api.auth.login({ email: DEMO_OWNER.email, password: DEMO_PASSWORD });
    const list = await api.messages.conversations();

    const master = list.find((c) => c.orderId === 'o_master');
    expect(master).toMatchObject({
      peerId: DEMO_ARTIST.id,
      peerName: DEMO_ARTIST.name,
      lastMessage: { authorId: DEMO_ARTIST.id, text: 'Подскажите, принимаете wav 24 бит?' },
    });
    const times = list.map((c) => c.updatedAt);
    expect(times).toEqual([...times].sort().reverse());

    await api.auth.login({ email: DEMO_ARTIST.email, password: DEMO_PASSWORD });
    const asArtist = await api.messages.conversations();
    expect(asArtist.find((c) => c.orderId === 'o_master')?.peerName).toBe(DEMO_OWNER.name);
  });

  it('без входа — 401', async () => {
    await expect(createTestApi().api.messages.conversations()).rejects.toMatchObject({
      status: 401,
    });
  });
});

describe('непрочитанное', () => {
  const conversation = {
    orderId: 'o1',
    serviceTitle: 'Сведение',
    status: 'in_progress' as const,
    peerId: 'u2',
    peerName: 'Лера',
    updatedAt: '2026-11-01T10:00:00.000Z',
    lastMessage: {
      id: 'm1',
      orderId: 'o1',
      authorId: 'u2',
      authorName: 'Лера',
      text: 'Привет',
      createdAt: '2026-11-01T10:00:00.000Z',
    },
  };

  it('непрочитано, пока отметка старше последнего сообщения собеседника', () => {
    expect(isUnread(conversation, 'u1', {})).toBe(true);
    expect(isUnread(conversation, 'u1', { o1: '2026-11-01T09:00:00.000Z' })).toBe(true);
    expect(isUnread(conversation, 'u1', { o1: '2026-11-01T10:00:00.000Z' })).toBe(false);
  });

  it('свои сообщения и пустые диалоги не считаются непрочитанными', () => {
    expect(isUnread(conversation, 'u2', {})).toBe(false);
    expect(isUnread({ ...conversation, lastMessage: null }, 'u1', {})).toBe(false);
    expect(isUnread(conversation, undefined, {})).toBe(false);
  });

  it('отметки сохраняются по пользователям и переживают мусор в хранилище', () => {
    writeSeen('u1', { o1: '2026-11-01T10:00:00.000Z' });
    expect(readSeen('u1')).toEqual({ o1: '2026-11-01T10:00:00.000Z' });
    expect(readSeen('u2')).toEqual({});
    localStorage.setItem('mixback:seen:u3', '[1,2]');
    expect(readSeen('u3')).toEqual({});
    localStorage.setItem('mixback:seen:u4', '{oops');
    expect(readSeen('u4')).toEqual({});
  });
});

describe('страница «Сообщения»', () => {
  it('показывает диалоги, помечает непрочитанные и снимает пометку после открытия', async () => {
    const user = userEvent.setup();
    await renderApp({ route: '/messages', as: 'owner' });

    const list = await screen.findByRole('region', { name: 'Диалоги' });
    const dialog = await within(list).findByRole('link', {
      name: /Подскажите, принимаете wav 24 бит/,
    });
    expect(within(dialog).getByRole('img', { name: 'Есть непрочитанные' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('navigation', { name: 'Основная навигация' })).getByRole('img', {
        name: /Непрочитанных диалогов/,
      }),
    ).toBeInTheDocument();

    await user.click(dialog);
    expect(await screen.findByRole('log', { name: 'Переписка' })).toBeInTheDocument();
    await waitFor(() =>
      expect(within(dialog).queryByRole('img', { name: 'Есть непрочитанные' })).toBeNull(),
    );
    expect(dialog).toHaveAttribute('aria-current', 'page');
  });

  it('отправка сообщения: оно появляется в переписке, превью получает «Вы:»', async () => {
    const user = userEvent.setup();
    await renderApp({ route: '/messages/o_master', as: 'owner' });

    const input = await screen.findByRole('textbox', { name: 'Сообщение' });
    const send = screen.getByRole('button', { name: 'Отправить' });
    expect(send).toBeDisabled();

    await user.type(input, 'Да, wav 24 бит подойдёт');
    await user.click(send);

    const log = await screen.findByRole('log', { name: 'Переписка' });
    expect(await within(log).findByText('Да, wav 24 бит подойдёт')).toBeInTheDocument();
    expect(input).toHaveValue('');
    const list = screen.getByRole('region', { name: 'Диалоги' });
    expect(
      await within(list).findByRole('link', { name: /Вы: Да, wav 24 бит подойдёт/ }),
    ).toBeInTheDocument();
  });

  it('поиск фильтрует диалоги по имени и тексту', async () => {
    const user = userEvent.setup();
    await renderApp({ route: '/messages', as: 'owner' });
    const list = await screen.findByRole('region', { name: 'Диалоги' });
    await within(list).findByRole('link', { name: /wav 24 бит/ });

    await user.type(screen.getByRole('searchbox', { name: 'Поиск по диалогам' }), 'wav 24');
    expect(within(list).getAllByRole('link')).toHaveLength(1);

    await user.clear(screen.getByRole('searchbox', { name: 'Поиск по диалогам' }));
    await user.type(screen.getByRole('searchbox', { name: 'Поиск по диалогам' }), 'абракадабра');
    expect(await within(list).findByText('Ничего не найдено')).toBeInTheDocument();
  });

  it('чужой или несуществующий диалог — понятное сообщение, не падение', async () => {
    await renderApp({ route: '/messages/o_nope', as: 'owner' });
    expect(await screen.findByText('Такого диалога нет')).toBeInTheDocument();
  });

  it('гость уходит на вход', async () => {
    const { router } = await renderApp({ route: '/messages' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
  });
});
