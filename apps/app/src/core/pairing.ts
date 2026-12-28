import { pairCodeSchema } from '@cinelink/protocol';

/** Accepts the `cinelink://pair?code=XXXXXX` QR payload or a bare 6-character code. */
export function extractPairCode(data: string): string | null {
  const trimmed = data.trim();
  const match = /^cinelink:\/\/pair\/?\?(?:[^#]*&)?code=([A-Za-z0-9]{6})(?:[&#]|$)/i.exec(trimmed);
  const parsed = pairCodeSchema.safeParse(match ? match[1] : trimmed);
  return parsed.success ? parsed.data : null;
}

export function qrPayloadFor(code: string): string {
  return `cinelink://pair?code=${code}`;
}
