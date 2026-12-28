import {
  serverMessageSchema,
  type Command,
  type DeviceSummary,
  type PlaybackState,
} from '@cinelink/protocol';
import { getWsUrl } from './config';

export type ConnectionStatus = 'connecting' | 'online' | 'offline' | 'unauthorized';

export interface CommandOutcome {
  ok: boolean;
  error?: string;
}

interface PendingCommand {
  resolve: (outcome: CommandOutcome) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface PhoneRealtimeCallbacks {
  getToken: () => Promise<string>;
  onStatus: (status: ConnectionStatus) => void;
  onDevices: (devices: DeviceSummary[]) => void;
  onDeviceState: (deviceId: string, state: PlaybackState) => void;
  onPresence: (deviceId: string, online: boolean) => void;
  createRequestId: () => string;
}

const COMMAND_TIMEOUT_MS = 16_000;

/** Phone-side WebSocket client: authenticates with the Supabase access token and routes commands. */
export class PhoneRealtime {
  private socket: WebSocket | null = null;
  private stopped = false;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly pending = new Map<string, PendingCommand>();
  private status: ConnectionStatus = 'connecting';

  constructor(private readonly callbacks: PhoneRealtimeCallbacks) {}

  start(): void {
    this.stopped = false;
    void this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.rejectPending('OFFLINE');
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.onerror = null;
      socket.close();
    }
  }

  sendCommand(deviceId: string, command: Command): Promise<CommandOutcome> {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN || this.status !== 'online') {
      return Promise.resolve({ ok: false, error: 'OFFLINE' });
    }
    const requestId = this.callbacks.createRequestId();
    return new Promise<CommandOutcome>((resolve) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(requestId)) return;
        resolve({ ok: false, error: 'TIMEOUT' });
      }, COMMAND_TIMEOUT_MS);
      this.pending.set(requestId, { resolve, timer });
      socket.send(JSON.stringify({ type: 'command', deviceId, requestId, command }));
    });
  }

  private setStatus(status: ConnectionStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.callbacks.onStatus(status);
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    this.setStatus('connecting');

    let token: string | null = null;
    try {
      token = await this.callbacks.getToken();
    } catch {
      token = null;
    }
    if (this.stopped) return;
    if (!token) {
      this.setStatus('unauthorized');
      return;
    }

    const socket = new WebSocket(getWsUrl());
    this.socket = socket;

    socket.onopen = () => {
      if (this.socket !== socket) return;
      socket.send(JSON.stringify({ type: 'auth', role: 'phone', token }));
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      this.handleMessage(String(event.data));
    };
    socket.onerror = () => {
      // A close event always follows; reconnect is handled there.
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.rejectPending('OFFLINE');
      if (this.stopped || this.status === 'unauthorized') return;
      this.setStatus('offline');
      const delay = Math.min(1000 * 2 ** this.attempt, 10_000);
      this.attempt += 1;
      this.reconnectTimer = setTimeout(() => void this.connect(), delay);
    };
  }

  private handleMessage(raw: string): void {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return;
    }
    const parsed = serverMessageSchema.safeParse(json);
    if (!parsed.success) return;
    const message = parsed.data;

    switch (message.type) {
      case 'auth_ok':
        if (message.role !== 'phone') return;
        this.attempt = 0;
        this.setStatus('online');
        this.callbacks.onDevices(message.devices);
        return;
      case 'auth_error':
        if (message.code === 'UNAUTHORIZED') this.setStatus('unauthorized');
        return;
      case 'command_result': {
        const pending = this.pending.get(message.requestId);
        if (!pending) return;
        this.pending.delete(message.requestId);
        clearTimeout(pending.timer);
        pending.resolve({ ok: message.ok, error: message.error });
        return;
      }
      case 'device_state':
        this.callbacks.onDeviceState(message.deviceId, message.state);
        return;
      case 'presence':
        this.callbacks.onPresence(message.deviceId, message.online);
        return;
      default:
        return;
    }
  }

  private rejectPending(error: string): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, error });
    }
    this.pending.clear();
  }
}
