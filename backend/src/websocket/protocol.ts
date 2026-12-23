export const WS_CLOSE_CODES = {
  POLICY_VIOLATION: 1008,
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

export interface WsBallEvent {
  type: "ball";
  seq: number;
  matchId: string;
  timestamp: string;
  commentary?: Record<string, unknown>;
  score?: Record<string, unknown>;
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
    timestamp: input.timestamp,
    ...(input.commentary !== undefined ? { commentary: input.commentary } : {}),
    ...(input.score !== undefined ? { score: input.score } : {}),
  };
}

export function serializeWsEvent(event: WsServerEvent): string {
  return JSON.stringify(event);
}
