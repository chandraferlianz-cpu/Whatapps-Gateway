import 'dotenv/config';
import path from 'node:path';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  HOST: z.string().default('0.0.0.0'),
  APP_PUBLIC_URL: z.string().default('http://localhost:3001'),
  CORS_ORIGIN: z.string().default('*'),

  DATABASE_URL: z
    .string()
    .default('postgresql://wagw:wagw_secret_password@localhost:5432/wagw?schema=public'),
  REDIS_URL: z.string().default('redis://localhost:6379'),

  JWT_SECRET: z
    .string()
    .min(16)
    .default('dev-jwt-secret-change-in-production-32chars'),
  ENCRYPTION_KEY: z
    .string()
    .min(16)
    .default('dev-encryption-key-change-in-production-32b'),

  ADMIN_EMAIL: z.string().email().default('admin@gateway.local'),
  ADMIN_PASSWORD: z.string().min(6).default('Admin123!ChangeMe'),
  ADMIN_NAME: z.string().default('Gateway Admin'),

  MEDIA_DIR: z.string().default('./storage/media'),
  MAX_MEDIA_SIZE_MB: z.coerce.number().positive().default(25),

  DEFAULT_DELAY_MIN_MS: z.coerce.number().int().min(500).default(3000),
  DEFAULT_DELAY_MAX_MS: z.coerce.number().int().min(1000).default(8000),
  DEFAULT_DAILY_LIMIT: z.coerce.number().int().min(1).default(250),

  GEMINI_API_KEY: z.string().optional().default(''),
  OPENAI_API_KEY: z.string().optional().default(''),
  OLLAMA_BASE_URL: z.string().optional().default('http://localhost:11434'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = {
  ...parsed.data,
  MEDIA_DIR_ABS: path.resolve(parsed.data.MEDIA_DIR),
  MAX_MEDIA_SIZE_BYTES: parsed.data.MAX_MEDIA_SIZE_MB * 1024 * 1024,
};
