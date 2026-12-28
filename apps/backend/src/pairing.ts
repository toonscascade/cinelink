import { randomBytes } from 'node:crypto';

// 32 unambiguous characters; 256 is divisible by 32 so byte % 32 is unbiased.
export const PAIR_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PAIR_CODE_LENGTH = 6;
export const PAIR_SESSION_TTL_MS = 5 * 60 * 1000;

export function generatePairCode(
  readBytes: (size: number) => Buffer = randomBytes,
): string {
  const bytes = readBytes(PAIR_CODE_LENGTH);
  let code = '';
  for (let index = 0; index < PAIR_CODE_LENGTH; index += 1) {
    code += PAIR_CODE_ALPHABET[bytes[index] % PAIR_CODE_ALPHABET.length];
  }
  return code;
}
