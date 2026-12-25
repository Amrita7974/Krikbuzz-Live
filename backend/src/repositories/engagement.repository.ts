import { prisma } from "../config/database";
import { ChatModerationStatus, type PredictionBucket } from "../generated/prisma/enums";
import { DEMO_MATCH_ID } from "../simulator/match-rosters";
import {
  checkOverPredictionEligibility,
  toApiPredictionBucket,
  toDbPredictionBucket,
  type ApiPredictionBucket,
} from "../services/prediction-scoring.service";
import { AppError, createConflictError, createNotFoundError } from "../utils/errors";
import { toApiRole } from "../utils/roles";

export interface PredictionDto {
  id: string;
  matchId: string;
  userId: string;
  innings: number;
  over: number;
  bucket: ApiPredictionBucket;
  points: number | null;
  status: "open" | "locked" | "scored";
  lockedAt: string | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface LeaderboardEntryDto {
  rank: number;
  userId: string;
  userName: string;
  totalPoints: number;
  predictionsCount: number;
  exactHits: number;
  adjacentHits: number;
  accuracyPercent: number;
}

export interface ChatMessageDto {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: "fan" | "admin";
  text: string;
  createdAt: string;
}

export interface SubmitPredictionInput {
  matchId: string;
  userId: string;
  innings: number;
  over: number;
  bucket: ApiPredictionBucket;
}

export interface SaveApprovedChatInput {
  matchId: string;
  userId: string;
  text: string;
}

export interface EngagementRepository {
  submitPrediction(input: SubmitPredictionInput): Promise<PredictionDto>;
  getUserPredictions(matchId: string, userId: string): Promise<PredictionDto[] | null>;
  getLeaderboard(matchId: string): Promise<LeaderboardEntryDto[] | null>;
  matchExists(matchId: string): Promise<boolean>;
  saveApprovedChatMessage(input: SaveApprovedChatInput): Promise<ChatMessageDto>;
  getApprovedChatMessages(matchId: string, limit: number): Promise<ChatMessageDto[] | null>;
}

function mapPredictionStatus(
  points: number | null,
  lockedAt: Date | null,
  scoredAt: Date | null,
  currentInnings: number,
  currentOver: number,
  currentBall: number,
  inningsNumber: number,
  overNumber: number
): "open" | "locked" | "scored" {
  if (scoredAt !== null || points !== null) return "scored";
  if (lockedAt !== null) return "locked";
  if (inningsNumber < currentInnings) return "locked";
  if (
    inningsNumber === currentInnings &&
    (overNumber < currentOver || (overNumber === currentOver && currentBall > 0))
  ) {
    return "locked";
  }
  return "open";
}

function isUniqueError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "PrismaClientKnownRequestError" &&
    "code" in error &&
    error.code === "P2002"
  );
}

interface LeaderboardSqlRow {
  userId: string;
  userName: string;
  totalPoints: number;
  predictionsCount: number;
  exactHits: number;
  adjacentHits: number;
  scoredCount: number;
}

export async function queryMatchLeaderboard(
  matchId: string
): Promise<LeaderboardEntryDto[]> {
  // Aggregate directly in PostgreSQL — avoids loading all users/predictions into memory.
  // Never selects email, passwordHash, or other private fields.
  const rows = await prisma.$queryRaw<LeaderboardSqlRow[]>`
    SELECT
      p."userId",
      u.name AS "userName",
      COALESCE(SUM(p.points), 0)::int AS "totalPoints",
      COUNT(*)::int AS "predictionsCount",
      COUNT(*) FILTER (WHERE p.points = 10)::int AS "exactHits",
      COUNT(*) FILTER (WHERE p.points = 3)::int AS "adjacentHits",
      COUNT(*) FILTER (WHERE p."scoredAt" IS NOT NULL)::int AS "scoredCount"
    FROM "predictions" p
    INNER JOIN "users" u ON u.id = p."userId"
    WHERE p."matchId" = ${matchId}
    GROUP BY p."userId", u.name
    ORDER BY
      "totalPoints" DESC,
      "exactHits" DESC,
      "adjacentHits" DESC,
      "scoredCount" ASC,
      u.name ASC,
      p."userId" ASC
    LIMIT 100
  `;

  return rows.map((row, index) => ({
    rank: index + 1,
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

export const prismaEngagementRepository: EngagementRepository = {
  async matchExists(matchId: string): Promise<boolean> {
    const found = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });
    return found !== null;
  },

  async submitPrediction(input: SubmitPredictionInput): Promise<PredictionDto> {
    return prisma.$transaction(async (tx) => {
      // Lock the match row so prediction submission cannot race against ball 1 of the same over.
      const lockedRows = await tx.$queryRaw<
        Array<{
          id: string;
          status: string;
          currentInnings: number;
          currentOver: number;
          currentBall: number;
          oversPerInnings: number;
        }>
      >`
        SELECT id, status, "currentInnings", "currentOver", "currentBall", "oversPerInnings"
        FROM "matches"
        WHERE id = ${input.matchId}
        FOR UPDATE
      `;

      const match = lockedRows[0];
      if (!match) {
        throw createNotFoundError(`Match not found: ${input.matchId}`);
      }

      const targetInningsRow = await tx.innings.findUnique({
        where: {
          matchId_inningsNumber: {
            matchId: input.matchId,
            inningsNumber: input.innings,
          },
        },
        select: { id: true },
      });

      const targetOverHasDeliveries = targetInningsRow
        ? (await tx.delivery.count({
            where: {
              inningsId: targetInningsRow.id,
              overNumber: input.over,
            },
          })) > 0
        : false;

      const eligibility = checkOverPredictionEligibility({
        matchStatus: match.status,
        currentInnings: match.currentInnings,
        currentOver: match.currentOver,
        currentBall: match.currentBall,
        oversPerInnings: match.oversPerInnings,
        targetInnings: input.innings,
        targetOver: input.over,
        targetOverHasDeliveries,
        isDemoMatch: input.matchId === DEMO_MATCH_ID,
      });

      if (!eligibility.open) {
        throw new AppError(eligibility.statusCode, eligibility.reason, {
          code: eligibility.code,
        });
      }

      let created: {
        id: string;
        matchId: string;
        userId: string;
        inningsNumber: number;
        overNumber: number;
        bucket: PredictionBucket;
        points: number | null;
        lockedAt: Date | null;
        scoredAt: Date | null;
        createdAt: Date;
      };

      try {
        created = await tx.prediction.create({
          data: {
            matchId: input.matchId,
            userId: input.userId,
            inningsNumber: input.innings,
            overNumber: input.over,
            bucket: toDbPredictionBucket(input.bucket),
          },
          select: {
            id: true,
            matchId: true,
            userId: true,
            inningsNumber: true,
            overNumber: true,
            bucket: true,
            points: true,
            lockedAt: true,
            scoredAt: true,
            createdAt: true,
          },
        });
      } catch (error) {
        if (isUniqueError(error)) {
          throw createConflictError(
            `You have already submitted a prediction for innings ${input.innings}, over ${input.over}.`
          );
        }
        throw error;
      }

      return {
        id: created.id,
        matchId: created.matchId,
        userId: created.userId,
        innings: created.inningsNumber,
        over: created.overNumber,
        bucket: toApiPredictionBucket(created.bucket),
        points: created.points,
        status: "open",
        lockedAt: created.lockedAt?.toISOString() ?? null,
        scoredAt: created.scoredAt?.toISOString() ?? null,
        createdAt: created.createdAt.toISOString(),
      };
    });
  },

  async getUserPredictions(
    matchId: string,
    userId: string
  ): Promise<PredictionDto[] | null> {
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      select: {
        id: true,
        currentInnings: true,
        currentOver: true,
        currentBall: true,
      },
    });
    if (!match) return null;

    const rows = await prisma.prediction.findMany({
      where: { matchId, userId },
      orderBy: [{ inningsNumber: "desc" }, { overNumber: "desc" }],
      select: {
        id: true,
        matchId: true,
        userId: true,
        inningsNumber: true,
        overNumber: true,
        bucket: true,
        points: true,
        lockedAt: true,
        scoredAt: true,
        createdAt: true,
      },
    });

    return rows.map((row) => ({
      id: row.id,
      matchId: row.matchId,
      userId: row.userId,
      innings: row.inningsNumber,
      over: row.overNumber,
      bucket: toApiPredictionBucket(row.bucket),
      points: row.points,
      status: mapPredictionStatus(
        row.points,
        row.lockedAt,
        row.scoredAt,
        match.currentInnings,
        match.currentOver,
        match.currentBall,
        row.inningsNumber,
        row.overNumber
      ),
      lockedAt: row.lockedAt?.toISOString() ?? null,
      scoredAt: row.scoredAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  },

  async getLeaderboard(matchId: string): Promise<LeaderboardEntryDto[] | null> {
    const exists = await this.matchExists(matchId);
    if (!exists) return null;
    return queryMatchLeaderboard(matchId);
  },

  async saveApprovedChatMessage(
    input: SaveApprovedChatInput
  ): Promise<ChatMessageDto> {
    const created = await prisma.chatMessage.create({
      data: {
        matchId: input.matchId,
        userId: input.userId,
        text: input.text,
        moderationStatus: ChatModerationStatus.APPROVED,
      },
      select: {
        id: true,
        matchId: true,
        userId: true,
        text: true,
        createdAt: true,
        user: {
          select: {
            name: true,
            role: true,
          },
        },
      },
    });

    return {
      id: created.id,
      matchId: created.matchId,
      userId: created.userId,
      userName: created.user.name,
      userRole: toApiRole(created.user.role),
      text: created.text,
      createdAt: created.createdAt.toISOString(),
    };
  },

  async getApprovedChatMessages(
    matchId: string,
    limit: number
  ): Promise<ChatMessageDto[] | null> {
    const exists = await this.matchExists(matchId);
    if (!exists) return null;

    // Fetch latest `limit` approved messages via composite index, then reverse chronologically.
    const rows = await prisma.chatMessage.findMany({
      where: {
        matchId,
        moderationStatus: ChatModerationStatus.APPROVED,
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        matchId: true,
        userId: true,
        text: true,
        createdAt: true,
        user: {
          select: {
            name: true,
            role: true,
          },
        },
      },
    });

    return rows.reverse().map((row) => ({
      id: row.id,
      matchId: row.matchId,
      userId: row.userId,
      userName: row.user.name,
      userRole: toApiRole(row.user.role),
      text: row.text,
      createdAt: row.createdAt.toISOString(),
    }));
  },
};
