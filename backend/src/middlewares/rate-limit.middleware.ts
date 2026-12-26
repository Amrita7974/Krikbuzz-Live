import type { NextFunction, Request, Response } from "express";
import {
  createServiceUnavailableError,
  createTooManyRequestsError,
} from "../utils/errors";
import { formatSafeError } from "../utils/redact";
import {
  CHAT_RATE_LIMIT_LUA,
  type RedisRateLimitClient,
} from "./chat-rate-limit.middleware";

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
  resetUnixSeconds: number;
}

export interface RateLimiterStore {
  consume(key: string): Promise<RateLimitResult>;
}

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix?: string;
  message?: string;
  keyGenerator?: (req: Request) => string;
  store?: RateLimiterStore;
  getStore?: () => RateLimiterStore;
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

/**
 * Single-instance fixed-window in-memory rate limiter store for development/test fallback.
 */
export class InMemoryRateLimiterStore implements RateLimiterStore {
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly buckets = new Map<string, RateLimitBucket>();

  constructor(limit: number, windowMs: number) {
    this.limit = limit;
    this.windowMs = windowMs;

    const cleanupTimer = setInterval(() => {
      const now = Date.now();
      for (const [key, bucket] of this.buckets) {
        if (bucket.resetAt <= now) {
          this.buckets.delete(key);
        }
      }
    }, Math.max(windowMs, 60_000));
    cleanupTimer.unref?.();
  }

  async consume(key: string): Promise<RateLimitResult> {
    const now = Date.now();
    let bucket = this.buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + this.windowMs };
      this.buckets.set(key, bucket);
    }

    bucket.count += 1;

    const ttlMs = Math.max(0, bucket.resetAt - now);
    const remaining = Math.max(0, this.limit - bucket.count);

    return {
      allowed: bucket.count <= this.limit,
      limit: this.limit,
      remaining,
      retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)),
      resetUnixSeconds: Math.ceil(bucket.resetAt / 1000),
    };
  }
}

/**
 * Atomic Redis Lua fixed-window rate limiter store for horizontally scaled deployments.
 */
export class RedisRateLimiterStore implements RateLimiterStore {
  private readonly client: RedisRateLimitClient;
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly redisKeyPrefix: string;

  constructor(
    client: RedisRateLimitClient,
    limit: number,
    windowMs: number,
    redisKeyPrefix = "krikbuzz:rl:"
  ) {
    this.client = client;
    this.limit = limit;
    this.windowMs = windowMs;
    this.redisKeyPrefix = redisKeyPrefix;
  }

  async consume(key: string): Promise<RateLimitResult> {
    const redisKey = `${this.redisKeyPrefix}${key}`;
    const raw = (await this.client.eval(CHAT_RATE_LIMIT_LUA, {
      keys: [redisKey],
      arguments: [String(this.windowMs)],
    })) as [number | string, number | string];

    const count = Number(raw[0]);
    const ttlMs = Math.max(0, Number(raw[1]));
    const remaining = Math.max(0, this.limit - count);

    return {
      allowed: count <= this.limit,
      limit: this.limit,
      remaining,
      retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)),
      resetUnixSeconds: Math.ceil((Date.now() + ttlMs) / 1000),
    };
  }
}

/**
 * Fixed-window rate limiting middleware supporting pluggable in-memory or Redis stores.
 * Fails closed (503) if the backing store errors so outages never bypass rate limits.
 */
export function createRateLimiter(options: RateLimitOptions) {
  const {
    windowMs,
    maxRequests,
    keyPrefix = "default",
    message = "Too many requests. Please try again later.",
    keyGenerator = (req) => req.ip ?? req.socket.remoteAddress ?? "unknown",
  } = options;

  const fallbackStore =
    options.store ?? new InMemoryRateLimiterStore(maxRequests, windowMs);
  const resolveStore = options.getStore ?? (() => fallbackStore);

  return async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const key = `${keyPrefix}:${keyGenerator(req)}`;

    try {
      const result = await resolveStore().consume(key);

      res.setHeader("X-RateLimit-Limit", String(result.limit));
      res.setHeader("X-RateLimit-Remaining", String(result.remaining));
      res.setHeader("X-RateLimit-Reset", String(result.resetUnixSeconds));

      if (!result.allowed) {
        res.setHeader("Retry-After", String(result.retryAfterSeconds));
        next(createTooManyRequestsError(message));
        return;
      }

      next();
    } catch (error) {
      console.error(`[RATE LIMIT:${keyPrefix}] Store error:`, formatSafeError(error));
      next(
        createServiceUnavailableError(
          "Rate limiter is temporarily unavailable. Please retry shortly."
        )
      );
    }
  };
}

export const AUTH_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const SIGNUP_RATE_LIMIT_MAX_REQUESTS = 10;
export const LOGIN_RATE_LIMIT_MAX_REQUESTS = 20;

let activeSignupRateLimiterStore: RateLimiterStore =
  new InMemoryRateLimiterStore(
    SIGNUP_RATE_LIMIT_MAX_REQUESTS,
    AUTH_RATE_LIMIT_WINDOW_MS
  );
let activeLoginRateLimiterStore: RateLimiterStore =
  new InMemoryRateLimiterStore(
    LOGIN_RATE_LIMIT_MAX_REQUESTS,
    AUTH_RATE_LIMIT_WINDOW_MS
  );

export function setSignupRateLimiterStore(store: RateLimiterStore): void {
  activeSignupRateLimiterStore = store;
}

export function setLoginRateLimiterStore(store: RateLimiterStore): void {
  activeLoginRateLimiterStore = store;
}

export function createRedisSignupRateLimiterStore(
  client: RedisRateLimitClient
): RateLimiterStore {
  return new RedisRateLimiterStore(
    client,
    SIGNUP_RATE_LIMIT_MAX_REQUESTS,
    AUTH_RATE_LIMIT_WINDOW_MS
  );
}

export function createRedisLoginRateLimiterStore(
  client: RedisRateLimitClient
): RateLimiterStore {
  return new RedisRateLimiterStore(
    client,
    LOGIN_RATE_LIMIT_MAX_REQUESTS,
    AUTH_RATE_LIMIT_WINDOW_MS
  );
}

export const signupRateLimiter = createRateLimiter({
  windowMs: AUTH_RATE_LIMIT_WINDOW_MS,
  maxRequests: SIGNUP_RATE_LIMIT_MAX_REQUESTS,
  keyPrefix: "auth:signup",
  message: "Too many signup attempts. Please try again later.",
  getStore: () => activeSignupRateLimiterStore,
});

export const loginRateLimiter = createRateLimiter({
  windowMs: AUTH_RATE_LIMIT_WINDOW_MS,
  maxRequests: LOGIN_RATE_LIMIT_MAX_REQUESTS,
  keyPrefix: "auth:login",
  message: "Too many login attempts. Please try again later.",
  getStore: () => activeLoginRateLimiterStore,
});
