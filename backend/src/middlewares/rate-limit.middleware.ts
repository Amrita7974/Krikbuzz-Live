import type { NextFunction, Request, Response } from "express";
import { createTooManyRequestsError } from "../utils/errors";

export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix?: string;
  message?: string;
  keyGenerator?: (req: Request) => string;
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

/**
 * Zero-dependency fixed-window in-memory rate limiter for single-instance setups.
 * Replace the backing Map with Redis in horizontally scaled deployments.
 */
export function createRateLimiter(options: RateLimitOptions) {
  const {
    windowMs,
    maxRequests,
    keyPrefix = "default",
    message = "Too many requests. Please try again later.",
    keyGenerator = (req) => req.ip ?? req.socket.remoteAddress ?? "unknown",
  } = options;

  const buckets = new Map<string, RateLimitBucket>();

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, Math.max(windowMs, 60_000));
  cleanupTimer.unref?.();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = `${keyPrefix}:${keyGenerator(req)}`;
    let bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;

    const remaining = Math.max(0, maxRequests - bucket.count);
    const resetSeconds = Math.ceil((bucket.resetAt - now) / 1000);

    res.setHeader("X-RateLimit-Limit", String(maxRequests));
    res.setHeader("X-RateLimit-Remaining", String(remaining));
    res.setHeader("X-RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > maxRequests) {
      res.setHeader("Retry-After", String(Math.max(1, resetSeconds)));
      next(createTooManyRequestsError(message));
      return;
    }

    next();
  };
}

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

export const signupRateLimiter = createRateLimiter({
  windowMs: FIFTEEN_MINUTES_MS,
  maxRequests: 10,
  keyPrefix: "auth:signup",
  message: "Too many signup attempts. Please try again later.",
});

export const loginRateLimiter = createRateLimiter({
  windowMs: FIFTEEN_MINUTES_MS,
  maxRequests: 20,
  keyPrefix: "auth:login",
  message: "Too many login attempts. Please try again later.",
});
