import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { playbackStateSchema, type PlaybackState } from '@cinelink/protocol';
import type {
  DeviceRecord,
  HistoryRecord,
  PairingRecord,
  PairingStatus,
  Store,
  UpsertHistoryInput,
} from './store';

type Row = Record<string, unknown>;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function asState(value: unknown): PlaybackState | null {
  const parsed = playbackStateSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function asDevice(row: Row): DeviceRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    name: String(row.name),
    playbackState: asState(row.playback_state),
    lastSeenAt: row.last_seen_at ? String(row.last_seen_at) : null,
    createdAt: String(row.created_at),
  };
}

function asHistory(row: Row): HistoryRecord {
  return {
    id: String(row.id),
    url: String(row.url),
    title: row.title ? String(row.title) : null,
    positionMs: Number(row.position_ms ?? 0),
    durationMs: Number(row.duration_ms ?? 0),
    deviceId: row.device_id ? String(row.device_id) : null,
    lastPlayedAt: String(row.last_played_at),
  };
}

function unwrap<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

export function createSupabaseStore(db: SupabaseClient): Store {
  return {
    async createPairing(input) {
      const row = unwrap(
        await db
          .from('pairing_sessions')
          .insert({
            code: input.code,
            device_name: input.deviceName,
            device_token_hash: input.deviceTokenHash,
            expires_at: input.expiresAt,
          })
          .select('id, code, expires_at')
          .single(),
      ) as Row;
      return {
        id: String(row.id),
        code: String(row.code),
        expiresAt: String(row.expires_at),
      };
    },

    async claimPairing(code, userId) {
      const data = unwrap(
        await db.rpc('claim_pairing', { p_code: code, p_user_id: userId }),
      ) as Row[] | null;
      const row = Array.isArray(data) ? data[0] : null;
      return row ? { id: String(row.device_id), name: String(row.device_name) } : null;
    },

    async getPairingForTv(pairingId, deviceTokenHash): Promise<PairingStatus | null> {
      const session = unwrap(
        await db
          .from('pairing_sessions')
          .select('id, status, expires_at, device_id')
          .eq('id', pairingId)
          .eq('device_token_hash', deviceTokenHash)
          .maybeSingle(),
      ) as Row | null;
      if (!session) return null;

      const expiresAt = String(session.expires_at);
      if (session.status === 'claimed' && session.device_id) {
        const device = unwrap(
          await db
            .from('devices')
            .select('id, name')
            .eq('id', session.device_id)
            .maybeSingle(),
        ) as Row | null;
        if (device) {
          return {
            status: 'claimed',
            expiresAt,
            device: { id: String(device.id), name: String(device.name) },
          };
        }
      }
      // A claimed session whose device was since deleted counts as expired so the TV renews its code.
      if (session.status === 'claimed') return { status: 'expired', expiresAt, device: null };
      const expired = Date.parse(expiresAt) <= Date.now();
      return { status: expired ? 'expired' : 'pending', expiresAt, device: null };
    },

    async getDeviceByTokenHash(tokenHash) {
      const row = unwrap(
        await db
          .from('devices')
          .select('id, user_id, name, playback_state, last_seen_at, created_at')
          .eq('token_hash', tokenHash)
          .maybeSingle(),
      ) as Row | null;
      return row ? asDevice(row) : null;
    },

    async getDeviceForUser(userId, deviceId) {
      const row = unwrap(
        await db
          .from('devices')
          .select('id, user_id, name, playback_state, last_seen_at, created_at')
          .eq('id', deviceId)
          .eq('user_id', userId)
          .maybeSingle(),
      ) as Row | null;
      return row ? asDevice(row) : null;
    },

    async listDevices(userId) {
      const rows = unwrap(
        await db
          .from('devices')
          .select('id, user_id, name, playback_state, last_seen_at, created_at')
          .eq('user_id', userId)
          .order('created_at', { ascending: true }),
      ) as Row[];
      return rows.map(asDevice);
    },

    async deleteDevice(userId, deviceId) {
      const rows = unwrap(
        await db.from('devices').delete().eq('id', deviceId).eq('user_id', userId).select('id'),
      ) as Row[];
      return rows.length > 0;
    },

    async touchDevice(deviceId) {
      unwrap(
        await db
          .from('devices')
          .update({ last_seen_at: new Date().toISOString() })
          .eq('id', deviceId)
          .select('id'),
      );
    },

    async savePlaybackState(deviceId, state) {
      unwrap(
        await db
          .from('devices')
          .update({ playback_state: state, last_seen_at: new Date().toISOString() })
          .eq('id', deviceId)
          .select('id'),
      );
    },

    async upsertHistory(input: UpsertHistoryInput) {
      unwrap(
        await db.from('history').upsert(
          {
            user_id: input.userId,
            device_id: input.deviceId,
            url: input.url,
            url_hash: hashToken(input.url),
            title: input.title,
            position_ms: input.positionMs,
            duration_ms: input.durationMs,
            last_played_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,url_hash' },
        ),
      );
    },

    async listHistory(userId, limit) {
      const rows = unwrap(
        await db
          .from('history')
          .select('id, url, title, position_ms, duration_ms, device_id, last_played_at')
          .eq('user_id', userId)
          .order('last_played_at', { ascending: false })
          .limit(limit),
      ) as Row[];
      return rows.map(asHistory);
    },

    async deleteHistory(userId, historyId) {
      const rows = unwrap(
        await db.from('history').delete().eq('id', historyId).eq('user_id', userId).select('id'),
      ) as Row[];
      return rows.length > 0;
    },
  };
}
