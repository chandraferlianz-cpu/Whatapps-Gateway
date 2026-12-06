import type { FastifyInstance } from 'fastify';
import { requireAdmin } from '../../plugins/auth.js';
import { prisma } from '../../services/prisma.js';
import { enqueueWebhookEvent } from '../../services/queue/queues.js';

export async function webhookRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { sessionId?: string; limit?: string } }>(
    '/api/v1/webhooks/logs',
    {
      preHandler: [requireAdmin],
      schema: { tags: ['Webhooks'], summary: 'Riwayat log pengiriman webhook' },
    },
    async (request) => {
      const limit = Math.min(100, Math.max(1, Number(request.query.limit ?? 40)));
      const logs = await prisma.webhookLog.findMany({
        where: request.query.sessionId ? { sessionId: request.query.sessionId } : undefined,
        orderBy: { createdAt: 'desc' },
        take: limit,
        include: { session: { select: { id: true, name: true } } },
      });
      return { data: logs };
    }
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/webhooks/logs/:id/retry',
    {
      preHandler: [requireAdmin],
      schema: { tags: ['Webhooks'], summary: 'Kirim ulang event webhook secara manual' },
    },
    async (request, reply) => {
      const log = await prisma.webhookLog.findUnique({
        where: { id: request.params.id },
        include: { session: true },
      });
      if (!log) return reply.code(404).send({ error: 'NotFound' });

      await enqueueWebhookEvent({
        sessionId: log.sessionId,
        event: log.event as 'message.received' | 'message.status' | 'session.status',
        url: log.session.webhookUrl || log.url,
        secret: log.session.webhookSecret ?? '',
        payload: log.payload as Record<string, unknown>,
      });

      return { success: true, message: 'Webhook re-queued' };
    }
  );
}
