import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { assertSessionAccess, requireApiKeyOrAdmin } from '../../plugins/auth.js';
import { prisma } from '../../services/prisma.js';
import { enqueueOutboundMessage } from '../../services/queue/queues.js';
import { normalizeToJid, renderTemplate } from '../../utils/jid.js';

const createBroadcastSchema = z.object({
  sessionId: z.string().uuid(),
  name: z.string().min(2).max(120),
  template: z.string().min(1).max(65000),
  mediaUrl: z.string().url().optional().nullable().or(z.literal('')),
  scheduledAt: z.string().datetime().optional().nullable(),
  recipients: z
    .array(
      z.object({
        phoneNumber: z.string().min(7),
        variables: z.record(z.unknown()).optional().default({}),
      })
    )
    .min(1)
    .max(2000),
});

export async function broadcastRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { sessionId?: string } }>(
    '/api/v1/broadcasts',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Broadcasts'], summary: 'Daftar semua kampanye broadcast' },
    },
    async (request) => {
      const scopedId = request.authContext?.scopedSessionId;
      const broadcasts = await prisma.broadcast.findMany({
        where: scopedId
          ? { sessionId: scopedId }
          : request.query.sessionId
            ? { sessionId: request.query.sessionId }
            : undefined,
        orderBy: { createdAt: 'desc' },
        include: { session: { select: { id: true, name: true, phoneNumber: true } } },
      });
      return { data: broadcasts };
    }
  );

  app.post(
    '/api/v1/broadcasts',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Broadcasts'], summary: 'Buat dan jadwalkan kampanye broadcast massal' },
    },
    async (request, reply) => {
      const parsed = createBroadcastSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'ValidationError', details: parsed.error.flatten() });
      }

      if (!assertSessionAccess(request, reply, parsed.data.sessionId)) return;

      const scheduledDate = parsed.data.scheduledAt ? new Date(parsed.data.scheduledAt) : null;
      const baseDelayMs = scheduledDate ? Math.max(0, scheduledDate.getTime() - Date.now()) : 0;

      const broadcast = await prisma.broadcast.create({
        data: {
          sessionId: parsed.data.sessionId,
          name: parsed.data.name,
          template: parsed.data.template,
          mediaUrl: parsed.data.mediaUrl || null,
          status: baseDelayMs > 0 ? 'SCHEDULED' : 'RUNNING',
          totalCount: parsed.data.recipients.length,
          scheduledAt: scheduledDate,
          recipients: {
            create: parsed.data.recipients.map((r) => ({
              phoneNumber: r.phoneNumber,
              variables: r.variables as never,
              status: 'PENDING',
            })),
          },
        },
        include: { recipients: true },
      });

      // Enqueue each recipient with staggered initial offset (worker enforces true anti-ban jitter & mutex)
      for (let i = 0; i < broadcast.recipients.length; i++) {
        const rec = broadcast.recipients[i];
        let jid: string;
        try {
          jid = normalizeToJid(rec.phoneNumber);
        } catch {
          await prisma.$transaction([
            prisma.broadcastRecipient.update({
              where: { id: rec.id },
              data: { status: 'FAILED', errorMessage: 'Invalid phone number' },
            }),
            prisma.broadcast.update({
              where: { id: broadcast.id },
              data: { failedCount: { increment: 1 } },
            }),
          ]);
          continue;
        }

        const renderedText = renderTemplate(
          broadcast.template,
          (rec.variables as Record<string, unknown>) ?? {}
        );

        const message = await prisma.message.create({
          data: {
            sessionId: broadcast.sessionId,
            direction: 'OUTBOUND',
            remoteJid: jid,
            type: broadcast.mediaUrl ? 'IMAGE' : 'TEXT',
            content: renderedText,
            mediaUrl: broadcast.mediaUrl,
            status: 'QUEUED',
            scheduledAt: scheduledDate,
          },
        });

        await enqueueOutboundMessage(
          {
            messageId: message.id,
            sessionId: broadcast.sessionId,
            to: jid,
            type: broadcast.mediaUrl ? 'IMAGE' : 'TEXT',
            text: renderedText,
            mediaUrl: broadcast.mediaUrl ?? undefined,
            broadcastId: broadcast.id,
            broadcastRecipientId: rec.id,
          },
          baseDelayMs + i * 500
        );
      }

      return reply.code(201).send({ data: broadcast });
    }
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/broadcasts/:id',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Broadcasts'], summary: 'Detail progres broadcast beserta status penerima' },
    },
    async (request, reply) => {
      const broadcast = await prisma.broadcast.findUnique({
        where: { id: request.params.id },
        include: {
          session: { select: { id: true, name: true } },
          recipients: { take: 200 },
        },
      });
      if (!broadcast) return reply.code(404).send({ error: 'NotFound' });
      if (!assertSessionAccess(request, reply, broadcast.sessionId)) return;
      return { data: broadcast };
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/broadcasts/:id/pause',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Broadcasts'], summary: 'Jeda kampanye broadcast sementara' },
    },
    async (request, reply) => {
      const broadcast = await prisma.broadcast.findUnique({ where: { id: request.params.id } });
      if (!broadcast) return reply.code(404).send({ error: 'NotFound' });
      if (!assertSessionAccess(request, reply, broadcast.sessionId)) return;

      const updated = await prisma.broadcast.update({
        where: { id: broadcast.id },
        data: { status: 'PAUSED' },
      });
      return { data: updated };
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/broadcasts/:id/resume',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Broadcasts'], summary: 'Lanjutkan kampanye broadcast yang dijeda' },
    },
    async (request, reply) => {
      const broadcast = await prisma.broadcast.findUnique({
        where: { id: request.params.id },
        include: { recipients: { where: { status: 'PENDING' } } },
      });
      if (!broadcast) return reply.code(404).send({ error: 'NotFound' });
      if (!assertSessionAccess(request, reply, broadcast.sessionId)) return;

      const updated = await prisma.broadcast.update({
        where: { id: broadcast.id },
        data: { status: 'RUNNING' },
      });

      // Re-enqueue remaining pending recipients
      for (let i = 0; i < broadcast.recipients.length; i++) {
        const rec = broadcast.recipients[i];
        const jid = normalizeToJid(rec.phoneNumber);
        const renderedText = renderTemplate(
          broadcast.template,
          (rec.variables as Record<string, unknown>) ?? {}
        );
        const message = await prisma.message.create({
          data: {
            sessionId: broadcast.sessionId,
            direction: 'OUTBOUND',
            remoteJid: jid,
            type: broadcast.mediaUrl ? 'IMAGE' : 'TEXT',
            content: renderedText,
            mediaUrl: broadcast.mediaUrl,
            status: 'QUEUED',
          },
        });

        await enqueueOutboundMessage(
          {
            messageId: message.id,
            sessionId: broadcast.sessionId,
            to: jid,
            type: broadcast.mediaUrl ? 'IMAGE' : 'TEXT',
            text: renderedText,
            mediaUrl: broadcast.mediaUrl ?? undefined,
            broadcastId: broadcast.id,
            broadcastRecipientId: rec.id,
          },
          i * 500
        );
      }

      return { data: updated };
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/broadcasts/:id/cancel',
    {
      preHandler: [requireApiKeyOrAdmin],
      schema: { tags: ['Broadcasts'], summary: 'Batalkan kampanye broadcast' },
    },
    async (request, reply) => {
      const broadcast = await prisma.broadcast.findUnique({ where: { id: request.params.id } });
      if (!broadcast) return reply.code(404).send({ error: 'NotFound' });
      if (!assertSessionAccess(request, reply, broadcast.sessionId)) return;

      const updated = await prisma.broadcast.update({
        where: { id: broadcast.id },
        data: { status: 'CANCELED' },
      });
      return { data: updated };
    }
  );
}
