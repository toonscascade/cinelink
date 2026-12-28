import { serverMessageSchema, type Command, type PlaybackState } from '@cinelink/protocol';
import { getWsUrl } from './config';

export type TvConnectionStatus = 'connecting' | 'online' | 'offline' | 'unpaired';

export interface TvRealtimeCallbacks {
  onStatus: (status: TvConnectionStatus) => void;
  onCommand: (requestId: string, command: Command) => void;
}

/** TV-side WebSocket client: authenticates with the device token and receives remote commands. */
export class TvRealtime {
  private socket: WebSocket | null = null;
  private stopped = false;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private status: TvConnectionStatus = 'connecting';

  constructor(
    private readonly token: string,
    private readonly callbacks: TvRealtimeCallbacks,
  ) {}

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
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

  sendState(state: PlaybackState): void {
    this.send({ type: 'state', state });
  }

  sendCommandResult(requestId: string, ok: boolean, error?: string): void {
    this.send(error ? { type: 'command_result', requestId, ok, error } : { type: 'command_result', requestId, ok });
  }

  private send(message: unknown): void {
    const socket = this.socket;
    if (!socket || socket.readyState !== WebSocket.OPEN || this.status !== 'online') return;
    try {
      socket.send(JSON.stringify(message));
    } catch {
      // Socket is closing; the reconnect loop will resend state once back online.
    }
  }

  private setStatus(status: TvConnectionStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.callbacks.onStatus(status);
  }

  private connect(): void {
    if (this.stopped) return;
    this.setStatus('connecting');
    const socket = new WebSocket(getWsUrl());
    this.socket = socket;

    socket.onopen = () => {
      if (this.socket !== socket) return;
      socket.send(JSON.stringify({ type: 'auth', role: 'tv', token: this.token }));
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
      if (this.stopped || this.status === 'unpaired') return;
      this.setStatus('offline');
      const delay = Math.min(1000 * 2 ** this.attempt, 10_000);
      this.attempt += 1;
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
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

    if (message.type === 'auth_ok' && message.role === 'tv') {
      this.attempt = 0;
      this.setStatus('online');
    } else if (message.type === 'auth_error') {
      if (message.code === 'UNAUTHORIZED') this.setStatus('unpaired');
    } else if (message.type === 'command') {
      this.callbacks.onCommand(message.requestId, message.command);
    }
  }
}
