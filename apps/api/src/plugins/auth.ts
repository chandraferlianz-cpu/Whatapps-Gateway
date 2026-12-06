import type { FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '../services/prisma.js';
import { hashApiKey } from '../utils/crypto.js';

export interface AuthContext {
  kind: 'admin' | 'apikey';
  userId: string;
  email?: string;
  scopedSessionId?: string | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    authContext?: AuthContext;
  }
}

export async function requireAdmin(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  try {
    const payload = await request.jwtVerify<{ sub: string; email: string; role: string }>();
    request.authContext = {
      kind: 'admin',
      userId: payload.sub,
      email: payload.email,
      scopedSessionId: null,
    };
  } catch {
    return reply.code(401).send({
      error: 'Unauthorized',
      message: 'Valid admin bearer token is required',
    });
  }
}

export async function requireApiKeyOrAdmin(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  const apiKeyHeader = request.headers['x-api-key'];
  if (typeof apiKeyHeader === 'string' && apiKeyHeader.trim()) {
    const keyHash = hashApiKey(apiKeyHeader.trim());
    const apiKey = await prisma.apiKey.findUnique({ where: { keyHash } });

    if (!apiKey || !apiKey.isActive) {
      return reply.code(401).send({
        error: 'Unauthorized',
        message: 'Invalid or revoked API key',
      });
    }

    prisma.apiKey
      .update({
        where: { id: apiKey.id },
        data: { lastUsedAt: new Date() },
      })
      .catch(() => undefined);

    request.authContext = {
      kind: 'apikey',
      userId: apiKey.userId,
      scopedSessionId: apiKey.sessionId,
    };
    return;
  }

  return requireAdmin(request, reply);
}

export function assertSessionAccess(
  request: FastifyRequest,
  reply: FastifyReply,
  sessionId: string
): boolean {
  const scoped = request.authContext?.scopedSessionId;
  if (scoped && scoped !== sessionId) {
    reply.code(403).send({
      error: 'Forbidden',
      message: 'This API key is scoped to a different WhatsApp session',
    });
    return false;
  }
  return true;
}
