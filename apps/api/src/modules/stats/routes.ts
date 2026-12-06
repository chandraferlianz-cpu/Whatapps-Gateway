import type { FastifyInstance } from 'fastify';
import { requireAdmin } from '../../plugins/auth.js';
import { prisma } from '../../services/prisma.js';
import { getQueueMetrics } from '../../services/queue/queues.js';

export async function statsRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/v1/stats/overview',
    {
      preHandler: [requireAdmin],
      schema: { tags: ['Stats'], summary: 'Ringkasan statistik gateway, sesi, pesan 7 hari, dan antrian' },
    },
    async () => {
      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const sevenDaysAgo = new Date(startOfToday);
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);

      const [
        totalSessions,
        connectedSessions,
        outboundToday,
        inboundToday,
        failedToday,
        recentMessages,
        queueMetrics,
      ] = await Promise.all([
        prisma.session.count(),
        prisma.session.count({ where: { status: 'CONNECTED' } }),
        prisma.message.count({
          where: { direction: 'OUTBOUND', createdAt: { gte: startOfToday } },
        }),
        prisma.message.count({
          where: { direction: 'INBOUND', createdAt: { gte: startOfToday } },
        }),
        prisma.message.count({
          where: { status: 'FAILED', createdAt: { gte: startOfToday } },
        }),
        prisma.message.findMany({
          where: { createdAt: { gte: sevenDaysAgo } },
          select: { direction: true, createdAt: true },
        }),
        getQueueMetrics().catch(() => ({ messages: {}, webhooks: {} })),
      ]);

      // Build 7-day time series
      const dayBuckets = new Map<string, { date: string; outbound: number; inbound: number }>();
      for (let i = 0; i < 7; i++) {
        const d = new Date(sevenDaysAgo);
        d.setDate(d.getDate() + i);
        const key = d.toISOString().slice(0, 10);
        dayBuckets.set(key, { date: key, outbound: 0, inbound: 0 });
      }

      for (const m of recentMessages) {
        const key = m.createdAt.toISOString().slice(0, 10);
        const bucket = dayBuckets.get(key);
        if (!bucket) continue;
        if (m.direction === 'OUTBOUND') bucket.outbound += 1;
        else bucket.inbound += 1;
      }

      return {
        data: {
          sessions: {
            total: totalSessions,
            connected: connectedSessions,
          },
          today: {
            outbound: outboundToday,
            inbound: inboundToday,
            failed: failedToday,
          },
          queues: queueMetrics,
          dailyVolume: Array.from(dayBuckets.values()),
        },
      };
    }
  );
}
