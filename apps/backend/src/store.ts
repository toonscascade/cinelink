import type { PlaybackState } from '@cinelink/protocol';

export interface DeviceRecord {
  id: string;
  userId: string;
  name: string;
  playbackState: PlaybackState | null;
  lastSeenAt: string | null;
  createdAt: string;
}

export interface PairingRecord {
  id: string;
  code: string;
  expiresAt: string;
}

export interface PairingStatus {
  status: 'pending' | 'claimed' | 'expired';
  expiresAt: string;
  device: { id: string; name: string } | null;
}

export interface HistoryRecord {
  id: string;
  url: string;
  title: string | null;
  positionMs: number;
  durationMs: number;
  deviceId: string | null;
  lastPlayedAt: string;
}

export interface UpsertHistoryInput {
  userId: string;
  deviceId: string;
  url: string;
  title: string | null;
  positionMs: number;
  durationMs: number;
}

export interface Store {
  createPairing(input: {
    code: string;
    deviceName: string;
    deviceTokenHash: string;
    expiresAt: string;
  }): Promise<PairingRecord>;
  claimPairing(code: string, userId: string): Promise<{ id: string; name: string } | null>;
  getPairingForTv(pairingId: string, deviceTokenHash: string): Promise<PairingStatus | null>;
  getDeviceByTokenHash(tokenHash: string): Promise<DeviceRecord | null>;
  getDeviceForUser(userId: string, deviceId: string): Promise<DeviceRecord | null>;
  listDevices(userId: string): Promise<DeviceRecord[]>;
  deleteDevice(userId: string, deviceId: string): Promise<boolean>;
  touchDevice(deviceId: string): Promise<void>;
  savePlaybackState(deviceId: string, state: PlaybackState): Promise<void>;
  upsertHistory(input: UpsertHistoryInput): Promise<void>;
  listHistory(userId: string, limit: number): Promise<HistoryRecord[]>;
  deleteHistory(userId: string, historyId: string): Promise<boolean>;
}
