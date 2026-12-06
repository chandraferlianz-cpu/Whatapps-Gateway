import { Queue } from 'bullmq';
import { createBullMQConnection } from '../redis.js';

export interface OutboundMessageJob {
  messageId: string;
  sessionId: string;
  to: string;
  type: 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'AUDIO' | 'VIDEO';
  text?: string;
  mediaUrl?: string;
  fileName?: string;
  mimeType?: string;
  typingDelayMs?: number;
  broadcastId?: string;
  broadcastRecipientId?: string;
  isBotReply?: boolean;
}

export interface WebhookDispatchJob {
  sessionId: string;
  event: 'message.received' | 'message.status' | 'session.status';
  url: string;
  secret: string;
  payload: Record<string, unknown>;
}

export const messageQueue = new Queue<OutboundMessageJob>('wa-messages', {
  connection: createBullMQConnection(),
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 10000,
    },
    removeOnComplete: 500,
    removeOnFail: 1000,
  },
});

export const webhookQueue = new Queue<WebhookDispatchJob>('wa-webhooks', {
  connection: createBullMQConnection(),
  defaultJobOptions: {
    attempts: 5,
    backoff: {
      type: 'exponential',
      delay: 10000,
    },
    removeOnComplete: 500,
    removeOnFail: 1000,
  },
});

export async function enqueueOutboundMessage(
  data: OutboundMessageJob,
  delayMs = 0
): Promise<string> {
  const job = await messageQueue.add(`msg:${data.sessionId}`, data, {
    delay: Math.max(0, delayMs),
    jobId: `msg-${data.messageId}`,
  });
  return job.id ?? data.messageId;
}

export async function enqueueWebhookEvent(data: WebhookDispatchJob): Promise<void> {
  if (!data.url) return;
  await webhookQueue.add(`wh:${data.event}`, data);
}

export async function getQueueMetrics(): Promise<{
  messages: Record<string, number>;
  webhooks: Record<string, number>;
}> {
  const [msgCounts, whCounts] = await Promise.all([
    messageQueue.getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed'),
    webhookQueue.getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed'),
  ]);
  return {
    messages: msgCounts,
    webhooks: whCounts,
  };
}
