import { Worker } from 'bullmq';
import { logger } from '../../config/logger.js';
import { parseRateLimitConfig } from '../../types/session.js';
import { signWebhookPayload } from '../../utils/crypto.js';
import { computeRandomDelayMs } from '../../utils/jid.js';
import { sessionManager } from '../baileys/sessionManager.js';
import { prisma } from '../prisma.js';
import { realtimeBus } from '../realtime.js';
import { createBullMQConnection, redis } from '../redis.js';
import type { OutboundMessageJob, WebhookDispatchJob } from './queues.js';

function getTodayDateStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

async function acquireSessionLock(sessionId: string): Promise<() => Promise<void>> {
  const lockKey = `lock:session:send:${sessionId}`;
  const token = `${Date.now()}-${Math.random()}`;

  while (true) {
    const acquired = await redis.set(lockKey, token, 'PX', 60_000, 'NX');
    if (acquired === 'OK') {
      return async () => {
        const current = await redis.get(lockKey);
        if (current === token) {
          await redis.del(lockKey);
        }
      };
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
}

async function checkAndIncrementDailyQuota(
  sessionId: string,
  dailyLimit: number
): Promise<{ allowed: boolean; used: number }> {
  const key = `quota:daily:${sessionId}:${getTodayDateStamp()}`;
  const current = Number((await redis.get(key)) ?? '0');
  if (current >= dailyLimit) {
    return { allowed: false, used: current };
  }
  const next = await redis.incr(key);
  if (next === 1) {
    await redis.expire(key, 60 * 60 * 26);
  }
  return { allowed: true, used: next };
}

async function syncBroadcastCompletion(broadcastId: string): Promise<void> {
  const broadcast = await prisma.broadcast.findUnique({ where: { id: broadcastId } });
  if (!broadcast || broadcast.status === 'CANCELED') return;

  const pendingCount = await prisma.broadcastRecipient.count({
    where: { broadcastId, status: 'PENDING' },
  });

  if (pendingCount === 0) {
    await prisma.broadcast.update({
      where: { id: broadcastId },
      data: { status: 'COMPLETED' },
    });
  }
}

export function startWorkers(): {
  messageWorker: Worker<OutboundMessageJob>;
  webhookWorker: Worker<WebhookDispatchJob>;
} {
  const messageWorker = new Worker<OutboundMessageJob>(
    'wa-messages',
    async (job) => {
      const data = job.data;

      // Check if parent broadcast was paused or canceled
      if (data.broadcastId) {
        const broadcast = await prisma.broadcast.findUnique({
          where: { id: data.broadcastId },
        });
        if (!broadcast || broadcast.status === 'CANCELED') {
          await prisma.message.update({
            where: { id: data.messageId },
            data: { status: 'FAILED', errorMessage: 'Broadcast canceled' },
          });
          return;
        }
        if (broadcast.status === 'PAUSED') {
          // Re-delay while paused
          throw new Error('Broadcast is currently paused');
        }
      }

      const session = await prisma.session.findUnique({
        where: { id: data.sessionId },
      });
      if (!session) {
        throw new Error(`Session ${data.sessionId} not found`);
      }

      const rateCfg = parseRateLimitConfig(session.rateLimitConfig);
      const releaseLock = await acquireSessionLock(data.sessionId);

      try {
        // Anti-ban: enforce daily quota
        const quota = await checkAndIncrementDailyQuota(data.sessionId, rateCfg.dailyLimit);
        if (!quota.allowed) {
          throw new Error(
            `Daily quota (${rateCfg.dailyLimit}) reached for session ${session.name}`
          );
        }

        // Anti-ban: enforce minimum random jitter gap since last message on this session
        const lastSentKey = `lastsent:${data.sessionId}`;
        const lastSentAt = Number((await redis.get(lastSentKey)) ?? '0');
        const jitterMs = computeRandomDelayMs(rateCfg.delayMinMs, rateCfg.delayMaxMs);
        const elapsed = Date.now() - lastSentAt;
        if (lastSentAt > 0 && elapsed < jitterMs) {
          await new Promise((resolve) => setTimeout(resolve, jitterMs - elapsed));
        }

        const result = await sessionManager.sendOutbound({
          sessionId: data.sessionId,
          to: data.to,
          type: data.type,
          text: data.text,
          mediaUrl: data.mediaUrl,
          fileName: data.fileName,
          mimeType: data.mimeType,
          typingDelayMs: data.typingDelayMs,
          isBotReply: data.isBotReply,
        });

        await redis.set(lastSentKey, String(Date.now()), 'EX', 3600);

        const updatedMsg = await prisma.message.update({
          where: { id: data.messageId },
          data: {
            waMessageId: result.waMessageId,
            status: 'SENT',
            sentAt: new Date(),
            errorMessage: null,
          },
        });

        realtimeBus.emit('message:status', {
          sessionId: data.sessionId,
          messageId: updatedMsg.id,
          waMessageId: result.waMessageId,
          status: 'SENT',
        });

        if (data.broadcastId && data.broadcastRecipientId) {
          await prisma.$transaction([
            prisma.broadcastRecipient.update({
              where: { id: data.broadcastRecipientId },
              data: { status: 'SENT', sentAt: new Date(), messageId: updatedMsg.id },
            }),
            prisma.broadcast.update({
              where: { id: data.broadcastId },
              data: { sentCount: { increment: 1 }, status: 'RUNNING' },
            }),
          ]);
          await syncBroadcastCompletion(data.broadcastId);
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        const isFinalAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 3);

        if (isFinalAttempt) {
          await prisma.message
            .update({
              where: { id: data.messageId },
              data: { status: 'FAILED', errorMessage: errMsg },
            })
            .catch(() => undefined);

          if (data.broadcastId && data.broadcastRecipientId) {
            await prisma
              .$transaction([
                prisma.broadcastRecipient.update({
                  where: { id: data.broadcastRecipientId },
                  data: { status: 'FAILED', errorMessage: errMsg },
                }),
                prisma.broadcast.update({
                  where: { id: data.broadcastId },
                  data: { failedCount: { increment: 1 } },
                }),
              ])
              .catch(() => undefined);
            await syncBroadcastCompletion(data.broadcastId);
          }
        }
        throw err;
      } finally {
        await releaseLock();
      }
    },
    {
      connection: createBullMQConnection(),
      concurrency: 10, // Up to 10 sessions concurrently; per-session mutex ensures 1 msg at a time per number
    }
  );

  const webhookWorker = new Worker<WebhookDispatchJob>(
    'wa-webhooks',
    async (job) => {
      const { sessionId, event, url, secret, payload } = job.data;
      const timestamp = String(Math.floor(Date.now() / 1000));
      const rawBody = JSON.stringify(payload);
      const signature = secret ? signWebhookPayload(secret, timestamp, rawBody) : '';

      let statusCode: number | null = null;
      let responseBody: string | null = null;
      let errorMessage: string | null = null;

      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Webhook-Event': event,
            'X-Webhook-Timestamp': timestamp,
            ...(signature ? { 'X-Webhook-Signature': signature } : {}),
          },
          body: rawBody,
          signal: AbortSignal.timeout(15_000),
        });

        statusCode = res.status;
        responseBody = (await res.text()).slice(0, 1000);

        if (!res.ok) {
          errorMessage = `HTTP ${res.status}`;
          throw new Error(`Webhook target responded with HTTP ${res.status}`);
        }
      } catch (err) {
        errorMessage = err instanceof Error ? err.message : String(err);
        throw err;
      } finally {
        await prisma.webhookLog
          .create({
            data: {
              sessionId,
              event,
              url,
              payload: payload as never,
              statusCode,
              attempts: job.attemptsMade + 1,
              responseBody,
              errorMessage,
            },
          })
          .catch((dbErr) => {
            logger.error({ dbErr }, 'Failed to save webhook log');
          });
      }
    },
    {
      connection: createBullMQConnection(),
      concurrency: 15,
    }
  );

  messageWorker.on('failed', (job, err) => {
    logger.warn({ jobId: job?.id, err: err.message }, 'Outbound message job failed');
  });

  webhookWorker.on('failed', (job, err) => {
    logger.warn({ jobId: job?.id, err: err.message }, 'Webhook dispatch job failed');
  });

  return { messageWorker, webhookWorker };
}
