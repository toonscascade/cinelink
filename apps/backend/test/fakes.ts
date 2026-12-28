import { randomUUID } from 'node:crypto';
import type { ClientMessage, PlaybackState, ServerMessage } from '@cinelink/protocol';
import type { HubSocket } from '../src/ws';
import type {
  DeviceRecord,
  HistoryRecord,
  PairingRecord,
  PairingStatus,
  Store,
  UpsertHistoryInput,
} from '../src/store';
import { hashToken } from '../src/supabase-store';

export function tick(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

export class FakeSocket implements HubSocket {
  readyState = 1;
  sent: ServerMessage[] = [];
  closed: { code?: number; reason?: string } | null = null;
  private readonly messageListeners: Array<(data: string) => void> = [];
  private readonly closeListeners: Array<() => void> = [];

  send(data: string): void {
    this.sent.push(JSON.parse(data) as ServerMessage);
  }

  close(code?: number, reason?: string): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.closed = { code, reason };
    for (const listener of this.closeListeners) listener();
  }

  on(event: 'message', listener: (data: string) => void): void;
  on(event: 'close', listener: () => void): void;
  on(event: 'message' | 'close', listener: ((data: string) => void) | (() => void)): void {
    if (event === 'message') this.messageListeners.push(listener as (data: string) => void);
    else this.closeListeners.push(listener as () => void);
  }

  receive(message: ClientMessage | unknown): void {
    const data = JSON.stringify(message);
    for (const listener of this.messageListeners) listener(data);
  }

  /** Simulates the peer vanishing without the server closing the socket first. */
  drop(): void {
    this.readyState = 3;
    for (const listener of this.closeListeners) listener();
  }

  ofType<T extends ServerMessage['type']>(type: T): Extract<ServerMessage, { type: T }>[] {
    return this.sent.filter(
      (message): message is Extract<ServerMessage, { type: T }> => message.type === type,
    );
  }
}

interface PairingRow {
  id: string;
  code: string;
  deviceName: string;
  deviceTokenHash: string;
  status: 'pending' | 'claimed' | 'expired';
  userId: string | null;
  deviceId: string | null;
  expiresAt: string;
  claimedAt: string | null;
}

export class MemoryStore implements Store {
  readonly devices: DeviceRecord[] = [];
  readonly histories: Array<HistoryRecord & { userId: string }> = [];
  readonly pairings: PairingRow[] = [];
  readonly upsertedHistory: UpsertHistoryInput[] = [];
  readonly savedStates: Array<{ deviceId: string; state: PlaybackState }> = [];
  readonly touched: string[] = [];
  private readonly tokenHashes = new Map<string, string>();

  seedDevice(userId: string, name: string, token: string): DeviceRecord {
    const device: DeviceRecord = {
      id: randomUUID(),
      userId,
      name,
      playbackState: null,
      lastSeenAt: null,
      createdAt: new Date().toISOString(),
    };
    this.devices.push(device);
    this.tokenHashes.set(device.id, hashToken(token));
    return device;
  }

  seedHistory(userId: string, overrides: Partial<HistoryRecord> = {}): HistoryRecord {
    const record: HistoryRecord & { userId: string } = {
      id: randomUUID(),
      url: 'https://example.com/movie.mp4',
      title: 'Example Movie',
      positionMs: 12_000,
      durationMs: 120_000,
      deviceId: null,
      lastPlayedAt: new Date().toISOString(),
      ...overrides,
      userId,
    };
    this.histories.push(record);
    return record;
  }

  async createPairing(input: {
    code: string;
    deviceName: string;
    deviceTokenHash: string;
    expiresAt: string;
  }): Promise<PairingRecord> {
    if (this.pairings.some((row) => row.code === input.code)) {
      throw Object.assign(new Error('duplicate code'), { code: '23505' });
    }
    const row: PairingRow = {
      id: randomUUID(),
      code: input.code,
      deviceName: input.deviceName,
      deviceTokenHash: input.deviceTokenHash,
      status: 'pending',
      userId: null,
      deviceId: null,
      expiresAt: input.expiresAt,
      claimedAt: null,
    };
    this.pairings.push(row);
    return { id: row.id, code: row.code, expiresAt: row.expiresAt };
  }

  async claimPairing(code: string, userId: string): Promise<{ id: string; name: string } | null> {
    const row = this.pairings.find((item) => item.code === code);
    if (!row || row.status !== 'pending') return null;
    if (Date.parse(row.expiresAt) <= Date.now()) {
      row.status = 'expired';
      return null;
    }
    const device: DeviceRecord = {
      id: randomUUID(),
      userId,
      name: row.deviceName,
      playbackState: null,
      lastSeenAt: null,
      createdAt: new Date().toISOString(),
    };
    this.devices.push(device);
    this.tokenHashes.set(device.id, row.deviceTokenHash);
    row.status = 'claimed';
    row.userId = userId;
    row.deviceId = device.id;
    row.claimedAt = new Date().toISOString();
    return { id: device.id, name: device.name };
  }

  async getPairingForTv(pairingId: string, deviceTokenHash: string): Promise<PairingStatus | null> {
    const row = this.pairings.find(
      (item) => item.id === pairingId && item.deviceTokenHash === deviceTokenHash,
    );
    if (!row) return null;
    if (row.status === 'claimed' && row.deviceId) {
      const device = this.devices.find((item) => item.id === row.deviceId);
      if (device) {
        return {
          status: 'claimed',
          expiresAt: row.expiresAt,
          device: { id: device.id, name: device.name },
        };
      }
    }
    if (row.status === 'pending' && Date.parse(row.expiresAt) <= Date.now()) {
      return { status: 'expired', expiresAt: row.expiresAt, device: null };
    }
    return {
      status: row.status === 'claimed' ? 'claimed' : 'pending',
      expiresAt: row.expiresAt,
      device: null,
    };
  }

  async getDeviceByTokenHash(tokenHash: string): Promise<DeviceRecord | null> {
    for (const [deviceId, hash] of this.tokenHashes) {
      if (hash !== tokenHash) continue;
      const device = this.devices.find((d) => d.id === deviceId);
      return device ? { ...device } : null;
    }
    return null;
  }

  async getDeviceForUser(userId: string, deviceId: string): Promise<DeviceRecord | null> {
    const device = this.devices.find((item) => item.id === deviceId && item.userId === userId);
    return device ? this.cloneDevice(device) : null;
  }


  async listDevices(userId: string): Promise<DeviceRecord[]> {
    return this.devices
      .filter((item) => item.userId === userId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((item) => this.cloneDevice(item));
  }

  async deleteDevice(userId: string, deviceId: string): Promise<boolean> {
    const index = this.devices.findIndex((item) => item.id === deviceId && item.userId === userId);
    if (index === -1) return false;
    this.devices.splice(index, 1);
    this.tokenHashes.delete(deviceId);
    return true;
  }

  async touchDevice(deviceId: string): Promise<void> {
    this.touched.push(deviceId);
  }

  async savePlaybackState(deviceId: string, state: PlaybackState): Promise<void> {
    this.savedStates.push({ deviceId, state });
    const device = this.devices.find((item) => item.id === deviceId);
    if (device) device.playbackState = state;
  }

  async upsertHistory(input: UpsertHistoryInput): Promise<void> {
    this.upsertedHistory.push(input);
    const existing = this.histories.find(
      (item) => item.userId === input.userId && item.url === input.url,
    );
    if (existing) {
      existing.title = input.title;
      existing.positionMs = input.positionMs;
      existing.durationMs = input.durationMs;
      existing.deviceId = input.deviceId;
      existing.lastPlayedAt = new Date().toISOString();
    } else {
      this.histories.push({
        id: randomUUID(),
        url: input.url,
        title: input.title,
        positionMs: input.positionMs,
        durationMs: input.durationMs,
        deviceId: input.deviceId,
        lastPlayedAt: new Date().toISOString(),
        userId: input.userId,
      });
    }
  }

  async listHistory(userId: string, limit: number): Promise<HistoryRecord[]> {
    return this.histories
      .filter((item) => item.userId === userId)
      .sort((a, b) => b.lastPlayedAt.localeCompare(a.lastPlayedAt))
      .slice(0, limit)
      .map(({ userId: _userId, ...record }) => record);
  }

  async deleteHistory(userId: string, historyId: string): Promise<boolean> {
    const index = this.histories.findIndex(
      (item) => item.id === historyId && item.userId === userId,
    );
    if (index === -1) return false;
    this.histories.splice(index, 1);
    return true;
  }

  private cloneDevice(device: DeviceRecord): DeviceRecord {
    return { ...device };
  }
}
