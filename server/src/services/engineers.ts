import { newId } from '../lib/crypto';
import { validate } from '../middleware/validate';
import type { ProfileData } from '../repositories/engineers';
import { ApiError, forbidden, notFound } from '../shared/lib/errors';
import {
  engineerSchema,
  MAX_COVER_BYTES,
  MAX_PORTFOLIO_TRACKS,
  trackSchema,
} from '../shared/lib/schemas';
import type {
  EngineerDetail,
  EngineerProfile,
  EngineersQuery,
  EngineerSummary,
  EngineerSort,
  MyEngineer,
  PortfolioTrack,
} from '../shared/types/domain';
import { sniffImage } from '../storage/fileStorage';
import type { Context } from './context';
import { unsupportedMedia } from '../middleware/errors';
import { acceptAudio, cleanFileName, parseAnalysis } from './upload';

export interface TrackUpload {
  buffer: Buffer | undefined;
  fileName: unknown;
  analysis: unknown;
  title: unknown;
  genre: unknown;
  description: unknown;
}

const coverUrlOf = (userId: string, coverName: string | null, updatedAt: string) =>
  coverName ? `/api/engineers/${userId}/cover?v=${Date.parse(updatedAt)}` : null;

export function createEngineersService(ctx: Context) {
  const { repos, now, storage } = ctx;

  const nameOf = (userId: string) => repos.users.byId(userId)?.name;

  function summarize(
    profile: ProfileData,
    coverName: string | null,
    stats: ReturnType<typeof repos.engineers.stats>,
  ): EngineerSummary | null {
    const name = nameOf(profile.userId);
    if (name === undefined) return null;
    const prices = profile.services.map((s) => s.priceRub);
    const own = stats.get(profile.userId);
    return {
      userId: profile.userId,
      name,
      headline: profile.headline,
      genres: profile.genres,
      kinds: [...new Set(profile.services.map((s) => s.kind))],
      minPrice: prices.length ? Math.min(...prices) : null,
      rating: own?.rating ?? null,
      reviewsCount: own?.reviewsCount ?? 0,
      completedOrders: own?.completedOrders ?? 0,
      coverUrl: coverUrlOf(profile.userId, coverName, profile.updatedAt),
    };
  }

  const toEngineerProfile = (profile: ProfileData, coverName: string | null): EngineerProfile => ({
    userId: profile.userId,
    headline: profile.headline,
    bio: profile.bio,
    genres: profile.genres,
    services: profile.services,
    published: profile.published,
    coverUrl: coverUrlOf(profile.userId, coverName, profile.updatedAt),
    updatedAt: profile.updatedAt,
  });

  const byRating = (a: EngineerSummary, b: EngineerSummary) =>
    (b.rating ?? 0) - (a.rating ?? 0) || b.reviewsCount - a.reviewsCount;
  const sorters: Record<EngineerSort, (a: EngineerSummary, b: EngineerSummary) => number> = {
    rating: byRating,
    price: (a, b) => (a.minPrice ?? Infinity) - (b.minPrice ?? Infinity) || byRating(a, b),
    orders: (a, b) => b.completedOrders - a.completedOrders || byRating(a, b),
  };

  const requireProfile = (userId: string) => {
    const row = repos.engineers.row(userId);
    if (!row) {
      throw new ApiError(409, 'NO_PROFILE', 'Сначала сохраните анкету звукорежиссёра');
    }
    return row;
  };

  return {
    list(query: EngineersQuery): EngineerSummary[] {
      const q = query.q.trim().toLowerCase();
      const stats = repos.engineers.stats();
      return repos.engineers
        .publishedProfiles()
        .flatMap((profile) => {
          const summary = summarize(
            profile,
            repos.engineers.row(profile.userId)?.cover_name ?? null,
            stats,
          );
          return summary ? [{ profile, summary }] : [];
        })
        .filter(({ profile, summary }) => {
          if (query.kind !== 'all' && !summary.kinds.includes(query.kind)) return false;
          if (query.genre !== 'all' && !profile.genres.includes(query.genre)) return false;
          if (query.maxPrice !== null) {
            if (summary.minPrice === null || summary.minPrice > query.maxPrice) return false;
          }
          if (!q) return true;
          const haystack = [
            summary.name,
            profile.headline,
            ...profile.genres,
            ...profile.services.map((s) => s.title),
          ];
          return haystack.some((text) => text.toLowerCase().includes(q));
        })
        .map(({ summary }) => summary)
        .sort(sorters[query.sort]);
    },

    count: () => repos.engineers.publishedProfiles().length,

    get(viewerId: string | null, userId: string): EngineerDetail {
      const profile = repos.engineers.profile(userId);
      if (!profile || (!profile.published && viewerId !== userId)) {
        throw notFound('Звукорежиссёр');
      }
      const summary = summarize(
        profile,
        repos.engineers.row(userId)?.cover_name ?? null,
        repos.engineers.stats(),
      );
      if (!summary) throw notFound('Звукорежиссёр');
      return {
        ...summary,
        bio: profile.bio,
        services: profile.services,
        portfolio: repos.engineers.tracks(userId),
        reviews: repos.engineers.reviews(userId),
        published: profile.published,
        isMe: viewerId === userId,
      };
    },

    mine(userId: string): MyEngineer | null {
      const profile = repos.engineers.profile(userId);
      if (!profile) return null;
      return {
        profile: toEngineerProfile(profile, repos.engineers.row(userId)?.cover_name ?? null),
        portfolio: repos.engineers.tracks(userId),
      };
    },

    save(userId: string, input: unknown): EngineerProfile {
      const data = validate(engineerSchema, input);
      const previous = repos.engineers.profile(userId);
      const known = new Set(previous?.services.map((s) => s.id));
      const profile: ProfileData = {
        userId,
        headline: data.headline,
        bio: data.bio,
        genres: data.genres,
        published: data.published,
        updatedAt: now().toISOString(),
        services: data.services.map(({ id, ...service }) => ({
          ...service,
          id: id && known.has(id) ? id : newId('s'),
        })),
      };
      repos.engineers.save(profile);
      return toEngineerProfile(profile, repos.engineers.row(userId)?.cover_name ?? null);
    },

    async setCover(userId: string, image: Buffer | undefined): Promise<EngineerProfile> {
      const row = requireProfile(userId);
      let name: string | null = null;
      if (image) {
        if (image.length > MAX_COVER_BYTES) {
          throw new ApiError(413, 'IMAGE_TOO_LARGE', 'Картинка слишком тяжёлая даже после сжатия');
        }
        const kind = sniffImage(image.subarray(0, 16));
        if (!kind) throw unsupportedMedia('Нужна картинка JPEG, PNG или WebP');
        name = `cv_${newId('x').slice(2)}.${kind}`;
        await storage.save(name, image);
      }
      repos.engineers.setCover(userId, name, now().toISOString());
      if (row.cover_name) await storage.remove([row.cover_name]);
      const profile = repos.engineers.profile(userId);
      if (!profile) throw notFound('Звукорежиссёр');
      return toEngineerProfile(profile, name);
    },

    /** Имя файла обложки для публичной выдачи. */
    coverFile(userId: string): string {
      const name = repos.engineers.row(userId)?.cover_name;
      if (!name) throw notFound('Обложка');
      return name;
    },

    async addTrack(userId: string, upload: TrackUpload): Promise<PortfolioTrack> {
      requireProfile(userId);
      const data = validate(trackSchema, {
        title: upload.title,
        genre: upload.genre,
        description: typeof upload.description === 'string' ? upload.description : '',
      });
      const fileName = cleanFileName(upload.fileName);
      const analysis = parseAnalysis(upload.analysis);
      const kind = acceptAudio(upload.buffer, fileName);
      if (!upload.buffer) throw notFound('Файл');
      if (repos.engineers.trackCount(userId) >= MAX_PORTFOLIO_TRACKS) {
        throw new ApiError(
          409,
          'PORTFOLIO_FULL',
          `В портфолио может быть не больше ${MAX_PORTFOLIO_TRACKS} работ`,
        );
      }

      const id = newId('t');
      const storedName = `${id}.${kind}`;
      await storage.save(storedName, upload.buffer);
      const track: PortfolioTrack = {
        id,
        engineerId: userId,
        title: data.title,
        genre: data.genre,
        description: data.description,
        fileUrl: `srv:${id}`,
        durationSec: analysis.durationSec,
        peaks: analysis.peaks,
        createdAt: now().toISOString(),
      };
      try {
        repos.engineers.insertTrack({ ...track, storedName });
      } catch (error) {
        await storage.remove([storedName]);
        throw error;
      }
      return track;
    },

    async removeTrack(userId: string, id: string): Promise<void> {
      const track = repos.engineers.trackRow(id);
      if (!track) throw notFound('Работа');
      if (track.engineer_id !== userId) throw forbidden('Это не ваша работа');
      repos.engineers.deleteTrack(id);
      if (track.stored_name) await storage.remove([track.stored_name]);
    },

    /** Файл трека: публичен, если профиль опубликован, иначе только владельцу. */
    trackFile(viewerId: string | null, id: string): string {
      const track = repos.engineers.trackRow(id);
      const profile = track ? repos.engineers.row(track.engineer_id) : undefined;
      if (!track || !profile || !track.stored_name) throw notFound('Аудиофайл');
      if (profile.published !== 1 && viewerId !== track.engineer_id) throw notFound('Аудиофайл');
      return track.stored_name;
    },
  };
}

export type EngineersService = ReturnType<typeof createEngineersService>;
