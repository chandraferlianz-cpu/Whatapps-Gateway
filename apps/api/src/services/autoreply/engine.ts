import { logger } from '../../config/logger.js';
import { parseAiConfig } from '../../types/session.js';
import { isGroupJid, renderTemplate } from '../../utils/jid.js';
import { generateAiReply } from '../ai/aiProvider.js';
import { prisma } from '../prisma.js';
import { enqueueOutboundMessage } from '../queue/queues.js';
import { redis } from '../redis.js';
import { findMatchingRule } from './matcher.js';

function handoffKey(sessionId: string, remoteJid: string): string {
  return `handoff:${sessionId}:${remoteJid}`;
}

export async function markHumanHandoff(
  sessionId: string,
  remoteJid: string,
  minutes: number
): Promise<void> {
  if (minutes <= 0) return;
  try {
    await redis.set(handoffKey(sessionId, remoteJid), '1', 'EX', minutes * 60);
  } catch (err) {
    logger.warn({ err, sessionId, remoteJid }, 'Failed to set human handoff key');
  }
}

export async function isHumanHandoffActive(
  sessionId: string,
  remoteJid: string
): Promise<boolean> {
  try {
    const val = await redis.get(handoffKey(sessionId, remoteJid));
    return val === '1';
  } catch {
    return false;
  }
}

export async function processInboundAutoReply(params: {
  sessionId: string;
  remoteJid: string;
  pushName?: string | null;
  text: string;
}): Promise<void> {
  const { sessionId, remoteJid, pushName, text } = params;

  // Skip groups by default to prevent noisy group loops
  if (!text.trim() || isGroupJid(remoteJid)) {
    return;
  }

  const session = await prisma.session.findUnique({
    where: { id: sessionId },
    include: {
      autoReplyRules: {
        where: { isActive: true },
        orderBy: { priority: 'desc' },
      },
    },
  });

  if (!session) return;

  const aiConfig = parseAiConfig(session.aiConfig);

  if (await isHumanHandoffActive(sessionId, remoteJid)) {
    logger.debug({ sessionId, remoteJid }, 'Skipping auto-reply: human handoff active');
    return;
  }

  // 1. Evaluate keyword/regex rules first
  const matched = findMatchingRule(text, session.autoReplyRules);
  if (matched) {
    const rendered = renderTemplate(matched.responseText, {
      nama: pushName || 'Pelanggan',
      name: pushName || 'Customer',
    });

    const msg = await prisma.message.create({
      data: {
        sessionId,
        direction: 'OUTBOUND',
        remoteJid,
        type: matched.mediaUrl ? 'IMAGE' : 'TEXT',
        content: rendered,
        mediaUrl: matched.mediaUrl,
        status: 'QUEUED',
      },
    });

    await enqueueOutboundMessage({
      messageId: msg.id,
      sessionId,
      to: remoteJid,
      type: matched.mediaUrl ? 'IMAGE' : 'TEXT',
      text: rendered,
      mediaUrl: matched.mediaUrl ?? undefined,
      typingDelayMs: 1500,
      isBotReply: true,
    });

    logger.info({ sessionId, remoteJid, ruleId: matched.id }, 'Auto-reply rule triggered');
    return;
  }

  // 2. Fallback to AI chatbot if enabled on this session
  if (aiConfig.enabled) {
    try {
      const reply = await generateAiReply(sessionId, remoteJid, text, aiConfig);
      const msg = await prisma.message.create({
        data: {
          sessionId,
          direction: 'OUTBOUND',
          remoteJid,
          type: 'TEXT',
          content: reply,
          status: 'QUEUED',
        },
      });

      await enqueueOutboundMessage({
        messageId: msg.id,
        sessionId,
        to: remoteJid,
        type: 'TEXT',
        text: reply,
        typingDelayMs: Math.min(3500, Math.max(1200, reply.length * 15)),
        isBotReply: true,
      });

      logger.info({ sessionId, remoteJid, provider: aiConfig.provider }, 'AI reply enqueued');
    } catch (err) {
      logger.error({ err, sessionId, remoteJid }, 'AI auto-reply failed');
    }
  }
}
