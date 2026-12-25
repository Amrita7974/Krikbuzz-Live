import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import { createMatchController } from "../src/controllers/match.controller";
import {
  InningsStatus,
  MatchFormat,
  MatchStatus,
} from "../src/generated/prisma/enums";
import {
  createAuthenticateMiddleware,
  errorMiddleware,
  notFoundMiddleware,
  requireAdmin,
} from "../src/middlewares";
import type {
  CommitDeliveryResult,
  MatchRepository,
  PersistedBallRecord,
} from "../src/repositories/match.repository";
import { createMatchRouter } from "../src/routes/match.routes";
import {
  applyDeliveryToInnings,
  calculateRunRate,
  getOversFromLegalBalls,
  type DeliveryOutcomeInput,
} from "../src/services/cricket-scoring.service";
import { createMatchService } from "../src/services/match.service";
import { BallSimulator, SimulatorManager } from "../src/simulator/ball.simulator";
import {
  DEMO_MATCH_CONFIG,
  DEMO_MATCH_ID,
  getRosterForTeam,
} from "../src/simulator/match-rosters";
import type {
  ApiMatchStatus,
  MatchDetailDto,
  MatchSummaryDto,
} from "../src/types/match";
import { createNotFoundError } from "../src/utils/errors";
import {
  createBallEvent,
  type WsBallEvent,
  type WsServerEvent,
} from "../src/websocket/protocol";
import { InMemoryMatchEventBus } from "../src/websocket/pubsub";

const TEST_JWT_SECRET = "phase3-match-engine-test-secret-32chars!!";

class InMemoryMatchRepository implements MatchRepository {
  private readonly matches = new Map<
    string,
    {
      id: string;
      status: MatchStatus;
      currentInnings: number;
      latestSeq: number;
      oversPerInnings: number;
      innings: Array<{
        inningsNumber: number;
        battingTeam: string;
        bowlingTeam: string;
        totalRuns: number;
        wickets: number;
        legalBalls: number;
        extras: number;
        target: number | null;
        status: InningsStatus;
      }>;
      deliveries: PersistedBallRecord[];
    }
  >();

  private lockChain: Promise<void> = Promise.resolve();
  failNextCommit = false;

  reset(): void {
    this.matches.clear();
    this.failNextCommit = false;
  }

  getRawMatch(id: string) {
    return this.matches.get(id);
  }

  async ensureDemoMatch(): Promise<void> {
    if (!this.matches.has(DEMO_MATCH_ID)) {
      this.matches.set(DEMO_MATCH_ID, {
        id: DEMO_MATCH_ID,
        status: MatchStatus.LIVE,
        currentInnings: 1,
        latestSeq: 0,
        oversPerInnings: DEMO_MATCH_CONFIG.oversPerInnings,
        innings: [
          {
            inningsNumber: 1,
            battingTeam: DEMO_MATCH_CONFIG.homeTeamName,
            bowlingTeam: DEMO_MATCH_CONFIG.awayTeamName,
            totalRuns: 0,
            wickets: 0,
            legalBalls: 0,
            extras: 0,
            target: null,
            status: InningsStatus.IN_PROGRESS,
          },
        ],
        deliveries: [],
      });
    }
  }

  async listMatches(status?: ApiMatchStatus): Promise<MatchSummaryDto[]> {
    const items: MatchSummaryDto[] = [];
    for (const m of this.matches.values()) {
      const apiStatus: ApiMatchStatus =
        m.status === MatchStatus.LIVE ? "live" : "completed";
      if (status && apiStatus !== status) continue;
      items.push(this.toSummary(m));
    }
    return items;
  }

  async getMatchDetail(matchId: string): Promise<MatchDetailDto | null> {
    const m = this.matches.get(matchId);
    if (!m) return null;
    return {
      ...this.toSummary(m),
      batting: [],
      bowling: [],
      currentOverBalls: [],
    };
  }

  async getBallsSince(
    matchId: string,
    since: number
  ): Promise<PersistedBallRecord[] | null> {
    const m = this.matches.get(matchId);
    if (!m) return null;
    return m.deliveries
      .filter((d) => d.seq > since)
      .sort((a, b) => a.seq - b.seq);
  }

  async getBallEventsSince(
    matchId: string,
    since: number
  ): Promise<WsBallEvent[]> {
    const balls = await this.getBallsSince(matchId, since);
    if (!balls) return [];
    return balls.map((b) =>
      createBallEvent({
        seq: b.seq,
        matchId: b.matchId,
        inningsNumber: b.inningsNumber,
        overNumber: b.overNumber,
        ballNumber: b.ballNumber,
        batter: b.batter,
        nonStriker: b.nonStriker,
        bowler: b.bowler,
        runs: b.runs,
        extraRuns: b.extraRuns,
        wickets: b.wickets,
        deliveryType: b.deliveryType,
        isLegal: b.isLegal,
        wicketPlayer: b.wicketPlayer,
        dismissalType: b.dismissalType,
        timestamp: b.timestamp,
      })
    );
  }

  async commitNextDelivery(
    matchId: string,
    outcomeFactory: (context: {
      striker: string;
      nonStriker: string;
      bowler: string;
      inningsNumber: number;
    }) => DeliveryOutcomeInput
  ): Promise<CommitDeliveryResult> {
    // Serialize like PostgreSQL SELECT ... FOR UPDATE on the match row.
    const previousLock = this.lockChain;
    let release!: () => void;
    this.lockChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previousLock;

    try {
      await new Promise((resolve) => setTimeout(resolve, 2));
      if (this.failNextCommit) {
        this.failNextCommit = false;
        throw new Error("Simulated transaction rollback");
      }

      const match = this.matches.get(matchId);
      if (!match) {
        throw createNotFoundError(`Match not found: ${matchId}`);
      }

      const innings = match.innings[match.innings.length - 1];
      const roster = getRosterForTeam(innings.battingTeam);
      const bowlRoster = getRosterForTeam(innings.bowlingTeam);

      const outcome = outcomeFactory({
        striker: roster.batters[0],
        nonStriker: roster.batters[1],
        bowler: bowlRoster.bowlers[0],
        inningsNumber: innings.inningsNumber,
      });

      const applied = applyDeliveryToInnings(
        {
          inningsNumber: innings.inningsNumber,
          totalRuns: innings.totalRuns,
          wickets: innings.wickets,
          legalBalls: innings.legalBalls,
          extras: innings.extras,
          target: innings.target,
          oversPerInnings: match.oversPerInnings,
          striker: roster.batters[0],
          nonStriker: roster.batters[1],
          currentBowler: bowlRoster.bowlers[0],
          batterOrder: roster.batters,
          bowlerOrder: bowlRoster.bowlers,
          nextBatterIndex: 2,
          bowlerIndex: 0,
        },
        outcome
      );

      const nextSeq = match.latestSeq + 1;
      const timestamp = new Date().toISOString();
      const record: PersistedBallRecord = {
        seq: nextSeq,
        matchId,
        inningsNumber: innings.inningsNumber,
        overNumber: applied.overNumber,
        ballNumber: applied.ballNumber,
        batter: outcome.batter,
        nonStriker: outcome.nonStriker,
        bowler: outcome.bowler,
        runs: outcome.runs,
        extraRuns: outcome.extraRuns,
        wickets: outcome.wickets,
        wicketPlayer: outcome.wicketPlayer ?? null,
        dismissalType: outcome.dismissalType ?? null,
        deliveryType: outcome.deliveryType,
        isLegal: applied.isLegal,
        timestamp,
      };

      match.latestSeq = nextSeq;
      innings.totalRuns = applied.nextTotalRuns;
      innings.wickets = applied.nextWickets;
      innings.legalBalls = applied.nextLegalBalls;
      innings.extras = applied.nextExtras;
      match.deliveries.push(record);

      const ballEvent = createBallEvent({
        ...record,
        innings: {
          inningsNumber: innings.inningsNumber,
          battingTeam: innings.battingTeam,
          bowlingTeam: innings.bowlingTeam,
          totalRuns: innings.totalRuns,
          wickets: innings.wickets,
          legalBalls: innings.legalBalls,
          extras: innings.extras,
          overs: applied.overs.overs,
          balls: applied.overs.balls,
          oversDisplay: applied.overs.display,
          runRate: applied.runRate,
          target: innings.target,
          requiredRunRate: applied.requiredRunRate,
          status: innings.status,
        },
      });

      return { ballEvent, matchCompleted: false };
    } finally {
      release();
    }
  }

  private toSummary(m: {
    id: string;
    status: MatchStatus;
    latestSeq: number;
    innings: Array<{
      inningsNumber: number;
      battingTeam: string;
      bowlingTeam: string;
      totalRuns: number;
      wickets: number;
      legalBalls: number;
      extras: number;
      target: number | null;
      status: InningsStatus;
    }>;
  }): MatchSummaryDto {
    return {
      id: m.id,
      title: DEMO_MATCH_CONFIG.title,
      seriesName: DEMO_MATCH_CONFIG.seriesName,
      format: MatchFormat.T20,
      status: m.status === MatchStatus.LIVE ? "live" : "completed",
      venue: DEMO_MATCH_CONFIG.venue,
      startTime: "2026-12-25T00:00:00.000Z",
      homeTeam: {
        id: "mum",
        name: DEMO_MATCH_CONFIG.homeTeamName,
        shortName: DEMO_MATCH_CONFIG.homeTeamCode,
      },
      awayTeam: {
        id: "blr",
        name: DEMO_MATCH_CONFIG.awayTeamName,
        shortName: DEMO_MATCH_CONFIG.awayTeamCode,
      },
      innings: m.innings.map((inn) => {
        const overs = getOversFromLegalBalls(inn.legalBalls);
        return {
          inningsNumber: inn.inningsNumber,
          battingTeamId: "mum",
          battingTeam: inn.battingTeam,
          bowlingTeam: inn.bowlingTeam,
          runs: inn.totalRuns,
          wickets: inn.wickets,
          overs: overs.overs,
          balls: overs.balls,
          legalBalls: inn.legalBalls,
          extras: inn.extras,
          runRate: calculateRunRate(inn.totalRuns, inn.legalBalls),
          status: inn.status,
        };
      }),
      latestSeq: m.latestSeq,
      updatedAt: "2026-12-25T00:00:00.000Z",
    };
  }
}

describe("Phase 3 Live Match Engine, Persistence, Simulator & APIs", () => {
  const repo = new InMemoryMatchRepository();
  const eventBus = new InMemoryMatchEventBus();
  const matchService = createMatchService({
    matchRepository: repo,
    eventBus,
    rng: () => 0.4, // deterministic 1-run legal deliveries
  });
  const simulatorManager = new SimulatorManager((matchId) =>
    matchService.simulateSingleBall(matchId)
  );

  let server: http.Server;
  let baseUrl = "";
  let fanToken = "";
  let adminToken = "";

  before(async () => {
    process.env.NODE_ENV = "test";
    process.env.PORT = "5000";
    process.env.DATABASE_URL =
      "postgresql://postgres:postgres@localhost:5432/krikbuzz_test";
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.FRONTEND_URL = "http://localhost:3000";

    const authenticate = createAuthenticateMiddleware(TEST_JWT_SECRET);
    const controller = createMatchController(matchService, simulatorManager);

    const app = express();
    app.use(express.json());
    app.use(
      "/api/matches",
      createMatchRouter(controller, { authenticate, requireAdmin })
    );
    app.use(notFoundMiddleware);
    app.use(errorMiddleware);

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    baseUrl = `http://127.0.0.1:${address.port}`;

    fanToken = jwt.sign(
      { sub: "fan-1", email: "fan@example.com", role: "fan" },
      TEST_JWT_SECRET,
      { algorithm: "HS256", expiresIn: "1h" }
    );
    adminToken = jwt.sign(
      { sub: "admin-1", email: "admin@example.com", role: "admin" },
      TEST_JWT_SECRET,
      { algorithm: "HS256", expiresIn: "1h" }
    );
  });

  beforeEach(async () => {
    await simulatorManager.stopAll();
    repo.reset();
    await matchService.ensureDemoMatch();
  });

  after(async () => {
    await simulatorManager.stopAll();
    await eventBus.close();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("initializes demo match idempotently without duplicating matches or innings", async () => {
    await matchService.ensureDemoMatch();
    await matchService.ensureDemoMatch();

    const matches = await matchService.listMatches();
    assert.equal(matches.length, 1);
    assert.equal(matches[0].id, DEMO_MATCH_ID);
    assert.equal(matches[0].innings.length, 1);
  });

  it("allocates strictly increasing gap-free sequences concurrently and updates score atomically", async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => matchService.simulateSingleBall(DEMO_MATCH_ID))
    );

    const seqs = results.map((r) => r.ballEvent.seq).sort((a, b) => a - b);
    assert.deepEqual(seqs, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

    const raw = repo.getRawMatch(DEMO_MATCH_ID);
    assert.ok(raw);
    assert.equal(raw.latestSeq, 10);
    assert.equal(raw.deliveries.length, 10);
    assert.equal(raw.innings[0].totalRuns, 10);
    assert.equal(raw.innings[0].legalBalls, 10);
  });

  it("does NOT broadcast to WebSocket subscribers when the DB transaction fails", async () => {
    const published: WsServerEvent[] = [];
    const off = eventBus.subscribe(DEMO_MATCH_ID, (event) => {
      published.push(event);
    });

    try {
      repo.failNextCommit = true;
      await assert.rejects(
        () => matchService.simulateSingleBall(DEMO_MATCH_ID),
        /Simulated transaction rollback/
      );
      assert.equal(published.length, 0);
      assert.equal(repo.getRawMatch(DEMO_MATCH_ID)?.latestSeq, 0);
    } finally {
      off();
    }
  });

  it("prevents duplicate simulator loops and applies bounded retry backoff", async () => {
    const first = simulatorManager.start(DEMO_MATCH_ID, 60_000);
    const second = simulatorManager.start(DEMO_MATCH_ID, 60_000);
    assert.deepEqual(first, { started: true, alreadyRunning: false });
    assert.deepEqual(second, { started: false, alreadyRunning: true });
    await simulatorManager.stop(DEMO_MATCH_ID);

    const delays: number[] = [];
    let attempts = 0;
    const sim = new BallSimulator({
      matchId: "demo",
      intervalMs: 25,
      maxBackoffMs: 80,
      tickFn: async () => {
        attempts += 1;
        throw new Error("Transient DB error");
      },
      onError: (_err, nextDelayMs) => {
        delays.push(nextDelayMs);
      },
    });
    sim.start();
    await new Promise((resolve) => setTimeout(resolve, 220));
    await sim.stop();

    assert.ok(attempts >= 2);
    assert.equal(delays[0], 50);
    assert.equal(delays[1], 80); // capped at maxBackoffMs
  });

  it("serves GET /api/matches and GET /api/matches/:id/balls?since=:seq", async () => {
    await matchService.simulateSingleBall(DEMO_MATCH_ID);
    await matchService.simulateSingleBall(DEMO_MATCH_ID);
    await matchService.simulateSingleBall(DEMO_MATCH_ID);

    const listRes = await fetch(`${baseUrl}/api/matches`);
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as { matches: MatchSummaryDto[] };
    assert.equal(listBody.matches.length, 1);
    assert.equal(listBody.matches[0].id, DEMO_MATCH_ID);

    const ballsRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=1`);
    assert.equal(ballsRes.status, 200);
    const ballsBody = (await ballsRes.json()) as { balls: PersistedBallRecord[] };
    assert.deepEqual(Object.keys(ballsBody), ["balls"]);
    assert.deepEqual(
      ballsBody.balls.map((b) => b.seq),
      [2, 3]
    );

    const invalidSince = await fetch(`${baseUrl}/api/matches/demo/balls?since=-1`);
    assert.equal(invalidSince.status, 400);

    const notFound = await fetch(`${baseUrl}/api/matches/nonexistent/balls?since=0`);
    assert.equal(notFound.status, 404);
  });

  it("enforces ADMIN authorization on POST /api/matches/:id/simulate", async () => {
    const unauth = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "tick" }),
    });
    assert.equal(unauth.status, 401);

    const fan = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ action: "tick" }),
    });
    assert.equal(fan.status, 403);

    const adminTick = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ action: "tick" }),
    });
    assert.equal(adminTick.status, 200);
    const tickBody = (await adminTick.json()) as {
      status: string;
      ball: WsBallEvent;
    };
    assert.equal(tickBody.status, "simulated");
    assert.equal(tickBody.ball.type, "ball");
    assert.equal(tickBody.ball.seq, 1);

    const start1 = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ action: "start", intervalMs: 60000 }),
    });
    assert.equal(((await start1.json()) as { status: string }).status, "started");

    const start2 = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ action: "start", intervalMs: 60000 }),
    });
    assert.equal(
      ((await start2.json()) as { status: string }).status,
      "already_running"
    );

    const stop = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ action: "stop" }),
    });
    assert.equal(((await stop.json()) as { status: string }).status, "stopped");
  });
});
