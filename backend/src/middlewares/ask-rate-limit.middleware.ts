import type { NextFunction, Request, Response } from "express";
import { createTooManyRequestsError } from "../utils/errors";
import { formatSafeError } from "../utils/redact";
import {
  InMemoryChatRateLimiterStore,
  RedisChatRateLimiterStore,
  type ChatRateLimiterStore,
  type RedisRateLimitClient,
} from "./chat-rate-limit.middleware";

export const ASK_RATE_LIMIT_MAX_REQUESTS = 10;
export const ASK_RATE_LIMIT_WINDOW_MS = 60_000;

export function createAskRateLimitMiddleware(
  getStore: () => ChatRateLimiterStore
) {
  return async (
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> => {
    const actorKey = req.user?.id
      ? `ask:user:${req.user.id}`
      : `ask:ip:${req.ip || req.socket.remoteAddress || "unknown"}`;

    try {
      const result = await getStore().consume(actorKey);
      res.setHeader("X-RateLimit-Limit", String(result.limit));
      res.setHeader("X-RateLimit-Remaining", String(result.remaining));
      res.setHeader("X-RateLimit-Reset", String(result.resetUnixSeconds));

      if (!result.allowed) {
        res.setHeader("Retry-After", String(result.retryAfterSeconds));
        next(
          createTooManyRequestsError(
            `Ask the Match rate limit exceeded: max ${result.limit} questions per minute. Try again in ${result.retryAfterSeconds}s.`
          )
        );
        return;
      }

      next();
    } catch (error) {
      console.error("[ASK RATE LIMIT] Store error:", formatSafeError(error));
      next(
        createTooManyRequestsError(
          "Ask the Match rate limiter temporarily unavailable. Please retry shortly."
        )
      );
    }
  };
}

let activeAskRateLimiterStore: ChatRateLimiterStore =
  new InMemoryChatRateLimiterStore(
    ASK_RATE_LIMIT_MAX_REQUESTS,
    ASK_RATE_LIMIT_WINDOW_MS
  );

export function setAskRateLimiterStore(store: ChatRateLimiterStore): void {
  activeAskRateLimiterStore = store;
}

export function createRedisAskRateLimiterStore(
  client: RedisRateLimitClient
): ChatRateLimiterStore {
  return new RedisChatRateLimiterStore(
    client,
    ASK_RATE_LIMIT_MAX_REQUESTS,
    ASK_RATE_LIMIT_WINDOW_MS
  );
}

export const askRateLimiter = createAskRateLimitMiddleware(
  () => activeAskRateLimiterStore
);
