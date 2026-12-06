import { Boom } from '@hapi/boom';
import {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeWASocket,
  type WAMessage,
  type WASocket,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { logger } from '../../config/logger.js';
import { parseAiConfig } from '../../types/session.js';
import { extractPhoneFromJid, isGroupJid, normalizeToJid } from '../../utils/jid.js';
import { markHumanHandoff, processInboundAutoReply } from '../autoreply/engine.js';
import { prisma } from '../prisma.js';
import { enqueueWebhookEvent } from '../queue/queues.js';
import { realtimeBus } from '../realtime.js';
import { redis } from '../redis.js';
import { resolveMediaSource } from '../storage/localStorage.js';
import { clearSessionAuthState, usePrismaAuthState } from './dbAuthState.js';

interface ManagedSession {
  socket: WASocket;
  qrRaw: string | null;
  qrDataUrl: string | null;
  reconnectAttempts: number;
  reconnectTimer: NodeJS.Timeout | null;
  manuallyStopped: boolean;
}

const MAX_RECONNECT_ATTEMPTS = 8;

function extractInboundText(msg: WAMessage): {
  type: 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'AUDIO' | 'VIDEO';
  text: string;
} {
  const m = msg.message;
  if (!m) return { type: 'TEXT', text: '' };

  if (m.conversation) return { type: 'TEXT', text: m.conversation };
  if (m.extendedTextMessage?.text) return { type: 'TEXT', text: m.extendedTextMessage.text };
  if (m.imageMessage) return { type: 'IMAGE', text: m.imageMessage.caption ?? '' };
  if (m.videoMessage) return { type: 'VIDEO', text: m.videoMessage.caption ?? '' };
  if (m.documentMessage) {
    return {
      type: 'DOCUMENT',
      text: m.documentMessage.caption ?? m.documentMessage.fileName ?? '',
    };
  }
  if (m.audioMessage) return { type: 'AUDIO', text: '' };

  return { type: 'TEXT', text: '' };
}

function mapWaStatusAck(statusCode: number | null | undefined): 'SENT' | 'DELIVERED' | 'READ' | null {
  switch (statusCode) {
    case 2:
      return 'SENT';
    case 3:
      return 'DELIVERED';
    case 4:
    case 5:
      return 'READ';
    default:
      return null;
  }
}

class BaileysSessionManager {
  private sessions = new Map<string, ManagedSession>();
  // Track recently bot-sent WA message IDs to distinguish bot replies from manual admin replies
  private botSentMessageIds = new Set<string>();

  getSocket(sessionId: string): WASocket | null {
    return this.sessions.get(sessionId)?.socket ?? null;
  }

  getQr(sessionId: string): { qrRaw: string | null; qrDataUrl: string | null } {
    const entry = this.sessions.get(sessionId);
    return {
      qrRaw: entry?.qrRaw ?? null,
      qrDataUrl: entry?.qrDataUrl ?? null,
    };
  }

  isOnline(sessionId: string): boolean {
    const entry = this.sessions.get(sessionId);
    return Boolean(entry?.socket?.user);
  }

  private async emitStatusChange(
    sessionId: string,
    status: 'DISCONNECTED' | 'QR' | 'CONNECTING' | 'CONNECTED',
    phoneNumber?: string | null,
    extra: Record<string, unknown> = {}
  ): Promise<void> {
    const updated = await prisma.session.update({
      where: { id: sessionId },
      data: {
        status,
        ...(phoneNumber !== undefined ? { phoneNumber } : {}),
        ...(status === 'CONNECTED' ? { lastConnectedAt: new Date() } : {}),
      },
    });

    realtimeBus.emit('session:status', {
      sessionId,
      status,
      phoneNumber: updated.phoneNumber,
      ...extra,
    });

    if (updated.webhookUrl) {
      await enqueueWebhookEvent({
        sessionId,
        event: 'session.status',
        url: updated.webhookUrl,
        secret: updated.webhookSecret ?? '',
        payload: {
          event: 'session.status',
          sessionId,
          timestamp: new Date().toISOString(),
          data: {
            status,
            phoneNumber: updated.phoneNumber,
            ...extra,
          },
        },
      });
    }
  }

  async startSession(sessionId: string): Promise<void> {
    const dbSession = await prisma.session.findUnique({ where: { id: sessionId } });
    if (!dbSession) {
      throw new Error(`Session ${sessionId} not found`);
    }

    const existing = this.sessions.get(sessionId);
    if (existing) {
      if (existing.reconnectTimer) clearTimeout(existing.reconnectTimer);
      try {
        existing.socket.end(undefined);
      } catch {
        // Ignore cleanup error
      }
      this.sessions.delete(sessionId);
    }

    await this.emitStatusChange(sessionId, 'CONNECTING');

    const { state, saveCreds } = await usePrismaAuthState(sessionId);
    let version: [number, number, number] = [2, 3000, 1015901307];
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch (err) {
      logger.warn({ err }, 'Could not fetch latest Baileys version, using fallback');
    }

    const sock = makeWASocket({
      version,
      auth: state,
      browser: Browsers.ubuntu('WhatsApp Gateway'),
      logger: logger.child({ module: 'baileys', sessionId }) as never,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
    });

    const managed: ManagedSession = {
      socket: sock,
      qrRaw: null,
      qrDataUrl: null,
      reconnectAttempts: existing?.reconnectAttempts ?? 0,
      reconnectTimer: null,
      manuallyStopped: false,
    };
    this.sessions.set(sessionId, managed);

    sock.ev.on('creds.update', async () => {
      try {
        await saveCreds();
      } catch (err) {
        logger.error({ err, sessionId }, 'Failed to persist Baileys credentials');
      }
    });

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        managed.qrRaw = qr;
        try {
          managed.qrDataUrl = await QRCode.toDataURL(qr, { width: 320, margin: 2 });
        } catch {
          managed.qrDataUrl = null;
        }
        await this.emitStatusChange(sessionId, 'QR');
        realtimeBus.emit('session:qr', {
          sessionId,
          qrRaw: managed.qrRaw,
          qrDataUrl: managed.qrDataUrl,
        });
      }

      if (connection === 'open') {
        managed.qrRaw = null;
        managed.qrDataUrl = null;
        managed.reconnectAttempts = 0;
        const phoneNumber = sock.user?.id ? extractPhoneFromJid(sock.user.id) : null;
        logger.info({ sessionId, phoneNumber }, 'WhatsApp session connected');
        await this.emitStatusChange(sessionId, 'CONNECTED', phoneNumber);
      }

      if (connection === 'close') {
        const statusCode = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
        const isLoggedOut = statusCode === DisconnectReason.loggedOut;

        logger.warn(
          { sessionId, statusCode, isLoggedOut, manuallyStopped: managed.manuallyStopped },
          'WhatsApp session closed'
        );

        if (managed.manuallyStopped) {
          await this.emitStatusChange(sessionId, 'DISCONNECTED', undefined, {
            reason: 'manual_stop',
          });
          return;
        }

        if (isLoggedOut) {
          await clearSessionAuthState(sessionId);
          this.sessions.delete(sessionId);
          await this.emitStatusChange(sessionId, 'DISCONNECTED', null, {
            reason: 'logged_out',
          });
          return;
        }

        if (managed.reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
          managed.reconnectAttempts += 1;
          const backoffMs = Math.min(60000, 2000 * Math.pow(2, managed.reconnectAttempts - 1));
          logger.info(
            { sessionId, attempt: managed.reconnectAttempts, backoffMs },
            'Scheduling WhatsApp session reconnect'
          );
          await this.emitStatusChange(sessionId, 'CONNECTING', undefined, {
            reconnectAttempt: managed.reconnectAttempts,
          });
          managed.reconnectTimer = setTimeout(() => {
            this.startSession(sessionId).catch((err) => {
              logger.error({ err, sessionId }, 'Reconnect attempt failed');
            });
          }, backoffMs);
        } else {
          this.sessions.delete(sessionId);
          await this.emitStatusChange(sessionId, 'DISCONNECTED', undefined, {
            reason: 'max_reconnect_exceeded',
          });
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;

      const currentSession = await prisma.session.findUnique({ where: { id: sessionId } });
      if (!currentSession) return;
      const aiConfig = parseAiConfig(currentSession.aiConfig);

      for (const msg of messages) {
        const remoteJid = msg.key.remoteJid;
        if (!remoteJid || remoteJid === 'status@broadcast') continue;

        const waMsgId = msg.key.id ?? undefined;

        // Detect manual admin reply from phone/WhatsApp Web -> trigger Human Handoff
        if (msg.key.fromMe) {
          if (waMsgId && this.botSentMessageIds.has(waMsgId)) {
            this.botSentMessageIds.delete(waMsgId);
            continue;
          }
          if (aiConfig.handoffMinutes > 0 && !isGroupJid(remoteJid)) {
            await markHumanHandoff(sessionId, remoteJid, aiConfig.handoffMinutes);
          }
          continue;
        }

        const extracted = extractInboundText(msg);

        const saved = await prisma.message.create({
          data: {
            sessionId,
            waMessageId: waMsgId,
            direction: 'INBOUND',
            remoteJid,
            pushName: msg.pushName ?? null,
            type: extracted.type,
            content: extracted.text,
            status: 'DELIVERED',
          },
        });

        realtimeBus.emit('message:new', {
          sessionId,
          message: saved,
        });

        if (currentSession.webhookUrl) {
          await enqueueWebhookEvent({
            sessionId,
            event: 'message.received',
            url: currentSession.webhookUrl,
            secret: currentSession.webhookSecret ?? '',
            payload: {
              event: 'message.received',
              sessionId,
              timestamp: new Date().toISOString(),
              data: {
                id: saved.id,
                messageId: waMsgId ?? null,
                from: remoteJid,
                pushName: msg.pushName ?? null,
                isGroup: isGroupJid(remoteJid),
                type: extracted.type,
                text: extracted.text,
              },
            },
          });
        }

        if (extracted.text) {
          processInboundAutoReply({
            sessionId,
            remoteJid,
            pushName: msg.pushName,
            text: extracted.text,
          }).catch((err) => {
            logger.error({ err, sessionId, remoteJid }, 'Inbound auto-reply error');
          });
        }
      }
    });

    sock.ev.on('messages.update', async (updates) => {
      const currentSession = await prisma.session.findUnique({ where: { id: sessionId } });
      for (const item of updates) {
        const waId = item.key.id;
        const mapped = mapWaStatusAck(item.update.status);
        if (!waId || !mapped) continue;

        const existingMsg = await prisma.message.findFirst({
          where: { sessionId, waMessageId: waId },
        });
        if (!existingMsg) continue;

        await prisma.message.update({
          where: { id: existingMsg.id },
          data: { status: mapped },
        });

        realtimeBus.emit('message:status', {
          sessionId,
          messageId: existingMsg.id,
          waMessageId: waId,
          status: mapped,
        });

        if (currentSession?.webhookUrl) {
          await enqueueWebhookEvent({
            sessionId,
            event: 'message.status',
            url: currentSession.webhookUrl,
            secret: currentSession.webhookSecret ?? '',
            payload: {
              event: 'message.status',
              sessionId,
              timestamp: new Date().toISOString(),
              data: {
                id: existingMsg.id,
                waMessageId: waId,
                to: existingMsg.remoteJid,
                status: mapped,
              },
            },
          });
        }
      }
    });
  }

  async requestPairingCode(sessionId: string, phoneNumber: string): Promise<string> {
    if (!this.sessions.has(sessionId)) {
      await this.startSession(sessionId);
      await new Promise((r) => setTimeout(r, 1500));
    }

    const managed = this.sessions.get(sessionId);
    if (!managed) {
      throw new Error('Failed to initialize session for pairing code');
    }

    const cleanDigits = phoneNumber.replace(/\D/g, '').replace(/^0/, '62');
    if (cleanDigits.length < 9) {
      throw new Error('Invalid phone number for pairing code');
    }

    const code = await managed.socket.requestPairingCode(cleanDigits);
    return code;
  }

  async stopSession(sessionId: string): Promise<void> {
    const managed = this.sessions.get(sessionId);
    if (managed) {
      managed.manuallyStopped = true;
      if (managed.reconnectTimer) clearTimeout(managed.reconnectTimer);
      try {
        managed.socket.end(undefined);
      } catch {
        // ignore
      }
      this.sessions.delete(sessionId);
    }
    await this.emitStatusChange(sessionId, 'DISCONNECTED', undefined, { reason: 'manual_stop' });
  }

  async logoutSession(sessionId: string): Promise<void> {
    const managed = this.sessions.get(sessionId);
    if (managed) {
      managed.manuallyStopped = true;
      if (managed.reconnectTimer) clearTimeout(managed.reconnectTimer);
      try {
        await managed.socket.logout();
      } catch {
        try {
          managed.socket.end(undefined);
        } catch {
          // ignore
        }
      }
      this.sessions.delete(sessionId);
    }
    await clearSessionAuthState(sessionId);
    await this.emitStatusChange(sessionId, 'DISCONNECTED', null, { reason: 'manual_logout' });
  }

  async checkNumber(
    sessionId: string,
    phone: string
  ): Promise<{ exists: boolean; jid: string }> {
    const jid = normalizeToJid(phone);
    if (isGroupJid(jid)) {
      return { exists: true, jid };
    }

    const cacheKey = `wa:exists:${jid}`;
    const cached = await redis.get(cacheKey).catch(() => null);
    if (cached !== null) {
      return { exists: cached === '1', jid };
    }

    const sock = this.getSocket(sessionId);
    if (!sock || !sock.user) {
      throw new Error(`Session ${sessionId} is not connected`);
    }

    const results = await sock.onWhatsApp(jid);
    const result = results?.[0];
    const exists = Boolean(result?.exists);
    const resolvedJid = result?.jid ?? jid;

    await redis.set(cacheKey, exists ? '1' : '0', 'EX', 60 * 60 * 24 * 7).catch(() => undefined);
    return { exists, jid: resolvedJid };
  }

  async listGroups(sessionId: string): Promise<
    Array<{ id: string; subject: string; participantCount: number; desc?: string }>
  > {
    const sock = this.getSocket(sessionId);
    if (!sock || !sock.user) {
      throw new Error(`Session ${sessionId} is not connected`);
    }
    const groups = await sock.groupFetchAllParticipating();
    return Object.values(groups).map((g) => ({
      id: g.id,
      subject: g.subject,
      participantCount: g.participants?.length ?? 0,
      desc: g.desc,
    }));
  }

  async sendOutbound(params: {
    sessionId: string;
    to: string;
    type: 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'AUDIO' | 'VIDEO';
    text?: string;
    mediaUrl?: string;
    fileName?: string;
    mimeType?: string;
    typingDelayMs?: number;
    isBotReply?: boolean;
  }): Promise<{ waMessageId: string | null }> {
    const sock = this.getSocket(params.sessionId);
    if (!sock || !sock.user) {
      throw new Error(`Session ${params.sessionId} is not connected`);
    }

    const jid = normalizeToJid(params.to);

    if (!isGroupJid(jid)) {
      const check = await this.checkNumber(params.sessionId, jid);
      if (!check.exists) {
        throw new Error(`Phone number ${params.to} is not registered on WhatsApp`);
      }
    }

    // Human-like typing presence simulation
    const typingDelay = params.typingDelayMs ?? 1500;
    if (typingDelay > 0) {
      try {
        await sock.sendPresenceUpdate('composing', jid);
        await new Promise((resolve) => setTimeout(resolve, Math.min(typingDelay, 5000)));
        await sock.sendPresenceUpdate('paused', jid);
      } catch {
        // Presence update failure should never block sending
      }
    }

    let sent;
    if (params.type === 'TEXT') {
      sent = await sock.sendMessage(jid, { text: params.text ?? '' });
    } else {
      if (!params.mediaUrl) {
        throw new Error(`mediaUrl is required for message type ${params.type}`);
      }
      const source = await resolveMediaSource(params.mediaUrl);

      if (params.type === 'IMAGE') {
        sent = await sock.sendMessage(jid, {
          image: source,
          caption: params.text,
        });
      } else if (params.type === 'VIDEO') {
        sent = await sock.sendMessage(jid, {
          video: source,
          caption: params.text,
        });
      } else if (params.type === 'AUDIO') {
        sent = await sock.sendMessage(jid, {
          audio: source,
          mimetype: params.mimeType || 'audio/mp4',
        });
      } else {
        sent = await sock.sendMessage(jid, {
          document: source,
          fileName: params.fileName || 'document',
          mimetype: params.mimeType || 'application/octet-stream',
          caption: params.text,
        });
      }
    }

    const waMessageId = sent?.key?.id ?? null;
    if (params.isBotReply && waMessageId) {
      this.botSentMessageIds.add(waMessageId);
      setTimeout(() => this.botSentMessageIds.delete(waMessageId), 60_000);
    }

    return { waMessageId };
  }

  async restoreActiveSessions(): Promise<void> {
    const active = await prisma.session.findMany({
      where: {
        status: { in: ['CONNECTED', 'CONNECTING'] },
      },
    });

    for (const s of active) {
      logger.info({ sessionId: s.id, name: s.name }, 'Restoring WhatsApp session on startup');
      this.startSession(s.id).catch((err) => {
        logger.error({ err, sessionId: s.id }, 'Failed to restore WhatsApp session');
      });
    }
  }

  async shutdownAll(): Promise<void> {
    for (const [, managed] of this.sessions) {
      managed.manuallyStopped = true;
      if (managed.reconnectTimer) clearTimeout(managed.reconnectTimer);
      try {
        managed.socket.end(undefined);
      } catch {
        // ignore
      }
    }
    this.sessions.clear();
  }
}

export const sessionManager = new BaileysSessionManager();
