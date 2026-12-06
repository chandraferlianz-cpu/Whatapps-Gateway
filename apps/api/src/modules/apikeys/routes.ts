import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAdmin } from '../../plugins/auth.js';
import { prisma } from '../../services/prisma.js';
import { generateApiKey } from '../../utils/crypto.js';

const createApiKeySchema = z.object({
  name: z.string().min(2).max(100),
  sessionId: z.string().uuid().optional().nullable(),
});

export async function apiKeyRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/v1/api-keys',
    {
      preHandler: [requireAdmin],
      schema: { tags: ['API Keys'], summary: 'Daftar semua API Key (hash disembunyikan)' },
    },
    async () => {
      const keys = await prisma.apiKey.findMany({
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          keyPrefix: true,
          sessionId: true,
          isActive: true,
          lastUsedAt: true,
          createdAt: true,
          session: { select: { id: true, name: true, phoneNumber: true } },
        },
      });
      return { data: keys };
    }
  );

  app.post(
    '/api/v1/api-keys',
    {
      preHandler: [requireAdmin],
      schema: { tags: ['API Keys'], summary: 'Generate API Key baru (ditampilkan sekali saat dibuat)' },
    },
    async (request, reply) => {
      const parsed = createApiKeySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'ValidationError', details: parsed.error.flatten() });
      }

      const { rawKey, keyPrefix, keyHash } = generateApiKey();
      const created = await prisma.apiKey.create({
        data: {
          userId: request.authContext!.userId,
          sessionId: parsed.data.sessionId ?? null,
          name: parsed.data.name,
          keyPrefix,
          keyHash,
          isActive: true,
        },
        select: {
          id: true,
          name: true,
          keyPrefix: true,
          sessionId: true,
          isActive: true,
          createdAt: true,
        },
      });

      return reply.code(201).send({
        data: created,
        rawKey,
      });
    }
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/api-keys/:id',
    {
      preHandler: [requireAdmin],
      schema: { tags: ['API Keys'], summary: 'Cabut dan hapus API Key' },
    },
    async (request, reply) => {
      const existing = await prisma.apiKey.findUnique({ where: { id: request.params.id } });
      if (!existing) return reply.code(404).send({ error: 'NotFound' });
      await prisma.apiKey.delete({ where: { id: existing.id } });
      return { success: true };
    }
  );
}
