import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const KEY_LENGTH = 64;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;

const derive = (password: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, SCRYPT, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });

export const randomHex = (bytes: number) => randomBytes(bytes).toString('hex');

export async function hashPassword(password: string, salt: string): Promise<string> {
  return (await derive(password, salt)).toString('hex');
}

export async function verifyPassword(
  password: string,
  salt: string,
  expectedHex: string,
): Promise<boolean> {
  const actual = await derive(password, salt);
  const expected = Buffer.from(expectedHex, 'hex');
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

export const newSalt = () => randomHex(16);
export const newToken = () => randomHex(32);
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export const newId = (prefix: string) => `${prefix}_${randomHex(6)}`;
