/**
 * Persistent Rate Limiter (Redis-backed)
 * M-09 fix: Uses connection pooling instead of connect/disconnect per request.
 * Falls back to a bounded in-memory limiter if Redis is unavailable.
 */

import { createClient, RedisClientType } from 'redis';

export const MAX_MEMORY_RATE_LIMIT_KEYS = 10_000;

interface MemoryEntry {
  count: number;
  expiresAt: number;
}

export class MemoryRateLimiter {
  private store = new Map<string, MemoryEntry>();
  private limit: number;
  private windowSeconds: number;
  private maxKeys: number;

  constructor(limit = 10, windowSeconds = 60, maxKeys = MAX_MEMORY_RATE_LIMIT_KEYS) {
    this.limit = limit;
    this.windowSeconds = windowSeconds;
    this.maxKeys = Math.max(1, maxKeys);
  }

  check(key: string): boolean {
    const now = Date.now();
    this.store.forEach((entry, existingKey) => {
      if (entry.expiresAt <= now) this.store.delete(existingKey);
    });

    const entry = this.store.get(key);
    if (!entry) {
      while (this.store.size >= this.maxKeys) {
        let oldest: string | undefined;
        this.store.forEach((_value, existingKey) => {
          if (oldest === undefined) oldest = existingKey;
        });
        if (oldest === undefined) break;
        this.store.delete(oldest);
      }
      this.store.set(key, { count: 1, expiresAt: now + this.windowSeconds * 1000 });
      return true;
    }

    entry.count += 1;
    return entry.count <= this.limit;
  }

  get size(): number {
    return this.store.size;
  }
}

export class PersistentRateLimiter {
  private redis: RedisClientType;
  private memory: MemoryRateLimiter;
  private limit: number;
  private windowSeconds: number;
  private connected: boolean = false;
  private connecting: Promise<void> | null = null;

  constructor(redisUrl: string, limit = 10, windowSeconds = 60, maxMemoryKeys = MAX_MEMORY_RATE_LIMIT_KEYS) {
    this.redis = createClient({ url: redisUrl }) as RedisClientType;
    this.memory = new MemoryRateLimiter(limit, windowSeconds, maxMemoryKeys);
    this.limit = limit;
    this.windowSeconds = windowSeconds;

    // Handle connection errors gracefully
    this.redis.on('error', (err) => {
      console.error('[RateLimiter] Redis error:', err.message);
      this.connected = false;
    });
  }

  private async ensureConnected(): Promise<boolean> {
    if (this.connected) return true;

    if (this.connecting) {
      try {
        await this.connecting;
        return this.connected;
      } catch {
        return false;
      }
    }

    this.connecting = (async () => {
      try {
        await this.redis.connect();
        this.connected = true;
      } catch {
        console.error('[RateLimiter] Redis connect failed, using in-memory fallback');
        this.connected = false;
      } finally {
        this.connecting = null;
      }
    })();

    await this.connecting;
    return this.connected;
  }

  async isAllowed(ip: string): Promise<boolean> {
    const redisAvailable = await this.ensureConnected();

    if (redisAvailable) {
      return this.checkRedis(ip);
    }

    return this.memory.check(ip);
  }

  private async checkRedis(ip: string): Promise<boolean> {
    const key = `rate_limit:${ip}`;

    try {
      // Atomic increment + conditional expire using MULTI
      const multi = this.redis.multi();
      multi.incr(key);
      multi.expire(key, this.windowSeconds, 'NX'); // NX = only set if no TTL
      const results = await multi.exec();

      const current = results[0] as number;
      return current <= this.limit;
    } catch (err) {
      console.error('[RateLimiter] Redis command failed:', err);
      this.connected = false;
      return this.memory.check(ip);
    }
  }

  async close(): Promise<void> {
    if (this.connected) {
      await this.redis.disconnect();
      this.connected = false;
    }
  }
}
