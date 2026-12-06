import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { assertSessionAccess, requireApiKeyOrAdmin } from '../../plugins/auth.js';
import { sessionManager } from '../../services/baileys/sessionManager.js';
import { prisma } from '../../services/prisma.js';
import { enqueueOutboundMessage } from '../../services/queue/queues.js';
import { saveMediaBuffer } from '../../services/storage/localStorage.js';
import { normalizeToJid } from '../../utils/jid.js';

const sendTextSchema = z.object({
  sessionId: z.string().uuid(),
  to: z.string().min(5),
  text: z.string().min(1).max(65000),
  typingDelayMs: z.number().int().min(0).max(5000).optional(),
  scheduledAt: z.string().datetime().optional().nullable(),
});

const sendMediaSchema = z.object({
  sessionId: z.string().uuid(),
  to: z.string().min(5),
  mediaType: z.enum(['IMAGE', 'VIDEO', 'AUDIO']).default('IMAGE'),
  mediaUrl: z.string().url(),
  caption: z.string().max(4096).optional(),
  mimeType: z.string().optional(),
  typingDelayMs: z.number().int().min(0).max(5000).optional(),
  scheduledAt: z.string().datetime().optional().nullable(),
});

const sendDocumentSchema = z.object({
  sessionId: z.string().uuid(),
  to: z.string().min(5),
  mediaUrl: z.string().url(),
  fileName: z.string().min(1).max(200),
  mimeType: z.string().default('application/pdf'),
  caption: z.string().max(4096).optional(),
  typingDelayMs: z.number().int().min(0).max(5000).optional(),
  scheduledAt: z.string().datetime().optional().nullable(),
});

const checkNumberSchema = z.object({
  sessionId: z.string().uuid(),
  phone: z.string().min(7),
});

function computeScheduleDelay(scheduledAt?: string | null): { date: Date | null; delayMs: number } {
  if (!scheduledAt) return { date: null, delayMs: 0 };
  const target = new Date(scheduledAt);
  const diff = target.getTime() - Date.now();
  return { date: target, delayMs: Math.max(0, diff) };
}

export async function messageRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/api/v1/messages/upload',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Messages'], summary: 'Upload media/dokumen lokal sebelum dikirim' },
    },
    async (request, reply) => {
      const file = await request.file();
      if (!file) {
        return reply.code(400).send({ error: 'ValidationError', message: 'File multipart dibutuhkan' });
      }
      const buffer = await file.toBuffer();
      try {
        const stored = await saveMediaBuffer(buffer, file.filename, file.mimetype);
        return reply.code(201).send({ data: stored });
      } catch (err) {
        return reply.code(400).send({
          error: 'UploadError',
          message: err instanceof Error ? err.message : 'Upload gagal',
        });
      }
    }
  );

  app.post(
    '/api/v1/messages/send-text',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Messages'], summary: 'Kirim pesan teks (personal / grup) via antrian anti-ban' },
    },
    async (request, reply) => {
      const parsed = sendTextSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'ValidationError', details: parsed.error.flatten() });
      }

      if (!assertSessionAccess(request, reply, parsed.data.sessionId)) return;

      let remoteJid: string;
      try {
        remoteJid = normalizeToJid(parsed.data.to);
      } catch (err) {
        return reply.code(400).send({
          error: 'InvalidRecipient',
          message: err instanceof Error ? err.message : 'Nomor tidak valid',
        });
      }

      const schedule = computeScheduleDelay(parsed.data.scheduledAt);
      const message = await prisma.message.create({
        data: {
          sessionId: parsed.data.sessionId,
          direction: 'OUTBOUND',
          remoteJid,
          type: 'TEXT',
          content: parsed.data.text,
          status: 'QUEUED',
          scheduledAt: schedule.date,
        },
      });

      const jobId = await enqueueOutboundMessage(
        {
          messageId: message.id,
          sessionId: parsed.data.sessionId,
          to: remoteJid,
          type: 'TEXT',
          text: parsed.data.text,
          typingDelayMs: parsed.data.typingDelayMs,
        },
        schedule.delayMs
      );

      return reply.code(202).send({ data: message, jobId });
    }
  );

  app.post(
    '/api/v1/messages/send-media',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Messages'], summary: 'Kirim gambar, video, atau audio via URL media' },
    },
    async (request, reply) => {
      const parsed = sendMediaSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'ValidationError', details: parsed.error.flatten() });
      }

      if (!assertSessionAccess(request, reply, parsed.data.sessionId)) return;

      let remoteJid: string;
      try {
        remoteJid = normalizeToJid(parsed.data.to);
      } catch (err) {
        return reply.code(400).send({
          error: 'InvalidRecipient',
          message: err instanceof Error ? err.message : 'Nomor tidak valid',
        });
      }

      const schedule = computeScheduleDelay(parsed.data.scheduledAt);
      const message = await prisma.message.create({
        data: {
          sessionId: parsed.data.sessionId,
          direction: 'OUTBOUND',
          remoteJid,
          type: parsed.data.mediaType,
          content: parsed.data.caption ?? null,
          mediaUrl: parsed.data.mediaUrl,
          mimeType: parsed.data.mimeType ?? null,
          status: 'QUEUED',
          scheduledAt: schedule.date,
        },
      });

      const jobId = await enqueueOutboundMessage(
        {
          messageId: message.id,
          sessionId: parsed.data.sessionId,
          to: remoteJid,
          type: parsed.data.mediaType,
          text: parsed.data.caption,
          mediaUrl: parsed.data.mediaUrl,
          mimeType: parsed.data.mimeType,
          typingDelayMs: parsed.data.typingDelayMs,
        },
        schedule.delayMs
      );

      return reply.code(202).send({ data: message, jobId });
    }
  );

  app.post(
    '/api/v1/messages/send-document',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Messages'], summary: 'Kirim dokumen (PDF, XLSX, DOCX, dll.)' },
    },
    async (request, reply) => {
      const parsed = sendDocumentSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'ValidationError', details: parsed.error.flatten() });
      }

      if (!assertSessionAccess(request, reply, parsed.data.sessionId)) return;

      let remoteJid: string;
      try {
        remoteJid = normalizeToJid(parsed.data.to);
      } catch (err) {
        return reply.code(400).send({
          error: 'InvalidRecipient',
          message: err instanceof Error ? err.message : 'Nomor tidak valid',
        });
      }

      const schedule = computeScheduleDelay(parsed.data.scheduledAt);
      const message = await prisma.message.create({
        data: {
          sessionId: parsed.data.sessionId,
          direction: 'OUTBOUND',
          remoteJid,
          type: 'DOCUMENT',
          content: parsed.data.caption ?? null,
          mediaUrl: parsed.data.mediaUrl,
          fileName: parsed.data.fileName,
          mimeType: parsed.data.mimeType,
          status: 'QUEUED',
          scheduledAt: schedule.date,
        },
      });

      const jobId = await enqueueOutboundMessage(
        {
          messageId: message.id,
          sessionId: parsed.data.sessionId,
          to: remoteJid,
          type: 'DOCUMENT',
          text: parsed.data.caption,
          mediaUrl: parsed.data.mediaUrl,
          fileName: parsed.data.fileName,
          mimeType: parsed.data.mimeType,
          typingDelayMs: parsed.data.typingDelayMs,
        },
        schedule.delayMs
      );

      return reply.code(202).send({ data: message, jobId });
    }
  );

  app.post(
    '/api/v1/messages/check-number',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Messages'], summary: 'Cek apakah nomor HP terdaftar di WhatsApp' },
    },
    async (request, reply) => {
      const parsed = checkNumberSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'ValidationError', details: parsed.error.flatten() });
      }

      if (!assertSessionAccess(request, reply, parsed.data.sessionId)) return;

      try {
        const result = await sessionManager.checkNumber(parsed.data.sessionId, parsed.data.phone);
        return { data: result };
      } catch (err) {
        return reply.code(400).send({
          error: 'CheckNumberError',
          message: err instanceof Error ? err.message : 'Gagal memeriksa nomor',
        });
      }
    }
  );

  app.get<{
    Querystring: {
      sessionId?: string;
      direction?: 'INBOUND' | 'OUTBOUND';
      status?: string;
      search?: string;
      limit?: string;
      page?: string;
    };
  }>(
    '/api/v1/messages',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Messages'], summary: 'Riwayat log pesan masuk & keluar' },
    },
    async (request) => {
      const scopedId = request.authContext?.scopedSessionId;
      const limit = Math.min(100, Math.max(1, Number(request.query.limit ?? 30)));
      const page = Math.max(1, Number(request.query.page ?? 1));
      const skip = (page - 1) * limit;

      const where = {
        ...(scopedId
          ? { sessionId: scopedId }
          : request.query.sessionId
            ? { sessionId: request.query.sessionId }
            : {}),
        ...(request.query.direction ? { direction: request.query.direction } : {}),
        ...(request.query.status ? { status: request.query.status as never } : {}),
        ...(request.query.search
          ? {
              OR: [
                { remoteJid: { contains: request.query.search, mode: 'insensitive' as const } },
                { content: { contains: request.query.search, mode: 'insensitive' as const } },
                { pushName: { contains: request.query.search, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      };

      const [items, total] = await Promise.all([
        prisma.message.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          take: limit,
          skip,
          include: { session: { select: { id: true, name: true, phoneNumber: true } } },
        }),
        prisma.message.count({ where }),
      ]);

      return {
        data: items,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      };
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/messages/:id',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Messages'], summary: 'Detail status satu pesan' },
    },
    async (request, reply) => {
      const msg = await prisma.message.findUnique({ where: { id: request.params.id } });
      if (!msg) return reply.code(404).send({ error: 'NotFound' });
      if (!assertSessionAccess(request, reply, msg.sessionId)) return;
      return { data: msg };
    }
  );
}
