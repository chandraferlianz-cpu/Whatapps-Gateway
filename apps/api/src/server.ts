import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify from 'fastify';
import { Server as SocketIOServer } from 'socket.io';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { apiKeyRoutes } from './modules/apikeys/routes.js';
import { authRoutes, seedDefaultAdmin } from './modules/auth/routes.js';
import { autoReplyRoutes } from './modules/autoreply/routes.js';
import { broadcastRoutes } from './modules/broadcasts/routes.js';
import { messageRoutes } from './modules/messages/routes.js';
import { sessionRoutes } from './modules/sessions/routes.js';
import { statsRoutes } from './modules/stats/routes.js';
import { webhookRoutes } from './modules/webhooks/routes.js';
import { sessionManager } from './services/baileys/sessionManager.js';
import { prisma } from './services/prisma.js';
import { startWorkers } from './services/queue/workers.js';
import { realtimeBus } from './services/realtime.js';
import { redis } from './services/redis.js';
import { ensureMediaDir } from './services/storage/localStorage.js';

export async function buildApp() {
  await ensureMediaDir();

  const app = Fastify({
    loggerInstance: logger,
    trustProxy: true,
  });

  await app.register(cors, {
    origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(',').map((o) => o.trim()),
    credentials: true,
  });

  await app.register(jwt, {
    secret: env.JWT_SECRET,
  });

  await app.register(multipart, {
    limits: {
      fileSize: env.MAX_MEDIA_SIZE_BYTES,
      files: 1,
    },
  });

  await app.register(rateLimit, {
    max: 300,
    timeWindow: '1 minute',
  });

  await app.register(fastifyStatic, {
    root: env.MEDIA_DIR_ABS,
    prefix: '/media/',
    decorateReply: false,
  });

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'WhatsApp Gateway API',
        description:
          'Self-hosted Multi-Device WhatsApp Gateway (Baileys + Fastify + BullMQ + AI Auto-Reply)',
        version: '1.0.0',
      },
      components: {
        securitySchemes: {
          apiKey: {
            type: 'apiKey',
            name: 'X-API-Key',
            in: 'header',
          },
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
          },
        },
      },
    },
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs',
  });

  app.get('/health', async () => {
    const dbOk = await prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false);
    const redisOk = await redis.ping().then((r) => r === 'PONG').catch(() => false);
    return {
      status: dbOk && redisOk ? 'ok' : 'degraded',
      database: dbOk ? 'up' : 'down',
      redis: redisOk ? 'up' : 'down',
      uptimeSeconds: Math.floor(process.uptime()),
    };
  });

  await app.register(authRoutes);
  await app.register(sessionRoutes);
  await app.register(messageRoutes);
  await app.register(broadcastRoutes);
  await app.register(autoReplyRoutes);
  await app.register(apiKeyRoutes);
  await app.register(webhookRoutes);
  await app.register(statsRoutes);

  return app;
}

async function main() {
  const app = await buildApp();

  await seedDefaultAdmin();

  const { messageWorker, webhookWorker } = startWorkers();

  await app.listen({ port: env.PORT, host: env.HOST });

  const io = new SocketIOServer(app.server, {
    cors: {
      origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(',').map((o) => o.trim()),
      credentials: true,
    },
  });

  io.use((socket, next) => {
    const token =
      (socket.handshake.auth?.token as string | undefined) ||
      socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!token) {
      return next(new Error('Unauthorized'));
    }
    try {
      app.jwt.verify(token);
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  realtimeBus.attach(io);

  // Auto-reconnect previously active WhatsApp sessions
  await sessionManager.restoreActiveSessions();

  logger.info(
    `WhatsApp Gateway API running at http://${env.HOST}:${env.PORT} (Swagger: /docs)`
  );

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Gracefully shutting down WhatsApp Gateway...');
    await sessionManager.shutdownAll();
    await Promise.allSettled([messageWorker.close(), webhookWorker.close(), app.close()]);
    await prisma.$disconnect();
    redis.disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error({ err }, 'Fatal startup error');
  process.exit(1);
});
