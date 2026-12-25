import type { BallDeliveryType } from "./match";

export type BallOutcome =
  | "dot"
  | "run"
  | "four"
  | "six"
  | "wicket"
  | "wide"
  | "noball"
  | "bye"
  | "legbye";

export interface CommentaryEntry {
  id: string;
  matchId: string;
  deliveryId?: string;
  inningsNumber: number;
  over: number;
  ball: number;
  ballLabel: string;
  runsScored: number;
  outcome: BallOutcome;
  isWicket: boolean;
  batterName: string;
  bowlerName: string;
  text: string;
  aiText?: string;
  source?: "ai" | "delivery";
  timestamp: string;
}

export interface AiCommentaryItem {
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
  deliveryType: BallDeliveryType;
  isLegal: boolean;
  wicketPlayer: string | null;
  dismissalType: string | null;
  text: string;
  timestamp: string;
  generatedAt: string;
}

export interface CommentaryHistoryResponse {
  commentary: AiCommentaryItem[];
  aiAvailable: boolean;
  status: "available" | "unavailable";
  message?: string;
}

export interface InningsSummaryTopBatting {
  batterName: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
}

export interface InningsSummary {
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
  topBatting: InningsSummaryTopBatting | null;
  model: string;
  createdAt: string;
}

export interface InningsSummariesResponse {
  summaries: InningsSummary[];
  aiAvailable: boolean;
  migrationPending?: boolean;
  message?: string;
}
