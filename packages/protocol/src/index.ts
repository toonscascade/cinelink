import { z } from 'zod';

// Keep validated durations inside a sane range: 7 days is plenty for any single video.
const MAX_MS = 7 * 24 * 60 * 60 * 1000;

export const uuidSchema = z.string().uuid();
export const deviceTokenSchema = z.string().regex(/^[a-f0-9]{64}$/, 'Invalid device token');
export const pairCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{6}$/, 'Code must be 6 letters or digits');
export const requestIdSchema = z.string().min(1).max(64);

export const mediaUrlSchema = z
  .string()
  .trim()
  .min(8)
  .max(4096)
  .refine((value) => {
    try {
      const url = new URL(value);
      return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
      return false;
    }
  }, 'URL must start with http:// or https://');

export const mediaItemSchema = z.strictObject({
  url: mediaUrlSchema,
  title: z.string().trim().min(1).max(200).optional(),
});
export type MediaItem = z.infer<typeof mediaItemSchema>;

export const playCommandSchema = z.strictObject({
  type: z.literal('play'),
  item: mediaItemSchema,
  startPositionMs: z.number().int().min(0).max(MAX_MS).optional(),
});
export const pauseCommandSchema = z.strictObject({ type: z.literal('pause') });
export const resumeCommandSchema = z.strictObject({ type: z.literal('resume') });
export const stopCommandSchema = z.strictObject({ type: z.literal('stop') });
export const seekCommandSchema = z.strictObject({
  type: z.literal('seek'),
  positionMs: z.number().int().min(0).max(MAX_MS),
});
export const setSpeedCommandSchema = z.strictObject({
  type: z.literal('setSpeed'),
  speed: z.number().min(0.25).max(4),
});
export const setVolumeCommandSchema = z.strictObject({
  type: z.literal('setVolume'),
  volume: z.number().min(0).max(1),
});

export const commandSchema = z.discriminatedUnion('type', [
  playCommandSchema,
  pauseCommandSchema,
  resumeCommandSchema,
  stopCommandSchema,
  seekCommandSchema,
  setSpeedCommandSchema,
  setVolumeCommandSchema,
]);
export type Command = z.infer<typeof commandSchema>;

export const playbackStatusSchema = z.enum([
  'idle',
  'loading',
  'playing',
  'paused',
  'ended',
  'error',
]);
export type PlaybackStatus = z.infer<typeof playbackStatusSchema>;

export const playbackStateSchema = z.strictObject({
  status: playbackStatusSchema,
  item: mediaItemSchema.nullable(),
  positionMs: z.number().int().min(0).max(MAX_MS),
  durationMs: z.number().int().min(0).max(MAX_MS),
  speed: z.number().min(0.25).max(4),
  volume: z.number().min(0).max(1),
  error: z.string().max(300).optional(),
});
export type PlaybackState = z.infer<typeof playbackStateSchema>;

export const deviceSummarySchema = z.object({
  id: uuidSchema,
  name: z.string().min(1).max(60),
  online: z.boolean(),
  state: playbackStateSchema.nullable(),
  lastSeenAt: z.string().nullable(),
});
export type DeviceSummary = z.infer<typeof deviceSummarySchema>;

export const historyItemSchema = z.object({
  id: uuidSchema,
  url: z.string(),
  title: z.string().nullable(),
  positionMs: z.number().int(),
  durationMs: z.number().int(),
  deviceId: uuidSchema.nullable(),
  lastPlayedAt: z.string(),
});
export type HistoryItem = z.infer<typeof historyItemSchema>;

// Client -> server WebSocket messages.
export const clientMessageSchema = z.union([
  z.strictObject({
    type: z.literal('auth'),
    role: z.literal('phone'),
    token: z.string().min(1).max(8192),
  }),
  z.strictObject({
    type: z.literal('auth'),
    role: z.literal('tv'),
    token: deviceTokenSchema,
  }),
  z.strictObject({
    type: z.literal('command'),
    deviceId: uuidSchema,
    requestId: requestIdSchema,
    command: commandSchema,
  }),
  z.strictObject({
    type: z.literal('state'),
    state: playbackStateSchema,
  }),
  z.strictObject({
    type: z.literal('command_result'),
    requestId: requestIdSchema,
    ok: z.boolean(),
    error: z.string().max(200).optional(),
  }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

// Server -> client WebSocket messages.
export const serverMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('auth_ok'),
    role: z.literal('phone'),
    devices: z.array(deviceSummarySchema),
  }),
  z.strictObject({
    type: z.literal('auth_ok'),
    role: z.literal('tv'),
    deviceId: uuidSchema,
  }),
  z.strictObject({
    type: z.literal('auth_error'),
    code: z.enum(['UNAUTHORIZED', 'BAD_MESSAGE', 'AUTH_TIMEOUT']),
    message: z.string(),
  }),
  z.strictObject({
    type: z.literal('command'),
    requestId: requestIdSchema,
    command: commandSchema,
  }),
  z.strictObject({
    type: z.literal('command_result'),
    requestId: requestIdSchema,
    deviceId: uuidSchema,
    ok: z.boolean(),
    error: z.string().max(200).optional(),
  }),
  z.strictObject({
    type: z.literal('device_state'),
    deviceId: uuidSchema,
    state: playbackStateSchema,
  }),
  z.strictObject({
    type: z.literal('presence'),
    deviceId: uuidSchema,
    online: z.boolean(),
  }),
  z.strictObject({
    type: z.literal('error'),
    code: z.string(),
    message: z.string(),
  }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

export const EMPTY_PLAYBACK_STATE: PlaybackState = {
  status: 'idle',
  item: null,
  positionMs: 0,
  durationMs: 0,
  speed: 1,
  volume: 1,
};
