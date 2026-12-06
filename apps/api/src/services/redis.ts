import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

export const redis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: 3,
  lazyConnect: false,
});

redis.on('error', (err: Error) => {
  logger.error({ err: err.message }, 'Redis client error');
});

export function createBullMQConnection(): Redis {
  const conn = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
  conn.on('error', (err: Error) => {
    logger.error({ err: err.message }, 'BullMQ Redis connection error');
  });
  return conn;
}
