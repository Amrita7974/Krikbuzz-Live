import http from "node:http";
import { defaultAskMatchService } from "./ai/ask-match.service";
import { defaultCommentaryService } from "./ai/commentary.service";
import { defaultInningsSummaryService } from "./ai/innings-summary.service";
import { defaultModerationService } from "./ai/moderation.service";
import { app } from "./app";
import { disconnectDatabase } from "./config/database";
import { env } from "./config/env";
import { configureDefaultAiRuntime } from "./controllers/ai.controller";
import { configureDefaultEngagementRuntime } from "./controllers/engagement.controller";
import {
  configureDefaultMatchRuntime,
  defaultSimulatorManager,
} from "./controllers/match.controller";
import {
  createRedisAskRateLimiterStore,
  setAskRateLimiterStore,
} from "./middlewares/ask-rate-limit.middleware";
import {
  RedisChatRateLimiterStore,
  setChatRateLimiterStore,
} from "./middlewares/chat-rate-limit.middleware";
import {
  createRedisLoginRateLimiterStore,
  createRedisSignupRateLimiterStore,
  setLoginRateLimiterStore,
  setSignupRateLimiterStore,
} from "./middlewares/rate-limit.middleware";
import { prismaAiRepository } from "./repositories/ai.repository";
import { prismaEngagementRepository } from "./repositories/engagement.repository";
import {
  MAX_BALLS_REPLAY_LIMIT,
  prismaMatchRepository,
} from "./repositories/match.repository";
import { createAiIntelligenceService } from "./services/ai-intelligence.service";
import { createEngagementService } from "./services/engagement.service";
import { createMatchService } from "./services/match.service";
import {
  createSimulatorMetricsLogger,
  DEFAULT_SIMULATOR_INTERVAL_MS,
} from "./simulator/ball.simulator";
import {
  LocalOnlyLease,
  RedisDistributedLease,
} from "./simulator/distributed-lease";
import { DEMO_MATCH_ID } from "./simulator/match-rosters";
import { formatSafeError } from "./utils/redact";
import {
  attachWebSocketServer,
  closeWebSocketServer,
  createRedisMatchEventBus,
  defaultMatchEventBus,
  WS_PATH,
  type MatchEventBus,
} from "./websocket";

let activeEventBus: MatchEventBus = defaultMatchEventBus;
let isShuttingDown = false;
let demoBootstrapTimer: NodeJS.Timeout | null = null;
let realtimeMode: "redis" | "in-memory-single-instance" =
  "in-memory-single-instance";

async function initializeRealtimeTransport(): Promise<void> {
  if (!env.REDIS_URL) {
    if (env.NODE_ENV === "production") {
      throw new Error(
        "REDIS_URL is required in production for cross-instance fan-out and simulator leasing"
      );
    }
    console.warn(
      "[REALTIME] REDIS_URL not configured — running SINGLE-INSTANCE in-memory pub/sub, local lease, and in-memory auth/chat/ask rate limiter fallback (development only; not safe for multi-instance deployments)."
    );
    defaultSimulatorManager.setLeaseFactory(
      (matchId) => new LocalOnlyLease(matchId, env.SIMULATOR_LEASE_TTL_MS)
    );
    return;
  }

  try {
    const { eventBus, leaseClient } = await createRedisMatchEventBus(
      env.REDIS_URL,
      env.INSTANCE_ID
    );
    activeEventBus = eventBus;
    realtimeMode = "redis";
    defaultSimulatorManager.setLeaseFactory(
      (matchId) =>
        new RedisDistributedLease({
          client: leaseClient,
          matchId,
          instanceId: env.INSTANCE_ID,
          ttlMs: env.SIMULATOR_LEASE_TTL_MS,
        })
    );
    setChatRateLimiterStore(new RedisChatRateLimiterStore(leaseClient));
    setAskRateLimiterStore(createRedisAskRateLimiterStore(leaseClient));
    setSignupRateLimiterStore(createRedisSignupRateLimiterStore(leaseClient));
    setLoginRateLimiterStore(createRedisLoginRateLimiterStore(leaseClient));
    console.log(
      `[REALTIME] Redis Pub/Sub, distributed simulator lease, and Redis auth/chat/ask rate limiters active (instance=${env.INSTANCE_ID})`
    );
  } catch (error) {
    if (env.NODE_ENV === "production") {
      throw new Error(
        `Failed to connect to Redis in production: ${formatSafeError(error)}`,
        { cause: error }
      );
    }
    console.warn(
      `[REALTIME] Redis unavailable (${formatSafeError(error)}) — falling back to SINGLE-INSTANCE in-memory pub/sub for development only.`
    );
    defaultSimulatorManager.setLeaseFactory(
      (matchId) => new LocalOnlyLease(matchId, env.SIMULATOR_LEASE_TTL_MS)
    );
  }
}

async function main(): Promise<void> {
  await initializeRealtimeTransport();

  const aiIntelligenceService = createAiIntelligenceService({
    aiRepository: prismaAiRepository,
    commentaryService: defaultCommentaryService,
    askMatchService: defaultAskMatchService,
    inningsSummaryService: defaultInningsSummaryService,
    eventBus: activeEventBus,
  });
  configureDefaultAiRuntime(aiIntelligenceService);

  const matchService = createMatchService({
    matchRepository: prismaMatchRepository,
    eventBus: activeEventBus,
    onBallCommitted: (matchId, ballEvent) => {
      aiIntelligenceService.enqueueBallCommentary(matchId, ballEvent);
    },
    onInningsCompleted: (matchId, inningsNumber) => {
      aiIntelligenceService.enqueueInningsSummary(matchId, inningsNumber);
    },
  });
  // Ensure admin POST /api/matches/:id/simulate and the simulator share the active event bus.
  configureDefaultMatchRuntime(matchService);
  defaultSimulatorManager.setOnTickMetrics(createSimulatorMetricsLogger());

  const engagementService = createEngagementService({
    engagementRepository: prismaEngagementRepository,
    moderationService: defaultModerationService,
    eventBus: activeEventBus,
  });
  configureDefaultEngagementRuntime(engagementService);

  if (!defaultModerationService.isLiveAiConfigured()) {
    console.warn(
      "[MODERATION] GEMINI_API_KEY not configured — using deterministic abuse-filter fallback (live AI moderation not active)."
    );
  }
  if (!defaultCommentaryService.isLiveAiConfigured()) {
    console.warn(
      "[AI] GEMINI_API_KEY not configured — AI commentary, Ask the Match, and innings summaries are unavailable (no fabricated AI output will be generated)."
    );
  }

  const server = http.createServer(app);
  attachWebSocketServer(server, {
    eventBus: activeEventBus,
    replayBatchSize: MAX_BALLS_REPLAY_LIMIT,
    fetchMissedBalls: (matchId, since) =>
      matchService.getBallEventsSince(matchId, since),
  });

  async function bootstrapDemoMatch(attempt = 0): Promise<void> {
    if (isShuttingDown) return;
    try {
      await matchService.ensureDemoMatch();
      if (process.env.DISABLE_DEMO_SIMULATOR !== "true") {
        defaultSimulatorManager.start(
          DEMO_MATCH_ID,
          DEFAULT_SIMULATOR_INTERVAL_MS
        );
        console.log(
          `[Krikbuzz Live SIM] Demo match '${DEMO_MATCH_ID}' simulator registered (${DEFAULT_SIMULATOR_INTERVAL_MS}ms interval, mode=${realtimeMode})`
        );
      }
    } catch (error) {
      const delayMs = Math.min(3_000 * Math.pow(2, Math.min(attempt, 4)), 30_000);
      console.error(
        `[Krikbuzz Live SIM] Demo init failed (retry in ${delayMs}ms):`,
        formatSafeError(error)
      );
      demoBootstrapTimer = setTimeout(() => {
        demoBootstrapTimer = null;
        void bootstrapDemoMatch(attempt + 1);
      }, delayMs);
      demoBootstrapTimer.unref?.();
    }
  }

  server.listen(env.PORT, () => {
    console.log(
      `[Krikbuzz Live API] Listening on http://localhost:${env.PORT} (${env.NODE_ENV}, realtime=${realtimeMode})`
    );
    console.log(
      `[Krikbuzz Live WS]  Ready on ws://localhost:${env.PORT}${WS_PATH}?matchId=<id>&since=0`
    );
    void bootstrapDemoMatch();
  });

  const shutdown = async (signal: string): Promise<void> => {
    if (isShuttingDown) return;
    isShuttingDown = true;

    console.log(
      `[Krikbuzz Live] Received ${signal}. Shutting down gracefully...`
    );

    if (demoBootstrapTimer) {
      clearTimeout(demoBootstrapTimer);
      demoBootstrapTimer = null;
    }

    try {
      await defaultSimulatorManager.stopAll();
      await closeWebSocketServer();
      await activeEventBus.close();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      await disconnectDatabase();
      process.exit(0);
    } catch (error) {
      console.error(
        "[Krikbuzz Live] Error during shutdown:",
        formatSafeError(error)
      );
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("[Krikbuzz Live] Fatal startup error:", formatSafeError(error));
  process.exit(1);
});
