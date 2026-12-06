import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { assertSessionAccess, requireAdmin, requireApiKeyOrAdmin } from '../../plugins/auth.js';
import { sessionManager } from '../../services/baileys/sessionManager.js';
import { prisma } from '../../services/prisma.js';
import {
  aiConfigSchema,
  parseAiConfig,
  parseRateLimitConfig,
  rateLimitConfigSchema,
} from '../../types/session.js';
import { encryptText, generateWebhookSecret } from '../../utils/crypto.js';

const createSessionSchema = z.object({
  name: z.string().min(2).max(80),
  webhookUrl: z.string().url().optional().or(z.literal('')),
  webhookSecret: z.string().optional(),
  rateLimitConfig: rateLimitConfigSchema.partial().optional(),
});

const updateSessionSchema = z.object({
  name: z.string().min(2).max(80).optional(),
  webhookUrl: z.string().url().optional().nullable().or(z.literal('')),
  webhookSecret: z.string().optional().nullable(),
  rateLimitConfig: rateLimitConfigSchema.partial().optional(),
});

const updateAiConfigSchema = aiConfigSchema
  .omit({ apiKeyEncrypted: true })
  .partial()
  .extend({
    apiKey: z.string().optional(),
    clearApiKey: z.boolean().optional(),
  });

const pairingSchema = z.object({
  phoneNumber: z.string().min(8),
});

function sanitizeSession(session: {
  id: string;
  name: string;
  phoneNumber: string | null;
  status: string;
  webhookUrl: string | null;
  webhookSecret: string | null;
  rateLimitConfig: unknown;
  aiConfig: unknown;
  lastConnectedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  const ai = parseAiConfig(session.aiConfig);
  return {
    id: session.id,
    name: session.name,
    phoneNumber: session.phoneNumber,
    status: session.status,
    isOnline: sessionManager.isOnline(session.id),
    webhookUrl: session.webhookUrl,
    webhookSecret: session.webhookSecret,
    rateLimitConfig: parseRateLimitConfig(session.rateLimitConfig),
    aiConfig: {
      enabled: ai.enabled,
      provider: ai.provider,
      model: ai.model,
      baseUrl: ai.baseUrl ?? '',
      systemPrompt: ai.systemPrompt,
      handoffMinutes: ai.handoffMinutes,
      temperature: ai.temperature,
      maxHistoryMessages: ai.maxHistoryMessages,
      hasApiKey: Boolean(ai.apiKeyEncrypted),
    },
    lastConnectedAt: session.lastConnectedAt,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
  };
}

export async function sessionRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/v1/sessions',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Sessions'], summary: 'Daftar semua sesi/nomor WhatsApp' },
    },
    async (request) => {
      const scopedId = request.authContext?.scopedSessionId;
      const sessions = await prisma.session.findMany({
        where: scopedId ? { id: scopedId } : undefined,
        orderBy: { createdAt: 'desc' },
      });
      return { data: sessions.map(sanitizeSession) };
    }
  );

  app.post(
    '/api/v1/sessions',
    {
      preHandler: [requireAdmin],
      schema: { tags: ['Sessions'], summary: 'Buat sesi/device WhatsApp baru' },
    },
    async (request, reply) => {
      const parsed = createSessionSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'ValidationError', details: parsed.error.flatten() });
      }

      const rateCfg = parseRateLimitConfig(parsed.data.rateLimitConfig);
      const session = await prisma.session.create({
        data: {
          name: parsed.data.name,
          webhookUrl: parsed.data.webhookUrl || null,
          webhookSecret: parsed.data.webhookSecret || generateWebhookSecret(),
          rateLimitConfig: rateCfg as never,
        },
      });

      return reply.code(201).send({ data: sanitizeSession(session) });
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/sessions/:id',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Sessions'], summary: 'Detail sesi WhatsApp' },
    },
    async (request, reply) => {
      if (!assertSessionAccess(request, reply, request.params.id)) return;
      const session = await prisma.session.findUnique({ where: { id: request.params.id } });
      if (!session) return reply.code(404).send({ error: 'NotFound', message: 'Session not found' });
      return { data: sanitizeSession(session) };
    }
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/sessions/:id',
    {
      preHandler: [requireAdmin],
      schema: { tags: ['Sessions'], summary: 'Update konfigurasi webhook & anti-ban sesi' },
    },
    async (request, reply) => {
      const parsed = updateSessionSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'ValidationError', details: parsed.error.flatten() });
      }

      const existing = await prisma.session.findUnique({ where: { id: request.params.id } });
      if (!existing) return reply.code(404).send({ error: 'NotFound', message: 'Session not found' });

      const currentRate = parseRateLimitConfig(existing.rateLimitConfig);
      const nextRate = parsed.data.rateLimitConfig
        ? parseRateLimitConfig({ ...currentRate, ...parsed.data.rateLimitConfig })
        : currentRate;

      const updated = await prisma.session.update({
        where: { id: existing.id },
        data: {
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.webhookUrl !== undefined
            ? { webhookUrl: parsed.data.webhookUrl || null }
            : {}),
          ...(parsed.data.webhookSecret !== undefined
            ? { webhookSecret: parsed.data.webhookSecret || null }
            : {}),
          rateLimitConfig: nextRate as never,
        },
      });

      return { data: sanitizeSession(updated) };
    }
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/sessions/:id/ai-config',
    {
      preHandler: [requireAdmin],
      schema: { tags: ['Sessions'], summary: 'Update konfigurasi AI Chatbot & Human Handoff' },
    },
    async (request, reply) => {
      const parsed = updateAiConfigSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'ValidationError', details: parsed.error.flatten() });
      }

      const existing = await prisma.session.findUnique({ where: { id: request.params.id } });
      if (!existing) return reply.code(404).send({ error: 'NotFound', message: 'Session not found' });

      const currentAi = parseAiConfig(existing.aiConfig);
      const { apiKey, clearApiKey, ...rest } = parsed.data;

      let apiKeyEncrypted = currentAi.apiKeyEncrypted;
      if (clearApiKey) {
        apiKeyEncrypted = undefined;
      } else if (apiKey && apiKey.trim()) {
        apiKeyEncrypted = encryptText(apiKey.trim());
      }

      const nextAi = parseAiConfig({
        ...currentAi,
        ...rest,
        apiKeyEncrypted,
      });

      const updated = await prisma.session.update({
        where: { id: existing.id },
        data: { aiConfig: nextAi as never },
      });

      return { data: sanitizeSession(updated) };
    }
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/sessions/:id',
    {
      preHandler: [requireAdmin],
      schema: { tags: ['Sessions'], summary: 'Hapus sesi WhatsApp permanen' },
    },
    async (request, reply) => {
      const existing = await prisma.session.findUnique({ where: { id: request.params.id } });
      if (!existing) return reply.code(404).send({ error: 'NotFound', message: 'Session not found' });

      await sessionManager.logoutSession(existing.id).catch(() => undefined);
      await prisma.session.delete({ where: { id: existing.id } });
      return { success: true };
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/sessions/:id/start',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Sessions'], summary: 'Mulai koneksi Baileys (memicu QR / reconnect)' },
    },
    async (request, reply) => {
      if (!assertSessionAccess(request, reply, request.params.id)) return;
      try {
        await sessionManager.startSession(request.params.id);
        return { success: true, message: 'Session connecting...' };
      } catch (err) {
        return reply.code(400).send({
          error: 'SessionStartError',
          message: err instanceof Error ? err.message : 'Failed to start session',
        });
      }
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/sessions/:id/qr',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Sessions'], summary: 'Ambil QR code terbaru untuk scan WhatsApp' },
    },
    async (request, reply) => {
      if (!assertSessionAccess(request, reply, request.params.id)) return;
      const qr = sessionManager.getQr(request.params.id);
      return { data: qr };
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/sessions/:id/pairing-code',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Sessions'], summary: 'Minta 8-digit pairing code tanpa scan QR' },
    },
    async (request, reply) => {
      if (!assertSessionAccess(request, reply, request.params.id)) return;
      const parsed = pairingSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'ValidationError', details: parsed.error.flatten() });
      }

      try {
        const code = await sessionManager.requestPairingCode(
          request.params.id,
          parsed.data.phoneNumber
        );
        return { data: { pairingCode: code } };
      } catch (err) {
        return reply.code(400).send({
          error: 'PairingError',
          message: err instanceof Error ? err.message : 'Failed to generate pairing code',
        });
      }
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/sessions/:id/stop',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Sessions'], summary: 'Putus koneksi sementara (credentials tetap tersimpan)' },
    },
    async (request, reply) => {
      if (!assertSessionAccess(request, reply, request.params.id)) return;
      await sessionManager.stopSession(request.params.id);
      return { success: true };
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/sessions/:id/logout',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Sessions'], summary: 'Logout permanen dan hapus credentials WhatsApp' },
    },
    async (request, reply) => {
      if (!assertSessionAccess(request, reply, request.params.id)) return;
      await sessionManager.logoutSession(request.params.id);
      return { success: true };
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/sessions/:id/groups',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Sessions'], summary: 'Daftar grup WhatsApp yang diikuti oleh nomor' },
    },
    async (request, reply) => {
      if (!assertSessionAccess(request, reply, request.params.id)) return;
      try {
        const groups = await sessionManager.listGroups(request.params.id);
        return { data: groups };
      } catch (err) {
        return reply.code(400).send({
          error: 'GroupListError',
          message: err instanceof Error ? err.message : 'Failed to list groups',
        });
      }
    }
  );
}
