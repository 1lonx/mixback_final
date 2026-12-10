import { z } from 'zod';
import { unsupportedMedia } from '../middleware/errors';
import { validate } from '../middleware/validate';
import { ApiError } from '../shared/lib/errors';
import { cleanText } from '../shared/lib/sanitize';
import { AUDIO_EXTENSIONS, MAX_AUDIO_BYTES } from '../shared/lib/schemas';
import { sniffAudio, type AudioKind } from '../shared/lib/audio/sniff';

export const MAX_PEAKS = 2000;

const analysisSchema = z.object({
  durationSec: z.number().gt(0, 'Длительность должна быть больше нуля').max(7200),
  peaks: z.array(z.number()).max(MAX_PEAKS),
  lufs: z.number().min(-100).max(20),
  peakDb: z.number().min(-200).max(20),
});

export type Analysis = z.infer<typeof analysisSchema>;

/** Разбирает поле `analysis` из multipart (JSON-строка) и проверяет его форму. */
export function parseAnalysis(raw: unknown): Analysis {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      throw new ApiError(400, 'VALIDATION', 'Проверьте заполнение полей', {
        analysis: 'Некорректные данные анализа аудио',
      });
    }
  }
  const result = analysisSchema.safeParse(value);
  if (!result.success) {
    throw new ApiError(400, 'VALIDATION', 'Проверьте заполнение полей', {
      analysis: 'Некорректные данные анализа аудио',
    });
  }
  return result.data;
}

/** Проверяет расширение и сигнатуру файла, возвращает тип по содержимому. */
export function acceptAudio(buffer: Buffer | undefined, fileName: string): AudioKind {
  if (!buffer || buffer.length === 0) {
    throw new ApiError(400, 'VALIDATION', 'Проверьте заполнение полей', {
      file: 'Выберите аудиофайл',
    });
  }
  if (buffer.length > MAX_AUDIO_BYTES) {
    throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Файл больше 60 МБ');
  }
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  if (!AUDIO_EXTENSIONS.some((e) => e === ext)) {
    throw unsupportedMedia('Нужен аудиофайл: mp3, wav, ogg, flac или m4a');
  }
  const kind = sniffAudio(buffer.subarray(0, 16));
  if (!kind) throw unsupportedMedia('Содержимое файла не похоже на аудио');
  return kind;
}

const fileNameSchema = z.string().transform(cleanText).pipe(z.string().trim().max(120));

export const cleanFileName = (raw: unknown): string =>
  validate(fileNameSchema, typeof raw === 'string' ? raw : '');
