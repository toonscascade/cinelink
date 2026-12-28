import * as Crypto from 'expo-crypto';

export function randomHex(byteCount: number): string {
  return Array.from(Crypto.getRandomBytes(byteCount), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function randomId(): string {
  return Crypto.randomUUID();
}
