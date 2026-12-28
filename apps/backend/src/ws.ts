import type { WebSocket } from 'ws';
import {
  clientMessageSchema,
  type ClientMessage,
  type DeviceSummary,
  type PlaybackState,
  type ServerMessage,
} from '@cinelink/protocol';
import { hashToken } from './supabase-store';
import type { Store } from './store';

export const CLOSE_REPLACED = 4000;
export const CLOSE_UNAUTHORIZED = 4001;
export const CLOSE_AUTH_TIMEOUT = 4008;

const AUTH_TIMEOUT_MS = 5000;
const COMMAND_TIMEOUT_MS = 15000;
const OPEN = 1;

export interface HubSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: 'message', listener: (data: string) => void): void;
  on(event: 'close', listener: () => void): void;
}

class WebSocketAdapter implements HubSocket {
  constructor(private readonly socket: WebSocket) {}

  get readyState(): number {
    return this.socket.readyState;
  }

  send(data: string): void {
    this.socket.send(data);
  }

  close(code?: number, reason?: string): void {
    this.socket.close(code, reason);
  }

  on(event: 'message', listener: (data: string) => void): void;
  on(event: 'close', listener: () => void): void;
  on(event: 'message' | 'close', listener: ((data: string) => void) | (() => void)): void {
    if (event === 'message') {
      this.socket.on('message', (data) => (listener as (data: string) => void)(data.toString()));
    } else {
      this.socket.on('close', () => (listener as () => void)());
    }
  }
}

export function adaptWebSocket(socket: WebSocket): HubSocket {
  return new WebSocketAdapter(socket);
}

export interface HubLogger {
  error(context: Record<string, unknown>, message?: string): void;
}

export interface RealtimeHubOptions {
  store: Store;
  verifyUserToken: (token: string) => Promise<string | null>;
  logger?: HubLogger;
  commandTimeoutMs?: number;
  authTimeoutMs?: number;
}

interface Connection {
  id: number;
  socket: HubSocket;
  closed: boolean;
  verifying: boolean;
  authTimer: NodeJS.Timeout | null;
  scope:
    | { role: 'phone'; userId: string }
    | { role: 'tv'; userId: string; deviceId: string }
    | null;
}

interface PhoneConn {
  connectionId: number;
  userId: string;
  socket: HubSocket;
}

interface TvConn {
  connectionId: number;
  deviceId: string;
  userId: string;
  socket: HubSocket;
}

interface PendingCommand {
  requestId: string;
  deviceId: string;
  phone: PhoneConn;
  timer: NodeJS.Timeout;
}

export class RealtimeHub {
  private readonly store: Store;
  private readonly verifyUserToken: (token: string) => Promise<string | null>;
  private readonly logger: HubLogger;
  private readonly commandTimeoutMs: number;
  private readonly authTimeoutMs: number;

  private readonly connections = new Set<Connection>();
  private readonly phonesByUser = new Map<string, Set<PhoneConn>>();
  private readonly tvByDevice = new Map<string, TvConn>();
  private readonly pending = new Map<string, PendingCommand>();
  private nextConnectionId = 1;

  constructor(options: RealtimeHubOptions) {
    this.store = options.store;
    this.verifyUserToken = options.verifyUserToken;
    this.logger = options.logger ?? { error: () => {} };
    this.commandTimeoutMs = options.commandTimeoutMs ?? COMMAND_TIMEOUT_MS;
    this.authTimeoutMs = options.authTimeoutMs ?? AUTH_TIMEOUT_MS;
  }

  isOnline(deviceId: string): boolean {
    return this.tvByDevice.has(deviceId);
  }

  handleConnection(socket: HubSocket): void {
    const conn: Connection = {
      id: this.nextConnectionId++,
      socket,
      closed: false,
      verifying: false,
      authTimer: null,
      scope: null,
    };
    this.connections.add(conn);

    conn.authTimer = setTimeout(() => {
      if (conn.scope || conn.closed) return;
      this.send(conn.socket, {
        type: 'auth_error',
        code: 'AUTH_TIMEOUT',
        message: 'Authentication timed out',
      });
      this.safeClose(conn.socket, CLOSE_AUTH_TIMEOUT, 'auth timeout');
    }, this.authTimeoutMs);
    conn.authTimer.unref?.();

    socket.on('message', (data) => void this.handleMessage(conn, data));
    socket.on('close', () => this.handleClose(conn));
  }

  disconnectDevice(userId: string, deviceId: string): void {
    const tv = this.tvByDevice.get(deviceId);
    if (!tv || tv.userId !== userId) return;
    this.tvByDevice.delete(deviceId);
    this.failPendingForDevice(deviceId, 'TV_OFFLINE');
    this.broadcastToUser(userId, { type: 'presence', deviceId, online: false });
    this.safeClose(tv.socket, CLOSE_UNAUTHORIZED, 'unpaired');
  }

  dispose(): void {
    for (const conn of this.connections) {
      if (conn.authTimer) clearTimeout(conn.authTimer);
      conn.authTimer = null;
      conn.closed = true;
      this.safeClose(conn.socket, 1001, 'server shutting down');
    }
    for (const pending of this.pending.values()) clearTimeout(pending.timer);
    this.pending.clear();
    this.connections.clear();
    this.phonesByUser.clear();
    this.tvByDevice.clear();
  }

  private async handleMessage(conn: Connection, raw: string): Promise<void> {
    if (conn.closed) return;

    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      this.send(conn.socket, { type: 'error', code: 'BAD_MESSAGE', message: 'Invalid JSON' });
      return;
    }

    const parsed = clientMessageSchema.safeParse(json);
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? 'Invalid message';
      if (!conn.scope) this.rejectAuth(conn, 'BAD_MESSAGE', message);
      else this.send(conn.socket, { type: 'error', code: 'INVALID_MESSAGE', message });
      return;
    }

    const message = parsed.data;
    if (!conn.scope) {
      if (conn.verifying) return;
      if (message.type !== 'auth') {
        this.rejectAuth(conn, 'BAD_MESSAGE', 'Authenticate first');
        return;
      }
      await this.authenticate(conn, message);
      return;
    }

    if (message.type === 'auth') {
      this.send(conn.socket, {
        type: 'error',
        code: 'ALREADY_AUTHENTICATED',
        message: 'Already authenticated',
      });
      return;
    }

    if (conn.scope.role === 'phone') {
      await this.onPhoneMessage(conn, conn.scope.userId, message);
    } else {
      this.onTvMessage(conn, conn.scope, message);
    }
  }

  private async authenticate(conn: Connection, message: Extract<ClientMessage, { type: 'auth' }>): Promise<void> {
    conn.verifying = true;
    if (conn.authTimer) {
      clearTimeout(conn.authTimer);
      conn.authTimer = null;
    }

    try {
      if (message.role === 'phone') {
        const userId = await this.verifyUserToken(message.token);
        if (conn.closed) return;
        if (!userId) {
          this.rejectAuth(conn, 'UNAUTHORIZED', 'Invalid or expired session');
          return;
        }
        const records = await this.store.listDevices(userId);
        if (conn.closed) return;

        const phone: PhoneConn = { connectionId: conn.id, userId, socket: conn.socket };
        let phones = this.phonesByUser.get(userId);
        if (!phones) {
          phones = new Set();
          this.phonesByUser.set(userId, phones);
        }
        phones.add(phone);
        conn.scope = { role: 'phone', userId };

        const devices: DeviceSummary[] = records.map((record) => ({
          id: record.id,
          name: record.name,
          online: this.tvByDevice.has(record.id),
          state: record.playbackState,
          lastSeenAt: record.lastSeenAt,
        }));
        this.send(conn.socket, { type: 'auth_ok', role: 'phone', devices });
        return;
      }

      const record = await this.store.getDeviceByTokenHash(hashToken(message.token));
      if (conn.closed) return;
      if (!record) {
        this.rejectAuth(conn, 'UNAUTHORIZED', 'Unknown or revoked device');
        return;
      }

      const existing = this.tvByDevice.get(record.id);
      const tv: TvConn = {
        connectionId: conn.id,
        deviceId: record.id,
        userId: record.userId,
        socket: conn.socket,
      };
      conn.scope = { role: 'tv', userId: record.userId, deviceId: record.id };
      this.tvByDevice.set(record.id, tv);
      this.send(conn.socket, { type: 'auth_ok', role: 'tv', deviceId: record.id });

      if (existing) {
        this.failPendingForDevice(record.id, 'TV_OFFLINE');
        this.safeClose(existing.socket, CLOSE_REPLACED, 'replaced');
      }
      this.broadcastToUser(record.userId, { type: 'presence', deviceId: record.id, online: true });
      void this.store.touchDevice(record.id).catch((err: unknown) => {
        this.logger.error({ err }, 'Failed to update device last_seen_at');
      });
    } catch (err) {
      this.logger.error({ err }, 'WebSocket authentication failed');
      if (!conn.closed && !conn.scope) {
        this.rejectAuth(conn, 'UNAUTHORIZED', 'Authentication failed');
      }
    } finally {
      conn.verifying = false;
    }
  }

  private rejectAuth(conn: Connection, code: 'UNAUTHORIZED' | 'BAD_MESSAGE', message: string): void {
    if (conn.closed) return;
    this.send(conn.socket, { type: 'auth_error', code, message });
    this.safeClose(conn.socket, CLOSE_UNAUTHORIZED, 'unauthorized');
  }

  private async onPhoneMessage(
    conn: Connection,
    userId: string,
    message: ClientMessage,
  ): Promise<void> {
    if (message.type !== 'command') {
      this.send(conn.socket, {
        type: 'error',
        code: 'UNEXPECTED_MESSAGE',
        message: `Phones cannot send ${message.type} messages`,
      });
      return;
    }

    const { deviceId, requestId, command } = message;
    const key = `${deviceId}:${requestId}`;
    if (this.pending.has(key)) {
      this.send(conn.socket, {
        type: 'command_result',
        requestId,
        deviceId,
        ok: false,
        error: 'DUPLICATE_REQUEST',
      });
      return;
    }

    const device = await this.store.getDeviceForUser(userId, deviceId);
    if (conn.closed) return;
    if (!device) {
      this.send(conn.socket, {
        type: 'command_result',
        requestId,
        deviceId,
        ok: false,
        error: 'DEVICE_NOT_FOUND',
      });
      return;
    }

    const tv = this.tvByDevice.get(deviceId);
    const phone = this.findPhone(conn.id);
    if (!tv) {
      this.send(conn.socket, {
        type: 'command_result',
        requestId,
        deviceId,
        ok: false,
        error: 'TV_OFFLINE',
      });
      return;
    }
    if (!phone) return;

    const timer = setTimeout(() => {
      const pending = this.pending.get(key);
      if (!pending) return;
      this.pending.delete(key);
      this.send(pending.phone.socket, {
        type: 'command_result',
        requestId: pending.requestId,
        deviceId: pending.deviceId,
        ok: false,
        error: 'TIMEOUT',
      });
    }, this.commandTimeoutMs);
    timer.unref?.();
    this.pending.set(key, { requestId, deviceId, phone, timer });

    const delivered = this.send(tv.socket, { type: 'command', requestId, command });
    if (!delivered) {
      clearTimeout(timer);
      this.pending.delete(key);
      this.send(conn.socket, {
        type: 'command_result',
        requestId,
        deviceId,
        ok: false,
        error: 'TV_OFFLINE',
      });
    }
  }

  private onTvMessage(
    conn: Connection,
    scope: Extract<NonNullable<Connection['scope']>, { role: 'tv' }>,
    message: ClientMessage,
  ): void {
    const tv = this.tvByDevice.get(scope.deviceId);
    if (!tv || tv.connectionId !== conn.id) return;

    if (message.type === 'state') {
      this.broadcastToUser(scope.userId, {
        type: 'device_state',
        deviceId: scope.deviceId,
        state: message.state,
      });
      void this.persistState(scope.userId, scope.deviceId, message.state);
      return;
    }

    if (message.type === 'command_result') {
      const key = `${scope.deviceId}:${message.requestId}`;
      const pending = this.pending.get(key);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(key);
      this.send(pending.phone.socket, {
        type: 'command_result',
        requestId: pending.requestId,
        deviceId: pending.deviceId,
        ok: message.ok,
        error: message.error,
      });
      return;
    }

    this.send(conn.socket, {
      type: 'error',
      code: 'UNEXPECTED_MESSAGE',
      message: `TVs cannot send ${message.type} messages`,
    });
  }

  private async persistState(userId: string, deviceId: string, state: PlaybackState): Promise<void> {
    try {
      await this.store.savePlaybackState(deviceId, state);
      if (state.item) {
        await this.store.upsertHistory({
          userId,
          deviceId,
          url: state.item.url,
          title: state.item.title ?? null,
          positionMs: state.positionMs,
          durationMs: state.durationMs,
        });
      }
    } catch (err) {
      this.logger.error({ err, deviceId }, 'Failed to persist playback state');
    }
  }

  private handleClose(conn: Connection): void {
    if (conn.closed) return;
    conn.closed = true;
    if (conn.authTimer) {
      clearTimeout(conn.authTimer);
      conn.authTimer = null;
    }
    this.connections.delete(conn);

    const scope = conn.scope;
    conn.scope = null;
    if (!scope) return;

    if (scope.role === 'phone') {
      const phones = this.phonesByUser.get(scope.userId);
      if (phones) {
        for (const phone of phones) {
          if (phone.connectionId === conn.id) phones.delete(phone);
        }
        if (phones.size === 0) this.phonesByUser.delete(scope.userId);
      }
      for (const [key, pending] of this.pending) {
        if (pending.phone.connectionId === conn.id) {
          clearTimeout(pending.timer);
          this.pending.delete(key);
        }
      }
      return;
    }

    const current = this.tvByDevice.get(scope.deviceId);
    if (!current || current.connectionId !== conn.id) return;
    this.tvByDevice.delete(scope.deviceId);
    this.failPendingForDevice(scope.deviceId, 'TV_OFFLINE');
    this.broadcastToUser(scope.userId, { type: 'presence', deviceId: scope.deviceId, online: false });
  }

  private findPhone(connectionId: number): PhoneConn | null {
    for (const phones of this.phonesByUser.values()) {
      for (const phone of phones) {
        if (phone.connectionId === connectionId) return phone;
      }
    }
    return null;
  }

  private failPendingForDevice(deviceId: string, error: string): void {
    for (const [key, pending] of this.pending) {
      if (pending.deviceId !== deviceId) continue;
      clearTimeout(pending.timer);
      this.pending.delete(key);
      this.send(pending.phone.socket, {
        type: 'command_result',
        requestId: pending.requestId,
        deviceId: pending.deviceId,
        ok: false,
        error,
      });
    }
  }

  private broadcastToUser(userId: string, message: ServerMessage): void {
    const phones = this.phonesByUser.get(userId);
    if (!phones) return;
    for (const phone of phones) this.send(phone.socket, message);
  }

  private send(socket: HubSocket, message: ServerMessage): boolean {
    if (socket.readyState !== OPEN) return false;
    try {
      socket.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  private safeClose(socket: HubSocket, code: number, reason: string): void {
    try {
      socket.close(code, reason);
    } catch {
      // Socket is already gone.
    }
  }
}
