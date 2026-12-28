import { describe, expect, it } from 'vitest';
import { EMPTY_PLAYBACK_STATE, type PlaybackState } from '@cinelink/protocol';
import { RealtimeHub } from '../src/ws';
import { FakeSocket, MemoryStore, tick } from './fakes';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const TV_TOKEN = 'a'.repeat(64);
const OTHER_TOKEN = 'b'.repeat(64);

function setup() {
  const store = new MemoryStore();
  const tv = store.seedDevice(USER_A, 'Living Room TV', TV_TOKEN);
  const hub = new RealtimeHub({
    store,
    verifyUserToken: async (token) => (token === 'phone-a' ? USER_A : token === 'phone-b' ? USER_B : null),
    commandTimeoutMs: 60,
  });
  return { store, tv, hub };
}

async function connectPhone(hub: RealtimeHub, token = 'phone-a'): Promise<FakeSocket> {
  const socket = new FakeSocket();
  hub.handleConnection(socket);
  socket.receive({ type: 'auth', role: 'phone', token });
  await tick();
  return socket;
}

async function connectTv(hub: RealtimeHub, token = TV_TOKEN): Promise<FakeSocket> {
  const socket = new FakeSocket();
  hub.handleConnection(socket);
  socket.receive({ type: 'auth', role: 'tv', token });
  await tick();
  return socket;
}

const PLAY_COMMAND = {
  type: 'command' as const,
  deviceId: '',
  requestId: 'req-1',
  command: { type: 'play' as const, item: { url: 'https://example.com/movie.mp4', title: 'Movie' } },
};

function playingState(overrides: Partial<PlaybackState> = {}): PlaybackState {
  return {
    ...EMPTY_PLAYBACK_STATE,
    status: 'playing',
    item: { url: 'https://example.com/movie.mp4', title: 'Movie' },
    positionMs: 1000,
    durationMs: 60000,
    ...overrides,
  };
}

describe('RealtimeHub', () => {
  it('authenticates a phone and rejects bad tokens with 4001', async () => {
    const { hub } = setup();
    const phone = await connectPhone(hub);
    expect(phone.sent[0]).toMatchObject({ type: 'auth_ok', role: 'phone' });
    expect(phone.ofType('auth_ok')[0]).toMatchObject({
      devices: [expect.objectContaining({ name: 'Living Room TV', online: false })],
    });

    const bad = new FakeSocket();
    hub.handleConnection(bad);
    bad.receive({ type: 'auth', role: 'phone', token: 'nope' });
    await tick();
    expect(bad.ofType('auth_error')[0]).toMatchObject({ code: 'UNAUTHORIZED' });
    expect(bad.closed?.code).toBe(4001);
  });

  it('rejects unknown TV tokens and non-auth first messages', async () => {
    const { hub } = setup();
    const tv = await connectTv(hub, 'c'.repeat(64));
    expect(tv.ofType('auth_error')[0]).toMatchObject({ code: 'UNAUTHORIZED' });
    expect(tv.closed?.code).toBe(4001);

    const silent = new FakeSocket();
    hub.handleConnection(silent);
    silent.receive({ type: 'pause' });
    await tick();
    expect(silent.ofType('auth_error')[0]).toMatchObject({ code: 'BAD_MESSAGE' });
  });

  it('reports TV presence to phones and auth_ok to TV', async () => {
    const { hub } = setup();
    const phone = await connectPhone(hub);
    const tv = await connectTv(hub);
    expect(tv.ofType('auth_ok')[0]).toMatchObject({ type: 'auth_ok', role: 'tv' });
    const presence = phone.ofType('presence').find((m) => m.online);
    expect(presence).toMatchObject({ type: 'presence', online: true });
  });

  it('routes a command to an online TV and returns the result to the phone', async () => {
    const { hub, tv } = setup();
    const phone = await connectPhone(hub);
    const tvSocket = await connectTv(hub);
    const deviceId = tv.id;

    phone.receive({ ...PLAY_COMMAND, deviceId });
    await tick();

    const forwarded = tvSocket.ofType('command')[0];
    expect(forwarded?.requestId).toBe('req-1');
    expect(forwarded?.command).toEqual(PLAY_COMMAND.command);

    tvSocket.receive({ type: 'command_result', requestId: 'req-1', ok: true });
    await tick();

    const result = phone.ofType('command_result').find((m) => m.requestId === 'req-1');
    expect(result).toMatchObject({ ok: true, deviceId });
  });

  it('fails commands for offline devices and devices owned by another user', async () => {
    const { hub, tv } = setup();
    const phone = await connectPhone(hub);

    phone.receive({ ...PLAY_COMMAND, deviceId: tv.id, requestId: 'offline' });
    await tick();
    expect(phone.ofType('command_result')[0]).toMatchObject({ requestId: 'offline', ok: false, error: 'TV_OFFLINE' });

    const other = await connectPhone(hub, 'phone-b');
    other.receive({ ...PLAY_COMMAND, deviceId: tv.id, requestId: 'foreign' });
    await tick();
    expect(other.ofType('command_result')[0]).toMatchObject({ requestId: 'foreign', ok: false, error: 'DEVICE_NOT_FOUND' });
  });

  it('fails pending commands with TV_OFFLINE when the TV drops', async () => {
    const { hub, tv } = setup();
    const phone = await connectPhone(hub);
    const tvSocket = await connectTv(hub);

    phone.receive({ ...PLAY_COMMAND, deviceId: tv.id, requestId: 'pending-1' });
    await tick();
    expect(tvSocket.ofType('command')).toHaveLength(1);

    tvSocket.drop();
    await tick();

    expect(phone.ofType('command_result').find((m) => m.requestId === 'pending-1')).toMatchObject({
      ok: false,
      error: 'TV_OFFLINE',
    });
    expect(phone.ofType('presence').at(-1)).toMatchObject({ online: false });
  });

  it('times out commands the TV never acknowledges', async () => {
    const { hub, tv } = setup();
    const phone = await connectPhone(hub);
    await connectTv(hub);

    phone.receive({ ...PLAY_COMMAND, deviceId: tv.id, requestId: 'slow' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(phone.ofType('command_result').find((m) => m.requestId === 'slow')).toMatchObject({
      ok: false,
      error: 'TIMEOUT',
    });
  });

  it('rejects duplicate in-flight request ids', async () => {
    const { hub, tv } = setup();
    const phone = await connectPhone(hub);
    await connectTv(hub);

    phone.receive({ ...PLAY_COMMAND, deviceId: tv.id, requestId: 'dup' });
    await tick();
    phone.receive({ ...PLAY_COMMAND, deviceId: tv.id, requestId: 'dup' });
    await tick();
    expect(phone.ofType('command_result').some((m) => m.error === 'DUPLICATE_REQUEST')).toBe(true);
  });

  it('broadcasts TV state to phones and persists state plus history', async () => {
    const { hub, tv, store } = setup();
    const phone = await connectPhone(hub);
    const tvSocket = await connectTv(hub);
    const state = playingState();

    tvSocket.receive({ type: 'state', state });
    await tick();

    expect(phone.ofType('device_state')[0]).toMatchObject({ deviceId: tv.id, state });
    expect(store.savedStates.at(-1)).toMatchObject({ deviceId: tv.id, state });
    expect(store.upsertedHistory.at(-1)).toMatchObject({
      userId: USER_A,
      deviceId: tv.id,
      url: 'https://example.com/movie.mp4',
      title: 'Movie',
      positionMs: 1000,
      durationMs: 60000,
    });
  });

  it('replaces an older TV connection and keeps the device online', async () => {
    const { hub } = setup();
    const phone = await connectPhone(hub);
    const first = await connectTv(hub);
    const second = await connectTv(hub);

    expect(second.ofType('auth_ok')).toHaveLength(1);
    expect(first.closed?.code).toBe(4000);
    expect(phone.ofType('presence').at(-1)).toMatchObject({ online: true });
  });

  it('disconnectDevice closes the TV and marks it offline', async () => {
    const { hub, tv } = setup();
    const phone = await connectPhone(hub);
    const tvSocket = await connectTv(hub);

    hub.disconnectDevice(USER_A, tv.id);
    expect(tvSocket.closed?.code).toBe(4001);
    expect(hub.isOnline(tv.id)).toBe(false);
    expect(phone.ofType('presence').at(-1)).toMatchObject({ deviceId: tv.id, online: false });
  });

  it('lists saved playback state in phone auth_ok', async () => {
    const { hub, store, tv } = setup();
    const state = playingState({ status: 'paused' });
    await store.savePlaybackState(tv.id, state);

    const phone = await connectPhone(hub);
    expect(phone.ofType('auth_ok')[0]).toMatchObject({
      role: 'phone',
      devices: [expect.objectContaining({ id: tv.id, name: 'Living Room TV', online: false, state })],
    });
  });
});
