import type { Db } from '../db/connection';
import type { Genre, PortfolioTrack, Review, Service, ServiceKind } from '../shared/types/domain';

export interface EngineerRow {
  user_id: string;
  headline: string;
  bio: string;
  genres: string;
  published: number;
  cover_name: string | null;
  updated_at: string;
}

interface ServiceRow {
  id: string;
  engineer_id: string;
  kind: ServiceKind;
  title: string;
  description: string;
  price_rub: number;
  days: number;
}

export interface TrackRow {
  id: string;
  engineer_id: string;
  title: string;
  genre: Genre;
  description: string;
  file_url: string;
  stored_name: string | null;
  duration_sec: number;
  peaks: string | null;
  created_at: string;
}

interface ReviewRow {
  id: string;
  engineer_id: string;
  order_id: string;
  author_id: string;
  author_name: string;
  rating: number;
  text: string;
  created_at: string;
}

const toService = (r: ServiceRow): Service => ({
  id: r.id,
  kind: r.kind,
  title: r.title,
  description: r.description,
  priceRub: r.price_rub,
  days: r.days,
});

export const toTrack = (r: TrackRow): PortfolioTrack => ({
  id: r.id,
  engineerId: r.engineer_id,
  title: r.title,
  genre: r.genre,
  description: r.description,
  fileUrl: r.file_url,
  durationSec: r.duration_sec,
  peaks: r.peaks ? (JSON.parse(r.peaks) as number[]) : null,
  createdAt: r.created_at,
});

export const toReview = (r: ReviewRow): Review => ({
  id: r.id,
  engineerId: r.engineer_id,
  orderId: r.order_id,
  authorId: r.author_id,
  authorName: r.author_name,
  rating: r.rating,
  text: r.text,
  createdAt: r.created_at,
});

export interface ProfileData {
  userId: string;
  headline: string;
  bio: string;
  genres: Genre[];
  published: boolean;
  updatedAt: string;
  services: Service[];
}

export interface EngineerStats {
  rating: number | null;
  reviewsCount: number;
  completedOrders: number;
}

export function createEngineersRepo(db: Db) {
  const row = db.prepare<[string], EngineerRow>('SELECT * FROM engineers WHERE user_id = ?');
  const published = db.prepare<[], EngineerRow>('SELECT * FROM engineers WHERE published = 1');
  const servicesOf = db.prepare<[string], ServiceRow>(
    'SELECT * FROM services WHERE engineer_id = ? ORDER BY position',
  );
  const allServices = db.prepare<[], ServiceRow>('SELECT * FROM services ORDER BY position');
  const upsert = db.prepare(
    `INSERT INTO engineers (user_id, headline, bio, genres, published, updated_at)
     VALUES (@userId, @headline, @bio, @genres, @published, @updatedAt)
     ON CONFLICT(user_id) DO UPDATE SET headline = excluded.headline, bio = excluded.bio,
       genres = excluded.genres, published = excluded.published, updated_at = excluded.updated_at`,
  );
  const clearServices = db.prepare('DELETE FROM services WHERE engineer_id = ?');
  const insertService = db.prepare(
    `INSERT INTO services (id, engineer_id, kind, title, description, price_rub, days, position)
     VALUES (@id, @engineerId, @kind, @title, @description, @priceRub, @days, @position)`,
  );
  const setCover = db.prepare(
    'UPDATE engineers SET cover_name = ?, updated_at = ? WHERE user_id = ?',
  );

  const tracksOf = db.prepare<[string], TrackRow>(
    'SELECT * FROM portfolio WHERE engineer_id = ? ORDER BY created_at',
  );
  const trackById = db.prepare<[string], TrackRow>('SELECT * FROM portfolio WHERE id = ?');
  const trackCount = db.prepare<[string], { n: number }>(
    'SELECT COUNT(*) AS n FROM portfolio WHERE engineer_id = ?',
  );
  const insertTrack = db.prepare(
    `INSERT INTO portfolio (id, engineer_id, title, genre, description, file_url, stored_name,
       duration_sec, peaks, created_at)
     VALUES (@id, @engineerId, @title, @genre, @description, @fileUrl, @storedName,
       @durationSec, @peaks, @createdAt)`,
  );
  const deleteTrack = db.prepare('DELETE FROM portfolio WHERE id = ?');
  const trackNames = db.prepare<[string], { stored_name: string }>(
    'SELECT stored_name FROM portfolio WHERE engineer_id = ? AND stored_name IS NOT NULL',
  );

  const reviewsOf = db.prepare<[string], ReviewRow>(
    'SELECT * FROM reviews WHERE engineer_id = ? ORDER BY created_at DESC',
  );
  const reviewByOrder = db.prepare<[string], ReviewRow>('SELECT * FROM reviews WHERE order_id = ?');
  const insertReview = db.prepare(
    `INSERT INTO reviews (id, engineer_id, order_id, author_id, author_name, rating, text, created_at)
     VALUES (@id, @engineerId, @orderId, @authorId, @authorName, @rating, @text, @createdAt)`,
  );
  const stats = db.prepare<
    [],
    { engineer_id: string; avg: number | null; n: number; done: number }
  >(
    `SELECT u.id AS engineer_id,
       (SELECT AVG(rating) FROM reviews r WHERE r.engineer_id = u.id) AS avg,
       (SELECT COUNT(*) FROM reviews r WHERE r.engineer_id = u.id) AS n,
       (SELECT COUNT(*) FROM orders o WHERE o.engineer_id = u.id AND o.status = 'completed') AS done
     FROM engineers e JOIN users u ON u.id = e.user_id`,
  );

  const toProfile = (r: EngineerRow, services: Service[]): ProfileData => ({
    userId: r.user_id,
    headline: r.headline,
    bio: r.bio,
    genres: JSON.parse(r.genres) as Genre[],
    published: r.published === 1,
    updatedAt: r.updated_at,
    services,
  });

  return {
    row: (userId: string) => row.get(userId),
    profile(userId: string): ProfileData | undefined {
      const r = row.get(userId);
      return r ? toProfile(r, servicesOf.all(userId).map(toService)) : undefined;
    },
    publishedProfiles(): ProfileData[] {
      const byEngineer = new Map<string, Service[]>();
      for (const s of allServices.all()) {
        const list = byEngineer.get(s.engineer_id) ?? [];
        list.push(toService(s));
        byEngineer.set(s.engineer_id, list);
      }
      return published.all().map((r) => toProfile(r, byEngineer.get(r.user_id) ?? []));
    },
    save(profile: Omit<ProfileData, 'updatedAt'> & { updatedAt: string }) {
      db.transaction(() => {
        upsert.run({
          userId: profile.userId,
          headline: profile.headline,
          bio: profile.bio,
          genres: JSON.stringify(profile.genres),
          published: profile.published ? 1 : 0,
          updatedAt: profile.updatedAt,
        });
        clearServices.run(profile.userId);
        profile.services.forEach((s, position) => {
          insertService.run({ ...s, engineerId: profile.userId, position });
        });
      })();
    },
    setCover: (userId: string, name: string | null, at: string) => setCover.run(name, at, userId),

    tracks: (engineerId: string) => tracksOf.all(engineerId).map(toTrack),
    trackRow: (id: string) => trackById.get(id),
    trackCount: (engineerId: string) => trackCount.get(engineerId)?.n ?? 0,
    insertTrack: (t: PortfolioTrack & { storedName: string | null }) =>
      insertTrack.run({ ...t, peaks: t.peaks ? JSON.stringify(t.peaks) : null }),
    deleteTrack: (id: string) => deleteTrack.run(id),
    trackStoredNames: (engineerId: string) => trackNames.all(engineerId).map((r) => r.stored_name),

    reviews: (engineerId: string) => reviewsOf.all(engineerId).map(toReview),
    reviewByOrder(orderId: string) {
      const r = reviewByOrder.get(orderId);
      return r ? toReview(r) : null;
    },
    insertReview: (r: Review) => insertReview.run(r),
    stats(): Map<string, EngineerStats> {
      return new Map(
        stats.all().map((s) => [
          s.engineer_id,
          {
            rating: s.avg === null ? null : Math.round(s.avg * 10) / 10,
            reviewsCount: s.n,
            completedOrders: s.done,
          },
        ]),
      );
    },
  };
}

export type EngineersRepo = ReturnType<typeof createEngineersRepo>;
