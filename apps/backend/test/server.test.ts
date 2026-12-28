import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../src/server';
import { MemoryStore } from './fakes';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const TV_TOKEN = 'd'.repeat(64);
const DEVICE_NAME = 'Bedroom TV';

let app: FastifyInstance | null = null;

afterEach(async () => {
  if (app) await app.close();
  app = null;
});

async function makeApp() {
  const store = new MemoryStore();
  app = await buildServer({
    store,
    verifyUserToken: async (token) => (token === 'token-a' ? USER_A : token === 'token-b' ? USER_B : null),
    logger: false,
  });
  return { store, app };
}

const authA = { authorization: 'Bearer token-a' };

async function startPairing(target: FastifyInstance, deviceToken = TV_TOKEN, deviceName = DEVICE_NAME) {
  return target.inject({
    method: 'POST',
    url: '/api/pair/start',
    payload: { deviceName, deviceToken },
  });
}

describe('REST API', () => {
  it('serves a health check', async () => {
    const { app: target } = await makeApp();
    const response = await target.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
  });

  it('runs the full pairing flow without ever returning the device token', async () => {
    const { app: target, store } = await makeApp();

    const start = await startPairing(target);
    expect(start.statusCode).toBe(201);
    const started = start.json() as { pairingId: string; code: string; expiresAt: string };
    expect(started.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(start.body).not.toContain(TV_TOKEN);

    const pending = await target.inject({
      method: 'GET',
      url: `/api/pair/status/${started.pairingId}`,
      headers: { authorization: `Bearer ${TV_TOKEN}` },
    });
    expect(pending.statusCode).toBe(200);
    expect(pending.json()).toMatchObject({ status: 'pending', device: null });

    const wrongToken = await target.inject({
      method: 'GET',
      url: `/api/pair/status/${started.pairingId}`,
      headers: { authorization: `Bearer ${'e'.repeat(64)}` },
    });
    expect(wrongToken.statusCode).toBe(404);

    const unauthClaim = await target.inject({
      method: 'POST',
      url: '/api/pair/claim',
      payload: { code: started.code },
    });
    expect(unauthClaim.statusCode).toBe(401);

    const claim = await target.inject({
      method: 'POST',
      url: '/api/pair/claim',
      headers: authA,
      payload: { code: started.code.toLowerCase() },
    });
    expect(claim.statusCode).toBe(200);
    const claimed = claim.json() as { device: { id: string; name: string } };
    expect(claimed.device.name).toBe(DEVICE_NAME);
    expect(store.devices).toHaveLength(1);

    const status = await target.inject({
      method: 'GET',
      url: `/api/pair/status/${started.pairingId}`,
      headers: { authorization: `Bearer ${TV_TOKEN}` },
    });
    expect(status.json()).toEqual({
      status: 'claimed',
      expiresAt: started.expiresAt,
      device: claimed.device,
    });

    const secondClaim = await target.inject({
      method: 'POST',
      url: '/api/pair/claim',
      headers: authA,
      payload: { code: started.code },
    });
    expect(secondClaim.statusCode).toBe(404);
  });

  it('rejects invalid pairing payloads and expired codes', async () => {
    const { app: target, store } = await makeApp();

    const badStart = await startPairing(target, 'not-hex');
    expect(badStart.statusCode).toBe(400);
    expect(badStart.json()).toMatchObject({ error: 'INVALID_REQUEST' });

    const started = (await startPairing(target)).json() as { pairingId: string; code: string };
    store.pairings[0].expiresAt = new Date(Date.now() - 1000).toISOString();

    const expiredStatus = await target.inject({
      method: 'GET',
      url: `/api/pair/status/${started.pairingId}`,
      headers: { authorization: `Bearer ${TV_TOKEN}` },
    });
    expect(expiredStatus.json()).toMatchObject({ status: 'expired', device: null });

    const claim = await target.inject({
      method: 'POST',
      url: '/api/pair/claim',
      headers: authA,
      payload: { code: started.code },
    });
    expect(claim.statusCode).toBe(404);
    expect(claim.json()).toMatchObject({ error: 'INVALID_CODE' });
  });

  it('retries when a generated pairing code collides', async () => {
    const { app: target, store } = await makeApp();
    const first = (await startPairing(target)).json() as { code: string };
    const collision = store.pairings[0].code;
    const original = store.createPairing.bind(store);
    let attempts = 0;
    store.createPairing = async (input) => {
      attempts += 1;
      if (attempts === 1) {
        const error = new Error('duplicate') as Error & { code: string };
        error.code = '23505';
        throw error;
      }
      return original(input);
    };

    const second = await startPairing(target);
    expect(second.statusCode).toBe(201);
    expect(attempts).toBe(2);
    expect(first.code).toBe(collision);
  });

  it('lists and deletes only the caller’s devices', async () => {
    const { app: target, store } = await makeApp();
    const device = store.seedDevice(USER_A, 'Living Room TV', TV_TOKEN);
    store.seedDevice(USER_B, 'Other TV', 'f'.repeat(64));

    const unauth = await target.inject({ method: 'GET', url: '/api/devices' });
    expect(unauth.statusCode).toBe(401);

    const list = await target.inject({ method: 'GET', url: '/api/devices', headers: authA });
    expect(list.statusCode).toBe(200);
    const devices = (list.json() as { devices: Array<Record<string, unknown>> }).devices;
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ id: device.id, name: 'Living Room TV', online: false, state: null });

    const foreignDelete = await target.inject({
      method: 'DELETE',
      url: `/api/devices/${device.id}`,
      headers: { authorization: 'Bearer token-b' },
    });
    expect(foreignDelete.statusCode).toBe(404);

    const deleteOwn = await target.inject({
      method: 'DELETE',
      url: `/api/devices/${device.id}`,
      headers: authA,
    });
    expect(deleteOwn.statusCode).toBe(204);
    expect(store.devices.filter((d) => d.userId === USER_A)).toHaveLength(0);

    const deleteAgain = await target.inject({
      method: 'DELETE',
      url: `/api/devices/${device.id}`,
      headers: authA,
    });
    expect(deleteAgain.statusCode).toBe(404);
  });

  it('lists and deletes only the caller’s history', async () => {
    const { app: target, store } = await makeApp();
    const own = store.seedHistory(USER_A);
    store.seedHistory(USER_B, { url: 'https://example.com/other.mp4' });

    const list = await target.inject({ method: 'GET', url: '/api/history?limit=10', headers: authA });
    expect(list.statusCode).toBe(200);
    const items = (list.json() as { items: Array<Record<string, unknown>> }).items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: own.id, url: own.url, title: own.title });

    const foreignDelete = await target.inject({
      method: 'DELETE',
      url: `/api/history/${own.id}`,
      headers: { authorization: 'Bearer token-b' },
    });
    expect(foreignDelete.statusCode).toBe(404);

    const deleteOwn = await target.inject({
      method: 'DELETE',
      url: `/api/history/${own.id}`,
      headers: authA,
    });
    expect(deleteOwn.statusCode).toBe(204);
  });

  it('returns JSON errors for unknown routes', async () => {
    const { app: target } = await makeApp();
    const response = await target.inject({ method: 'GET', url: '/nope' });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: 'NOT_FOUND', message: 'Route not found' });
  });

  it('rate limits pairing claims per user', async () => {
    const { app: target } = await makeApp();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await target.inject({
        method: 'POST',
        url: '/api/pair/claim',
        headers: authA,
        payload: { code: 'ZZZZZZ' },
      });
      expect(response.statusCode).toBe(404);
    }
    const limited = await target.inject({
      method: 'POST',
      url: '/api/pair/claim',
      headers: authA,
      payload: { code: 'ZZZZZZ' },
    });
    expect(limited.statusCode).toBe(429);
  });
});
