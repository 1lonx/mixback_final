import { expect, test } from '@playwright/test';
import { loginAsDemo, logout, makeWav, sliderValue, waitForPlayerReady } from '../e2e/helpers';

const API = 'http://127.0.0.1:4100/api';

interface Item {
  id: string;
}

test.describe('полный стек: интерфейс → HTTP API → база данных', () => {
  test('звукорежиссёр: регистрация → проект → загрузка микса → правка → «решено»; данные лежат на сервере', async ({
    page,
    request,
  }) => {
    const email = `e2e-${Date.now()}@mail.ru`;
    await page.goto('/login');
    await page.getByRole('radio', { name: 'Регистрация' }).click();
    await page.getByLabel('Имя').fill('Тест Инженер');
    await page.getByLabel('E-mail').fill(email);
    await page.getByLabel('Пароль').fill('secret123');
    await page.getByRole('button', { name: 'Создать аккаунт' }).click();
    await expect(page.getByText('Пока нет ни одного проекта')).toBeVisible();

    await page.getByRole('link', { name: 'Создать проект' }).click();
    await page.getByRole('button', { name: 'Создать проект' }).click();
    await expect(page.getByText('Название — минимум 2 символа')).toBeVisible();
    await page.getByLabel('Название трека').fill('E2E Трек');
    await page.getByLabel('Артист').fill('Дым');
    await page.getByRole('button', { name: 'Создать проект' }).click();
    await expect(page.getByRole('heading', { name: 'E2E Трек', level: 1 })).toBeVisible();

    await page.getByLabel('Аудиофайл').setInputFiles(makeWav());
    await page.getByLabel('Что изменилось').fill('Первый баланс');
    await page.getByRole('button', { name: 'Загрузить версию' }).click();
    await expect(page.getByText('Версия v1 загружена')).toBeVisible();
    await waitForPlayerReady(page);

    await page.getByLabel('Таймкод', { exact: true }).fill('0:02');
    await page.getByLabel('Что поправить').fill('Бочка бубнит, подрезать низ');
    await page.getByRole('button', { name: 'Добавить правку' }).click();
    const comments = page.getByRole('region', { name: 'Правки' });
    await expect(comments.getByText('Бочка бубнит, подрезать низ')).toBeVisible();
    await comments.getByRole('button', { name: 'Решено' }).click();
    await expect(page.getByText('Открыто: 0 из 1')).toBeVisible();

    // Проверяем сам сервер, а не интерфейс: в БД правка действительно решена.
    const token = await page.evaluate(() => window.localStorage.getItem('mixback.token'));
    expect(token).toBeTruthy();
    const headers = { Authorization: `Bearer ${token}` };
    const projects = (await (await request.get(`${API}/projects`, { headers })).json()) as Item[];
    expect(projects).toHaveLength(1);
    const detail = (await (
      await request.get(`${API}/projects/${projects[0].id}`, { headers })
    ).json()) as { versions: Item[] };
    const versionId = detail.versions[0].id;
    const list = (await (
      await request.get(`${API}/versions/${versionId}/comments`, { headers })
    ).json()) as { text: string; resolved: boolean }[];
    expect(list[0]).toMatchObject({ text: 'Бочка бубнит, подрезать низ', resolved: true });

    // Аудио отдаётся сервером только с токеном
    const noToken = await request.get(`${API}/versions/${versionId}/audio`);
    expect(noToken.status()).toBe(401);

    await page.reload();
    await expect(page.getByRole('heading', { name: 'E2E Трек', level: 1 })).toBeVisible();
    await expect(page.getByText('Открыто: 0 из 1')).toBeVisible();
  });

  test('артист оставляет правку → звукорежиссёр видит её и собирает чек-лист', async ({ page }) => {
    await loginAsDemo(page, 'artist');
    await page.getByRole('link', { name: 'Ночной город' }).click();
    await page.getByLabel('Таймкод', { exact: true }).fill('2:00');
    await page.getByLabel('Что поправить').fill('Синтезатор слишком резкий в припеве');
    await page.getByRole('button', { name: 'Добавить правку' }).click();
    await expect(
      page.getByRole('region', { name: 'Правки' }).getByText('Синтезатор слишком резкий в припеве'),
    ).toBeVisible();
    await logout(page);

    await loginAsDemo(page, 'owner');
    await page.getByRole('link', { name: 'Ночной город' }).click();
    await page.getByRole('button', { name: 'Собрать из правок' }).click();
    await expect(page.getByText(/Выполнено 0 из/)).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Верха' }).getByText('Синтезатор слишком резкий в припеве'),
    ).toBeVisible();
  });

  test('ошибки сервера и A/B на демо-треке: неверный пароль, чужой проект → 404', async ({
    page,
  }) => {
    await page.goto('/login');
    await page.getByLabel('E-mail').fill('demo@mixback.app');
    await page.getByLabel('Пароль').fill('wrongpass1');
    await page.getByRole('button', { name: 'Войти', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Неверный e-mail или пароль');

    await loginAsDemo(page, 'owner');
    await page.getByRole('link', { name: 'Ночной город' }).click();
    await waitForPlayerReady(page);
    await page.getByRole('button', { name: 'Играть' }).click();
    await expect.poll(() => sliderValue(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(2);
    await page.getByRole('radio', { name: 'v2' }).click();
    await expect(page.getByRole('button', { name: 'Пауза' })).toBeVisible();

    await page.goto('/projects/p_does_not_exist');
    await expect(page.getByText(/не найден/i).first()).toBeVisible();
  });
});
