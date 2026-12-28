import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import websocket from '@fastify/websocket';
import { WebSocket } from 'ws';
import { z } from 'zod';
import {
  deviceTokenSchema,
  pairCodeSchema,
  uuidSchema,
  type DeviceSummary,
  type HistoryItem,
} from '@cinelink/protocol';
import { hashToken } from './supabase-store';
import { generatePairCode, PAIR_SESSION_TTL_MS } from './pairing';
import { SlidingWindowLimiter } from './rate-limit';
import type { Store } from './store';
import { adaptWebSocket, RealtimeHub } from './ws';

export interface BuildServerOptions {
  store: Store;
  verifyUserToken: (token: string) => Promise<string | null>;
  logger?: boolean;
}

const pairStartSchema = z.strictObject({
  deviceName: z.string().trim().min(1).max(60),
  deviceToken: deviceTokenSchema,
});

const claimSchema = z.strictObject({
  code: pairCodeSchema,
});

const pairParamsSchema = z.object({
  pairingId: uuidSchema,
});

const deviceParamsSchema = z.object({
  id: uuidSchema,
});

const historyParamsSchema = z.object({
  id: uuidSchema,
});

export function extractBearer(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === '23505'
  );
}

function invalidRequest(reply: FastifyReply, error: z.ZodError): FastifyReply {
  return reply.code(400).send({
    error: 'INVALID_REQUEST',
    message: error.issues[0]?.message ?? 'Invalid request',
  });
}

export async function buildServer(options: BuildServerOptions): Promise<FastifyInstance> {
  const { store, verifyUserToken } = options;
  const app = Fastify({ logger: options.logger ?? true });

  await app.register(websocket, {
    options: { maxPayload: 32 * 1024 },
  });

  const hub = new RealtimeHub({ store, verifyUserToken, logger: app.log });
  const pairStartLimiter = new SlidingWindowLimiter(30, 60_000);
  const claimLimiter = new SlidingWindowLimiter(10, 60_000);

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error }, 'Unhandled request error');
    return reply.code(500).send({
      error: 'INTERNAL_ERROR',
      message: 'Unexpected server error',
    });
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ error: 'NOT_FOUND', message: 'Route not found' }),
  );

  async function requireUser(request: FastifyRequest, reply: FastifyReply): Promise<string | null> {
    const token = extractBearer(request.headers.authorization);
    if (!token) {
      reply.code(401).send({ error: 'UNAUTHORIZED', message: 'Missing bearer token' });
      return null;
    }
    try {
      const userId = await verifyUserToken(token);
      if (!userId) {
        reply.code(401).send({ error: 'UNAUTHORIZED', message: 'Invalid or expired session' });
        return null;
      }
      return userId;
    } catch (error) {
      request.log.error({ err: error }, 'Token verification failed');
      reply.code(503).send({ error: 'AUTH_UNAVAILABLE', message: 'Could not verify session' });
      return null;
    }
  }

  app.get('/health', async () => ({ ok: true }));

  app.post('/api/pair/start', async (request, reply) => {
    if (!pairStartLimiter.allow(request.ip)) {
      return reply.code(429).send({
        error: 'RATE_LIMITED',
        message: 'Too many pairing attempts. Try again shortly.',
      });
    }
    const parsed = pairStartSchema.safeParse(request.body);
    if (!parsed.success) return invalidRequest(reply, parsed.error);

    const deviceTokenHash = hashToken(parsed.data.deviceToken);
    const expiresAt = new Date(Date.now() + PAIR_SESSION_TTL_MS).toISOString();

    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        const session = await store.createPairing({
          code: generatePairCode(),
          deviceName: parsed.data.deviceName,
          deviceTokenHash,
          expiresAt,
        });
        return reply.code(201).send({
          pairingId: session.id,
          code: session.code,
          expiresAt: session.expiresAt,
        });
      } catch (error) {
        if (!isUniqueViolation(error) || attempt === 4) throw error;
      }
    }
    throw new Error('Could not generate a unique pairing code');
  });

  app.get('/api/pair/status/:pairingId', async (request, reply) => {
    const params = pairParamsSchema.safeParse(request.params);
    if (!params.success) return invalidRequest(reply, params.error);

    const token = extractBearer(request.headers.authorization);
    if (!token || !deviceTokenSchema.safeParse(token).success) {
      return reply.code(401).send({ error: 'UNAUTHORIZED', message: 'Invalid device token' });
    }

    const status = await store.getPairingForTv(params.data.pairingId, hashToken(token));
    if (!status) {
      return reply.code(404).send({ error: 'PAIRING_NOT_FOUND', message: 'Pairing session not found' });
    }
    return reply.send(status);
  });

  app.post('/api/pair/claim', async (request, reply) => {
    const userId = await requireUser(request, reply);
    if (!userId) return;
    if (!claimLimiter.allow(userId)) {
      return reply.code(429).send({
        error: 'RATE_LIMITED',
        message: 'Too many pairing attempts. Try again shortly.',
      });
    }
    const parsed = claimSchema.safeParse(request.body);
    if (!parsed.success) return invalidRequest(reply, parsed.error);

    const device = await store.claimPairing(parsed.data.code, userId);
    if (!device) {
      return reply.code(404).send({
        error: 'INVALID_CODE',
        message: 'That code is invalid or has expired.',
      });
    }
    return reply.send({ device });
  });

  app.get('/api/devices', async (request, reply) => {
    const userId = await requireUser(request, reply);
    if (!userId) return;

    const records = await store.listDevices(userId);
    const devices: DeviceSummary[] = records.map((record) => ({
      id: record.id,
      name: record.name,
      online: hub.isOnline(record.id),
      state: record.playbackState,
      lastSeenAt: record.lastSeenAt,
    }));
    return reply.send({ devices });
  });

  app.delete('/api/devices/:id', async (request, reply) => {
    const userId = await requireUser(request, reply);
    if (!userId) return;
    const params = deviceParamsSchema.safeParse(request.params);
    if (!params.success) return invalidRequest(reply, params.error);

    const deleted = await store.deleteDevice(userId, params.data.id);
    if (!deleted) {
      return reply.code(404).send({ error: 'DEVICE_NOT_FOUND', message: 'Device not found' });
    }
    hub.disconnectDevice(userId, params.data.id);
    return reply.code(204).send();
  });

  app.get('/api/history', async (request, reply) => {
    const userId = await requireUser(request, reply);
    if (!userId) return;

    const query = request.query as { limit?: unknown } | undefined;
    const parsedLimit = z.coerce.number().int().min(1).max(100).safeParse(query?.limit ?? 50);
    const limit = parsedLimit.success ? parsedLimit.data : 50;

    const records = await store.listHistory(userId, limit);
    const items: HistoryItem[] = records.map((record) => ({
      id: record.id,
      url: record.url,
      title: record.title,
      positionMs: record.positionMs,
      durationMs: record.durationMs,
      deviceId: record.deviceId,
      lastPlayedAt: record.lastPlayedAt,
    }));
    return reply.send({ items });
  });

  app.delete('/api/history/:id', async (request, reply) => {
    const userId = await requireUser(request, reply);
    if (!userId) return;
    const params = historyParamsSchema.safeParse(request.params);
    if (!params.success) return invalidRequest(reply, params.error);

    const deleted = await store.deleteHistory(userId, params.data.id);
    if (!deleted) {
      return reply.code(404).send({ error: 'HISTORY_NOT_FOUND', message: 'History item not found' });
    }
    return reply.code(204).send();
  });

  const rawSockets = new Set<WebSocket>();
  app.get('/ws', { websocket: true }, (socket) => {
    rawSockets.add(socket);
    socket.on('close', () => rawSockets.delete(socket));
    hub.handleConnection(adaptWebSocket(socket));
  });

  // Ping frames keep idle connections alive through proxies.
  const heartbeat = setInterval(() => {
    for (const socket of rawSockets) {
      if (socket.readyState === WebSocket.OPEN) {
        try {
          socket.ping();
        } catch {
          // Socket is closing.
        }
      }
    }
  }, 25_000);
  heartbeat.unref?.();

  app.addHook('onClose', async () => {
    clearInterval(heartbeat);
    hub.dispose();
  });

  return app;
}
