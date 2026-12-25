import crypto from "node:crypto";
import { prisma } from "../config/database";
import {
  InningsStatus,
  MatchStatus,
  type DeliveryType,
  type MatchFormat,
  type PredictionBucket,
} from "../generated/prisma/enums";
import {
  applyDeliveryToInnings,
  BALLS_PER_OVER,
  calculateRequiredRunRate,
  calculateRunRate,
  deriveInningsCards,
  getOversFromLegalBalls,
  type DeliveryOutcomeInput,
  type InningsProgressionState,
  type ScoringDeliveryRecord,
} from "../services/cricket-scoring.service";
import {
  calculatePredictionPoints,
  toApiPredictionBucket,
} from "../services/prediction-scoring.service";
import {
  DEMO_MATCH_CONFIG,
  DEMO_MATCH_ID,
  getRosterForTeam,
} from "../simulator/match-rosters";
import type {
  ApiMatchStatus,
  InningsScoreDto,
  MatchDetailDto,
  MatchSummaryDto,
} from "../types/match";
import { createNotFoundError } from "../utils/errors";
import { createBallEvent, type WsBallEvent } from "../websocket/protocol";
import {
  queryMatchLeaderboard,
  type LeaderboardEntryDto,
} from "./engagement.repository";

export interface MatchListRow {
  id: string;
  title: string;
  seriesName: string | null;
  format: MatchFormat;
  homeTeamName: string;
  homeTeamCode: string;
  awayTeamName: string;
  awayTeamCode: string;
  venue: string | null;
  startTime: Date | null;
  tossNote: string | null;
  statusNote: string | null;
  oversPerInnings: number;
  status: MatchStatus;
  currentInnings: number;
  currentOver: number;
  currentBall: number;
  latestSeq: number;
  predictionOpenOver: number | null;
  updatedAt: Date;
  createdAt: Date;
  innings: Array<{
    id: string;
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
}

export interface PersistedBallRecord {
  seq: number;
  matchId: string;
  inningsNumber: number;
  overNumber: number;
  ballNumber: number;
  batter: string;
  nonStriker: string | null;
  bowler: string;
  runs: number;
  extraRuns: number;
  wickets: number;
  wicketPlayer: string | null;
  dismissalType: string | null;
  deliveryType: DeliveryType;
  isLegal: boolean;
  timestamp: string;
}

export interface CommitDeliveryResult {
  ballEvent: WsBallEvent;
  matchCompleted: boolean;
  completedInningsNumber?: number;
  leaderboardUpdated?: LeaderboardEntryDto[];
}

export interface MatchRepository {
  ensureDemoMatch(): Promise<void>;
  listMatches(status?: ApiMatchStatus): Promise<MatchSummaryDto[]>;
  getMatchDetail(matchId: string): Promise<MatchDetailDto | null>;
  getBallsSince(matchId: string, since: number): Promise<PersistedBallRecord[] | null>;
  getBallEventsSince(matchId: string, since: number): Promise<WsBallEvent[]>;
  commitNextDelivery(
    matchId: string,
    outcomeFactory: (context: {
      striker: string;
      nonStriker: string;
      bowler: string;
      inningsNumber: number;
    }) => DeliveryOutcomeInput
  ): Promise<CommitDeliveryResult>;
}

/**
 * Post-commit cache keyed by (matchId, inningsId, latestSeq).
 * Consistency proof: `commitNextDelivery` acquires `FOR UPDATE` on `matches` first
 * and compares `latestSeq`. Any concurrent write by another instance increments
 * `latestSeq` and invalidates this cache automatically, forcing a fresh DB reload.
 */
interface CachedInningsState {
  inningsId: string;
  latestSeq: number;
  state: InningsProgressionState;
  deliveries: ScoringDeliveryRecord[];
}

const activeInningsCache = new Map<string, CachedInningsState>();

export function clearMatchInningsCache(matchId?: string): void {
  if (matchId) {
    activeInningsCache.delete(matchId);
    return;
  }
  activeInningsCache.clear();
}

function toApiMatchStatus(status: MatchStatus): ApiMatchStatus {
  switch (status) {
    case MatchStatus.LIVE:
    case MatchStatus.INNINGS_BREAK:
      return "live";
    case MatchStatus.UPCOMING:
      return "upcoming";
    case MatchStatus.COMPLETED:
      return "completed";
    case MatchStatus.ABANDONED:
      return "abandoned";
  }
}

function toDbMatchStatusFilter(status?: ApiMatchStatus): MatchStatus[] | undefined {
  if (!status) return undefined;
  switch (status) {
    case "live":
      return [MatchStatus.LIVE, MatchStatus.INNINGS_BREAK];
    case "upcoming":
      return [MatchStatus.UPCOMING];
    case "completed":
      return [MatchStatus.COMPLETED];
    case "abandoned":
      return [MatchStatus.ABANDONED];
  }
}

function toTeamId(
  teamName: string,
  homeTeamName: string,
  homeCode: string,
  awayCode: string
): string {
  return teamName === homeTeamName
    ? homeCode.toLowerCase()
    : awayCode.toLowerCase();
}

function mapInningsSummary(
  match: MatchListRow,
  innings: MatchListRow["innings"][number],
  oversTimeline?: InningsScoreDto["oversTimeline"]
): InningsScoreDto {
  const overs = getOversFromLegalBalls(innings.legalBalls);
  const runRate = calculateRunRate(innings.totalRuns, innings.legalBalls);
  const requiredRunRate = calculateRequiredRunRate(
    innings.target,
    innings.totalRuns,
    innings.legalBalls,
    match.oversPerInnings
  );

  return {
    inningsNumber: innings.inningsNumber,
    battingTeamId: toTeamId(
      innings.battingTeam,
      match.homeTeamName,
      match.homeTeamCode,
      match.awayTeamCode
    ),
    battingTeam: innings.battingTeam,
    bowlingTeam: innings.bowlingTeam,
    runs: innings.totalRuns,
    wickets: innings.wickets,
    overs: overs.overs,
    balls: overs.balls,
    legalBalls: innings.legalBalls,
    extras: innings.extras,
    runRate,
    ...(requiredRunRate !== null ? { requiredRunRate } : {}),
    ...(innings.target !== null ? { target: innings.target } : {}),
    status: innings.status,
    ...(oversTimeline ? { oversTimeline } : {}),
  };
}

function mapMatchSummary(match: MatchListRow): MatchSummaryDto {
  return {
    id: match.id,
    title: match.title,
    seriesName: match.seriesName ?? "Live Series",
    format: match.format,
    status: toApiMatchStatus(match.status),
    venue: match.venue ?? "Stadium TBD",
    startTime: (match.startTime ?? match.createdAt).toISOString(),
    ...(match.statusNote ? { statusNote: match.statusNote } : {}),
    homeTeam: {
      id: match.homeTeamCode.toLowerCase(),
      name: match.homeTeamName,
      shortName: match.homeTeamCode,
    },
    awayTeam: {
      id: match.awayTeamCode.toLowerCase(),
      name: match.awayTeamName,
      shortName: match.awayTeamCode,
    },
    innings: match.innings.map((inn) => mapInningsSummary(match, inn)),
    latestSeq: match.latestSeq,
    updatedAt: match.updatedAt.toISOString(),
  };
}

function deriveLineupState(
  inningsRow: {
    inningsNumber: number;
    battingTeam: string;
    bowlingTeam: string;
    totalRuns: number;
    wickets: number;
    legalBalls: number;
    extras: number;
    target: number | null;
  },
  oversPerInnings: number,
  priorDeliveries: ScoringDeliveryRecord[]
): InningsProgressionState {
  const battingRoster = getRosterForTeam(inningsRow.battingTeam);
  const bowlingRoster = getRosterForTeam(inningsRow.bowlingTeam);

  const baseState: InningsProgressionState = {
    inningsNumber: inningsRow.inningsNumber,
    totalRuns: 0,
    wickets: 0,
    legalBalls: 0,
    extras: 0,
    target: inningsRow.target,
    oversPerInnings,
    striker: battingRoster.batters[0],
    nonStriker: battingRoster.batters[1],
    currentBowler: bowlingRoster.bowlers[0],
    batterOrder: battingRoster.batters,
    bowlerOrder: bowlingRoster.bowlers,
    nextBatterIndex: 2,
    bowlerIndex: 0,
  };

  let state = baseState;
  for (const delivery of priorDeliveries) {
    state = applyDeliveryToInnings(state, delivery).nextState;
  }

  return {
    ...state,
    totalRuns: inningsRow.totalRuns,
    wickets: inningsRow.wickets,
    legalBalls: inningsRow.legalBalls,
    extras: inningsRow.extras,
  };
}

const matchInclude = {
  innings: {
    orderBy: { inningsNumber: "asc" as const },
    select: {
      id: true,
      inningsNumber: true,
      battingTeam: true,
      bowlingTeam: true,
      totalRuns: true,
      wickets: true,
      legalBalls: true,
      extras: true,
      target: true,
      status: true,
    },
  },
};

interface LockedMatchJoinRow {
  id: string;
  title: string;
  seriesName: string | null;
  format: MatchFormat;
  homeTeamCode: string;
  awayTeamCode: string;
  venue: string | null;
  startTime: Date | null;
  tossNote: string | null;
  createdAt: Date;
  status: MatchStatus;
  currentInnings: number;
  latestSeq: number;
  oversPerInnings: number;
  homeTeamName: string;
  awayTeamName: string;
  inningsId: string | null;
  inningsNumber: number | null;
  battingTeam: string | null;
  bowlingTeam: string | null;
  totalRuns: number | null;
  wickets: number | null;
  legalBalls: number | null;
  extras: number | null;
  target: number | null;
  inningsStatus: InningsStatus | null;
  allInnings: MatchListRow["innings"] | null;
}

export const prismaMatchRepository: MatchRepository = {
  async ensureDemoMatch(): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await tx.match.upsert({
        where: { id: DEMO_MATCH_ID },
        update: {},
        create: {
          id: DEMO_MATCH_CONFIG.id,
          title: DEMO_MATCH_CONFIG.title,
          seriesName: DEMO_MATCH_CONFIG.seriesName,
          format: DEMO_MATCH_CONFIG.format,
          homeTeamName: DEMO_MATCH_CONFIG.homeTeamName,
          homeTeamCode: DEMO_MATCH_CONFIG.homeTeamCode,
          awayTeamName: DEMO_MATCH_CONFIG.awayTeamName,
          awayTeamCode: DEMO_MATCH_CONFIG.awayTeamCode,
          venue: DEMO_MATCH_CONFIG.venue,
          startTime: new Date(),
          tossNote: DEMO_MATCH_CONFIG.tossNote,
          statusNote: "Live showcase match",
          oversPerInnings: DEMO_MATCH_CONFIG.oversPerInnings,
          status: MatchStatus.LIVE,
          currentInnings: 1,
          currentOver: 1,
          currentBall: 0,
          latestSeq: 0,
          predictionOpenOver: 1,
        },
      });

      await tx.innings.upsert({
        where: {
          matchId_inningsNumber: {
            matchId: DEMO_MATCH_ID,
            inningsNumber: 1,
          },
        },
        update: {},
        create: {
          matchId: DEMO_MATCH_ID,
          inningsNumber: 1,
          battingTeam: DEMO_MATCH_CONFIG.homeTeamName,
          bowlingTeam: DEMO_MATCH_CONFIG.awayTeamName,
          totalRuns: 0,
          wickets: 0,
          legalBalls: 0,
          extras: 0,
          status: InningsStatus.IN_PROGRESS,
        },
      });
    });
  },

  async listMatches(status?: ApiMatchStatus): Promise<MatchSummaryDto[]> {
    const dbStatuses = toDbMatchStatusFilter(status);
    const rows = await prisma.match.findMany({
      where: dbStatuses ? { status: { in: dbStatuses } } : undefined,
      include: matchInclude,
      orderBy: [{ status: "asc" }, { startTime: "desc" }, { createdAt: "desc" }],
    });

    return rows.map((row) => mapMatchSummary(row));
  },

  async getMatchDetail(matchId: string): Promise<MatchDetailDto | null> {
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      include: matchInclude,
    });
    if (!match) return null;

    const currentInnings =
      match.innings.find((inn) => inn.inningsNumber === match.currentInnings) ??
      match.innings[match.innings.length - 1];

    const deliveries = currentInnings
      ? await prisma.delivery.findMany({
          where: { inningsId: currentInnings.id },
          orderBy: { seq: "asc" },
          select: {
            seq: true,
            overNumber: true,
            ballNumber: true,
            batter: true,
            nonStriker: true,
            bowler: true,
            runs: true,
            extraRuns: true,
            wickets: true,
            wicketPlayer: true,
            dismissalType: true,
            deliveryType: true,
            isLegal: true,
            createdAt: true,
          },
        })
      : [];

    const cards = deriveInningsCards(deliveries);
    const inningsDtos = match.innings.map((inn) =>
      mapInningsSummary(
        match,
        inn,
        currentInnings && inn.id === currentInnings.id
          ? cards.oversTimeline
          : undefined
      )
    );

    return {
      ...mapMatchSummary(match),
      innings: inningsDtos,
      ...(match.tossNote ? { tossNote: match.tossNote } : {}),
      batting: cards.batting,
      bowling: cards.bowling,
      currentOverBalls: cards.currentOverBalls,
      ...(match.predictionOpenOver !== null
        ? { predictionOpenOver: match.predictionOpenOver }
        : {}),
    };
  },

  async getBallsSince(
    matchId: string,
    since: number
  ): Promise<PersistedBallRecord[] | null> {
    const exists = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });
    if (!exists) return null;

    const rows = await prisma.delivery.findMany({
      where: { matchId, seq: { gt: since } },
      orderBy: { seq: "asc" },
      select: {
        seq: true,
        matchId: true,
        overNumber: true,
        ballNumber: true,
        batter: true,
        nonStriker: true,
        bowler: true,
        runs: true,
        extraRuns: true,
        wickets: true,
        wicketPlayer: true,
        dismissalType: true,
        deliveryType: true,
        isLegal: true,
        createdAt: true,
        innings: {
          select: { inningsNumber: true },
        },
      },
    });

    return rows.map((row) => ({
      seq: row.seq,
      matchId: row.matchId,
      inningsNumber: row.innings.inningsNumber,
      overNumber: row.overNumber,
      ballNumber: row.ballNumber,
      batter: row.batter,
      nonStriker: row.nonStriker,
      bowler: row.bowler,
      runs: row.runs,
      extraRuns: row.extraRuns,
      wickets: row.wickets,
      wicketPlayer: row.wicketPlayer,
      dismissalType: row.dismissalType,
      deliveryType: row.deliveryType,
      isLegal: row.isLegal,
      timestamp: row.createdAt.toISOString(),
    }));
  },

  async getBallEventsSince(matchId: string, since: number): Promise<WsBallEvent[]> {
    const rows = await prisma.delivery.findMany({
      where: { matchId, seq: { gt: since } },
      orderBy: { seq: "asc" },
      select: {
        seq: true,
        matchId: true,
        overNumber: true,
        ballNumber: true,
        batter: true,
        nonStriker: true,
        bowler: true,
        runs: true,
        extraRuns: true,
        wickets: true,
        wicketPlayer: true,
        dismissalType: true,
        deliveryType: true,
        isLegal: true,
        createdAt: true,
        innings: {
          select: {
            inningsNumber: true,
            battingTeam: true,
            bowlingTeam: true,
            totalRuns: true,
            wickets: true,
            legalBalls: true,
            extras: true,
            target: true,
            status: true,
          },
        },
        match: {
          select: { oversPerInnings: true },
        },
      },
    });

    return rows.map((row) => {
      const overs = getOversFromLegalBalls(row.innings.legalBalls);
      return createBallEvent({
        seq: row.seq,
        matchId: row.matchId,
        inningsNumber: row.innings.inningsNumber,
        overNumber: row.overNumber,
        ballNumber: row.ballNumber,
        batter: row.batter,
        nonStriker: row.nonStriker,
        bowler: row.bowler,
        runs: row.runs,
        extraRuns: row.extraRuns,
        wickets: row.wickets,
        deliveryType: row.deliveryType,
        isLegal: row.isLegal,
        wicketPlayer: row.wicketPlayer,
        dismissalType: row.dismissalType,
        timestamp: row.createdAt.toISOString(),
        innings: {
          inningsNumber: row.innings.inningsNumber,
          battingTeam: row.innings.battingTeam,
          bowlingTeam: row.innings.bowlingTeam,
          totalRuns: row.innings.totalRuns,
          wickets: row.innings.wickets,
          legalBalls: row.innings.legalBalls,
          extras: row.innings.extras,
          overs: overs.overs,
          balls: overs.balls,
          oversDisplay: overs.display,
          runRate: calculateRunRate(row.innings.totalRuns, row.innings.legalBalls),
          target: row.innings.target,
          requiredRunRate: calculateRequiredRunRate(
            row.innings.target,
            row.innings.totalRuns,
            row.innings.legalBalls,
            row.match.oversPerInnings
          ),
          status: row.innings.status,
        },
      });
    });
  },

  async commitNextDelivery(matchId, outcomeFactory): Promise<CommitDeliveryResult> {
    let nextCacheEntry: CachedInningsState | null = null;
    let shouldClearCache = false;
    let scoredAnyPredictions = false;

    const txResult = await prisma.$transaction(async (tx) => {
      // Single round-trip: acquire FOR UPDATE lock on match, load active innings AND
      // all innings summaries via JSON aggregation (avoids extra SELECT after UPDATE).
      const lockedRows = await tx.$queryRaw<LockedMatchJoinRow[]>`
        SELECT
          m.id,
          m.title,
          m."seriesName",
          m.format,
          m."homeTeamCode",
          m."awayTeamCode",
          m.venue,
          m."startTime",
          m."tossNote",
          m."createdAt",
          m.status,
          m."currentInnings",
          m."latestSeq",
          m."oversPerInnings",
          m."homeTeamName",
          m."awayTeamName",
          i.id AS "inningsId",
          i."inningsNumber",
          i."battingTeam",
          i."bowlingTeam",
          i."totalRuns",
          i.wickets,
          i."legalBalls",
          i.extras,
          i.target,
          i.status AS "inningsStatus",
          COALESCE(
            (
              SELECT json_agg(
                json_build_object(
                  'id', ix.id,
                  'inningsNumber', ix."inningsNumber",
                  'battingTeam', ix."battingTeam",
                  'bowlingTeam', ix."bowlingTeam",
                  'totalRuns', ix."totalRuns",
                  'wickets', ix.wickets,
                  'legalBalls', ix."legalBalls",
                  'extras', ix.extras,
                  'target', ix.target,
                  'status', ix.status
                )
                ORDER BY ix."inningsNumber" ASC
              )
              FROM "innings" ix
              WHERE ix."matchId" = m.id
            ),
            '[]'::json
          ) AS "allInnings"
        FROM "matches" m
        LEFT JOIN "innings" i
          ON i."matchId" = m.id AND i."inningsNumber" = m."currentInnings"
        WHERE m.id = ${matchId}
        FOR UPDATE OF m
      `;

      const lockedMatch = lockedRows[0];
      if (!lockedMatch) {
        throw createNotFoundError(`Match not found: ${matchId}`);
      }

      let activeInnings =
        lockedMatch.inningsId && lockedMatch.inningsNumber !== null
          ? {
              id: lockedMatch.inningsId,
              inningsNumber: lockedMatch.inningsNumber,
              battingTeam: lockedMatch.battingTeam ?? lockedMatch.homeTeamName,
              bowlingTeam: lockedMatch.bowlingTeam ?? lockedMatch.awayTeamName,
              totalRuns: lockedMatch.totalRuns ?? 0,
              wickets: lockedMatch.wickets ?? 0,
              legalBalls: lockedMatch.legalBalls ?? 0,
              extras: lockedMatch.extras ?? 0,
              target: lockedMatch.target,
              status: lockedMatch.inningsStatus ?? InningsStatus.IN_PROGRESS,
            }
          : await tx.innings.create({
              data: {
                matchId,
                inningsNumber: lockedMatch.currentInnings,
                battingTeam: lockedMatch.homeTeamName,
                bowlingTeam: lockedMatch.awayTeamName,
                status: InningsStatus.IN_PROGRESS,
              },
            });

      if (activeInnings.status === InningsStatus.COMPLETED) {
        if (matchId !== DEMO_MATCH_ID) {
          throw new Error(`Match ${matchId} is already completed`);
        }
        const nextInningsNumber = activeInnings.inningsNumber + 1;
        const swapTeams = nextInningsNumber % 2 === 0;
        activeInnings = await tx.innings.create({
          data: {
            matchId,
            inningsNumber: nextInningsNumber,
            battingTeam: swapTeams
              ? lockedMatch.awayTeamName
              : lockedMatch.homeTeamName,
            bowlingTeam: swapTeams
              ? lockedMatch.homeTeamName
              : lockedMatch.awayTeamName,
            target: null,
            status: InningsStatus.IN_PROGRESS,
          },
        });
      }

      // Reuse cached deliveries/state ONLY when both inningsId AND authoritative latestSeq match.
      const cached = activeInningsCache.get(matchId);
      let priorDeliveries: ScoringDeliveryRecord[];
      let currentState: InningsProgressionState;

      if (
        cached &&
        cached.inningsId === activeInnings.id &&
        cached.latestSeq === lockedMatch.latestSeq
      ) {
        priorDeliveries = cached.deliveries;
        currentState = cached.state;
      } else {
        priorDeliveries = await tx.delivery.findMany({
          where: { inningsId: activeInnings.id },
          orderBy: { seq: "asc" },
          select: {
            seq: true,
            overNumber: true,
            ballNumber: true,
            batter: true,
            nonStriker: true,
            bowler: true,
            runs: true,
            extraRuns: true,
            wickets: true,
            wicketPlayer: true,
            dismissalType: true,
            deliveryType: true,
            isLegal: true,
            createdAt: true,
          },
        });
        currentState = deriveLineupState(
          activeInnings,
          lockedMatch.oversPerInnings,
          priorDeliveries
        );
      }

      const outcome = outcomeFactory({
        striker: currentState.striker,
        nonStriker: currentState.nonStriker,
        bowler: currentState.currentBowler,
        inningsNumber: activeInnings.inningsNumber,
      });

      const applied = applyDeliveryToInnings(currentState, outcome);
      const nextSeq = lockedMatch.latestSeq + 1;
      const newDeliveryId = crypto.randomUUID();
      const updatedInningsStatus = applied.inningsCompleted
        ? InningsStatus.COMPLETED
        : InningsStatus.IN_PROGRESS;

      let nextCurrentInnings = activeInnings.inningsNumber;
      const nextCurrentOver =
        Math.floor(applied.nextLegalBalls / BALLS_PER_OVER) + 1;
      let nextCurrentBall = applied.nextLegalBalls % BALLS_PER_OVER;
      let resolvedCurrentOver = nextCurrentOver;
      let nextMatchStatus: MatchStatus = MatchStatus.LIVE;
      let statusNote =
        activeInnings.target !== null
          ? `${activeInnings.battingTeam} need ${Math.max(0, activeInnings.target - applied.nextTotalRuns)} runs`
          : `${activeInnings.battingTeam} ${applied.nextTotalRuns}/${applied.nextWickets} (${applied.overs.display})`;
      let predictionOpenOver: number | null =
        nextCurrentBall > 0 ? resolvedCurrentOver + 1 : resolvedCurrentOver;

      if (!applied.inningsCompleted && predictionOpenOver > lockedMatch.oversPerInnings) {
        predictionOpenOver = null;
      }

      const existingInningsList: MatchListRow["innings"] = Array.isArray(
        lockedMatch.allInnings
      )
        ? [...lockedMatch.allInnings]
        : [];
      const updatedActiveInningsRow: MatchListRow["innings"][number] = {
        id: activeInnings.id,
        inningsNumber: activeInnings.inningsNumber,
        battingTeam: activeInnings.battingTeam,
        bowlingTeam: activeInnings.bowlingTeam,
        totalRuns: applied.nextTotalRuns,
        wickets: applied.nextWickets,
        legalBalls: applied.nextLegalBalls,
        extras: applied.nextExtras,
        target: activeInnings.target,
        status: updatedInningsStatus,
      };
      const mergedInnings: MatchListRow["innings"] = existingInningsList.some(
        (inn) => inn.id === activeInnings.id
      )
        ? existingInningsList.map((inn) =>
            inn.id === activeInnings.id ? updatedActiveInningsRow : inn
          )
        : [...existingInningsList, updatedActiveInningsRow].sort(
            (a, b) => a.inningsNumber - b.inningsNumber
          );

      let deliveryCreatedAt: Date;
      let matchUpdatedAt: Date;
      let completedInningsNumber: number | undefined;

      if (!applied.inningsCompleted) {
        // Atomic single-round-trip CTE fast path for normal live deliveries:
        // inserts delivery, updates innings, optionally locks ball-1 predictions,
        // and updates match atomically under the existing FOR UPDATE lock.
        const cteRows = await tx.$queryRaw<
          Array<{ deliveryCreatedAt: Date; matchUpdatedAt: Date }>
        >`
          WITH inserted_delivery AS (
            INSERT INTO "deliveries" (
              id, "matchId", "inningsId", seq, "overNumber", "ballNumber",
              batter, "nonStriker", bowler, runs, "extraRuns", wickets,
              "wicketPlayer", "dismissalType", "deliveryType", "isLegal", "createdAt"
            )
            VALUES (
              ${newDeliveryId},
              ${matchId},
              ${activeInnings.id},
              ${nextSeq}::int,
              ${applied.overNumber}::int,
              ${applied.ballNumber}::int,
              ${outcome.batter},
              ${outcome.nonStriker ?? null}::text,
              ${outcome.bowler},
              ${outcome.runs}::int,
              ${outcome.extraRuns}::int,
              ${outcome.wickets}::int,
              ${outcome.wicketPlayer ?? null}::text,
              ${outcome.dismissalType ?? null}::text,
              ${outcome.deliveryType}::"DeliveryType",
              ${applied.isLegal}::boolean,
              NOW()
            )
            RETURNING id, "createdAt"
          ),
          updated_innings AS (
            UPDATE "innings"
            SET
              "totalRuns" = ${applied.nextTotalRuns}::int,
              wickets = ${applied.nextWickets}::int,
              "legalBalls" = ${applied.nextLegalBalls}::int,
              extras = ${applied.nextExtras}::int,
              status = ${updatedInningsStatus}::"InningsStatus",
              "updatedAt" = NOW()
            WHERE id = ${activeInnings.id}
            RETURNING id
          ),
          locked_predictions AS (
            UPDATE "predictions"
            SET
              "lockedAt" = (SELECT "createdAt" FROM inserted_delivery),
              "updatedAt" = NOW()
            WHERE ${applied.ballNumber === 1}::boolean
              AND "matchId" = ${matchId}
              AND "inningsNumber" = ${activeInnings.inningsNumber}::int
              AND "overNumber" = ${applied.overNumber}::int
              AND "lockedAt" IS NULL
            RETURNING id
          ),
          updated_match AS (
            UPDATE "matches"
            SET
              status = ${nextMatchStatus}::"MatchStatus",
              "currentInnings" = ${nextCurrentInnings}::int,
              "currentOver" = ${resolvedCurrentOver}::int,
              "currentBall" = ${nextCurrentBall}::int,
              "latestSeq" = ${nextSeq}::int,
              "predictionOpenOver" = ${predictionOpenOver}::int,
              "statusNote" = ${statusNote},
              "updatedAt" = NOW()
            WHERE id = ${matchId}
            RETURNING "updatedAt"
          )
          SELECT
            d."createdAt" AS "deliveryCreatedAt",
            m."updatedAt" AS "matchUpdatedAt"
          FROM inserted_delivery d
          CROSS JOIN updated_match m
        `;

        deliveryCreatedAt = cteRows[0].deliveryCreatedAt;
        matchUpdatedAt = cteRows[0].matchUpdatedAt;
      } else {
        // Rare innings-completion transition path (creates next innings cleanly via Prisma).
        shouldClearCache = true;
        completedInningsNumber = activeInnings.inningsNumber;

        const createdDelivery = await tx.delivery.create({
          data: {
            id: newDeliveryId,
            matchId,
            inningsId: activeInnings.id,
            seq: nextSeq,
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
          },
          select: { createdAt: true },
        });
        deliveryCreatedAt = createdDelivery.createdAt;

        if (applied.ballNumber === 1) {
          await tx.prediction.updateMany({
            where: {
              matchId,
              inningsNumber: activeInnings.inningsNumber,
              overNumber: applied.overNumber,
              lockedAt: null,
            },
            data: { lockedAt: deliveryCreatedAt },
          });
        }

        await tx.innings.update({
          where: { id: activeInnings.id },
          data: {
            totalRuns: applied.nextTotalRuns,
            wickets: applied.nextWickets,
            legalBalls: applied.nextLegalBalls,
            extras: applied.nextExtras,
            status: InningsStatus.COMPLETED,
          },
        });

        if (activeInnings.target === null) {
          nextCurrentInnings = activeInnings.inningsNumber + 1;
          resolvedCurrentOver = 1;
          nextCurrentBall = 0;
          predictionOpenOver = 1;
          const chaseTarget = applied.nextTotalRuns + 1;
          statusNote = `Target set: ${chaseTarget} runs`;

          const nextInn = await tx.innings.upsert({
            where: {
              matchId_inningsNumber: {
                matchId,
                inningsNumber: nextCurrentInnings,
              },
            },
            update: {},
            create: {
              matchId,
              inningsNumber: nextCurrentInnings,
              battingTeam: activeInnings.bowlingTeam,
              bowlingTeam: activeInnings.battingTeam,
              target: chaseTarget,
              status: InningsStatus.IN_PROGRESS,
            },
          });
          if (!mergedInnings.some((inn) => inn.id === nextInn.id)) {
            mergedInnings.push({
              id: nextInn.id,
              inningsNumber: nextInn.inningsNumber,
              battingTeam: nextInn.battingTeam,
              bowlingTeam: nextInn.bowlingTeam,
              totalRuns: nextInn.totalRuns,
              wickets: nextInn.wickets,
              legalBalls: nextInn.legalBalls,
              extras: nextInn.extras,
              target: nextInn.target,
              status: nextInn.status,
            });
          }
        } else if (matchId === DEMO_MATCH_ID) {
          const winnerNote =
            applied.nextTotalRuns >= activeInnings.target
              ? `${activeInnings.battingTeam} chased ${activeInnings.target}`
              : `${activeInnings.bowlingTeam} defended ${activeInnings.target - 1}`;
          nextCurrentInnings = activeInnings.inningsNumber + 1;
          resolvedCurrentOver = 1;
          nextCurrentBall = 0;
          predictionOpenOver = 1;
          statusNote = `${winnerNote} — New showcase innings starting`;

          const nextInn = await tx.innings.create({
            data: {
              matchId,
              inningsNumber: nextCurrentInnings,
              battingTeam: lockedMatch.homeTeamName,
              bowlingTeam: lockedMatch.awayTeamName,
              target: null,
              status: InningsStatus.IN_PROGRESS,
            },
          });
          mergedInnings.push({
            id: nextInn.id,
            inningsNumber: nextInn.inningsNumber,
            battingTeam: nextInn.battingTeam,
            bowlingTeam: nextInn.bowlingTeam,
            totalRuns: nextInn.totalRuns,
            wickets: nextInn.wickets,
            legalBalls: nextInn.legalBalls,
            extras: nextInn.extras,
            target: nextInn.target,
            status: nextInn.status,
          });
        } else {
          nextMatchStatus = MatchStatus.COMPLETED;
          predictionOpenOver = null;
          statusNote =
            applied.nextTotalRuns >= activeInnings.target
              ? `${activeInnings.battingTeam} won`
              : `${activeInnings.bowlingTeam} won`;
        }

        const updatedMatchRow = await tx.match.update({
          where: { id: matchId },
          data: {
            status: nextMatchStatus,
            currentInnings: nextCurrentInnings,
            currentOver: resolvedCurrentOver,
            currentBall: nextCurrentBall,
            latestSeq: nextSeq,
            predictionOpenOver,
            statusNote,
          },
          select: { updatedAt: true },
        });
        matchUpdatedAt = updatedMatchRow.updatedAt;
      }

      const newDeliveryRecord: ScoringDeliveryRecord = {
        seq: nextSeq,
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
        createdAt: deliveryCreatedAt,
      };
      const allCurrentDeliveries: ScoringDeliveryRecord[] = [
        ...priorDeliveries,
        newDeliveryRecord,
      ];

      // Automatically score completed-over predictions inside the same transaction.
      // Incomplete overs are NEVER scored. Uses batched SQL update to avoid N round-trips.
      if (applied.overCompleted) {
        const overRuns = allCurrentDeliveries
          .filter((d) => d.overNumber === applied.overNumber)
          .reduce((sum, d) => sum + d.runs + d.extraRuns, 0);

        const pendingPredictions: Array<{ id: string; bucket: PredictionBucket }> =
          await tx.prediction.findMany({
            where: {
              matchId,
              inningsNumber: activeInnings.inningsNumber,
              overNumber: applied.overNumber,
              scoredAt: null,
            },
            select: { id: true, bucket: true },
          });

        if (pendingPredictions.length > 0) {
          const scoredAt = new Date();
          const ids = pendingPredictions.map((p) => p.id);
          const scores = pendingPredictions.map(
            (p) =>
              calculatePredictionPoints(
                toApiPredictionBucket(p.bucket),
                overRuns
              ).points
          );
          await tx.$executeRaw`
            UPDATE "predictions" AS p
            SET
              points = v.points,
              "scoredAt" = ${scoredAt},
              "lockedAt" = ${scoredAt},
              "updatedAt" = ${scoredAt}
            FROM UNNEST(${ids}::text[], ${scores}::int[]) AS v(id, points)
            WHERE p.id = v.id
          `;
          scoredAnyPredictions = true;
        }
      }

      if (!applied.inningsCompleted) {
        nextCacheEntry = {
          inningsId: activeInnings.id,
          latestSeq: nextSeq,
          state: applied.nextState,
          deliveries: allCurrentDeliveries,
        };
      }

      const assembledMatch: MatchListRow = {
        id: lockedMatch.id,
        title: lockedMatch.title,
        seriesName: lockedMatch.seriesName,
        format: lockedMatch.format,
        homeTeamName: lockedMatch.homeTeamName,
        homeTeamCode: lockedMatch.homeTeamCode,
        awayTeamName: lockedMatch.awayTeamName,
        awayTeamCode: lockedMatch.awayTeamCode,
        venue: lockedMatch.venue,
        startTime: lockedMatch.startTime,
        tossNote: lockedMatch.tossNote,
        statusNote,
        oversPerInnings: lockedMatch.oversPerInnings,
        status: nextMatchStatus,
        currentInnings: nextCurrentInnings,
        currentOver: resolvedCurrentOver,
        currentBall: nextCurrentBall,
        latestSeq: nextSeq,
        predictionOpenOver,
        updatedAt: matchUpdatedAt,
        createdAt: lockedMatch.createdAt,
        innings: mergedInnings,
      };

      const cards = deriveInningsCards(allCurrentDeliveries);
      const scoreSnapshot: MatchDetailDto = {
        ...mapMatchSummary(assembledMatch),
        innings: assembledMatch.innings.map((inn) =>
          mapInningsSummary(
            assembledMatch,
            inn,
            inn.id === activeInnings.id ? cards.oversTimeline : undefined
          )
        ),
        ...(assembledMatch.tossNote ? { tossNote: assembledMatch.tossNote } : {}),
        batting: cards.batting,
        bowling: cards.bowling,
        currentOverBalls: cards.currentOverBalls,
        ...(assembledMatch.predictionOpenOver !== null
          ? { predictionOpenOver: assembledMatch.predictionOpenOver }
          : {}),
      };

      const ballEvent = createBallEvent({
        seq: nextSeq,
        matchId,
        inningsNumber: activeInnings.inningsNumber,
        overNumber: applied.overNumber,
        ballNumber: applied.ballNumber,
        batter: outcome.batter,
        nonStriker: outcome.nonStriker,
        bowler: outcome.bowler,
        runs: outcome.runs,
        extraRuns: outcome.extraRuns,
        wickets: outcome.wickets,
        deliveryType: outcome.deliveryType,
        isLegal: applied.isLegal,
        wicketPlayer: outcome.wicketPlayer ?? null,
        dismissalType: outcome.dismissalType ?? null,
        timestamp: deliveryCreatedAt.toISOString(),
        innings: {
          inningsNumber: activeInnings.inningsNumber,
          battingTeam: activeInnings.battingTeam,
          bowlingTeam: activeInnings.bowlingTeam,
          totalRuns: applied.nextTotalRuns,
          wickets: applied.nextWickets,
          legalBalls: applied.nextLegalBalls,
          extras: applied.nextExtras,
          overs: applied.overs.overs,
          balls: applied.overs.balls,
          oversDisplay: applied.overs.display,
          runRate: applied.runRate,
          target: activeInnings.target,
          requiredRunRate: applied.requiredRunRate,
          status: updatedInningsStatus,
        },
        score: scoreSnapshot,
      });

      return {
        ballEvent,
        matchCompleted: nextMatchStatus === MatchStatus.COMPLETED,
        ...(completedInningsNumber !== undefined ? { completedInningsNumber } : {}),
      };
    });

    // Update cache strictly AFTER database commit succeeds.
    if (shouldClearCache) {
      activeInningsCache.delete(matchId);
    } else if (nextCacheEntry) {
      activeInningsCache.set(matchId, nextCacheEntry);
    }

    if (scoredAnyPredictions) {
      const leaderboardUpdated = await queryMatchLeaderboard(matchId);
      return { ...txResult, leaderboardUpdated };
    }

    return txResult;
  },
};
