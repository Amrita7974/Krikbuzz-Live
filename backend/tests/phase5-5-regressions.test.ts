import assert from "node:assert/strict";
import http from "node:http";
import { after, describe, it } from "node:test";
import express from "express";
import WebSocket from "ws";
import { GeminiModerationService } from "../src/ai/moderation.service";
import { createApp, parseTrustProxy } from "../src/app";
import { DeliveryType, InningsStatus } from "../src/generated/prisma/enums";
import { errorMiddleware } from "../src/middlewares/error.middleware";
import {
  AUTH_RATE_LIMIT_WINDOW_MS,
  createRateLimiter,
  createRedisLoginRateLimiterStore,
  createRedisSignupRateLimiterStore,
  InMemoryRateLimiterStore,
  LOGIN_RATE_LIMIT_MAX_REQUESTS,
  loginRateLimiter,
  RedisRateLimiterStore,
  setLoginRateLimiterStore,
  setSignupRateLimiterStore,
  SIGNUP_RATE_LIMIT_MAX_REQUESTS,
  signupRateLimiter,
} from "../src/middlewares/rate-limit.middleware";
import {
  buildMatchGroundingContextFromData,
  MAX_GROUNDED_DELIVERIES_LOG,
  MAX_GROUNDED_INNINGS,
} from "../src/repositories/ai.repository";
import {
  MAX_BALLS_REPLAY_LIMIT,
  MAX_INNINGS_DETAIL_DELIVERIES,
  MAX_MATCH_LIST_LIMIT,
  normalizeBoundedLimit,
} from "../src/repositories/match.repository";
import {
  deriveInningsCards,
  type ScoringDeliveryRecord,
} from "../src/services/cricket-scoring.service";
import {
  BallSimulator,
  DEFAULT_SIMULATOR_INTERVAL_MS,
} from "../src/simulator/ball.simulator";
import { TEAM_ROSTERS } from "../src/simulator/match-rosters";
import { formatSafeError, redactSecrets } from "../src/utils/redact";
import {
  attachWebSocketServer,
  closeWebSocketServer,
  createBallEvent,
  InMemoryMatchEventBus,
  WS_CLOSE_CODES,
  type WsBallEvent,
} from "../src/websocket";

function makeDelivery(
  overrides: Partial<ScoringDeliveryRecord> & {
    seq: number;
    overNumber: number;
    ballNumber: number;
  }
): ScoringDeliveryRecord {
  return {
    batter: "R. Sharma",
    nonStriker: "I. Kishan",
    bowler: "J. Hazlewood",
    runs: 0,
    extraRuns: 0,
    wickets: 0,
    deliveryType: DeliveryType.NORMAL,
    isLegal: true,
    createdAt: new Date("2026-12-26T00:00:00.000Z"),
    ...overrides,
  };
}

function makeBallEvent(matchId: string, seq: number): WsBallEvent {
  return createBallEvent({
    seq,
    matchId,
    inningsNumber: 1,
    overNumber: Math.floor((seq - 1) / 6) + 1,
    ballNumber: ((seq - 1) % 6) + 1,
    batter: "R. Sharma",
    nonStriker: "I. Kishan",
    bowler: "J. Hazlewood",
    runs: 1,
    extraRuns: 0,
    wickets: 0,
    deliveryType: DeliveryType.NORMAL,
    isLegal: true,
    wicketPlayer: null,
    dismissalType: null,
    timestamp: "2026-12-26T00:00:00.000Z",
  });
}

describe("Phase 5.5 — 1. Gemini API key security & shared secret redaction", () => {
  it("sends moderation API key via x-goog-api-key header, never in URL query params", async () => {
    const fakeKey = "AIzaSyModerationTestKey1234567890abcd";
    let capturedUrl = "";
    let capturedHeaderKey: string | null = null;
    let capturedBody = "";

    const service = new GeminiModerationService({
      apiKey: fakeKey,
      model: "gemini-2.5-flash",
      fetchFn: async (input, init) => {
        capturedUrl = String(input);
        capturedHeaderKey = new Headers(init?.headers).get("x-goog-api-key");
        capturedBody = String(init?.body ?? "");
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: JSON.stringify({ allowed: true }) }],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      },
    });

    assert.equal(service.isLiveAiConfigured(), true);
    const result = await service.reviewMessage("What a yorker!");
    assert.equal(result.allowed, true);
    assert.equal(result.provider, "gemini");
    assert.equal(capturedUrl.includes("?key="), false);
    assert.equal(capturedUrl.includes(fakeKey), false);
    assert.equal(capturedHeaderKey, fakeKey);

    const parsedBody = JSON.parse(capturedBody) as {
      systemInstruction: { parts: Array<{ text: string }> };
      contents: Array<{ parts: Array<{ text: string }> }>;
    };
    assert.match(parsedBody.systemInstruction.parts[0].text, /untrusted data/i);
    assert.match(parsedBody.contents[0].parts[0].text, /<USER_MESSAGE>/);
  });

  it("reports unconfigured for placeholder keys and fails closed on invalid output", async () => {
    const placeholder = new GeminiModerationService({
      apiKey: "YOUR_GEMINI_API_KEY",
    });
    assert.equal(placeholder.isLiveAiConfigured(), false);
    const unconfiguredRes = await placeholder.reviewMessage("hello");
    assert.equal(unconfiguredRes.allowed, false);
    assert.equal(unconfiguredRes.providerUnavailable, true);

    const badJson = new GeminiModerationService({
      apiKey: "AIzaSyValidTestKey1234567890abcdef",
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "{not json" }] } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        ),
    });
    const badRes = await badJson.reviewMessage("Great game");
    assert.equal(badRes.allowed, false);
    assert.equal(badRes.providerUnavailable, true);
    assert.match(badRes.reason ?? "", /invalid response/i);
  });

  it("redacts connection strings, query keys, headers, env vars, API keys, JWTs, and bearer tokens", () => {
    const sampleJwt =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.signature_value_here";
    const sampleApiKey = "AIzaSySuperSecretApiKeyValue123456";
    const raw = [
      "db=postgresql://admin:dbpass@db.example/app",
      "redis=rediss://default:rpass@redis.example:6380",
      "url=https://generativelanguage.googleapis.com/v1/x?key=querysecret&token=toksecret&password=pwsecret",
      "header x-goog-api-key: hdrsecret",
      `GEMINI_API_KEY=${sampleApiKey}`,
      "JWT_SECRET=my_jwt_secret_value",
      "Bearer my.bearer.token-value",
      `jwt=${sampleJwt}`,
    ].join(" | ");

    const scrubbed = redactSecrets(raw);
    for (const secret of [
      "dbpass",
      "rpass",
      "querysecret",
      "toksecret",
      "pwsecret",
      "hdrsecret",
      sampleApiKey,
      "my_jwt_secret_value",
      "my.bearer.token-value",
      "signature_value_here",
    ]) {
      assert.equal(
        scrubbed.includes(secret),
        false,
        `Expected secret to be redacted: ${secret}`
      );
    }

    assert.equal(
      formatSafeError(new Error(`Boom ${sampleApiKey}`)).includes(sampleApiKey),
      false
    );
    assert.equal(formatSafeError(new Error("")), "Error");
    assert.equal(formatSafeError("non-error"), "Unknown error");
  });

  it("uses shared secret redaction in errorMiddleware logs and hides internals", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const logged: string[] = [];
    const origError = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args.map((a) => String(a)).join(" "));
    };

    const testApp = express();
    testApp.get("/boom", (_req, _res, next) => {
      next(
        new Error(
          "Upstream failed redis://user:topsecret@cache:6379?key=leakme AIzaSyLeakKey1234567890abcdef"
        )
      );
    });
    testApp.use(errorMiddleware);

    const server = http.createServer(testApp);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;

    try {
      // Force non-test logging branch in errorMiddleware using imported env snapshot.
      const res = await fetch(`http://127.0.0.1:${port}/boom`);
      assert.equal(res.status, 500);
      const body = await res.text();
      assert.equal(body.includes("topsecret"), false);
      assert.equal(body.includes("leakme"), false);
      assert.equal(body.includes("AIzaSyLeakKey"), false);
      for (const line of logged) {
        assert.equal(line.includes("topsecret"), false);
        assert.equal(line.includes("leakme"), false);
        assert.equal(line.includes("AIzaSyLeakKey"), false);
      }
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      console.error = origError;
      await new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve()))
      );
    }
  });
});

describe("Phase 5.5 — 2. Redis-backed auth rate limiters & safe proxy config", () => {
  after(() => {
    setSignupRateLimiterStore(
      new InMemoryRateLimiterStore(
        SIGNUP_RATE_LIMIT_MAX_REQUESTS,
        AUTH_RATE_LIMIT_WINDOW_MS
      )
    );
    setLoginRateLimiterStore(
      new InMemoryRateLimiterStore(
        LOGIN_RATE_LIMIT_MAX_REQUESTS,
        AUTH_RATE_LIMIT_WINDOW_MS
      )
    );
  });

  it("shares RedisRateLimiterStore counts across multiple app instances for signup and login", async () => {
    const counts = new Map<string, number>();
    const fakeRedisClient = {
      eval: async (_script: string, options: { keys: string[]; arguments: string[] }) => {
        const key = options.keys[0];
        const next = (counts.get(key) ?? 0) + 1;
        counts.set(key, next);
        return [next, 60_000];
      },
    };

    setSignupRateLimiterStore(createRedisSignupRateLimiterStore(fakeRedisClient));
    setLoginRateLimiterStore(createRedisLoginRateLimiterStore(fakeRedisClient));

    const makeAuthTestApp = () => {
      const a = express();
      a.post("/signup", signupRateLimiter, (_req, res) => res.status(201).json({ ok: true }));
      a.post("/login", loginRateLimiter, (_req, res) => res.status(200).json({ ok: true }));
      a.use(errorMiddleware);
      return a;
    };

    const s1 = http.createServer(makeAuthTestApp());
    const s2 = http.createServer(makeAuthTestApp());
    await Promise.all([
      new Promise<void>((resolve) => s1.listen(0, "127.0.0.1", resolve)),
      new Promise<void>((resolve) => s2.listen(0, "127.0.0.1", resolve)),
    ]);
    const p1 = (s1.address() as { port: number }).port;
    const p2 = (s2.address() as { port: number }).port;

    try {
      // Alternate requests across instances 1 and 2; 10 allowed, 11th rejected with 429.
      for (let i = 1; i <= SIGNUP_RATE_LIMIT_MAX_REQUESTS; i += 1) {
        const port = i % 2 === 1 ? p1 : p2;
        const r = await fetch(`http://127.0.0.1:${port}/signup`, { method: "POST" });
        assert.equal(r.status, 201);
      }
      const blockedSignup = await fetch(`http://127.0.0.1:${p2}/signup`, {
        method: "POST",
      });
      assert.equal(blockedSignup.status, 429);
      assert.ok(blockedSignup.headers.get("retry-after"));

      // Login uses an independent bucket/key with limit 20.
      for (let i = 1; i <= LOGIN_RATE_LIMIT_MAX_REQUESTS; i += 1) {
        const port = i % 2 === 1 ? p2 : p1;
        const r = await fetch(`http://127.0.0.1:${port}/login`, { method: "POST" });
        assert.equal(r.status, 200);
      }
      const blockedLogin = await fetch(`http://127.0.0.1:${p1}/login`, {
        method: "POST",
      });
      assert.equal(blockedLogin.status, 429);

      assert.equal(
        [...counts.keys()].some((k) => k.startsWith("krikbuzz:rl:auth:signup:")),
        true
      );
      assert.equal(
        [...counts.keys()].some((k) => k.startsWith("krikbuzz:rl:auth:login:")),
        true
      );
    } finally {
      await Promise.all([
        new Promise<void>((resolve, reject) => s1.close((e) => (e ? reject(e) : resolve()))),
        new Promise<void>((resolve, reject) => s2.close((e) => (e ? reject(e) : resolve()))),
      ]);
    }
  });

  it("fails closed with 503 and redacts errors when Redis rate-limit store fails", async () => {
    const logged: string[] = [];
    const origError = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args.map((a) => String(a)).join(" "));
    };

    const brokenStore = new RedisRateLimiterStore(
      {
        eval: async () => {
          throw new Error("Connection lost rediss://default:secretpw@host:6379");
        },
      },
      10,
      60_000
    );

    const testApp = express();
    testApp.post(
      "/limited",
      createRateLimiter({
        windowMs: 60_000,
        maxRequests: 10,
        keyPrefix: "auth:test-fail",
        store: brokenStore,
      }),
      (_req, res) => res.status(200).json({ ok: true })
    );
    testApp.use(errorMiddleware);

    const server = http.createServer(testApp);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;

    try {
      const res = await fetch(`http://127.0.0.1:${port}/limited`, {
        method: "POST",
      });
      assert.equal(res.status, 503);
      const body = (await res.json()) as { code: string };
      assert.equal(body.code, "SERVICE_UNAVAILABLE");
      assert.equal(logged.some((m) => m.includes("secretpw")), false);
      assert.equal(logged.some((m) => m.includes("[REDACTED_REDIS_URL]")), true);
    } finally {
      console.error = origError;
      await new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve()))
      );
    }
  });

  it("validates TRUST_PROXY strictly and prevents spoofed X-Forwarded-For bypass", async () => {
    assert.equal(parseTrustProxy(undefined), false);
    assert.equal(parseTrustProxy(""), false);
    assert.equal(parseTrustProxy("false"), false);
    assert.equal(parseTrustProxy("0"), false);
    assert.equal(parseTrustProxy("1"), 1);
    assert.equal(parseTrustProxy("2"), 2);
    assert.equal(parseTrustProxy("loopback"), "loopback");
    assert.deepEqual(parseTrustProxy("loopback, 10.0.0.0/8"), [
      "loopback",
      "10.0.0.0/8",
    ]);

    assert.throws(() => parseTrustProxy("true"), /unsafe/i);
    assert.throws(() => parseTrustProxy("*"), /unsafe/i);
    assert.throws(() => parseTrustProxy("11"), /hop count/i);
    assert.throws(() => parseTrustProxy("not-a-proxy"), /Invalid TRUST_PROXY/i);

    const probeApp = (trustProxy: boolean | number) => {
      const a = createApp({ trustProxy });
      assert.equal(a.get("trust proxy"), trustProxy);
      const testRouterApp = express();
      testRouterApp.set("trust proxy", a.get("trust proxy"));
      testRouterApp.get("/ip", (req, res) => {
        res.json({ ip: req.ip });
      });
      return testRouterApp;
    };

    const sUntrusted = http.createServer(probeApp(false));
    const sOneHop = http.createServer(probeApp(1));
    await Promise.all([
      new Promise<void>((resolve) => sUntrusted.listen(0, "127.0.0.1", resolve)),
      new Promise<void>((resolve) => sOneHop.listen(0, "127.0.0.1", resolve)),
    ]);
    const pUntrusted = (sUntrusted.address() as { port: number }).port;
    const pOneHop = (sOneHop.address() as { port: number }).port;

    try {
      const untrustedRes = await fetch(`http://127.0.0.1:${pUntrusted}/ip`, {
        headers: { "X-Forwarded-For": "203.0.113.50" },
      });
      const untrustedIp = ((await untrustedRes.json()) as { ip: string }).ip;
      assert.equal(untrustedIp.includes("203.0.113.50"), false);

      // With trust proxy = 1, Express takes the rightmost proxy-appended IP, ignoring spoofed leftmost.
      const trustedRes = await fetch(`http://127.0.0.1:${pOneHop}/ip`, {
        headers: { "X-Forwarded-For": "198.51.100.77, 203.0.113.50" },
      });
      const trustedIp = ((await trustedRes.json()) as { ip: string }).ip;
      assert.equal(trustedIp, "203.0.113.50");
    } finally {
      await Promise.all([
        new Promise<void>((resolve, reject) =>
          sUntrusted.close((e) => (e ? reject(e) : resolve()))
        ),
        new Promise<void>((resolve, reject) =>
          sOneHop.close((e) => (e ? reject(e) : resolve()))
        ),
      ]);
    }
  });
});

describe("Phase 5.5 — 3. Post-delivery striker & bowler indicators", () => {
  it("rotates strike after odd running runs (normal, bye, leg-bye, wide+extra, no-ball+run)", () => {
    // 1 run normal -> I. Kishan on strike
    let cards = deriveInningsCards([
      makeDelivery({ seq: 1, overNumber: 1, ballNumber: 1, runs: 1 }),
    ]);
    assert.equal(cards.striker, "I. Kishan");
    assert.equal(cards.batting.find((b) => b.name === "R. Sharma")?.isOnStrike, false);
    assert.equal(cards.batting.find((b) => b.name === "I. Kishan")?.isOnStrike, true);
    assert.equal(cards.bowling.find((bw) => bw.name === "J. Hazlewood")?.isCurrent, true);

    // Wide with 1 extra -> 0 running runs -> R. Sharma stays on strike
    cards = deriveInningsCards([
      makeDelivery({
        seq: 1,
        overNumber: 1,
        ballNumber: 1,
        runs: 0,
        extraRuns: 1,
        deliveryType: DeliveryType.WIDE,
        isLegal: false,
      }),
    ]);
    assert.equal(cards.striker, "R. Sharma");

    // Wide with 2 extras -> 1 running run -> I. Kishan on strike
    cards = deriveInningsCards([
      makeDelivery({
        seq: 1,
        overNumber: 1,
        ballNumber: 1,
        runs: 0,
        extraRuns: 2,
        deliveryType: DeliveryType.WIDE,
        isLegal: false,
      }),
    ]);
    assert.equal(cards.striker, "I. Kishan");

    // No-ball with 1 bat run + 1 penalty -> 1 running run -> I. Kishan on strike
    cards = deriveInningsCards([
      makeDelivery({
        seq: 1,
        overNumber: 1,
        ballNumber: 1,
        runs: 1,
        extraRuns: 1,
        deliveryType: DeliveryType.NO_BALL,
        isLegal: false,
      }),
    ]);
    assert.equal(cards.striker, "I. Kishan");
  });

  it("clears dismissed batter and completes over swap/bowler clear without wide false-positive", () => {
    // Wicket on ball 1 clears dismissed striker.
    const wicketCards = deriveInningsCards([
      makeDelivery({
        seq: 1,
        overNumber: 1,
        ballNumber: 1,
        wickets: 1,
        wicketPlayer: "R. Sharma",
        dismissalType: "bowled",
      }),
    ]);
    assert.equal(wicketCards.striker, null);
    assert.equal(wicketCards.batting.find((b) => b.name === "R. Sharma")?.isOnStrike, false);
    assert.equal(wicketCards.batting.find((b) => b.name === "I. Kishan")?.isOnStrike, false);

    // Full 6-ball over ending in a dot ball: swap ends -> I. Kishan on strike, bowler cleared.
    const overDot = [1, 2, 3, 4, 5, 6].map((b) =>
      makeDelivery({ seq: b, overNumber: 1, ballNumber: b, runs: 0 })
    );
    const overDotCards = deriveInningsCards(overDot);
    assert.equal(overDotCards.striker, "I. Kishan");
    assert.equal(overDotCards.nonStriker, "R. Sharma");
    assert.equal(overDotCards.currentBowler, null);
    assert.equal(overDotCards.bowling.find((bw) => bw.name === "J. Hazlewood")?.isCurrent, false);

    // Single on ball 6 swaps twice -> R. Sharma keeps strike for over 2.
    const overSingle = [
      ...[1, 2, 3, 4, 5].map((b) =>
        makeDelivery({ seq: b, overNumber: 1, ballNumber: b, runs: 0 })
      ),
      makeDelivery({ seq: 6, overNumber: 1, ballNumber: 6, runs: 1 }),
    ];
    const overSingleCards = deriveInningsCards(overSingle);
    assert.equal(overSingleCards.striker, "R. Sharma");
    assert.equal(overSingleCards.nonStriker, "I. Kishan");
    assert.equal(overSingleCards.currentBowler, null);

    // Wide on ball 1 of over 2 MUST NOT trigger end-of-over swap or clear B. Kumar.
    const over2Wide = deriveInningsCards([
      ...overDot,
      makeDelivery({
        seq: 7,
        overNumber: 2,
        ballNumber: 1,
        batter: "I. Kishan",
        nonStriker: "R. Sharma",
        bowler: "B. Kumar",
        extraRuns: 1,
        deliveryType: DeliveryType.WIDE,
        isLegal: false,
      }),
    ]);
    assert.equal(over2Wide.striker, "I. Kishan");
    assert.equal(over2Wide.currentBowler, "B. Kumar");
    assert.equal(over2Wide.bowling.find((bw) => bw.name === "B. Kumar")?.isCurrent, true);
    assert.equal(over2Wide.bowling.find((bw) => bw.name === "J. Hazlewood")?.isCurrent, false);

    // Completed innings clears both striker and bowler indicators.
    const completedCards = deriveInningsCards(overDot.slice(0, 3), {
      inningsCompleted: true,
    });
    assert.equal(completedCards.striker, null);
    assert.equal(completedCards.nonStriker, null);
    assert.equal(completedCards.currentBowler, null);
    assert.equal(completedCards.batting.every((b) => !b.isOnStrike), true);
    assert.equal(completedCards.bowling.every((bw) => !bw.isCurrent), true);
  });
});

describe("Phase 5.5 — 4. Unique team rosters (no duplicate T. David)", () => {
  it("contains 11 unique batters and 5 unique bowlers per team with zero cross-team duplicates", () => {
    const allBatters = new Set<string>();
    const allBowlers = new Set<string>();
    let tDavidCount = 0;

    for (const [teamName, roster] of Object.entries(TEAM_ROSTERS)) {
      assert.equal(roster.batters.length, 11, `${teamName} must have 11 batters`);
      assert.equal(roster.bowlers.length, 5, `${teamName} must have 5 bowlers`);
      assert.equal(new Set(roster.batters).size, 11, `${teamName} has duplicate batters`);
      assert.equal(new Set(roster.bowlers).size, 5, `${teamName} has duplicate bowlers`);

      for (const batter of roster.batters) {
        if (batter === "T. David") tDavidCount += 1;
        assert.equal(
          allBatters.has(batter),
          false,
          `Duplicate batter across teams: ${batter}`
        );
        allBatters.add(batter);
      }

      for (const bowler of roster.bowlers) {
        assert.equal(
          roster.batters.includes(bowler),
          true,
          `Bowler ${bowler} missing from ${teamName} playing XI`
        );
        assert.equal(
          allBowlers.has(bowler),
          false,
          `Duplicate bowler across teams: ${bowler}`
        );
        allBowlers.add(bowler);
      }
    }

    assert.equal(tDavidCount, 1);
    assert.equal(TEAM_ROSTERS["Bengaluru Blazers"].batters.includes("T. David"), true);
    assert.equal(TEAM_ROSTERS["Mumbai Mavericks"].batters.includes("T. David"), false);
  });
});

describe("Phase 5.5 — 5. Simulator 2800ms monotonic target cadence", () => {
  it("uses 2800ms default interval, compensates jitter/latency drift, and clamps stalls", async () => {
    assert.equal(DEFAULT_SIMULATOR_INTERVAL_MS, 2_800);

    const scheduledDelays: number[] = [];
    const origSetTimeout = globalThis.setTimeout;
    const origClearTimeout = globalThis.clearTimeout;
    let fakeNow = 0;
    let tickCount = 0;
    let capturedCb: (() => void) | null = null;

    globalThis.setTimeout = ((cb: () => void, ms?: number) => {
      scheduledDelays.push(ms ?? 0);
      capturedCb = cb;
      return { unref: () => {} } as unknown as NodeJS.Timeout;
    }) as unknown as typeof setTimeout;
    globalThis.clearTimeout = (() => {}) as unknown as typeof clearTimeout;

    const sim = new BallSimulator({
      matchId: "demo",
      intervalMs: DEFAULT_SIMULATOR_INTERVAL_MS,
      nowFn: () => fakeNow,
      tickFn: async () => {
        tickCount += 1;
        // Tick 1: 15ms timer jitter + 120ms commit latency
        if (tickCount === 1) {
          fakeNow += 120;
        }
        // Tick 2: stall past full 2800ms interval (finished at 6100ms)
        if (tickCount === 2) {
          fakeNow += 3_100;
        }
        return {
          ballEvent: makeBallEvent("demo", tickCount),
          matchCompleted: tickCount >= 3,
        };
      },
    });

    try {
      sim.start();
      await Promise.resolve();
      // First tick scheduled at exactly 2800ms.
      assert.equal(scheduledDelays[0], 2_800);

      // Fire tick 1 with 15ms jitter (at 2815ms), finishes at 2935ms -> next target 5600ms -> delay 2665ms.
      fakeNow = 2_815;
      capturedCb?.();
      await new Promise<void>((r) => origSetTimeout(r, 0));
      assert.equal(scheduledDelays[1], 2_665);

      // Fire tick 2 at 5600ms, stalls 3100ms -> finishes at 8700ms (> 8400ms target) -> clamped to 0ms (no burst storm).
      fakeNow = 5_600;
      capturedCb?.();
      await new Promise<void>((r) => origSetTimeout(r, 0));
      assert.equal(scheduledDelays[2], 0);

      // Fire tick 3 and complete cleanly.
      fakeNow = 8_700;
      capturedCb?.();
      await new Promise<void>((r) => origSetTimeout(r, 0));
      assert.equal(tickCount, 3);
    } finally {
      globalThis.setTimeout = origSetTimeout;
      globalThis.clearTimeout = origClearTimeout;
      await sim.stop();
    }
  });
});

describe("Phase 5.5 — 6. Bounded match history queries & paginated WS replay", () => {
  it("enforces bounded repository limit helpers", () => {
    assert.equal(MAX_MATCH_LIST_LIMIT, 100);
    assert.equal(MAX_BALLS_REPLAY_LIMIT, 500);
    assert.equal(MAX_INNINGS_DETAIL_DELIVERIES, 1_500);
    assert.equal(normalizeBoundedLimit(undefined, 500), 500);
    assert.equal(normalizeBoundedLimit(9999, 500), 500);
    assert.equal(normalizeBoundedLimit(0, 500), 1);
    assert.equal(normalizeBoundedLimit(-10, 500), 1);
    assert.equal(normalizeBoundedLimit(25.9, 500), 25);
  });

  it("replays multi-batch gaps without skipping or duplicating concurrent live balls", async () => {
    const eventBus = new InMemoryMatchEventBus();
    const allBalls = [2, 3, 4, 5, 6].map((seq) => makeBallEvent("demo", seq));
    const fetchCursors: number[] = [];

    let resolveFirstBatchStarted!: () => void;
    const firstBatchStarted = new Promise<void>((resolve) => {
      resolveFirstBatchStarted = resolve;
    });
    let releaseFirstBatch!: () => void;
    const firstBatchGate = new Promise<void>((resolve) => {
      releaseFirstBatch = resolve;
    });

    const server = http.createServer();
    attachWebSocketServer(server, {
      eventBus,
      replayBatchSize: 2,
      maxReplayBalls: 20,
      fetchMissedBalls: async (_matchId, since) => {
        fetchCursors.push(since);
        if (since === 1) {
          resolveFirstBatchStarted();
          await firstBatchGate;
        }
        return allBalls.filter((b) => b.seq > since).slice(0, 2);
      },
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;

    try {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=1`);
      const received: number[] = [];

      let resolveOpen!: () => void;
      let rejectOpen!: (err: Error) => void;
      const openPromise = new Promise<void>((resolve, reject) => {
        resolveOpen = resolve;
        rejectOpen = reject;
      });

      let resolveAck!: () => void;
      const ackPromise = new Promise<void>((resolve) => {
        resolveAck = resolve;
      });

      let resolveAllBalls!: () => void;
      const allBallsReceived = new Promise<void>((resolve) => {
        resolveAllBalls = resolve;
      });

      const timeoutTimer = setTimeout(() => {
        rejectOpen(new Error("Timed out waiting for WebSocket replay test"));
      }, 5_000);
      timeoutTimer.unref?.();

      ws.once("open", () => resolveOpen());
      ws.once("error", (err) => rejectOpen(err));
      ws.on("message", (data) => {
        const parsed = JSON.parse(data.toString()) as { type: string; seq?: number };
        if (parsed.type === "connection:ack") {
          resolveAck();
          return;
        }
        if (parsed.type === "ball" && typeof parsed.seq === "number") {
          received.push(parsed.seq);
          if (received.length === 6) {
            resolveAllBalls();
          }
        }
      });

      // Wait for real socket open, connection:ack (post-subscribe), and active replay fetch
      // before publishing overlapping live seq 6 and brand-new seq 7.
      await openPromise;
      await ackPromise;
      await firstBatchStarted;

      await eventBus.publish("demo", makeBallEvent("demo", 6));
      await eventBus.publish("demo", makeBallEvent("demo", 7));
      releaseFirstBatch();

      await allBallsReceived;
      clearTimeout(timeoutTimer);
      // Brief settle window to catch any unexpected duplicate delivery after seq 7.
      await new Promise((r) => setTimeout(r, 25));

      assert.deepEqual(fetchCursors, [1, 3, 5]);
      assert.deepEqual(received, [2, 3, 4, 5, 6, 7]);

      const closePromise = new Promise<void>((resolve) => {
        ws.once("close", () => resolve());
      });
      ws.close();
      await closePromise;
    } finally {
      releaseFirstBatch();
      await closeWebSocketServer();
      await eventBus.close();
      await new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve()))
      );
    }
  });

  it("emits REPLAY_LIMIT_EXCEEDED and closes with 1011 when gap exceeds safety ceiling", async () => {
    const eventBus = new InMemoryMatchEventBus();
    const allBalls = [1, 2, 3, 4, 5, 6].map((seq) => makeBallEvent("demo", seq));

    const server = http.createServer();
    attachWebSocketServer(server, {
      eventBus,
      replayBatchSize: 2,
      maxReplayBalls: 4,
      fetchMissedBalls: async (_matchId, since) =>
        allBalls.filter((b) => b.seq > since).slice(0, 2),
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;

    try {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
      const outcome = await new Promise<{
        code: number;
        events: Array<{ type: string; code?: string; seq?: number }>;
      }>((resolve, reject) => {
        const events: Array<{ type: string; code?: string; seq?: number }> = [];
        ws.on("message", (data) => {
          events.push(
            JSON.parse(data.toString()) as {
              type: string;
              code?: string;
              seq?: number;
            }
          );
        });
        ws.once("close", (code) => resolve({ code, events }));
        ws.once("error", reject);
      });

      assert.equal(outcome.code, WS_CLOSE_CODES.INTERNAL_ERROR);
      assert.equal(
        outcome.events.some(
          (e) => e.type === "error" && e.code === "REPLAY_LIMIT_EXCEEDED"
        ),
        true
      );
      assert.deepEqual(
        outcome.events.filter((e) => e.type === "ball").map((e) => e.seq),
        [1, 2, 3, 4]
      );
    } finally {
      await closeWebSocketServer();
      await eventBus.close();
      await new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve()))
      );
    }
  });
});

describe("Phase 5.5 — 7. Ask Match grounding for earlier innings & older deliveries", () => {
  it("includes completed earlier innings stats and deliveries older than 18 balls ago", () => {
    const inn1Deliveries = Array.from({ length: 24 }, (_, idx) => {
      const seq = idx + 1;
      const overNumber = Math.floor(idx / 6) + 1;
      const ballNumber = (idx % 6) + 1;
      return {
        inningsId: "inn-1",
        seq,
        overNumber,
        ballNumber,
        batter: seq === 1 ? "R. Sharma" : "I. Kishan",
        nonStriker: seq === 1 ? "I. Kishan" : "R. Sharma",
        bowler: "J. Hazlewood",
        runs: seq === 1 ? 6 : 1,
        extraRuns: 0,
        wickets: seq === 2 ? 1 : 0,
        wicketPlayer: seq === 2 ? "I. Kishan" : null,
        dismissalType: seq === 2 ? "caught" : null,
        deliveryType: DeliveryType.NORMAL,
        isLegal: true,
        createdAt: new Date("2026-12-26T00:00:00.000Z"),
      };
    });

    const inn2Deliveries = Array.from({ length: 22 }, (_, idx) => {
      const seq = 25 + idx;
      const overNumber = Math.floor(idx / 6) + 1;
      const ballNumber = (idx % 6) + 1;
      return {
        inningsId: "inn-2",
        seq,
        overNumber,
        ballNumber,
        batter: "V. Kohli",
        nonStriker: "P. Salt",
        bowler: "J. Bumrah",
        runs: idx === 0 ? 4 : 1,
        extraRuns: 0,
        wickets: 0,
        wicketPlayer: null,
        dismissalType: null,
        deliveryType: DeliveryType.NORMAL,
        isLegal: true,
        createdAt: new Date("2026-12-26T00:05:00.000Z"),
      };
    });

    const innings1 = {
      id: "inn-1",
      inningsNumber: 1,
      battingTeam: "Mumbai Mavericks",
      bowlingTeam: "Bengaluru Blazers",
      totalRuns: 29,
      wickets: 1,
      legalBalls: 24,
      extras: 0,
      target: null,
      status: InningsStatus.COMPLETED,
    };
    const innings2 = {
      id: "inn-2",
      inningsNumber: 2,
      battingTeam: "Bengaluru Blazers",
      bowlingTeam: "Mumbai Mavericks",
      totalRuns: 25,
      wickets: 0,
      legalBalls: 22,
      extras: 0,
      target: 30,
      status: InningsStatus.IN_PROGRESS,
    };

    const ctx = buildMatchGroundingContextFromData({
      match: {
        id: "demo",
        title: "Mumbai Mavericks vs Bengaluru Blazers",
        seriesName: "Krikbuzz Showcase",
        format: "T20",
        status: "LIVE",
        venue: "Wankhede Stadium",
        homeTeamName: "Mumbai Mavericks",
        awayTeamName: "Bengaluru Blazers",
        oversPerInnings: 20,
        currentInnings: 2,
        currentOver: 4,
        currentBall: 4,
        latestSeq: 46,
        tossNote: "Mumbai Mavericks won the toss and batted first",
        statusNote: "Bengaluru Blazers need 5 runs",
      },
      innings: [innings1, innings2],
      totalInningsCount: 2,
      groundedInnings: [innings1, innings2],
      deliveries: [...inn1Deliveries, ...inn2Deliveries],
      matchAggregates: {
        totalDeliveries: 46,
        totalFours: 1,
        totalSixes: 1,
        totalWickets: 1,
      },
      fetchedTruncated: false,
    });

    // Backward-compatible currentInningsStats preserved.
    assert.equal(ctx.currentInningsStats?.inningsNumber, 2);
    assert.equal(ctx.currentInningsStats?.recentDeliveries.length, 18);

    // Earlier innings stats fully grounded with completed flags cleared.
    assert.equal(ctx.earlierInningsStats?.length, 1);
    const inn1Stats = ctx.earlierInningsStats?.[0];
    assert.ok(inn1Stats);
    assert.equal(inn1Stats.inningsNumber, 1);
    assert.equal(inn1Stats.aggregates.totalSixes, 1);
    assert.equal(inn1Stats.wickets.length, 1);
    assert.equal(inn1Stats.wickets[0].wicketPlayer, "I. Kishan");
    assert.equal(inn1Stats.batting.every((b) => !b.isOnStrike), true);
    assert.equal(inn1Stats.bowling.every((bw) => !bw.isCurrent), true);

    // Older deliveries (seq #1 and wicket seq #2 from innings 1) preserved in timeline & notables.
    assert.equal(ctx.deliveriesTimeline?.length, 46);
    assert.equal(
      ctx.deliveriesTimeline?.some((line) => line.startsWith("I1 0.1 #1 R. Sharma")),
      true
    );
    assert.equal(
      ctx.notableDeliveries?.some((line) => line.includes("W(caught:I. Kishan)")),
      true
    );
    assert.equal(ctx.truncation?.historyTruncated, false);
    assert.equal(ctx.truncation?.omittedEarlierInnings, 0);
    assert.equal(ctx.truncation?.omittedDeliveries, 0);
  });

  it("reports truncation explicitly when innings or deliveries exceed grounding limits", () => {
    const oversizedCount = MAX_GROUNDED_DELIVERIES_LOG + 25;
    const deliveries = Array.from({ length: oversizedCount }, (_, idx) => ({
      inningsId: "inn-5",
      seq: idx + 1,
      overNumber: Math.floor(idx / 6) + 1,
      ballNumber: (idx % 6) + 1,
      batter: "V. Kohli",
      nonStriker: "P. Salt",
      bowler: "J. Bumrah",
      runs: 1,
      extraRuns: 0,
      wickets: 0,
      wicketPlayer: null,
      dismissalType: null,
      deliveryType: DeliveryType.NORMAL,
      isLegal: true,
      createdAt: new Date("2026-12-26T00:00:00.000Z"),
    }));
    const inn5 = {
      id: "inn-5",
      inningsNumber: 5,
      battingTeam: "Bengaluru Blazers",
      bowlingTeam: "Mumbai Mavericks",
      totalRuns: oversizedCount,
      wickets: 0,
      legalBalls: oversizedCount,
      extras: 0,
      target: null,
      status: InningsStatus.IN_PROGRESS,
    };

    const ctx = buildMatchGroundingContextFromData({
      match: {
        id: "demo",
        title: "Showcase",
        seriesName: null,
        format: "T20",
        status: "LIVE",
        venue: null,
        homeTeamName: "Mumbai Mavericks",
        awayTeamName: "Bengaluru Blazers",
        oversPerInnings: 20,
        currentInnings: 5,
        currentOver: 58,
        currentBall: 0,
        latestSeq: oversizedCount,
        tossNote: null,
        statusNote: null,
      },
      innings: [inn5],
      totalInningsCount: MAX_GROUNDED_INNINGS + 1,
      groundedInnings: [inn5],
      deliveries,
      matchAggregates: {
        totalDeliveries: oversizedCount,
        totalFours: 0,
        totalSixes: 0,
        totalWickets: 0,
      },
      fetchedTruncated: true,
    });

    assert.equal(ctx.deliveriesTimeline?.length, MAX_GROUNDED_DELIVERIES_LOG);
    assert.equal(ctx.truncation?.historyTruncated, true);
    assert.equal(ctx.truncation?.omittedEarlierInnings, MAX_GROUNDED_INNINGS);
    assert.equal(ctx.truncation?.omittedDeliveries, 25);
  });
});
