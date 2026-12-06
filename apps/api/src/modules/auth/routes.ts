import bcrypt from 'bcryptjs';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { requireAdmin } from '../../plugins/auth.js';
import { prisma } from '../../services/prisma.js';

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function seedDefaultAdmin(): Promise<void> {
  const existing = await prisma.user.count();
  if (existing > 0) return;

  const passwordHash = await bcrypt.hash(env.ADMIN_PASSWORD, 10);
  await prisma.user.create({
    data: {
      email: env.ADMIN_EMAIL.toLowerCase(),
      name: env.ADMIN_NAME,
      passwordHash,
      role: 'ADMIN',
    },
  });
  logger.info({ email: env.ADMIN_EMAIL }, 'Default admin account created');
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/api/v1/auth/login',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Login admin dashboard untuk mendapatkan JWT token',
      },
    },
    async (request, reply) => {
      const parsed = loginSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: 'ValidationError', details: parsed.error.flatten() });
      }

      const user = await prisma.user.findUnique({
        where: { email: parsed.data.email.toLowerCase() },
      });

      if (!user || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) {
        return reply.code(401).send({ error: 'Unauthorized', message: 'Email atau password salah' });
      }

      const token = app.jwt.sign(
        { sub: user.id, email: user.email, role: user.role },
        { expiresIn: '7d' }
      );

      return {
        token,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
        },
      };
    }
  );

  app.get(
    '/api/v1/auth/me',
    {
      preHandler: [requireAdmin],
      schema: {
        tags: ['Auth'],
        summary: 'Ambil profil admin yang sedang login',
      },
    },
    async (request, reply) => {
      const user = await prisma.user.findUnique({
        where: { id: request.authContext!.userId },
        select: { id: true, email: true, name: true, role: true, createdAt: true },
      });
      if (!user) return reply.code(404).send({ error: 'NotFound' });
      return { user };
    }
  );
}
