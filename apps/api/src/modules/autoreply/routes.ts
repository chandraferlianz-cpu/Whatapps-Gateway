import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAdmin } from '../../plugins/auth.js';
import { prisma } from '../../services/prisma.js';

const createRuleSchema = z.object({
  name: z.string().min(2).max(100),
  triggerType: z.enum(['EXACT', 'CONTAINS', 'REGEX']).default('CONTAINS'),
  keyword: z.string().min(1).max(300),
  responseText: z.string().min(1).max(10000),
  mediaUrl: z.string().url().optional().nullable().or(z.literal('')),
  priority: z.number().int().min(0).max(1000).default(10),
  isActive: z.boolean().default(true),
});

const updateRuleSchema = createRuleSchema.partial();

export async function autoReplyRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { sessionId: string } }>(
    '/api/v1/sessions/:sessionId/rules',
    {
      preHandler: [requireAdmin],
      schema: { tags: ['Auto-Reply'], summary: 'Daftar aturan auto-reply untuk sebuah sesi' },
    },
    async (request) => {
      const rules = await prisma.autoReplyRule.findMany({
        where: { sessionId: request.params.sessionId },
        orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
      });
      return { data: rules };
    }
  );

  app.post<{ Params: { sessionId: string } }>(
    '/api/v1/sessions/:sessionId/rules',
    {
      preHandler: [requireAdmin],
      schema: { tags: ['Auto-Reply'], summary: 'Tambah aturan auto-reply baru' },
    },
    async (request, reply) => {
      const parsed = createRuleSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'ValidationError', details: parsed.error.flatten() });
      }

      if (parsed.data.triggerType === 'REGEX') {
        try {
          new RegExp(parsed.data.keyword);
        } catch {
          return reply.code(400).send({ error: 'InvalidRegex', message: 'Pola REGEX tidak valid' });
        }
      }

      const rule = await prisma.autoReplyRule.create({
        data: {
          sessionId: request.params.sessionId,
          name: parsed.data.name,
          triggerType: parsed.data.triggerType,
          keyword: parsed.data.keyword,
          responseText: parsed.data.responseText,
          mediaUrl: parsed.data.mediaUrl || null,
          priority: parsed.data.priority,
          isActive: parsed.data.isActive,
        },
      });

      return reply.code(201).send({ data: rule });
    }
  );

  app.patch<{ Params: { ruleId: string } }>(
    '/api/v1/rules/:ruleId',
    {
      preHandler: [requireAdmin],
      schema: { tags: ['Auto-Reply'], summary: 'Update aturan auto-reply' },
    },
    async (request, reply) => {
      const parsed = updateRuleSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'ValidationError', details: parsed.error.flatten() });
      }

      const existing = await prisma.autoReplyRule.findUnique({ where: { id: request.params.ruleId } });
      if (!existing) return reply.code(404).send({ error: 'NotFound' });

      const nextTrigger = parsed.data.triggerType ?? existing.triggerType;
      const nextKeyword = parsed.data.keyword ?? existing.keyword;
      if (nextTrigger === 'REGEX') {
        try {
          new RegExp(nextKeyword);
        } catch {
          return reply.code(400).send({ error: 'InvalidRegex', message: 'Pola REGEX tidak valid' });
        }
      }

      const updated = await prisma.autoReplyRule.update({
        where: { id: existing.id },
        data: {
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.triggerType !== undefined ? { triggerType: parsed.data.triggerType } : {}),
          ...(parsed.data.keyword !== undefined ? { keyword: parsed.data.keyword } : {}),
          ...(parsed.data.responseText !== undefined ? { responseText: parsed.data.responseText } : {}),
          ...(parsed.data.mediaUrl !== undefined ? { mediaUrl: parsed.data.mediaUrl || null } : {}),
          ...(parsed.data.priority !== undefined ? { priority: parsed.data.priority } : {}),
          ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
        },
      });

      return { data: updated };
    }
  );

  app.delete<{ Params: { ruleId: string } }>(
    '/api/v1/rules/:ruleId',
    {
      preHandler: [requireAdmin],
      schema: { tags: ['Auto-Reply'], summary: 'Hapus aturan auto-reply' },
    },
    async (request, reply) => {
      const existing = await prisma.autoReplyRule.findUnique({ where: { id: request.params.ruleId } });
      if (!existing) return reply.code(404).send({ error: 'NotFound' });

      await prisma.autoReplyRule.delete({ where: { id: existing.id } });
      return { success: true };
    }
  );
}
