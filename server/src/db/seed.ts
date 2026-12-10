import { hashPassword } from '../lib/crypto';
import { createCommentsRepo } from '../repositories/comments';
import { createEngineersRepo } from '../repositories/engineers';
import { createOrdersRepo } from '../repositories/orders';
import { createProjectsRepo } from '../repositories/projects';
import { createUsersRepo } from '../repositories/users';
import type {
  Comment,
  Genre,
  Order,
  ProjectStatus,
  Service,
  ServiceKind,
  Version,
} from '../shared/types/domain';
import type { Db } from './connection';

export const DEMO_PASSWORD = 'demo1234';
export const DEMO_OWNER = { id: 'u_alex', email: 'demo@mixback.app', name: 'Алекс' } as const;
export const DEMO_ARTIST = { id: 'u_lera', email: 'artist@mixback.app', name: 'Лера' } as const;
export const DEMO_ENGINEERS = [
  { id: 'u_ilya', email: 'ilya@mixback.app', name: 'Илья Громов' },
  { id: 'u_marina', email: 'marina@mixback.app', name: 'Марина Соколова' },
  { id: 'u_danil', email: 'danil@mixback.app', name: 'Данил Рейн' },
  { id: 'u_kira', email: 'kira@mixback.app', name: 'Кира Ветрова' },
] as const;

const DEMO_TRACK = 'demo/track.mp3';
const DEMO_DURATION = 273;
const DAY = 24 * 60 * 60 * 1000;

type ServiceSeed = [kind: ServiceKind, title: string, text: string, price: number, days: number];
type TrackSeed = [title: string, genre: Genre, text: string];

interface EngineerSeed {
  userId: string;
  headline: string;
  bio: string;
  genres: Genre[];
  services: ServiceSeed[];
  tracks: TrackSeed[];
}

const ENGINEERS: EngineerSeed[] = [
  {
    userId: DEMO_OWNER.id,
    headline: 'Сведение синтпопа и инди — быстро и по делу',
    bio: 'Свожу девятый год, в основном синтпоп и инди. Работаю итерациями: вы оставляете правки прямо на волне, я отвечаю новой версией. Обычно хватает двух кругов.',
    genres: ['Поп', 'Электроника', 'Инди'],
    services: [
      [
        'mixing',
        'Сведение трека до 32 дорожек',
        'Баланс, пространство, вокал. Два круга правок.',
        5500,
        4,
      ],
      [
        'mastering',
        'Мастеринг под стриминг',
        'Громкость −14 LUFS, проверка на разных системах.',
        2200,
        2,
      ],
    ],
    tracks: [
      ['Ночной город', 'Электроника', 'Синтпоп-сингл: вокал вперёд, чистый низ'],
      ['Летний EP — Intro', 'Инди', 'Тёплое интро, акцент на гитарах'],
    ],
  },
  {
    userId: DEMO_ENGINEERS[0].id,
    headline: 'Рок и метал: плотные гитары без каши',
    bio: 'Восемь лет в студии. Люблю живые барабаны и тяжёлые гитары, которые не задавливают вокал. Умею работать с домашними записями.',
    genres: ['Рок', 'Метал'],
    services: [
      ['mixing', 'Сведение рок-трека', 'Живые барабаны, гитары, вокал. До 40 дорожек.', 6500, 5],
      ['mastering', 'Мастеринг', 'Плотный, но живой звук.', 2000, 2],
    ],
    tracks: [
      ['Стальной рассвет', 'Метал', 'Сведение с живой ударной установкой'],
      ['Дорога домой', 'Рок', 'Гитарный рок, баланс гитар и вокала'],
      ['Тишина после', 'Рок', 'Баллада, много пространства'],
    ],
  },
  {
    userId: DEMO_ENGINEERS[1].id,
    headline: 'Вокал и поп: тюнинг, чистка, сведение',
    bio: 'Работаю с вокалом: тюнинг без «робота», деэссинг, сборка дублей. Если вокал — главное в вашем треке, вам ко мне.',
    genres: ['Поп', 'Инди'],
    services: [
      [
        'vocal',
        'Тюнинг и обработка вокала',
        'Естественный тюнинг, деэссер, сборка дублей.',
        2500,
        2,
      ],
      ['mixing', 'Сведение поп-трека', 'Вокал в центре, чистая картина.', 5000, 4],
      ['editing', 'Монтаж и чистка дублей', 'Убираю шумы, вдохи, щелчки.', 1500, 1],
    ],
    tracks: [
      ['Тёплый свет', 'Поп', 'Вокал после тюнинга и обработки'],
      ['Письма', 'Инди', 'Камерное звучание, голос и пианино'],
    ],
  },
  {
    userId: DEMO_ENGINEERS[2].id,
    headline: 'Хип-хоп и электроника: качающий низ',
    bio: 'Бочка и 808 должны быть слышны и на телефоне, и на клубной системе — этим и занимаюсь. Свожу биты и вокал в одном пространстве.',
    genres: ['Хип-хоп', 'Электроника'],
    services: [
      ['mixing', 'Сведение бита с вокалом', 'Низ, вокал, эффекты. Два круга правок.', 4500, 3],
      ['mastering', 'Мастеринг для стримингов', 'Подгонка под площадки.', 1800, 1],
    ],
    tracks: [
      ['Неон', 'Хип-хоп', 'Тяжёлый 808, чистый вокал'],
      ['Ночной автобус', 'Электроника', 'Клубный трек, ширина и низ'],
    ],
  },
  {
    userId: DEMO_ENGINEERS[3].id,
    headline: 'Джаз и фолк: живые инструменты без пластика',
    bio: 'Записываю и свожу акустику: контрабас, гитары, духовые. Стараюсь сохранить воздух и динамику, а не выжимать громкость.',
    genres: ['Джаз', 'Фолк'],
    services: [
      ['mixing', 'Сведение живого ансамбля', 'До 24 дорожек, естественный баланс.', 8000, 7],
      ['mastering', 'Мягкий мастеринг', 'Динамика сохраняется.', 3000, 3],
    ],
    tracks: [
      ['Осенний блюз', 'Джаз', 'Квартет, живая запись'],
      ['Тропа', 'Фолк', 'Гитара, скрипка, вокал'],
    ],
  },
];

const PEOPLE = [DEMO_OWNER, DEMO_ARTIST, ...DEMO_ENGINEERS];

type ReviewSeed = [engineer: string, author: string, rating: number, text: string, daysAgo: number];

const REVIEWS: ReviewSeed[] = [
  [
    DEMO_OWNER.id,
    DEMO_ARTIST.id,
    5,
    'Вокал наконец вышел вперёд. Правки на волне — удобно, уложились в два круга.',
    14,
  ],
  [DEMO_OWNER.id, DEMO_ENGINEERS[1].id, 5, 'Быстро, аккуратно, всё объясняет. Приду ещё.', 40],
  [
    DEMO_ENGINEERS[0].id,
    DEMO_ARTIST.id,
    4,
    'Гитары звучат мощно, но пришлось попросить подрезать верха — исправил сразу.',
    25,
  ],
  [DEMO_ENGINEERS[0].id, DEMO_OWNER.id, 5, 'Профессионально. Барабаны — огонь.', 60],
  [
    DEMO_ENGINEERS[1].id,
    DEMO_ARTIST.id,
    5,
    'Вокал после обработки звучит естественно, без робота.',
    9,
  ],
  [DEMO_ENGINEERS[1].id, DEMO_ENGINEERS[2].id, 5, 'Лучший тюнинг, что я слышал. Рекомендую.', 33],
  [
    DEMO_ENGINEERS[2].id,
    DEMO_ARTIST.id,
    4,
    'Низ качает, вокал чистый. Немного задержался со сроком.',
    18,
  ],
  [DEMO_ENGINEERS[3].id, DEMO_OWNER.id, 5, 'Живая запись осталась живой. Очень тонкая работа.', 50],
];

/** Заливает демо-данные в пустую БД. Возвращает false, если пользователи уже есть. */
export async function seedDemo(db: Db, now: Date): Promise<boolean> {
  const users = createUsersRepo(db);
  if (users.count() > 0) return false;

  const projects = createProjectsRepo(db);
  const comments = createCommentsRepo(db);
  const engineers = createEngineersRepo(db);
  const orders = createOrdersRepo(db);

  const at = (daysAgo: number) => new Date(now.getTime() - daysAgo * DAY).toISOString();

  // Хеши считаем до транзакции: scrypt асинхронный.
  const accounts = [
    { ...DEMO_OWNER, daysAgo: 30 },
    { ...DEMO_ARTIST, daysAgo: 12 },
    ...DEMO_ENGINEERS.map((e, i) => ({ ...e, daysAgo: 60 + i })),
  ];
  const hashed = await Promise.all(
    accounts.map(async (a) => {
      const salt = `seed-${a.id}`.padEnd(32, '0');
      return { ...a, salt, hash: await hashPassword(DEMO_PASSWORD, salt) };
    }),
  );

  const project = (
    id: string,
    title: string,
    artist: string,
    description: string,
    status: ProjectStatus,
    daysAgo: number,
  ) => ({
    id,
    title,
    artist,
    description,
    status,
    ownerId: DEMO_OWNER.id,
    createdAt: at(daysAgo + 10),
    updatedAt: at(daysAgo),
  });

  const version = (
    projectId: string,
    number: number,
    note: string,
    lufs: number,
    peakDb: number,
    daysAgo: number,
  ): Version & { storedName: null } => ({
    id: `v_${projectId}_${number}`,
    projectId,
    number,
    note,
    fileUrl: DEMO_TRACK,
    durationSec: DEMO_DURATION,
    peaks: null,
    lufs,
    peakDb,
    createdAt: at(daysAgo),
    storedName: null,
  });

  const comment = (
    n: number,
    versionId: string,
    who: { id: string; name: string },
    timeSec: number,
    text: string,
    resolved = false,
  ): Comment => ({
    id: `c_seed_${n}`,
    versionId,
    authorId: who.id,
    authorName: who.name,
    timeSec,
    text,
    resolved,
    createdAt: at(1),
  });

  db.transaction(() => {
    for (const a of hashed) {
      users.insert({
        id: a.id,
        email: a.email,
        name: a.name,
        salt: a.salt,
        password_hash: a.hash,
        created_at: at(a.daysAgo),
      });
    }

    for (const p of [
      project(
        'p_night',
        'Ночной город',
        'Лера К.',
        'Сингл в стиле synth-pop. Нужно подтянуть вокал и убрать муть в низах.',
        'active',
        1,
      ),
      project(
        'p_summer',
        'Летний EP — Intro',
        'Дым',
        'Интро к EP, цель — −14 LUFS для стриминга.',
        'active',
        4,
      ),
      project(
        'p_old',
        'Старое демо',
        'Мартин',
        'Принято артистом, ждёт мастеринга.',
        'approved',
        20,
      ),
    ]) {
      projects.insert(p);
      projects.addMember(p.id, DEMO_OWNER.id, 'owner');
    }
    projects.addMember('p_night', DEMO_ARTIST.id, 'artist');

    for (const v of [
      version('p_night', 1, 'Черновой баланс', -18.4, -3.1, 9),
      version('p_night', 2, 'Вокал громче, подрезан низ', -12.9, -1.2, 5),
      version('p_night', 3, 'Правки по комментариям v2', -10.6, -0.3, 1),
      version('p_summer', 1, 'Первое сведение', -15.2, -2.0, 4),
      version('p_old', 1, 'Версия на утверждение', -13.8, -0.8, 21),
      version('p_old', 2, 'Финальный баланс', -11.9, -0.5, 20),
    ]) {
      projects.insertVersion(v);
    }

    const lera = (n: number, v: string, t: number, text: string, resolved = false) =>
      comment(n, v, DEMO_ARTIST, t, text, resolved);
    const alex = (n: number, v: string, t: number, text: string, resolved = false) =>
      comment(n, v, DEMO_OWNER, t, text, resolved);
    for (const c of [
      lera(1, 'v_p_night_3', 12, 'Вокал в первом куплете тонет в гитарах, поднять на 1–2 дБ'),
      lera(2, 'v_p_night_3', 34, 'Бочка бубнит, подрезать низ?'),
      lera(3, 'v_p_night_3', 41, 'Сибилянты на «с» режут слух, нужен деэссер'),
      alex(4, 'v_p_night_3', 58, 'Ревер на вокале слишком длинный, хвост мешает следующей фразе'),
      lera(5, 'v_p_night_3', 83, 'Хэты слишком яркие, убрать немного верха'),
      lera(6, 'v_p_night_3', 120, 'Припев тише куплета, поднять общую громкость'),
      alex(7, 'v_p_night_3', 150, 'Расширить стерео на гитарах', true),
      lera(8, 'v_p_night_2', 20, 'Вокал всё ещё тихий', true),
      lera(9, 'v_p_night_2', 75, 'Слишком много баса в куплете', true),
    ]) {
      comments.insert(c);
    }

    const allServices = new Map<string, Service[]>();
    ENGINEERS.forEach((seed, index) => {
      const services: Service[] = seed.services.map(
        ([kind, title, description, priceRub, days], i) => ({
          id: `s_${seed.userId}_${i + 1}`,
          kind,
          title,
          description,
          priceRub,
          days,
        }),
      );
      allServices.set(seed.userId, services);
      engineers.save({
        userId: seed.userId,
        headline: seed.headline,
        bio: seed.bio,
        genres: seed.genres,
        published: true,
        updatedAt: at(30 + index),
        services,
      });
      seed.tracks.forEach(([title, genre, description], i) => {
        engineers.insertTrack({
          id: `t_${seed.userId}_${i + 1}`,
          engineerId: seed.userId,
          title,
          genre,
          description,
          fileUrl: DEMO_TRACK,
          durationSec: DEMO_DURATION,
          peaks: null,
          createdAt: at(45 - i * 3 - index),
          storedName: null,
        });
      });
    });

    const order = (
      id: string,
      engineerId: string,
      clientId: string,
      picked: Service,
      patch: Pick<Order, 'brief' | 'status' | 'projectId' | 'reviewed' | 'createdAt' | 'updatedAt'>,
    ): Order => ({
      id,
      engineerId,
      clientId,
      serviceId: picked.id,
      serviceTitle: picked.title,
      serviceKind: picked.kind,
      priceRub: picked.priceRub,
      days: picked.days,
      ...patch,
    });
    const service = (userId: string, index = 0): Service => {
      const found = allServices.get(userId)?.[index];
      if (!found) throw new Error(`В seed нет услуги ${index} у ${userId}`);
      return found;
    };

    REVIEWS.forEach(([engineerId, authorId, rating, text, daysAgo], i) => {
      const picked = service(engineerId);
      const orderId = `o_seed_${i + 1}`;
      orders.insert(
        order(orderId, engineerId, authorId, picked, {
          brief: 'Нужно свести трек по референсу, подробности отправлю в проект.',
          status: 'completed',
          projectId: null,
          reviewed: true,
          createdAt: at(daysAgo + picked.days + 2),
          updatedAt: at(daysAgo),
        }),
      );
      engineers.insertReview({
        id: `r_seed_${i + 1}`,
        engineerId,
        orderId,
        authorId,
        authorName: PEOPLE.find((p) => p.id === authorId)?.name ?? 'Клиент',
        rating,
        text,
        createdAt: at(daysAgo),
      });
    });

    orders.insert(
      order('o_night', DEMO_OWNER.id, DEMO_ARTIST.id, service(DEMO_OWNER.id, 0), {
        brief: 'Сингл в стиле synth-pop. Нужно подтянуть вокал и убрать муть в низах.',
        status: 'in_progress',
        projectId: 'p_night',
        reviewed: false,
        createdAt: at(11),
        updatedAt: at(1),
      }),
    );
    orders.insert(
      order('o_master', DEMO_OWNER.id, DEMO_ARTIST.id, service(DEMO_OWNER.id, 1), {
        brief: 'Мастеринг готового микса под стриминг, референс — любой трек Dua Lipa.',
        status: 'pending',
        projectId: null,
        reviewed: false,
        createdAt: at(0),
        updatedAt: at(0),
      }),
    );

    const talk = (
      n: number,
      orderId: string,
      who: { id: string; name: string },
      text: string,
      daysAgo: number,
    ) =>
      orders.insertMessage({
        id: `m_seed_${n}`,
        orderId,
        authorId: who.id,
        authorName: who.name,
        text,
        createdAt: at(daysAgo),
      });
    talk(
      1,
      'o_night',
      DEMO_ARTIST,
      'Привет! Референс — второй трек из прошлого EP, прикрепила в описание.',
      10,
    );
    talk(
      2,
      'o_night',
      DEMO_OWNER,
      'Привет, Лера! Послушал, понял задачу. Первую версию пришлю завтра.',
      10,
    );
    talk(
      3,
      'o_night',
      DEMO_OWNER,
      'Версия 3 готова — оставляйте правки прямо на волне в проекте.',
      1,
    );
    talk(4, 'o_master', DEMO_ARTIST, 'Подскажите, принимаете wav 24 бит?', 0);
  })();

  return true;
}
