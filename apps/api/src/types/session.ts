import { z } from 'zod';
import { env } from '../config/env.js';

export const rateLimitConfigSchema = z.object({
  delayMinMs: z.number().int().min(500).max(60000).default(env.DEFAULT_DELAY_MIN_MS),
  delayMaxMs: z.number().int().min(1000).max(120000).default(env.DEFAULT_DELAY_MAX_MS),
  dailyLimit: z.number().int().min(1).max(10000).default(env.DEFAULT_DAILY_LIMIT),
});

export type RateLimitConfig = z.infer<typeof rateLimitConfigSchema>;

export const aiConfigSchema = z.object({
  enabled: z.boolean().default(false),
  provider: z.enum(['gemini', 'openai', 'ollama']).default('gemini'),
  model: z.string().min(1).default('gemini-2.0-flash'),
  apiKeyEncrypted: z.string().optional(),
  baseUrl: z.string().optional(),
  systemPrompt: z
    .string()
    .default('Anda adalah asisten WhatsApp yang ramah, singkat, dan membantu.'),
  handoffMinutes: z.number().int().min(0).max(1440).default(30),
  temperature: z.number().min(0).max(2).default(0.7),
  maxHistoryMessages: z.number().int().min(1).max(30).default(10),
});

export type AiConfig = z.infer<typeof aiConfigSchema>;

export function parseRateLimitConfig(raw: unknown): RateLimitConfig {
  const result = rateLimitConfigSchema.safeParse(raw ?? {});
  return result.success
    ? result.data
    : {
        delayMinMs: env.DEFAULT_DELAY_MIN_MS,
        delayMaxMs: env.DEFAULT_DELAY_MAX_MS,
        dailyLimit: env.DEFAULT_DAILY_LIMIT,
      };
}

export function parseAiConfig(raw: unknown): AiConfig {
  const result = aiConfigSchema.safeParse(raw ?? {});
  return result.success
    ? result.data
    : {
        enabled: false,
        provider: 'gemini',
        model: 'gemini-2.0-flash',
        systemPrompt: 'Anda adalah asisten WhatsApp yang ramah, singkat, dan membantu.',
        handoffMinutes: 30,
        temperature: 0.7,
        maxHistoryMessages: 10,
      };
}
