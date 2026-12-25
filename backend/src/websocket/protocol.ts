import type { DeliveryType } from "../generated/prisma/enums";
import type { MatchDetailDto } from "../types/match";

export const WS_CLOSE_CODES = {
  POLICY_VIOLATION: 1008,
  INTERNAL_ERROR: 1011,
} as const;

export const MATCH_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/;
export const NON_NEGATIVE_INT_PATTERN = /^\d+$/;

export interface MatchConnectionContext {
  matchId: string;
  since: number;
}

export interface ConnectionQueryValidationError {
  code: "INVALID_MATCH_ID" | "INVALID_SINCE";
  message: string;
}

export type ConnectionQueryResult =
  | { ok: true; value: MatchConnectionContext }
  | { ok: false; error: ConnectionQueryValidationError };

export interface WsConnectionAckEvent {
  type: "connection:ack";
  matchId: string;
  since: number;
  connectedAt: string;
}

export interface WsInningsSummary {
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  overs: number;
  balls: number;
  oversDisplay: string;
  runRate: number;
  target: number | null;
  requiredRunRate: number | null;
  status: string;
}

export interface WsBallEvent {
  type: "ball";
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
  deliveryType: DeliveryType;
  isLegal: boolean;
  wicketPlayer: string | null;
  dismissalType: string | null;
  timestamp: string;
  innings?: WsInningsSummary;
  score?: MatchDetailDto;
}

export interface WsLeaderboardEvent {
  type: "leaderboard";
  matchId: string;
  entries: unknown[];
}

export interface WsChatEvent {
  type: "chat";
  matchId: string;
  message: Record<string, unknown>;
}

export interface WsCommentaryEvent {
  type: "commentary";
  matchId: string;
  commentary: Record<string, unknown>;
}

export interface WsSummaryEvent {
  type: "summary";
  matchId: string;
  summary: Record<string, unknown>;
}

export interface WsErrorEvent {
  type: "error";
  code: string;
  message: string;
}

export type WsServerEvent =
  | WsConnectionAckEvent
  | WsBallEvent
  | WsLeaderboardEvent
  | WsChatEvent
  | WsCommentaryEvent
  | WsSummaryEvent
  | WsErrorEvent;

export function parseAndValidateMatchQuery(
  rawUrl: string | undefined
): ConnectionQueryResult {
  const url = new URL(rawUrl ?? "/ws", "http://localhost");
  const rawMatchId = url.searchParams.get("matchId")?.trim() ?? "";

  if (!MATCH_ID_PATTERN.test(rawMatchId)) {
    return {
      ok: false,
      error: {
        code: "INVALID_MATCH_ID",
        message: "Missing or invalid matchId query parameter",
      },
    };
  }

  const rawSince = url.searchParams.get("since");
  let since = 0;

  if (rawSince !== null && rawSince !== "") {
    const trimmedSince = rawSince.trim();
    if (!NON_NEGATIVE_INT_PATTERN.test(trimmedSince)) {
      return {
        ok: false,
        error: {
          code: "INVALID_SINCE",
          message: "Invalid since query parameter; expected a non-negative integer",
        },
      };
    }

    const parsedSince = Number(trimmedSince);
    if (!Number.isSafeInteger(parsedSince) || parsedSince < 0) {
      return {
        ok: false,
        error: {
          code: "INVALID_SINCE",
          message: "Invalid since query parameter; integer out of safe range",
        },
      };
    }
    since = parsedSince;
  }

  return {
    ok: true,
    value: { matchId: rawMatchId, since },
  };
}

export function createConnectionAck(
  matchId: string,
  since: number
): WsConnectionAckEvent {
  return {
    type: "connection:ack",
    matchId,
    since,
    connectedAt: new Date().toISOString(),
  };
}

export function createBallEvent(
  input: Omit<WsBallEvent, "type">
): WsBallEvent {
  return {
    type: "ball",
    seq: input.seq,
    matchId: input.matchId,
    inningsNumber: input.inningsNumber,
    overNumber: input.overNumber,
    ballNumber: input.ballNumber,
    batter: input.batter,
    nonStriker: input.nonStriker,
    bowler: input.bowler,
    runs: input.runs,
    extraRuns: input.extraRuns,
    wickets: input.wickets,
    deliveryType: input.deliveryType,
    isLegal: input.isLegal,
    wicketPlayer: input.wicketPlayer,
    dismissalType: input.dismissalType,
    timestamp: input.timestamp,
    ...(input.innings !== undefined ? { innings: input.innings } : {}),
    ...(input.score !== undefined ? { score: input.score } : {}),
  };
}

export function serializeWsEvent(event: WsServerEvent): string {
  return JSON.stringify(event);
}
