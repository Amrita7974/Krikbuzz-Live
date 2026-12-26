import { prisma } from "../config/database";
import type { Prisma } from "../generated/prisma/client";
import { DeliveryType, InningsStatus } from "../generated/prisma/enums";
import type {
  GroundedInningsStats,
  GroundedWicketEvent,
  MatchGroundingContext,
} from "../ai/ask-match.service";

export const MAX_GROUNDED_INNINGS = 4;
export const MAX_GROUNDED_INNINGS_SUMMARIES = 20;
export const MAX_GROUNDED_DELIVERIES_FETCH = 600;
export const MAX_GROUNDED_DELIVERIES_LOG = 320;
export const MAX_GROUNDED_NOTABLE_DELIVERIES = 150;
import type {
  InningsSummaryGrounding,
  TopBattingFact,
} from "../ai/innings-summary.service";
import {
  BALLS_PER_OVER,
  calculateRequiredRunRate,
  calculateRunRate,
  deriveInningsCards,
  getOversFromLegalBalls,
  type ScoringDeliveryRecord,
} from "../services/cricket-scoring.service";

export interface CommentaryItemDto {
  id: string;
  matchId: string;
  deliveryId: string;
  seq: number;
  inningsNumber: number;
  overNumber: number;
  ballNumber: number;
  batter: string;
  bowler: string;
  runs: number;
  extraRuns: number;
  wickets: number;
  deliveryType: DeliveryType;
  isLegal: boolean;
  wicketPlayer: string | null;
  dismissalType: string | null;
  text: string;
  timestamp: string;
  generatedAt: string;
}

export interface InningsSummaryDto {
  id: string;
  matchId: string;
  inningsId: string;
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  overview: string;
  highlights: [string, string, string];
  keyEvents: string[];
  wicketsSummary: string[];
  topBatting: TopBattingFact | null;
  model: string;
  createdAt: string;
}

export interface DeliveryForCommentary {
  deliveryId: string;
  matchId: string;
  seq: number;
  inningsNumber: number;
  overNumber: number;
  ballNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  batter: string;
  nonStriker: string | null;
  bowler: string;
  runs: number;
  extraRuns: number;
  wickets: number;
  deliveryType: DeliveryType;
  isLegal: boolean;
  wicketPlayer: string | null;
  dismissalType: string | null;
  totalRuns: number;
  inningsWickets: number;
  oversDisplay: string;
  runRate: number;
  target: number | null;
  timestamp: string;
}

export interface AiRepository {
  matchExists(matchId: string): Promise<boolean>;
  getDeliveryForCommentary(
    matchId: string,
    seq: number
  ): Promise<DeliveryForCommentary | null>;
  getCommentaryByDeliveryId(deliveryId: string): Promise<CommentaryItemDto | null>;
  saveDeliveryCommentary(input: {
    matchId: string;
    deliveryId: string;
    text: string;
  }): Promise<{ item: CommentaryItemDto; created: boolean }>;
  getMatchCommentary(
    matchId: string,
    limit: number
  ): Promise<CommentaryItemDto[] | null>;
  getMatchGroundingContext(
    matchId: string
  ): Promise<MatchGroundingContext | null>;
  getCompletedInningsGrounding(
    matchId: string,
    inningsNumber: number
  ): Promise<
    | { status: "not_found" }
    | { status: "incomplete" }
    | { status: "completed"; grounding: InningsSummaryGrounding }
  >;
  getInningsSummaryByInningsId(
    inningsId: string
  ): Promise<InningsSummaryDto | null>;
  getMatchInningsSummaries(
    matchId: string
  ): Promise<{ summaries: InningsSummaryDto[]; migrationPending: boolean } | null>;
  saveInningsSummary(input: {
    matchId: string;
    inningsId: string;
    overview: string;
    highlights: [string, string, string];
    keyEvents: string[];
    wicketsSummary: string[];
    topBatting: TopBattingFact | null;
    model: string;
  }): Promise<{ item: InningsSummaryDto; created: boolean }>;
}

function isPrismaCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "PrismaClientKnownRequestError" &&
    "code" in error &&
    error.code === code
  );
}

function mapCommentaryRow(row: {
  id: string;
  matchId: string;
  deliveryId: string;
  text: string;
  createdAt: Date;
  delivery: {
    seq: number;
    overNumber: number;
    ballNumber: number;
    batter: string;
    bowler: string;
    runs: number;
    extraRuns: number;
    wickets: number;
    deliveryType: DeliveryType;
    isLegal: boolean;
    wicketPlayer: string | null;
    dismissalType: string | null;
    createdAt: Date;
    innings: { inningsNumber: number };
  };
}): CommentaryItemDto {
  return {
    id: row.id,
    matchId: row.matchId,
    deliveryId: row.deliveryId,
    seq: row.delivery.seq,
    inningsNumber: row.delivery.innings.inningsNumber,
    overNumber: row.delivery.overNumber,
    ballNumber: row.delivery.ballNumber,
    batter: row.delivery.batter,
    bowler: row.delivery.bowler,
    runs: row.delivery.runs,
    extraRuns: row.delivery.extraRuns,
    wickets: row.delivery.wickets,
    deliveryType: row.delivery.deliveryType,
    isLegal: row.delivery.isLegal,
    wicketPlayer: row.delivery.wicketPlayer,
    dismissalType: row.delivery.dismissalType,
    text: row.text,
    timestamp: row.delivery.createdAt.toISOString(),
    generatedAt: row.createdAt.toISOString(),
  };
}

function toHighlightsTuple(raw: unknown): [string, string, string] {
  if (Array.isArray(raw) && raw.length >= 3) {
    return [String(raw[0]), String(raw[1]), String(raw[2])];
  }
  return ["", "", ""];
}

function toStringArray(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map((item) => String(item)) : [];
}

function mapSummaryRow(row: {
  id: string;
  matchId: string;
  inningsId: string;
  overview: string;
  highlights: unknown;
  keyEvents: unknown;
  wicketsSummary: unknown;
  topBatting: unknown;
  model: string;
  createdAt: Date;
  innings: {
    inningsNumber: number;
    battingTeam: string;
    bowlingTeam: string;
  };
}): InningsSummaryDto {
  const topBatting =
    row.topBatting && typeof row.topBatting === "object"
      ? (row.topBatting as TopBattingFact)
      : null;

  return {
    id: row.id,
    matchId: row.matchId,
    inningsId: row.inningsId,
    inningsNumber: row.innings.inningsNumber,
    battingTeam: row.innings.battingTeam,
    bowlingTeam: row.innings.bowlingTeam,
    overview: row.overview,
    highlights: toHighlightsTuple(row.highlights),
    keyEvents: toStringArray(row.keyEvents),
    wicketsSummary: toStringArray(row.wicketsSummary),
    topBatting,
    model: row.model,
    createdAt: row.createdAt.toISOString(),
  };
}

function formatOverBall(overNumber: number, ballNumber: number): string {
  return `${Math.max(0, overNumber - 1)}.${ballNumber}`;
}

interface GroundingInningsRow {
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
}

interface GroundingDeliveryRow extends ScoringDeliveryRecord {
  inningsId: string;
}

interface GroundingMatchRow {
  id: string;
  title: string;
  seriesName: string | null;
  format: string;
  status: string;
  venue: string | null;
  homeTeamName: string;
  awayTeamName: string;
  oversPerInnings: number;
  currentInnings: number;
  currentOver: number;
  currentBall: number;
  latestSeq: number;
  tossNote: string | null;
  statusNote: string | null;
}

function formatCompactDeliveryLine(
  inningsNumber: number,
  d: ScoringDeliveryRecord
): string {
  const overBall = formatOverBall(d.overNumber, d.ballNumber);
  const runPart =
    d.deliveryType === DeliveryType.NORMAL
      ? `${d.runs}`
      : d.deliveryType === DeliveryType.WIDE
        ? `+${d.extraRuns}wd`
        : d.deliveryType === DeliveryType.NO_BALL
          ? `${d.runs}+${d.extraRuns}nb`
          : d.deliveryType === DeliveryType.BYE
            ? `+${d.extraRuns}b`
            : d.deliveryType === DeliveryType.LEG_BYE
              ? `+${d.extraRuns}lb`
              : `+${d.extraRuns}p`;
  const wicketPart =
    d.wickets > 0
      ? ` W(${d.dismissalType ?? "out"}:${d.wicketPlayer ?? d.batter})`
      : "";
  return `I${inningsNumber} ${overBall} #${d.seq} ${d.batter} vs ${d.bowler}: ${runPart}${wicketPart}`;
}

function buildGroundedInningsStats(
  innings: GroundingInningsRow,
  deliveries: ScoringDeliveryRecord[]
): GroundedInningsStats {
  const cards = deriveInningsCards(deliveries, {
    inningsCompleted: innings.status === InningsStatus.COMPLETED,
  });

  let totalFours = 0;
  let totalSixes = 0;
  let totalWides = 0;
  let totalNoBalls = 0;
  let totalByes = 0;
  let totalLegByes = 0;
  let totalWickets = 0;
  const legalBallsPerOver = new Map<number, number>();
  const wickets: GroundedWicketEvent[] = [];

  for (const d of deliveries) {
    if (
      d.deliveryType === DeliveryType.NORMAL ||
      d.deliveryType === DeliveryType.NO_BALL
    ) {
      if (d.runs === 4) totalFours += 1;
      if (d.runs === 6) totalSixes += 1;
    }
    if (d.deliveryType === DeliveryType.WIDE) totalWides += 1;
    if (d.deliveryType === DeliveryType.NO_BALL) totalNoBalls += 1;
    if (d.deliveryType === DeliveryType.BYE) totalByes += 1;
    if (d.deliveryType === DeliveryType.LEG_BYE) totalLegByes += 1;
    totalWickets += d.wickets;
    if (d.wickets > 0) {
      wickets.push({
        seq: d.seq,
        overBall: formatOverBall(d.overNumber, d.ballNumber),
        wicketPlayer: d.wicketPlayer ?? d.batter,
        bowler: d.bowler,
        dismissalType: d.dismissalType ?? "out",
      });
    }
    if (d.isLegal) {
      legalBallsPerOver.set(
        d.overNumber,
        (legalBallsPerOver.get(d.overNumber) ?? 0) + 1
      );
    }
  }

  const overTotals = cards.oversTimeline.map((o) => {
    const legalCount = legalBallsPerOver.get(o.over) ?? 0;
    return {
      overNumber: o.over,
      runs: o.runs,
      wickets: o.wickets,
      legalBalls: legalCount,
      completed: legalCount >= BALLS_PER_OVER,
    };
  });

  const lastCompleted = [...overTotals]
    .filter((o) => o.completed)
    .sort((a, b) => b.overNumber - a.overNumber)[0];

  const latest = deliveries[deliveries.length - 1];

  return {
    inningsNumber: innings.inningsNumber,
    battingTeam: innings.battingTeam,
    bowlingTeam: innings.bowlingTeam,
    status: innings.status,
    batting: cards.batting.map((b) => ({
      name: b.name,
      runs: b.runs,
      balls: b.balls,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate: b.strikeRate,
      isOnStrike: Boolean(b.isOnStrike),
      isOut: Boolean(b.isOut),
      ...(b.dismissalText ? { dismissalText: b.dismissalText } : {}),
    })),
    bowling: cards.bowling.map((bw) => ({
      name: bw.name,
      overs: bw.overs,
      maidens: bw.maidens,
      runs: bw.runs,
      wickets: bw.wickets,
      economy: bw.economy,
      isCurrent: Boolean(bw.isCurrent),
    })),
    aggregates: {
      totalDeliveries: deliveries.length,
      totalFours,
      totalSixes,
      totalWides,
      totalNoBalls,
      totalByes,
      totalLegByes,
      totalWickets,
    },
    overTotals,
    wickets,
    lastCompletedOver: lastCompleted
      ? {
          overNumber: lastCompleted.overNumber,
          runs: lastCompleted.runs,
          wickets: lastCompleted.wickets,
        }
      : null,
    latestDelivery: latest
      ? {
          seq: latest.seq,
          overBall: formatOverBall(latest.overNumber, latest.ballNumber),
          batter: latest.batter,
          bowler: latest.bowler,
          runs: latest.runs,
          extraRuns: latest.extraRuns,
          wickets: latest.wickets,
          deliveryType: latest.deliveryType,
          isLegal: latest.isLegal,
          wicketPlayer: latest.wicketPlayer ?? null,
          dismissalType: latest.dismissalType ?? null,
        }
      : null,
  };
}

export function buildMatchGroundingContextFromData(input: {
  match: GroundingMatchRow;
  innings: GroundingInningsRow[];
  totalInningsCount: number;
  groundedInnings: GroundingInningsRow[];
  deliveries: GroundingDeliveryRow[];
  matchAggregates: {
    totalDeliveries: number;
    totalFours: number;
    totalSixes: number;
    totalWickets: number;
  };
  fetchedTruncated?: boolean;
}): MatchGroundingContext {
  const { match, innings, totalInningsCount, groundedInnings, deliveries } =
    input;

  const activeInnings =
    groundedInnings.find((inn) => inn.inningsNumber === match.currentInnings) ??
    groundedInnings[groundedInnings.length - 1] ??
    innings.find((inn) => inn.inningsNumber === match.currentInnings) ??
    innings[innings.length - 1];

  const inningsNumberById = new Map<string, number>();
  for (const inn of groundedInnings) {
    inningsNumberById.set(inn.id, inn.inningsNumber);
  }

  const deliveriesByInningsId = new Map<string, ScoringDeliveryRecord[]>();
  const orderedDeliveries = [...deliveries].sort((a, b) => a.seq - b.seq);
  for (const d of orderedDeliveries) {
    const bucket = deliveriesByInningsId.get(d.inningsId);
    if (bucket) {
      bucket.push(d);
    } else {
      deliveriesByInningsId.set(d.inningsId, [d]);
    }
  }

  const activeDeliveries = activeInnings
    ? (deliveriesByInningsId.get(activeInnings.id) ?? [])
    : [];
  const activeStats = activeInnings
    ? buildGroundedInningsStats(activeInnings, activeDeliveries)
    : null;

  const earlierInningsStats = groundedInnings
    .filter((inn) => !activeInnings || inn.id !== activeInnings.id)
    .sort((a, b) => a.inningsNumber - b.inningsNumber)
    .map((inn) =>
      buildGroundedInningsStats(inn, deliveriesByInningsId.get(inn.id) ?? [])
    );

  const notableAll: string[] = [];
  const timelineAll: string[] = [];
  for (const d of orderedDeliveries) {
    const inningsNumber = inningsNumberById.get(d.inningsId) ?? 0;
    const line = formatCompactDeliveryLine(inningsNumber, d);
    timelineAll.push(line);
    const isBoundary =
      (d.deliveryType === DeliveryType.NORMAL ||
        d.deliveryType === DeliveryType.NO_BALL) &&
      (d.runs === 4 || d.runs === 6);
    if (d.wickets > 0 || isBoundary) {
      notableAll.push(line);
    }
  }

  const deliveriesTimeline = timelineAll.slice(-MAX_GROUNDED_DELIVERIES_LOG);
  const notableDeliveries = notableAll.slice(-MAX_GROUNDED_NOTABLE_DELIVERIES);
  const omittedEarlierInnings = Math.max(
    0,
    totalInningsCount - groundedInnings.length
  );
  const omittedDeliveries = Math.max(
    0,
    input.matchAggregates.totalDeliveries - deliveriesTimeline.length
  );
  const historyTruncated =
    Boolean(input.fetchedTruncated) ||
    omittedEarlierInnings > 0 ||
    omittedDeliveries > 0 ||
    notableAll.length > MAX_GROUNDED_NOTABLE_DELIVERIES;

  return {
    match: {
      id: match.id,
      title: match.title,
      seriesName: match.seriesName,
      format: match.format,
      status: match.status,
      venue: match.venue,
      homeTeam: match.homeTeamName,
      awayTeam: match.awayTeamName,
      oversPerInnings: match.oversPerInnings,
      currentInnings: match.currentInnings,
      currentOver: match.currentOver,
      currentBall: match.currentBall,
      latestSeq: match.latestSeq,
      tossNote: match.tossNote,
      statusNote: match.statusNote,
    },
    innings: innings.map((inn) => {
      const overs = getOversFromLegalBalls(inn.legalBalls);
      return {
        inningsNumber: inn.inningsNumber,
        battingTeam: inn.battingTeam,
        bowlingTeam: inn.bowlingTeam,
        totalRuns: inn.totalRuns,
        wickets: inn.wickets,
        legalBalls: inn.legalBalls,
        oversDisplay: overs.display,
        runRate: calculateRunRate(inn.totalRuns, inn.legalBalls),
        extras: inn.extras,
        target: inn.target,
        requiredRunRate: calculateRequiredRunRate(
          inn.target,
          inn.totalRuns,
          inn.legalBalls,
          match.oversPerInnings
        ),
        status: inn.status,
      };
    }),
    currentInningsStats: activeStats
      ? {
          inningsNumber: activeStats.inningsNumber,
          batting: activeStats.batting,
          bowling: activeStats.bowling,
          aggregates: activeStats.aggregates,
          overTotals: activeStats.overTotals,
          lastCompletedOver: activeStats.lastCompletedOver,
          latestDelivery: activeStats.latestDelivery,
          recentDeliveries: activeDeliveries.slice(-18).map((d) => ({
            seq: d.seq,
            overBall: formatOverBall(d.overNumber, d.ballNumber),
            batter: d.batter,
            bowler: d.bowler,
            runs: d.runs,
            extraRuns: d.extraRuns,
            wickets: d.wickets,
            deliveryType: d.deliveryType,
            wicketPlayer: d.wicketPlayer ?? null,
            dismissalType: d.dismissalType ?? null,
          })),
          wickets: activeStats.wickets,
        }
      : null,
    earlierInningsStats,
    notableDeliveries,
    deliveriesTimeline,
    truncation: {
      groundedInningsCount: groundedInnings.length,
      totalInningsCount,
      omittedEarlierInnings,
      omittedDeliveries,
      historyTruncated,
    },
    matchAggregates: input.matchAggregates,
  };
}

export function buildInningsSummaryGroundingFromDeliveries(
  innings: {
    id: string;
    matchId: string;
    inningsNumber: number;
    battingTeam: string;
    bowlingTeam: string;
    totalRuns: number;
    wickets: number;
    legalBalls: number;
    extras: number;
    target: number | null;
    status: string;
  },
  deliveries: ScoringDeliveryRecord[]
): InningsSummaryGrounding {
  const cards = deriveInningsCards(deliveries, {
    inningsCompleted: innings.status === InningsStatus.COMPLETED,
  });
  const overs = getOversFromLegalBalls(innings.legalBalls);
  const runRate = calculateRunRate(innings.totalRuns, innings.legalBalls);

  let totalFours = 0;
  let totalSixes = 0;
  const keyScoringEvents: string[] = [];
  const wicketsList: string[] = [];

  for (const d of deliveries) {
    const label = formatOverBall(d.overNumber, d.ballNumber);
    if (
      d.deliveryType === DeliveryType.NORMAL ||
      d.deliveryType === DeliveryType.NO_BALL
    ) {
      if (d.runs === 4) totalFours += 1;
      if (d.runs === 6) {
        totalSixes += 1;
        if (keyScoringEvents.length < 8) {
          keyScoringEvents.push(
            `${label}: ${d.batter} hit a six off ${d.bowler}`
          );
        }
      }
    }
    if (d.wickets > 0) {
      const victim = d.wicketPlayer ?? d.batter;
      const dismissal = d.dismissalType ?? "out";
      wicketsList.push(`${label}: ${victim} (${dismissal}) vs ${d.bowler}`);
    }
  }

  const topOver = [...cards.oversTimeline].sort((a, b) => b.runs - a.runs)[0];
  if (topOver && keyScoringEvents.length < 8) {
    keyScoringEvents.unshift(
      `Highest-scoring over: Over ${topOver.over} (${topOver.runs} runs, ${topOver.wickets} wicket${topOver.wickets === 1 ? "" : "s"})`
    );
  }

  const topBatterRow = [...cards.batting]
    .filter((b) => b.balls > 0 || b.runs > 0)
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];

  const topBatting: TopBattingFact | null = topBatterRow
    ? {
        batterName: topBatterRow.name,
        runs: topBatterRow.runs,
        balls: topBatterRow.balls,
        fours: topBatterRow.fours,
        sixes: topBatterRow.sixes,
        strikeRate: topBatterRow.strikeRate,
      }
    : null;

  return {
    matchId: innings.matchId,
    inningsId: innings.id,
    inningsNumber: innings.inningsNumber,
    battingTeam: innings.battingTeam,
    bowlingTeam: innings.bowlingTeam,
    totalRuns: innings.totalRuns,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
    oversDisplay: overs.display,
    runRate,
    extras: innings.extras,
    target: innings.target,
    status: innings.status,
    totalFours,
    totalSixes,
    keyScoringEvents,
    wicketsList,
    overTotals: cards.oversTimeline.map((o) => ({
      overNumber: o.over,
      runs: o.runs,
      wickets: o.wickets,
    })),
    topBatting,
  };
}

const commentaryInclude = {
  delivery: {
    select: {
      seq: true,
      overNumber: true,
      ballNumber: true,
      batter: true,
      bowler: true,
      runs: true,
      extraRuns: true,
      wickets: true,
      deliveryType: true,
      isLegal: true,
      wicketPlayer: true,
      dismissalType: true,
      createdAt: true,
      innings: { select: { inningsNumber: true } },
    },
  },
};

const summaryInclude = {
  innings: {
    select: {
      inningsNumber: true,
      battingTeam: true,
      bowlingTeam: true,
    },
  },
};

export const prismaAiRepository: AiRepository = {
  async matchExists(matchId: string): Promise<boolean> {
    const found = await prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });
    return found !== null;
  },

  async getDeliveryForCommentary(
    matchId: string,
    seq: number
  ): Promise<DeliveryForCommentary | null> {
    const row = await prisma.delivery.findUnique({
      where: { matchId_seq: { matchId, seq } },
      select: {
        id: true,
        matchId: true,
        seq: true,
        overNumber: true,
        ballNumber: true,
        batter: true,
        nonStriker: true,
        bowler: true,
        runs: true,
        extraRuns: true,
        wickets: true,
        deliveryType: true,
        isLegal: true,
        wicketPlayer: true,
        dismissalType: true,
        createdAt: true,
        innings: {
          select: {
            inningsNumber: true,
            battingTeam: true,
            bowlingTeam: true,
            totalRuns: true,
            wickets: true,
            legalBalls: true,
            target: true,
          },
        },
      },
    });

    if (!row) return null;
    const overs = getOversFromLegalBalls(row.innings.legalBalls);
    return {
      deliveryId: row.id,
      matchId: row.matchId,
      seq: row.seq,
      inningsNumber: row.innings.inningsNumber,
      overNumber: row.overNumber,
      ballNumber: row.ballNumber,
      battingTeam: row.innings.battingTeam,
      bowlingTeam: row.innings.bowlingTeam,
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
      totalRuns: row.innings.totalRuns,
      inningsWickets: row.innings.wickets,
      oversDisplay: overs.display,
      runRate: calculateRunRate(row.innings.totalRuns, row.innings.legalBalls),
      target: row.innings.target,
      timestamp: row.createdAt.toISOString(),
    };
  },

  async getCommentaryByDeliveryId(
    deliveryId: string
  ): Promise<CommentaryItemDto | null> {
    const row = await prisma.commentary.findUnique({
      where: { deliveryId },
      include: commentaryInclude,
    });
    return row ? mapCommentaryRow(row) : null;
  },

  async saveDeliveryCommentary(input): Promise<{
    item: CommentaryItemDto;
    created: boolean;
  }> {
    try {
      const created = await prisma.commentary.create({
        data: {
          matchId: input.matchId,
          deliveryId: input.deliveryId,
          text: input.text,
        },
        include: commentaryInclude,
      });
      return { item: mapCommentaryRow(created), created: true };
    } catch (error) {
      if (isPrismaCode(error, "P2002")) {
        const existing = await prisma.commentary.findUnique({
          where: { deliveryId: input.deliveryId },
          include: commentaryInclude,
        });
        if (existing) {
          return { item: mapCommentaryRow(existing), created: false };
        }
      }
      throw error;
    }
  },

  async getMatchCommentary(
    matchId: string,
    limit: number
  ): Promise<CommentaryItemDto[] | null> {
    const exists = await this.matchExists(matchId);
    if (!exists) return null;

    const rows = await prisma.commentary.findMany({
      where: { matchId },
      include: commentaryInclude,
      orderBy: { delivery: { seq: "desc" } },
      take: limit,
    });

    return rows.map(mapCommentaryRow);
  },

  async getMatchGroundingContext(
    matchId: string
  ): Promise<MatchGroundingContext | null> {
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      include: {
        innings: {
          orderBy: { inningsNumber: "desc" },
          take: MAX_GROUNDED_INNINGS_SUMMARIES,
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
      },
    });
    if (!match) return null;

    const inningsAsc = [...match.innings].sort(
      (a, b) => a.inningsNumber - b.inningsNumber
    );
    const activeInnings =
      inningsAsc.find((inn) => inn.inningsNumber === match.currentInnings) ??
      inningsAsc[inningsAsc.length - 1];
    const earlierInnings = inningsAsc
      .filter((inn) => !activeInnings || inn.id !== activeInnings.id)
      .slice(-(MAX_GROUNDED_INNINGS - (activeInnings ? 1 : 0)));
    const groundedInnings = [
      ...earlierInnings,
      ...(activeInnings ? [activeInnings] : []),
    ].sort((a, b) => a.inningsNumber - b.inningsNumber);
    const groundedInningsIds = groundedInnings.map((inn) => inn.id);

    const [totalInningsCount, rawDeliveries, matchCounts] = await Promise.all([
      prisma.innings.count({ where: { matchId } }),
      groundedInningsIds.length > 0
        ? prisma.delivery.findMany({
            where: { inningsId: { in: groundedInningsIds } },
            orderBy: { seq: "desc" },
            take: MAX_GROUNDED_DELIVERIES_FETCH + 1,
            select: {
              inningsId: true,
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
        : Promise.resolve([]),
      prisma.$queryRaw<
        Array<{
          totalDeliveries: number;
          totalFours: number;
          totalSixes: number;
          totalWickets: number;
        }>
      >`
        SELECT
          COUNT(*)::int AS "totalDeliveries",
          COUNT(*) FILTER (WHERE "deliveryType" IN ('NORMAL', 'NO_BALL') AND runs = 4)::int AS "totalFours",
          COUNT(*) FILTER (WHERE "deliveryType" IN ('NORMAL', 'NO_BALL') AND runs = 6)::int AS "totalSixes",
          COALESCE(SUM(wickets), 0)::int AS "totalWickets"
        FROM "deliveries"
        WHERE "matchId" = ${matchId}
      `,
    ]);

    const fetchedTruncated = rawDeliveries.length > MAX_GROUNDED_DELIVERIES_FETCH;
    const boundedDeliveries = fetchedTruncated
      ? rawDeliveries.slice(0, MAX_GROUNDED_DELIVERIES_FETCH)
      : rawDeliveries;

    const aggRow = matchCounts[0] ?? {
      totalDeliveries: 0,
      totalFours: 0,
      totalSixes: 0,
      totalWickets: 0,
    };

    return buildMatchGroundingContextFromData({
      match,
      innings: inningsAsc,
      totalInningsCount,
      groundedInnings,
      deliveries: boundedDeliveries,
      matchAggregates: aggRow,
      fetchedTruncated,
    });
  },

  async getCompletedInningsGrounding(matchId: string, inningsNumber: number) {
    const innings = await prisma.innings.findUnique({
      where: {
        matchId_inningsNumber: {
          matchId,
          inningsNumber,
        },
      },
      select: {
        id: true,
        matchId: true,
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
    });

    if (!innings) return { status: "not_found" };
    if (innings.status !== InningsStatus.COMPLETED) {
      return { status: "incomplete" };
    }

    const deliveries = await prisma.delivery.findMany({
      where: { inningsId: innings.id },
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

    return {
      status: "completed",
      grounding: buildInningsSummaryGroundingFromDeliveries(innings, deliveries),
    };
  },

  async getInningsSummaryByInningsId(
    inningsId: string
  ): Promise<InningsSummaryDto | null> {
    try {
      const row = await prisma.inningsSummary.findUnique({
        where: { inningsId },
        include: summaryInclude,
      });
      return row ? mapSummaryRow(row) : null;
    } catch (error) {
      if (isPrismaCode(error, "P2021")) {
        return null;
      }
      throw error;
    }
  },

  async getMatchInningsSummaries(matchId: string) {
    const exists = await this.matchExists(matchId);
    if (!exists) return null;

    try {
      const rows = await prisma.inningsSummary.findMany({
        where: { matchId },
        include: summaryInclude,
        orderBy: { innings: { inningsNumber: "desc" } },
      });
      return {
        summaries: rows.map(mapSummaryRow),
        migrationPending: false,
      };
    } catch (error) {
      if (isPrismaCode(error, "P2021")) {
        return {
          summaries: [],
          migrationPending: true,
        };
      }
      throw error;
    }
  },

  async saveInningsSummary(input): Promise<{
    item: InningsSummaryDto;
    created: boolean;
  }> {
    try {
      const created = await prisma.inningsSummary.create({
        data: {
          matchId: input.matchId,
          inningsId: input.inningsId,
          overview: input.overview,
          highlights: input.highlights,
          keyEvents: input.keyEvents,
          wicketsSummary: input.wicketsSummary,
          topBatting: input.topBatting
            ? ({
                batterName: input.topBatting.batterName,
                runs: input.topBatting.runs,
                balls: input.topBatting.balls,
                fours: input.topBatting.fours,
                sixes: input.topBatting.sixes,
                strikeRate: input.topBatting.strikeRate,
              } satisfies Prisma.InputJsonObject)
            : undefined,
          model: input.model,
        },
        include: summaryInclude,
      });
      return { item: mapSummaryRow(created), created: true };
    } catch (error) {
      if (isPrismaCode(error, "P2002")) {
        const existing = await prisma.inningsSummary.findUnique({
          where: { inningsId: input.inningsId },
          include: summaryInclude,
        });
        if (existing) {
          return { item: mapSummaryRow(existing), created: false };
        }
      }
      throw error;
    }
  },
};
