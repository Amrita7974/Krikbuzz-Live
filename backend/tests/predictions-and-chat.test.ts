import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import {
  DeterministicModerationService,
  GeminiModerationService,
} from "../src/ai/moderation.service";
import { createEngagementController } from "../src/controllers/engagement.controller";
import { createMatchController } from "../src/controllers/match.controller";
import {
  createAuthenticateMiddleware,
  createChatRateLimitMiddleware,
  errorMiddleware,
  InMemoryChatRateLimiterStore,
  notFoundMiddleware,
  RedisChatRateLimiterStore,
  requireAdmin,
  requireFan,
} from "../src/middlewares";
import type {
  ChatMessageDto,
  EngagementRepository,
  LeaderboardEntryDto,
  PredictionDto,
  SaveApprovedChatInput,
  SubmitPredictionInput,
} from "../src/repositories/engagement.repository";
import { createMatchRouter } from "../src/routes/match.routes";
import { createEngagementService } from "../src/services/engagement.service";
import {
  calculatePredictionPoints,
  checkOverPredictionEligibility,
  resolveBucketFromRuns,
  type ApiPredictionBucket,
} from "../src/services/prediction-scoring.service";
import { SimulatorManager } from "../src/simulator/ball.simulator";
import { AppError, createConflictError, createNotFoundError } from "../src/utils/errors";
import { InMemoryMatchEventBus, type WsServerEvent } from "../src/websocket";

const TEST_JWT_SECRET = "phase4-predictions-chat-test-secret-32c!!";

class InMemoryEngagementRepository implements EngagementRepository {
  matches = new Map<
    string,
    {
      status: string;
      currentInnings: number;
      currentOver: number;
      currentBall: number;
      oversPerInnings: number;
      startedOvers: Set<string>;
    }
  >();
  users = new Map<string, { name: string; email: string; role: "fan" | "admin" }>();
  predictions: PredictionDto[] = [];
  chatMessages: ChatMessageDto[] = [];
  private seq = 0;
  private lockChain: Promise<void> = Promise.resolve();

  reset(): void {
    this.matches.clear();
    this.users.clear();
    this.predictions = [];
    this.chatMessages = [];
    this.seq = 0;

    this.matches.set("demo", {
      status: "LIVE",
      currentInnings: 1,
      currentOver: 2,
      currentBall: 0,
      oversPerInnings: 20,
      startedOvers: new Set(["1:1"]),
    });
    this.matches.set("other", {
      status: "LIVE",
      currentInnings: 1,
      currentOver: 1,
      currentBall: 0,
      oversPerInnings: 20,
      startedOvers: new Set(),
    });

    this.users.set("fan-1", {
      name: "Aarav",
      email: "aarav-private@example.com",
      role: "fan",
    });
    this.users.set("fan-2", {
      name: "Bhavna",
      email: "bhavna-private@example.com",
      role: "fan",
    });
    this.users.set("fan-3", {
      name: "Chetan",
      email: "chetan-private@example.com",
      role: "fan",
    });
    this.users.set("admin-1", {
      name: "Admin",
      email: "admin-private@example.com",
      role: "admin",
    });
  }

  async matchExists(matchId: string): Promise<boolean> {
    return this.matches.has(matchId);
  }

  async submitPrediction(input: SubmitPredictionInput): Promise<PredictionDto> {
    const prev = this.lockChain;
    let release!: () => void;
    this.lockChain = new Promise((resolve) => {
      release = resolve;
    });
    await prev;

    try {
      const match = this.matches.get(input.matchId);
      if (!match) throw createNotFoundError("Match not found");

      const eligibility = checkOverPredictionEligibility({
        matchStatus: match.status,
        currentInnings: match.currentInnings,
        currentOver: match.currentOver,
        currentBall: match.currentBall,
        oversPerInnings: match.oversPerInnings,
        targetInnings: input.innings,
        targetOver: input.over,
        targetOverHasDeliveries: match.startedOvers.has(
          `${input.innings}:${input.over}`
        ),
        isDemoMatch: input.matchId === "demo",
      });

      if (!eligibility.open) {
        throw new AppError(eligibility.statusCode, eligibility.reason, {
          code: eligibility.code,
        });
      }

      const duplicate = this.predictions.find(
        (p) =>
          p.matchId === input.matchId &&
          p.userId === input.userId &&
          p.innings === input.innings &&
          p.over === input.over
      );
      if (duplicate) {
        throw createConflictError(
          "You have already submitted a prediction for this over."
        );
      }

      this.seq += 1;
      const saved: PredictionDto = {
        id: `pred-${this.seq}`,
        matchId: input.matchId,
        userId: input.userId,
        innings: input.innings,
        over: input.over,
        bucket: input.bucket,
        points: null,
        status: "open",
        lockedAt: null,
        scoredAt: null,
        createdAt: new Date().toISOString(),
      };
      this.predictions.push(saved);
      return saved;
    } finally {
      release();
    }
  }

  scoreCompletedOver(
    matchId: string,
    innings: number,
    over: number,
    actualOverRuns: number
  ): void {
    const scoredAt = new Date().toISOString();
    for (const p of this.predictions) {
      if (
        p.matchId === matchId &&
        p.innings === innings &&
        p.over === over &&
        p.scoredAt === null
      ) {
        p.points = calculatePredictionPoints(p.bucket, actualOverRuns).points;
        p.scoredAt = scoredAt;
        p.lockedAt = scoredAt;
        p.status = "scored";
      }
    }
  }

  async getUserPredictions(
    matchId: string,
    userId: string
  ): Promise<PredictionDto[] | null> {
    if (!this.matches.has(matchId)) return null;
    return this.predictions.filter(
      (p) => p.matchId === matchId && p.userId === userId
    );
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntryDto[] | null> {
    if (!this.matches.has(matchId)) return null;
    const grouped = new Map<
      string,
      {
        userId: string;
        userName: string;
        totalPoints: number;
        predictionsCount: number;
        exactHits: number;
        adjacentHits: number;
        scoredCount: number;
      }
    >();

    for (const p of this.predictions) {
      if (p.matchId !== matchId) continue;
      const user = this.users.get(p.userId);
      if (!user) continue;
      const entry = grouped.get(p.userId) ?? {
        userId: p.userId,
        userName: user.name,
        totalPoints: 0,
        predictionsCount: 0,
        exactHits: 0,
        adjacentHits: 0,
        scoredCount: 0,
      };
      entry.predictionsCount += 1;
      if (p.scoredAt !== null) {
        entry.scoredCount += 1;
        entry.totalPoints += p.points ?? 0;
        if (p.points === 10) entry.exactHits += 1;
        if (p.points === 3) entry.adjacentHits += 1;
      }
      grouped.set(p.userId, entry);
    }

    const sorted = [...grouped.values()].sort(
      (a, b) =>
        b.totalPoints - a.totalPoints ||
        b.exactHits - a.exactHits ||
        b.adjacentHits - a.adjacentHits ||
        a.scoredCount - b.scoredCount ||
        a.userName.localeCompare(b.userName) ||
        a.userId.localeCompare(b.userId)
    );

    return sorted.map((row, idx) => ({
      rank: idx + 1,
      userId: row.userId,
      userName: row.userName,
      totalPoints: row.totalPoints,
      predictionsCount: row.predictionsCount,
      exactHits: row.exactHits,
      adjacentHits: row.adjacentHits,
      accuracyPercent:
        row.scoredCount > 0
          ? Math.round(((row.exactHits * 100) / row.scoredCount) * 10) / 10
          : 0,
    }));
  }

  async saveApprovedChatMessage(
    input: SaveApprovedChatInput
  ): Promise<ChatMessageDto> {
    this.seq += 1;
    const user = this.users.get(input.userId)!;
    const saved: ChatMessageDto = {
      id: `chat-${this.seq}`,
      matchId: input.matchId,
      userId: input.userId,
      userName: user.name,
      userRole: user.role,
      text: input.text,
      createdAt: new Date().toISOString(),
    };
    this.chatMessages.push(saved);
    return saved;
  }

  async getApprovedChatMessages(
    matchId: string,
    limit: number
  ): Promise<ChatMessageDto[] | null> {
    if (!this.matches.has(matchId)) return null;
    return this.chatMessages
      .filter((m) => m.matchId === matchId)
      .slice(-limit);
  }
}

describe("Phase 4 Prediction scoring rules", () => {
  it("resolves buckets and awards exact (10), adjacent (3), and wrong (0) points including edge cases", () => {
    assert.equal(resolveBucketFromRuns(0), "0-5");
    assert.equal(resolveBucketFromRuns(5), "0-5");
    assert.equal(resolveBucketFromRuns(6), "6-10");
    assert.equal(resolveBucketFromRuns(10), "6-10");
    assert.equal(resolveBucketFromRuns(11), "11+");
    assert.equal(resolveBucketFromRuns(24), "11+");

    assert.equal(calculatePredictionPoints("0-5", 3).points, 10);
    assert.equal(calculatePredictionPoints("0-5", 8).points, 3);
    assert.equal(calculatePredictionPoints("0-5", 12).points, 0);

    assert.equal(calculatePredictionPoints("6-10", 10).points, 10);
    assert.equal(calculatePredictionPoints("6-10", 4).points, 3);
    assert.equal(calculatePredictionPoints("6-10", 11).points, 3);

    assert.equal(calculatePredictionPoints("11+", 15).points, 10);
    assert.equal(calculatePredictionPoints("11+", 7).points, 3);
    assert.equal(calculatePredictionPoints("11+", 2).points, 0);
  });

  it("locks over immediately once started and rejects invalid overs", () => {
    assert.equal(
      checkOverPredictionEligibility({
        matchStatus: "LIVE",
        currentInnings: 1,
        currentOver: 2,
        currentBall: 0,
        oversPerInnings: 20,
        targetInnings: 1,
        targetOver: 2,
        targetOverHasDeliveries: false,
      }).open,
      true
    );

    assert.equal(
      checkOverPredictionEligibility({
        matchStatus: "LIVE",
        currentInnings: 1,
        currentOver: 2,
        currentBall: 1,
        oversPerInnings: 20,
        targetInnings: 1,
        targetOver: 2,
        targetOverHasDeliveries: true,
      }).open,
      false
    );

    assert.equal(
      checkOverPredictionEligibility({
        matchStatus: "LIVE",
        currentInnings: 1,
        currentOver: 2,
        currentBall: 0,
        oversPerInnings: 20,
        targetInnings: 1,
        targetOver: 21,
        targetOverHasDeliveries: false,
      }).open,
      false
    );
  });
});

describe("Phase 4 Predictions, Leaderboard, Chat, Rate Limit & Moderation APIs", () => {
  const repo = new InMemoryEngagementRepository();
  const eventBus = new InMemoryMatchEventBus();
  let chatLimiterStore = new InMemoryChatRateLimiterStore(5, 10_000);
  let server: http.Server;
  let baseUrl = "";
  let fan1Token = "";
  let fan2Token = "";
  let fan3Token = "";
  let adminToken = "";

  const signToken = (sub: string, email: string, role: "fan" | "admin") =>
    jwt.sign({ sub, email, role }, TEST_JWT_SECRET, {
      algorithm: "HS256",
      expiresIn: "1h",
    });

  before(async () => {
    const authenticate = createAuthenticateMiddleware(TEST_JWT_SECRET);
    const engagementService = createEngagementService({
      engagementRepository: repo,
      moderationService: new DeterministicModerationService(),
      eventBus,
    });
    const engagementController = createEngagementController(engagementService);
    const matchController = createMatchController(
      {
        listMatches: async () => [],
        getMatchDetail: async () => {
          throw createNotFoundError();
        },
        getBallsSince: async () => [],
        simulateSingleBall: async () => {
          throw new Error("unused");
        },
      },
      new SimulatorManager(async () => {
        throw new Error("unused");
      })
    );

    const app = express();
    app.use(express.json());
    app.use(
      "/api/matches",
      createMatchRouter(matchController, {
        authenticate,
        requireAdmin,
        requireFan,
        chatRateLimiter: createChatRateLimitMiddleware(() => chatLimiterStore),
        engagementController,
      })
    );
    app.use(notFoundMiddleware);
    app.use(errorMiddleware);

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    fan1Token = signToken("fan-1", "aarav-private@example.com", "fan");
    fan2Token = signToken("fan-2", "bhavna-private@example.com", "fan");
    fan3Token = signToken("fan-3", "chetan-private@example.com", "fan");
    adminToken = signToken("admin-1", "admin-private@example.com", "admin");
  });

  beforeEach(() => {
    repo.reset();
    chatLimiterStore = new InMemoryChatRateLimiterStore(5, 10_000);
  });

  after(async () => {
    await eventBus.close();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("enforces FAN-only auth, bucket validation, locked overs, and concurrent duplicate protection", async () => {
    const unauth = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ innings: 1, over: 2, bucket: "6-10" }),
    });
    assert.equal(unauth.status, 401);

    const admin = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ innings: 1, over: 2, bucket: "6-10" }),
    });
    assert.equal(admin.status, 403);

    const badBucket = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fan1Token}`,
      },
      body: JSON.stringify({ innings: 1, over: 2, bucket: "15-20" }),
    });
    assert.equal(badBucket.status, 400);

    const lockedOver = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fan1Token}`,
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket: "6-10" }),
    });
    assert.equal(lockedOver.status, 409);

    // Concurrent duplicate submission race: exactly one 201 and one 409.
    const [resA, resB] = await Promise.all([
      fetch(`${baseUrl}/api/matches/demo/predictions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fan1Token}`,
        },
        body: JSON.stringify({ innings: 1, over: 2, bucket: "6-10" }),
      }),
      fetch(`${baseUrl}/api/matches/demo/predictions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${fan1Token}`,
        },
        body: JSON.stringify({ innings: 1, over: 2, bucket: "11+" }),
      }),
    ]);
    assert.deepEqual([resA.status, resB.status].sort(), [201, 409]);
  });

  it("scores completed overs only, ranks deterministically with tie-breakers, and omits private user fields", async () => {
    const emptyRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    assert.equal(emptyRes.status, 200);
    assert.deepEqual(await emptyRes.json(), { leaderboard: [] });

    const submit = (token: string, over: number, bucket: ApiPredictionBucket) =>
      fetch(`${baseUrl}/api/matches/demo/predictions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ innings: 1, over, bucket }),
      });

    await submit(fan1Token, 2, "6-10");
    await submit(fan2Token, 2, "0-5");
    await submit(fan3Token, 2, "11+");
    await submit(fan2Token, 3, "6-10"); // incomplete over 3 must stay unscored

    // Score over 2 with 8 runs -> fan1 exact (10), fan2 adjacent (3), fan3 adjacent (3).
    repo.scoreCompletedOver("demo", 1, 2, 8);

    const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    assert.equal(lbRes.status, 200);
    const lbText = await lbRes.text();
    assert.equal(lbText.includes("private@example.com"), false);
    assert.equal(lbText.includes("passwordHash"), false);

    const lbBody = JSON.parse(lbText) as { leaderboard: LeaderboardEntryDto[] };
    assert.equal(lbBody.leaderboard.length, 3);
    assert.equal(lbBody.leaderboard[0].userName, "Aarav");
    assert.equal(lbBody.leaderboard[0].totalPoints, 10);
    assert.equal(lbBody.leaderboard[0].exactHits, 1);
    // Bhavna and Chetan tied at 3 pts, 0 exact, 1 adjacent, 1 scored -> alphabetical Bhavna before Chetan.
    assert.equal(lbBody.leaderboard[1].userName, "Bhavna");
    assert.equal(lbBody.leaderboard[2].userName, "Chetan");

    // Incomplete over 3 prediction for Bhavna must remain unscored.
    const myPredsRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      headers: { Authorization: `Bearer ${fan2Token}` },
    });
    const myPreds = (await myPredsRes.json()) as { predictions: PredictionDto[] };
    assert.equal(myPreds.predictions.find((p) => p.over === 3)?.points, null);
  });

  it("persists approved chat, broadcasts per match, blocks abuse with 422, and enforces 5/10s per-user rate limit", async () => {
    const demoEvents: WsServerEvent[] = [];
    const otherEvents: WsServerEvent[] = [];
    const offDemo = eventBus.subscribe("demo", (e) => demoEvents.push(e));
    const offOther = eventBus.subscribe("other", (e) => otherEvents.push(e));

    try {
      const post = (token: string, text: string, matchId = "demo") =>
        fetch(`${baseUrl}/api/matches/${matchId}/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ text }),
        });

      assert.equal((await post("", "Hello")).status, 401);
      assert.equal((await post(adminToken, "Admin msg")).status, 403);
      assert.equal((await post(fan1Token, "   ")).status, 400);

      // Abusive message -> 422, NOT persisted, NOT broadcast.
      const abusive = await post(fan1Token, "you are an asshole");
      assert.equal(abusive.status, 422);
      assert.equal(((await abusive.json()) as { code: string }).code, "MODERATION_REJECTED");
      assert.equal(repo.chatMessages.length, 0);
      assert.equal(demoEvents.length, 0);

      // Remaining 4 allowed requests for fan-1 (abusive attempt counted against rate limit = 5/10s total).
      // Wait: reset limiter bucket cleanly first to test exact 5 allowed + 6th -> 429.
      chatLimiterStore = new InMemoryChatRateLimiterStore(5, 10_000);
      for (let i = 1; i <= 5; i += 1) {
        const res = await post(fan1Token, `Great shot #${i}!`);
        assert.equal(res.status, 201);
        const body = (await res.json()) as { message: ChatMessageDto };
        assert.equal(body.message.userName, "Aarav");
        assert.equal("email" in body.message, false);
      }

      // 6th message within 10s -> 429 RATE_LIMITED with Retry-After.
      const throttled = await post(fan1Token, "Sixth message");
      assert.equal(throttled.status, 429);
      assert.ok(throttled.headers.get("retry-after"));

      // Rate limit is isolated per user: fan-2 can still post!
      const fan2Res = await post(fan2Token, "What a chase!");
      assert.equal(fan2Res.status, 201);

      // Verify match isolation on broadcast.
      assert.equal(demoEvents.length, 6);
      assert.equal(otherEvents.length, 0);

      // Verify history retrieval does not leak private data.
      const historyRes = await fetch(`${baseUrl}/api/matches/demo/chat?limit=20`);
      assert.equal(historyRes.status, 200);
      const historyText = await historyRes.text();
      assert.equal(historyText.includes("private@example.com"), false);
      assert.equal(
        (JSON.parse(historyText) as { messages: ChatMessageDto[] }).messages.length,
        6
      );
    } finally {
      offDemo();
      offOther();
    }
  });

  it("fails closed when Gemini moderation provider throws or times out", async () => {
    const gemini = new GeminiModerationService({
      apiKey: "fake-key-for-unit-test",
      fetchFn: async () => {
        throw new Error("Upstream timeout");
      },
    });
    const res = await gemini.reviewMessage("Great bowling spell!");
    assert.equal(res.allowed, false);
    assert.equal(res.providerUnavailable, true);
  });

  it("RedisChatRateLimiterStore enforces atomic 5/10s limit via Lua eval", async () => {
    const counts = new Map<string, number>();
    const store = new RedisChatRateLimiterStore(
      {
        eval: async (_script, options) => {
          const key = options.keys[0];
          const next = (counts.get(key) ?? 0) + 1;
          counts.set(key, next);
          return [next, 9500];
        },
      },
      5,
      10_000
    );

    for (let i = 1; i <= 5; i += 1) {
      assert.equal((await store.consume("u1")).allowed, true);
    }
    const sixth = await store.consume("u1");
    assert.equal(sixth.allowed, false);
    assert.equal(sixth.remaining, 0);
    assert.equal(sixth.retryAfterSeconds, 10);
    assert.equal((await store.consume("u2")).allowed, true);
  });
});
